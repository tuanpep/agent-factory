import { afterEach, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { Model } from "@xone/agent/model"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentStore } from "@xone/builder/agent-store"
import { Artifacts } from "@xone/builder/artifacts"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { RegistryStore } from "@xone/builder/registry-store"
import { SecretStore } from "@xone/builder/secret-store"
import { AgentSpec } from "@xone/contracts/agent-spec"
import { Event } from "@xone/contracts/event"
import { McpEndpoint } from "@xone/contracts/mcp-endpoint"
import { RunTimeline } from "@xone/contracts/run-timeline"

import { Server } from "../src/server"
import { adminSession, cookieJar, userSession } from "./lib/client"
import { enableMcp } from "./lib/mcp"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((stop) => stop()))
})

/** The real server on a free port with a scripted model, its agents and one native toolbox. */
async function setup(
  script: ScriptedModel.Reply[] = [],
  options: { model?: Model.Info; runs?: (store: Store.Store) => Store.Store } = {},
) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-mcp-server-"))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const artifacts = Artifacts.create({ store: ArtifactStore.memory(), files, writes: true })
  const identity = IdentityStore.memory()
  const scripted = ScriptedModel.create(script)
  const runs = Store.memory()
  const shared = {
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    secretStore: SecretStore.memory(),
    identity,
    files,
    artifacts,
  }
  const application = await Server.compose(config, {
    newInstallMode: "observe",
    ...shared,
    runs: options.runs?.(runs) ?? runs,
    model: options.model ?? scripted.model,
  })
  const app = application.builder
  await enableMcp(app)
  const server = Server.listen(application, { port: 0 })
  cleanup.push(
    () => server.stop(true),
    () => app.close(),
    () => rm(directory, { recursive: true, force: true }),
  )
  const admin = await adminSession(server.url.origin, identity)
  const toolbox = await admin.client.toolbox.create({
    name: "core",
    description: "Core tools.",
    prefix: "core",
    sources: [{ type: "native", tools: ["write_file"] }],
  })
  const published = await admin.client.toolbox.publish(toolbox.id, {})
  if (published.publishedVersion === null) throw new Error("The core toolbox was not published")
  const add = async (input: Record<string, unknown>) => {
    const saved = await app.agents.create(
      AgentSpec.Input.parse({
        tools: [{ toolbox: toolbox.id, version: published.publishedVersion }],
        ...input,
      }),
    )
    if (!("spec" in saved)) throw new Error(JSON.stringify(saved))
    return saved.spec
  }
  const runner = await add({ name: "runner", description: "Runs tasks." })
  const writer = await add({ name: "writer", description: "Writes documents." })
  await add({ name: "silent" })
  const helper = await add({ name: "helper", description: "Helps another agent.", mode: "subagent" })
  /** The engine of a second server process on the same stores. */
  const replica = async (model: Model.Info) => {
    const other = await Server.compose(config, { newInstallMode: "observe", ...shared, runs, model })
    cleanup.unshift(() => other.builder.close())
    return other.builder.engine
  }
  return {
    replica,
    app,
    artifacts,
    url: server.url.origin,
    identity,
    admin,
    token: admin.token,
    runner,
    writer,
    helper,
    requests: scripted.requests,
  }
}

type Ctx = Awaited<ReturnType<typeof setup>>

const headers = (token: string, session?: string) => ({
  authorization: `Bearer ${token}`,
  "content-type": "application/json",
  accept: "application/json, text/event-stream",
  ...(session ? { "mcp-session-id": session } : {}),
})

async function post(ctx: Ctx, token: string, message: unknown, session?: string, origin?: string) {
  return fetch(`${ctx.url}/api/mcp`, {
    method: "POST",
    headers: { ...headers(token, session), ...(origin ? { origin } : {}) },
    body: JSON.stringify(message),
  })
}

/** The JSON-RPC message of a response, whether the transport answered JSON or one SSE event. */
async function message(response: Response) {
  if (!(response.headers.get("content-type") ?? "").includes("text/event-stream")) return response.json()
  const data = (await response.text())
    .split("\n")
    .filter((line) => line.startsWith("data: "))
    .map((line) => line.slice(6))
  return JSON.parse(data.at(-1)!)
}

/** Initializes one MCP session and returns its ID. */
async function connect(ctx: Ctx, token: string, options: { query?: string; capabilities?: object } = {}) {
  const initialized = await fetch(`${ctx.url}/api/mcp${options.query ? `?${options.query}` : ""}`, {
    method: "POST",
    headers: headers(token),
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: options.capabilities ?? {},
        clientInfo: { name: "test", version: "1" },
      },
    }),
  })
  expect(initialized.status).toBe(200)
  const session = initialized.headers.get("mcp-session-id")
  if (!session) throw new Error("No session ID")
  expect((await message(initialized)).result.serverInfo).toMatchObject({ name: "xone" })
  const ready = await post(ctx, token, { jsonrpc: "2.0", method: "notifications/initialized" }, session)
  expect(ready.status).toBe(202)
  return session
}

async function list(ctx: Ctx, token: string, session: string) {
  const response = await post(ctx, token, { jsonrpc: "2.0", id: 2, method: "tools/list" }, session)
  return (await message(response)).result.tools as { name: string; description?: string; inputSchema: unknown }[]
}

