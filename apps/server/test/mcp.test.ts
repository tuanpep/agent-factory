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

import { Server } from "../src/server"
import { adminSession, cookieJar } from "./lib/client"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((stop) => stop()))
})

/** The real server on a free port with a scripted model, its agents and one native toolbox. */
async function setup(script: ScriptedModel.Reply[] = [], options: { model?: Model.Info } = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-mcp-server-"))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const artifacts = Artifacts.create({ store: ArtifactStore.memory(), files, writes: true })
  const identity = IdentityStore.memory()
  const application = await Server.compose(config, {
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    secretStore: SecretStore.memory(),
    identity,
    files,
    artifacts,
    runs: Store.memory(),
    model: options.model ?? ScriptedModel.create(script).model,
  })
  const app = application.builder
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
  return { app, artifacts, url: server.url.origin, identity, admin, token: admin.token, runner, writer, helper }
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
async function connect(ctx: Ctx, token: string) {
  const initialized = await post(ctx, token, {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } },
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
  }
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
  await ctx.admin.client.settings.update({ ...current, permission: { "*": "allow" } })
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
  await ctx.admin.client.settings.update({ ...current, permission: { "*": "allow" } })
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