/** Every JSON-RPC message of a response, whether the transport answered JSON or an SSE stream. */
async function streamMessages(response: Response) {
  const text = await response.text()
  const type = response.headers.get("content-type") ?? ""
  if (!type.includes("text/event-stream")) return [JSON.parse(text) as JsonRpcMessage]
  return text
    .split("\n")
    .filter((line) => line.startsWith("data: "))
    .map((line) => JSON.parse(line.slice(6)) as JsonRpcMessage)
}

type JsonRpcMessage = {
  id?: number
  method?: string
  params?: Record<string, unknown>
  result?: {
    content?: { type: string; text?: string; uri?: string; name?: string }[]
    structuredContent?: McpEndpoint.RunResult
    isError?: boolean
    task?: { taskId: string; status: string; ttl: number | null; pollInterval?: number }
    tasks?: { taskId: string; status: string }[]
    status?: string
  }
  error?: { code: number; message: string }
}

async function call(ctx: Ctx, token: string, session: string, name: string, args: object) {
  const response = await post(
    ctx,
    token,
    { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name, arguments: args } },
    session,
  )
  return (await message(response)).result as {
    content: { type: string; text?: string; uri?: string; name?: string }[]
    structuredContent?: McpEndpoint.RunResult
    isError?: boolean
  }
}

async function rpc(ctx: Ctx, token: string, session: string, id: number, method: string, params?: object) {
  return message(
    await post(ctx, token, { jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) }, session),
  )
}

/** Calls a tool and answers each elicitation/create request the server sends on the response stream. */
async function callWithElicitation(
  ctx: Ctx,
  token: string,
  session: string,
  name: string,
  args: object,
  answer: (request: JsonRpcMessage) => object | Promise<object>,
) {
  const id = 3
  const response = await post(
    ctx,
    token,
    { jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } },
    session,
  )
  expect(response.headers.get("content-type")).toContain("text/event-stream")
  const reader = response.body!.getReader()
  const decoder = new TextDecoder()
  let buffer = ""
  const elicitations: JsonRpcMessage[] = []
  while (true) {
    const chunk = await reader.read()
    if (chunk.done) throw new Error("The MCP stream ended before the tool call answered")
    buffer += decoder.decode(chunk.value, { stream: true })
    let end = buffer.indexOf("\n\n")
    while (end >= 0) {
      const block = buffer.slice(0, end)
      buffer = buffer.slice(end + 2)
      const data = block
        .split("\n")
        .filter((line) => line.startsWith("data: "))
        .map((line) => line.slice(6))
        .join("\n")
      if (data) {
        const found = JSON.parse(data) as JsonRpcMessage
        if (found.method === "elicitation/create") {
          elicitations.push(found)
          const result = await answer(found)
          const posted = await post(ctx, token, { jsonrpc: "2.0", id: found.id, result }, session)
          expect(posted.status).toBe(202)
        } else if (found.id === id && (found.result !== undefined || found.error !== undefined)) {
          await reader.cancel()
          return { message: found, elicitations }
        }
      }
      end = buffer.indexOf("\n\n")
    }
  }
}

/** Calls any MCP request and answers each elicitation/create request the server sends on its stream. */
async function rpcWithElicitation(
  ctx: Ctx,
  token: string,
  session: string,
  id: number,
  method: string,
  params: object,
  answer: (request: JsonRpcMessage) => object | Promise<object>,
) {
  const response = await post(ctx, token, { jsonrpc: "2.0", id, method, params }, session)
  expect(response.headers.get("content-type")).toContain("text/event-stream")
  const reader = response.body!.getReader()
  const decoder = new TextDecoder()
  let buffer = ""
  const elicitations: JsonRpcMessage[] = []
  while (true) {
    const chunk = await reader.read()
    if (chunk.done) throw new Error("The MCP stream ended before the request answered")
    buffer += decoder.decode(chunk.value, { stream: true })
    let end = buffer.indexOf("\n\n")
    while (end >= 0) {
      const block = buffer.slice(0, end)
      buffer = buffer.slice(end + 2)
      const data = block
        .split("\n")
        .filter((line) => line.startsWith("data: "))
        .map((line) => line.slice(6))
        .join("\n")
      if (data) {
        const found = JSON.parse(data) as JsonRpcMessage
        if (found.method === "elicitation/create") {
          elicitations.push(found)
          const result = await answer(found)
          const posted = await post(ctx, token, { jsonrpc: "2.0", id: found.id, result }, session)
          expect(posted.status).toBe(202)
        } else if (found.id === id && (found.result !== undefined || found.error !== undefined)) {
          await reader.cancel()
          return { message: found, elicitations }
        }
      }
      end = buffer.indexOf("\n\n")
    }
  }
}

test("tools/list serves one ask tool per runnable primary agent with a description", async () => {
  const ctx = await setup()
  const session = await connect(ctx, ctx.token)
  const tools = await list(ctx, ctx.token, session)
  expect(tools.map((tool) => tool.name).sort()).toEqual(["ask_runner", "ask_writer"])
  const runner = tools.find((tool) => tool.name === "ask_runner")!
  expect(runner.description).toBe("Runs tasks.")
  expect(runner.inputSchema).toEqual(McpEndpoint.TASK_INPUT_SCHEMA)
})

test("tools/call runs the agent on the labelled task and answers its result", async () => {
  const ctx = await setup([{ text: "Hello from runner" }])
  const session = await connect(ctx, ctx.token)
  const result = await call(ctx, ctx.token, session, "ask_runner", { task: "say hi" })
  expect(result.isError).toBeUndefined()
  expect(result.content[0]).toMatchObject({ type: "text", text: "Hello from runner" })
  expect(result.structuredContent).toMatchObject({ agent: "runner", status: "completed", answer: "Hello from runner" })
  const run = await ctx.app.engine.store.get(result.structuredContent!.runID)
  expect(run).toMatchObject({ agentID: ctx.runner.id, userID: ctx.admin.account.id, status: "completed" })
  expect(run?.task).toContain("<untrusted_input>")
  expect(run?.task).toContain("say hi")
})

test("a failed run answers isError with the run's status", async () => {
  const ctx = await setup([{ error: new Model.Error("provider", "The provider is down") }])
  const session = await connect(ctx, ctx.token)
  const result = await call(ctx, ctx.token, session, "ask_runner", { task: "fail" })
  expect(result.isError).toBe(true)
  expect(result.structuredContent?.status).toBe("failed")
})

test("invalid tool input is refused without starting a run", async () => {
  const ctx = await setup()
  const session = await connect(ctx, ctx.token)
  const result = await call(ctx, ctx.token, session, "ask_runner", { task: "   " })
  expect(result.isError).toBe(true)
  expect(result.content[0]?.text).toContain("Describe a task")
  expect(await ctx.app.engine.store.list()).toEqual([])
})

test("an ask is rejected at once because nobody is there to approve it", async () => {
  const ctx = await setup([
    { calls: [{ name: "write_file", arguments: { filename: "report.md", content: "# hi" } }] },
    { text: "The write was refused." },
  ])
  const session = await connect(ctx, ctx.token)
  const result = await call(ctx, ctx.token, session, "ask_runner", { task: "write a report" })
  expect(result.structuredContent).toMatchObject({ status: "completed", answer: "The write was refused." })
  const events = await ctx.app.engine.store.events(result.structuredContent!.runID)
  const replied = events.find(
    (event): event is Extract<Event.Info, { type: "permission.replied" }> => event.type === "permission.replied",
  )
  expect(replied).toMatchObject({ reply: "reject" })
  expect(replied?.message).toContain("MCP endpoint")
})

test("an ask raised by a delegated subagent is rejected at once too", async () => {
  const ctx = await setup([
    { calls: [{ name: "task", arguments: { agent: "helper", description: "write", prompt: "write a report" } }] },
    { calls: [{ name: "write_file", arguments: { filename: "report.md", content: "# hi" } }] },
    { text: "The helper's write was refused." },
    { text: "The lead finished." },
  ])
  const saved = await ctx.app.agents.create(
    AgentSpec.Input.parse({
      name: "lead",
      description: "Leads a team.",
      tools: ctx.runner.tools,
      subagents: [ctx.helper.id],
    }),
  )
  if (!("spec" in saved)) throw new Error(JSON.stringify(saved))
  const current = await ctx.admin.client.settings.get()
  await ctx.admin.client.settings.update({ ...current, permission: { "*": "allow", write_file: "ask" } })
  const session = await connect(ctx, ctx.token)
  const result = await call(ctx, ctx.token, session, "ask_lead", { task: "write a report" })
  expect(result.isError).toBeUndefined()
  expect(result.structuredContent).toMatchObject({ agent: "lead", status: "completed", answer: "The lead finished." })
  const root = await ctx.app.engine.store.events(result.structuredContent!.runID)
  const started = root.find(
    (event): event is Extract<Event.Info, { type: "subagent.started" }> => event.type === "subagent.started",
  )
  if (!started) throw new Error("No subagent.started event")
  const child = await ctx.app.engine.store.events(started.childRunID)
  const replied = child.find(
    (event): event is Extract<Event.Info, { type: "permission.replied" }> => event.type === "permission.replied",
  )
  expect(replied).toMatchObject({ reply: "reject" })
  expect(replied?.message).toContain("MCP endpoint")
  expect((await ctx.app.engine.store.get(started.childRunID))?.status).toBe("completed")
})

test("an ask_user question is answered with a refusal because nobody is there", async () => {
  const ctx = await setup([
    { calls: [{ name: "ask_user", arguments: { question: "Proceed?", choices: ["yes", "no"] } }] },
    { text: "Skipped." },
  ])
  const session = await connect(ctx, ctx.token)
  const result = await call(ctx, ctx.token, session, "ask_runner", { task: "ask first" })
  expect(result.structuredContent).toMatchObject({ status: "completed", answer: "Skipped." })
  const events = await ctx.app.engine.store.events(result.structuredContent!.runID)
  const replied = events.find(
    (event): event is Extract<Event.Info, { type: "input.replied" }> => event.type === "input.replied",
  )
  expect(replied?.answer).toContain("MCP endpoint")
  expect(replied?.timedOut).toBe(false)
})

test("output artifacts come back as resource links", async () => {
  const ctx = await setup([
    { calls: [{ name: "write_file", arguments: { filename: "report.md", content: "# hi" } }] },
    { text: "Wrote it." },
  ])
  const current = await ctx.admin.client.settings.get()
  await ctx.admin.client.settings.update({
    ...current,
    permission: { write_file: "allow" },
    governance: { mode: "observe" },
  })
  // A published version keeps the rules it was published under; publishing again picks up the looser one.
  await ctx.admin.client.agent.publish(ctx.runner.id)
  const session = await connect(ctx, ctx.token)
  const result = await call(ctx, ctx.token, session, "ask_runner", { task: "write a report" })
  const link = result.content.find((part) => part.type === "resource_link")
  expect(link).toMatchObject({ name: "report.md" })
  expect(link?.uri).toContain(`/api/runs/${result.structuredContent!.runID}/artifacts/`)
  expect(link?.uri).toEndWith("/download")
})

test("an agent key sees and runs only its own agent", async () => {
  const ctx = await setup()
  const created = await ctx.admin.client.agentKey.create(ctx.runner.id, { name: "MCP" })
  const session = await connect(ctx, created.key)
  const tools = await list(ctx, created.key, session)
  expect(tools.map((tool) => tool.name)).toEqual(["ask_runner"])
  const other = await call(ctx, created.key, session, "ask_writer", { task: "write" })
  expect(other.isError).toBe(true)
  expect(other.content[0]?.text).toContain("Unknown tool")
})

test("unknown or misowned sessions are refused", async () => {
  const ctx = await setup()
  const session = await connect(ctx, ctx.token)
  const unknown = await post(ctx, ctx.token, { jsonrpc: "2.0", id: 9, method: "tools/list" }, "not-a-session")
  expect(unknown.status).toBe(404)
  const other = await ctx.admin.client.token.create({ name: "other", scopes: ["read", "write"] })
  const misowned = await post(ctx, other.token, { jsonrpc: "2.0", id: 9, method: "tools/list" }, session)
  expect(misowned.status).toBe(403)
})

test("an open session follows its person's current role", async () => {
  const ctx = await setup([{ text: "Done." }])
  // Only an admin or a maintainer may run an agent that was never published.
  await ctx.admin.client.agent.createDraft({ name: "drafted", description: "Not published." })
  const other = await userSession(ctx.url, ctx.identity, { email: "second@example.test", role: "admin" })
  const session = await connect(ctx, other.token)
  expect((await list(ctx, other.token, session)).map((tool) => tool.name)).toContain("ask_drafted")

  await ctx.identity.updateUser({ ...other.account, role: "contributor" })
  expect((await list(ctx, other.token, session)).map((tool) => tool.name).sort()).toEqual(["ask_runner", "ask_writer"])
  expect((await call(ctx, other.token, session, "ask_drafted", { task: "hi" })).isError).toBe(true)
  expect(ctx.requests).toHaveLength(0)
})

test("a personal access token can list and call tools", async () => {
  const ctx = await setup([{ text: "PAT ok" }])
  const pat = await ctx.admin.client.token.create({ name: "MCP", scopes: ["read", "write"] })
  const session = await connect(ctx, pat.token)
  const tools = await list(ctx, pat.token, session)
  expect(tools.map((tool) => tool.name).sort()).toEqual(["ask_runner", "ask_writer"])
  const result = await call(ctx, pat.token, session, "ask_runner", { task: "hi" })
  expect(result.isError).toBeUndefined()
  expect(result.structuredContent).toMatchObject({ status: "completed", answer: "PAT ok" })
})

test("GET and DELETE require the caller's session, and DELETE ends it", async () => {
  const ctx = await setup()
  const session = await connect(ctx, ctx.token)
  const getMissing = await fetch(`${ctx.url}/api/mcp`, { method: "GET", headers: headers(ctx.token) })
  expect(getMissing.status).toBe(404)
  const getUnknown = await fetch(`${ctx.url}/api/mcp`, { method: "GET", headers: headers(ctx.token, "not-a-session") })
  expect(getUnknown.status).toBe(404)
  const removed = await fetch(`${ctx.url}/api/mcp`, { method: "DELETE", headers: headers(ctx.token, session) })
  expect(removed.status).toBe(200)
  const after = await post(ctx, ctx.token, { jsonrpc: "2.0", id: 9, method: "tools/list" }, session)
  expect(after.status).toBe(404)
})

test("the label query selects a label and defaults to production", async () => {
  const ctx = await setup()
  const initialized = await fetch(`${ctx.url}/api/mcp?label=staging`, {
    method: "POST",
    headers: headers(ctx.token),
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } },
    }),
  })
  expect(initialized.status).toBe(200)
  const refused = await fetch(`${ctx.url}/api/mcp?label=`, {
    method: "POST",
    headers: headers(ctx.token),
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
  })
  expect(refused.status).toBe(400)
})

test("cookie sessions are refused: the endpoint takes bearer tokens only", async () => {
  const ctx = await setup()
  const jar = cookieJar(ctx.url)
  const login = await jar.request("/api/auth/login", {
    body: { email: ctx.admin.account.email, password: ctx.admin.password },
    origin: ctx.url,
  })
  expect(login.ok).toBe(true)
  const response = await jar.request("/api/mcp", {
    body: { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
    origin: ctx.url,
    headers: { accept: "application/json, text/event-stream" },
  })
  expect(response.status).toBe(403)
  expect(((await response.json()) as { error: { message: string } }).error.message).toContain("bearer tokens only")
})

test("an Origin outside the allowed hosts is refused", async () => {
  const ctx = await setup()
  const refused = await post(
    ctx,
    ctx.token,
    { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
    undefined,
    "https://evil.example",
  )
  expect(refused.status).toBe(403)
})

test("the endpoint can be turned off in the platform settings", async () => {
  const ctx = await setup()
  const current = await ctx.admin.client.settings.get()
  await ctx.admin.client.settings.update({ ...current, mcpServer: { enabled: false } })
  const response = await post(ctx, ctx.token, { jsonrpc: "2.0", id: 1, method: "initialize", params: {} })
  expect(response.status).toBe(403)
})

test("a progressToken receives step.finished and tool.called as notifications/progress", async () => {
  const ctx = await setup([
    { calls: [{ name: "write_file", arguments: { filename: "report.md", content: "# hi" } }] },
    { text: "Wrote it." },
  ])
  const current = await ctx.admin.client.settings.get()
  await ctx.admin.client.settings.update({
    ...current,
    permission: { write_file: "allow" },
    governance: { mode: "observe" },
  })
  const session = await connect(ctx, ctx.token)
  const response = await post(
    ctx,
    ctx.token,
    {
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: {
        name: "ask_runner",
        arguments: { task: "write a report" },
        _meta: { progressToken: "run-progress" },
      },
    },
    session,
  )
  expect(response.headers.get("content-type")).toContain("text/event-stream")
  const messages = await streamMessages(response)
  const progress = messages.filter((message) => message.method === "notifications/progress")
  expect(progress.map((message) => message.params)).toEqual([
    { progressToken: "run-progress", progress: 1, message: "step.finished: step 1" },
    { progressToken: "run-progress", progress: 2, message: "tool.called: write_file (step 1)" },
    { progressToken: "run-progress", progress: 3, message: "step.finished: step 2" },
  ])
  expect(messages.at(-1)?.result).toMatchObject({
    structuredContent: { status: "completed", answer: "Wrote it." },
  })
})

test("no progress notifications are sent without a progressToken", async () => {
  const ctx = await setup([{ text: "Hello." }])
  const session = await connect(ctx, ctx.token)
  const response = await post(
    ctx,
    ctx.token,
    { jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "ask_runner", arguments: { task: "hi" } } },
    session,
  )
  const messages = await streamMessages(response)
  expect(messages.filter((message) => message.method === "notifications/progress")).toEqual([])
  expect(messages.at(-1)?.result?.structuredContent).toMatchObject({ status: "completed", answer: "Hello." })
})

test("notifications/cancelled cancels the run", async () => {
  const waiting = Promise.withResolvers<void>()
  const model: Model.Info = {
    id: "scripted",
    generate: (request) => {
      waiting.resolve()
      return new Promise((_, reject) => {
        const abort = () => reject(new Model.Error("aborted", "The request was cancelled"))
        if (request.signal?.aborted) abort()
        else request.signal?.addEventListener("abort", abort, { once: true })
      })
    },
  }
  const ctx = await setup([], { model })
  const session = await connect(ctx, ctx.token)
  const started = Promise.withResolvers<string>()
  const stopWatching = ctx.app.engine.subscribeAll((event) => {
    if (event.type === "run.started") started.resolve(event.runID)
  })
  const caller = new AbortController()
  const callRequest = fetch(`${ctx.url}/api/mcp`, {
    method: "POST",
    headers: headers(ctx.token, session),
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 77,
      method: "tools/call",
      params: { name: "ask_runner", arguments: { task: "wait" } },
    }),
    signal: caller.signal,
  }).catch(() => undefined)
  const runID = await started.promise
  await waiting.promise
  const cancelled = await post(
    ctx,
    ctx.token,
    { jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 77, reason: "stop" } },
    session,
  )
  expect(cancelled.status).toBe(202)
  const deadline = Date.now() + 5000
  while (Date.now() < deadline && (await ctx.app.engine.store.get(runID))?.status === "running") {
    await Bun.sleep(10)
  }
  expect((await ctx.app.engine.store.get(runID))?.status).toBe("aborted")
  caller.abort()
  await callRequest
  stopWatching()
})

test("an MCP session opted into a Yellow Duck session continues the conversation on follow-up calls", async () => {
  const ctx = await setup([{ text: "First answer." }, { text: "Second answer." }])
  const session = await connect(ctx, ctx.token, { query: "session=true" })
  const first = await call(ctx, ctx.token, session, "ask_runner", { task: "first" })
  const second = await call(ctx, ctx.token, session, "ask_runner", { task: "second" })
  const firstRunID = first.structuredContent!.runID
  const secondRunID = second.structuredContent!.runID
  expect(secondRunID).not.toBe(firstRunID)
  expect(first.structuredContent?.sessionID).toBeString()
  expect(second.structuredContent?.sessionID).toBe(first.structuredContent?.sessionID)
  const saved = await ctx.app.engine.getSession(first.structuredContent!.sessionID!)
  expect(saved).toMatchObject({ agentID: ctx.runner.id, userID: ctx.admin.account.id })
  expect((await ctx.app.engine.store.runs(saved!.id)).map((run) => run.id)).toEqual([firstRunID, secondRunID])
  expect(JSON.stringify(ctx.requests[1]?.messages)).toContain("First answer.")
})

test("the session mapping is opt-in: the default leaves runs unsessioned and session=1 maps one", async () => {
  const ctx = await setup([{ text: "One." }, { text: "Two." }, { text: "Three." }])
  const plain = await connect(ctx, ctx.token)
  const first = await call(ctx, ctx.token, plain, "ask_runner", { task: "one" })
  const second = await call(ctx, ctx.token, plain, "ask_runner", { task: "two" })
  expect(first.structuredContent?.sessionID).toBeUndefined()
  expect(second.structuredContent?.sessionID).toBeUndefined()
  expect((await ctx.app.engine.store.get(first.structuredContent!.runID))?.sessionID).toBeNull()
  expect((await ctx.app.engine.store.get(second.structuredContent!.runID))?.sessionID).toBeNull()
  const mapped = await connect(ctx, ctx.token, { query: "session=1" })
  const linked = await call(ctx, ctx.token, mapped, "ask_runner", { task: "three" })
  expect(linked.structuredContent?.sessionID).toBeString()
})

test("elicitation turns a permission ask into elicitation/create and accepts once", async () => {
  const ctx = await setup([
    { calls: [{ name: "write_file", arguments: { filename: "report.md", content: "# hi" } }] },
    { text: "Approved write." },
  ])
  const session = await connect(ctx, ctx.token, { capabilities: { elicitation: {} } })
  const { message: answer, elicitations } = await callWithElicitation(
    ctx,
    ctx.token,
    session,
    "ask_runner",
    { task: "write a report" },
    () => ({ action: "accept", content: { decision: "once" } }),
  )
  expect(elicitations).toHaveLength(1)
  expect(elicitations[0]?.params?.message).toContain("write_file")
  expect(answer.result?.structuredContent).toMatchObject({ status: "completed", answer: "Approved write." })
  const events = await ctx.app.engine.store.events(answer.result!.structuredContent!.runID)
  const replied = events.find(
    (event): event is Extract<Event.Info, { type: "permission.replied" }> => event.type === "permission.replied",
  )
  expect(replied).toMatchObject({ reply: "once", timedOut: false })
})

test("a declined permission elicitation rejects the call and keeps the event log unchanged", async () => {
  const ctx = await setup([
    { calls: [{ name: "write_file", arguments: { filename: "report.md", content: "# hi" } }] },
    { text: "The write was declined." },
  ])
  const session = await connect(ctx, ctx.token, { capabilities: { elicitation: { form: {} } } })
  const { message: answer } = await callWithElicitation(
    ctx,
    ctx.token,
    session,
    "ask_runner",
    { task: "write a report" },
    () => ({ action: "decline" }),
  )
  expect(answer.result?.structuredContent).toMatchObject({ status: "completed", answer: "The write was declined." })
  const events = await ctx.app.engine.store.events(answer.result!.structuredContent!.runID)
  expect(new Set(events.map((event) => event.type))).toEqual(
    new Set([
      "run.started",
      "step.finished",
      "tool.called",
      "permission.asked",
      "permission.replied",
      "tool.finished",
      "run.finished",
    ]),
  )
  const replied = events.find(
    (event): event is Extract<Event.Info, { type: "permission.replied" }> => event.type === "permission.replied",
  )
  expect(replied).toMatchObject({ reply: "reject", timedOut: false })
  expect(replied?.message).toContain("declined")
})

test("elicitation turns ask_user into elicitation/create with its choices", async () => {
  const ctx = await setup([
    { calls: [{ name: "ask_user", arguments: { question: "Proceed?", choices: ["yes", "no"] } }] },
    { text: "Proceeded." },
  ])
  const session = await connect(ctx, ctx.token, { capabilities: { elicitation: {} } })
  const { message: answer, elicitations } = await callWithElicitation(
    ctx,
    ctx.token,
    session,
    "ask_runner",
    { task: "ask first" },
    () => ({ action: "accept", content: { answer: "yes" } }),
  )
  expect(elicitations).toHaveLength(1)
  expect(elicitations[0]?.params).toMatchObject({
    message: "Proceed?",
    requestedSchema: { properties: { answer: { enum: ["yes", "no"] } } },
  })
  expect(answer.result?.structuredContent).toMatchObject({ status: "completed", answer: "Proceeded." })
  const events = await ctx.app.engine.store.events(answer.result!.structuredContent!.runID)
  const replied = events.find(
    (event): event is Extract<Event.Info, { type: "input.replied" }> => event.type === "input.replied",
  )
  expect(replied).toMatchObject({ answer: "yes", timedOut: false })
})

test("a task call returns at once and can be polled, listed and read through tasks/result", async () => {
  const gate = Promise.withResolvers<void>()
  const started = Promise.withResolvers<void>()
  const model: Model.Info = {
    id: "scripted",
    generate: async () => {
      started.resolve()
      await gate.promise
      return {
        message: { role: "assistant", content: "Finished slowly." },
        finishReason: "stop",
        usage: { input: 10, output: 5, total: 15 },
      }
    },
  }
  const ctx = await setup([], { model })
  const session = await connect(ctx, ctx.token)
  const response = await post(
    ctx,
    ctx.token,
    {
      jsonrpc: "2.0",
      id: 10,
      method: "tools/call",
      params: { name: "ask_runner", arguments: { task: "slow" }, task: { ttl: 5000 } },
    },
    session,
  )
  const created = (await message(response)).result.task
  expect(created).toMatchObject({ status: "working", ttl: 5000, pollInterval: 250 })
  const taskId = created.taskId as string
  await started.promise
  const working = await rpc(ctx, ctx.token, session, 11, "tasks/get", { taskId })
  expect(working.result).toMatchObject({ taskId, status: "working", ttl: 5000 })
  gate.resolve()
  let status = "working"
  const deadline = Date.now() + 5000
  while (Date.now() < deadline && status !== "completed") {
    await Bun.sleep(20)
    status = (await rpc(ctx, ctx.token, session, 12, "tasks/get", { taskId })).result?.status
  }
  expect(status).toBe("completed")
  const listed = await rpc(ctx, ctx.token, session, 13, "tasks/list", {})
  expect(listed.result.tasks.map((task: { taskId: string }) => task.taskId)).toContain(taskId)
  const result = await rpc(ctx, ctx.token, session, 14, "tasks/result", { taskId })
  expect(result.result).toMatchObject({ structuredContent: { status: "completed", answer: "Finished slowly." } })
})

test("tasks/cancel cancels the run behind the task", async () => {
  const started = Promise.withResolvers<void>()
  const model: Model.Info = {
    id: "scripted",
    generate: (request) => {
      started.resolve()
      return new Promise((_, reject) => {
        const abort = () => reject(new Model.Error("aborted", "The request was cancelled"))
        if (request.signal?.aborted) abort()
        else request.signal?.addEventListener("abort", abort, { once: true })
      })
    },
  }
  const ctx = await setup([], { model })
  const session = await connect(ctx, ctx.token)
  const response = await post(
    ctx,
    ctx.token,
    {
      jsonrpc: "2.0",
      id: 20,
      method: "tools/call",
      params: { name: "ask_runner", arguments: { task: "wait" }, task: { ttl: 5000 } },
    },
    session,
  )
  const task = (await message(response)).result.task
  await started.promise
  const cancelled = await rpc(ctx, ctx.token, session, 21, "tasks/cancel", { taskId: task.taskId })
  expect(cancelled.result).toMatchObject({ taskId: task.taskId, status: "cancelled" })
  const deadline = Date.now() + 5000
  while (Date.now() < deadline && (await ctx.app.engine.store.get(task.taskId))?.status === "running") {
    await Bun.sleep(10)
  }
  expect((await ctx.app.engine.store.get(task.taskId))?.status).toBe("aborted")
})

/** A model that answers `replies`, then only when its request is aborted. */
function held(...replies: Model.Response[]) {
  const waiting = Promise.withResolvers<void>()
  const stopped = Promise.withResolvers<void>()
  const model: Model.Info = {
    id: "scripted",
    generate: (request) => {
      const reply = replies.shift()
      if (reply) return Promise.resolve(reply)
      waiting.resolve()
      return new Promise((_, reject) => {
        const abort = () => {
          stopped.resolve()
          reject(new Model.Error("aborted", "The request was cancelled"))
        }
        if (request.signal?.aborted) abort()
        else request.signal?.addEventListener("abort", abort, { once: true })
      })
    },
  }
  return { model, waiting: waiting.promise, stopped: stopped.promise }
}

/**
 * A run started through one server's MCP endpoint and then taken over by a second engine, because the first one's
 * lease reads as expired. The first server has not noticed and still holds its session and its own loop.
 */
async function takenOver(task?: { ttl: number }) {
  // One finished step, so there is a checkpoint the other engine can resume from.
  const first = held({
    message: { role: "assistant", content: "", toolCalls: [{ id: "call_1", name: "missing", arguments: "{}" }] },
    finishReason: "tool_calls",
    usage: { input: 1, output: 1, total: 2 },
  })
  const second = held()
  const ctx = await setup([], {
    model: first.model,
    runs: (store) => ({ ...store, heartbeat: (owner, now) => store.heartbeat(owner, now - 3_600_000) }),
  })
  // Without tools: toolboxes are not shared, so the other engine could not resume a run that pins one.
  await ctx.app.agents.create(AgentSpec.Input.parse({ name: "bare", description: "Has no tools." }))
  const session = await connect(ctx, ctx.token)
  const started = Promise.withResolvers<string>()
  const stopWatching = ctx.app.engine.subscribeAll((event) => {
    if (event.type === "run.started") started.resolve(event.runID)
  })
  cleanup.unshift(stopWatching)
  // Without a task the call only answers when the run has ended.
  const response = post(
    ctx,
    ctx.token,
    {
      jsonrpc: "2.0",
      id: 77,
      method: "tools/call",
      params: { name: "ask_bare", arguments: { task: "wait" }, ...(task ? { task } : {}) },
    },
    session,
  ).catch(() => undefined)
  const runID = await started.promise
  await first.waiting
  const other = await ctx.replica(second.model)
  expect((await other.recover({ resume: true })).resumed).toEqual([runID])
  await second.waiting
  return { ctx, session, runID, first, second, response }
}

async function ended(ctx: Ctx, runID: string) {
  const deadline = Date.now() + 5000
  while (Date.now() < deadline && (await ctx.app.engine.store.get(runID))?.status === "running") await Bun.sleep(10)
  return ctx.app.engine.store.get(runID)
}

test("tasks/cancel stops a run another engine has taken over", async () => {
  const { ctx, session, runID, first, second } = await takenOver({ ttl: 5000 })
  const stranger = await connect(ctx, ctx.token)
  const refused = await rpc(ctx, ctx.token, stranger, 21, "tasks/cancel", { taskId: runID })
  expect(refused.error).toBeDefined()
  expect(await ctx.app.engine.store.cancelRequested([runID])).toEqual([])
  const cancelled = await rpc(ctx, ctx.token, session, 22, "tasks/cancel", { taskId: runID })
  expect(cancelled.result).toMatchObject({ taskId: runID, status: "cancelled" })
  await Promise.all([first.stopped, second.stopped])
  expect(await ended(ctx, runID)).toMatchObject({ status: "aborted", stopReason: "cancelled" })
})

test("notifications/cancelled stops a run another engine has taken over", async () => {
  const { ctx, session, runID, first, second } = await takenOver()
  const cancelled = await post(
    ctx,
    ctx.token,
    { jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 77, reason: "stop" } },
    session,
  )
  expect(cancelled.status).toBe(202)
  await Promise.all([first.stopped, second.stopped])
  expect(await ended(ctx, runID)).toMatchObject({ status: "aborted", stopReason: "cancelled" })
})

test("a task run asks for permission through elicitation and delivers its result through tasks/result", async () => {
  const ctx = await setup([
    { calls: [{ name: "write_file", arguments: { filename: "report.md", content: "# hi" } }] },
    { text: "Approved write in task." },
  ])
  const session = await connect(ctx, ctx.token, { capabilities: { elicitation: {} } })
  const response = await post(
    ctx,
    ctx.token,
    {
      jsonrpc: "2.0",
      id: 30,
      method: "tools/call",
      params: { name: "ask_runner", arguments: { task: "write a report" }, task: { ttl: 5000 } },
    },
    session,
  )
  const task = (await message(response)).result.task
  const taskId = task.taskId as string
  let status: string | undefined
  const deadline = Date.now() + 5000
  while (Date.now() < deadline && status !== "input_required") {
    await Bun.sleep(20)
    status = (await rpc(ctx, ctx.token, session, 31, "tasks/get", { taskId })).result?.status
  }
  expect(status).toBe("input_required")
  const { message: answer, elicitations } = await rpcWithElicitation(
    ctx,
    ctx.token,
    session,
    32,
    "tasks/result",
    { taskId },
    () => ({ action: "accept", content: { decision: "once" } }),
  )
  expect(elicitations).toHaveLength(1)
  expect(elicitations[0]?.params?.message).toContain("write_file")
  expect(answer.result).toMatchObject({ structuredContent: { status: "completed", answer: "Approved write in task." } })
  const events = await ctx.app.engine.store.events(taskId)
  const replied = events.find(
    (event): event is Extract<Event.Info, { type: "permission.replied" }> => event.type === "permission.replied",
  )
  expect(replied).toMatchObject({ reply: "once", timedOut: false })
})

test("an answer that never meets the completion rules is flagged to the MCP caller, the client and the audit", async () => {
  const ctx = await setup([{ text: "I filed it." }, { text: "Still filed." }])
  await ctx.app.agents.create(
    AgentSpec.Input.parse({
      name: "strict",
      description: "Files tickets.",
      completion: { enabled: true, evidence: [{ type: "tool", tool: "write_file" }] },
    }),
  )
  const session = await connect(ctx, ctx.token)
  const result = await call(ctx, ctx.token, session, "ask_strict", { task: "file it" })

  expect(result.isError).toBe(true)
  expect(result.structuredContent).toMatchObject({
    status: "completed",
    stopReason: "criteria_unmet",
    answer: "Still filed.",
  })
  expect(JSON.stringify(result.content)).toContain("Completion criteria were not met")
  const runID = result.structuredContent!.runID
  const { run } = await ctx.admin.client.run.audit(runID)
  expect(run.stopReason).toBe("criteria_unmet")
  expect(run.outcome.warnings).toEqual([expect.stringContaining("Completion criteria were not met")])
  const events: Event.Streamed[] = []
  await ctx.admin.client.run.events(runID, { onEvent: (event) => events.push(event) })
  const view = RunTimeline.fold(await ctx.admin.client.run.get(runID), events)
  expect(view).toMatchObject({ stopReason: "criteria_unmet", answer: "Still filed." })
  expect(view.trace.filter((item) => item.kind === "completion")).toEqual([
    expect.objectContaining({ attempt: 1, outcome: "unmet", next: "correct" }),
    expect.objectContaining({ attempt: 2, outcome: "unmet", next: "publish" }),
  ])
})
