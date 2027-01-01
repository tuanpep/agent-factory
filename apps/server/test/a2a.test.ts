import { afterEach, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Role, TaskState, type StreamResponse, type Task } from "@a2a-js/sdk"
import { ClientFactory, DefaultAgentCardResolver, JsonRpcTransportFactory } from "@a2a-js/sdk/client"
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
import { ToolboxStore } from "@xone/builder/toolbox-store"
import { TriggerStore } from "@xone/builder/trigger-store"
import { AgentSpec } from "@xone/contracts/agent-spec"

import { Policy } from "../src/auth/policy"
import { Server } from "../src/server"
import { adminSession, cookieJar, userSession } from "./lib/client"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((stop) => stop()))
})

/** The real server on a free port with a scripted model and two agents, with the endpoint turned on. */
async function setup(
  script: ScriptedModel.Reply[] = [],
  options: { model?: Model.Info; runs?: (store: Store.Store) => Store.Store } = {},
) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-a2a-server-"))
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
    toolboxes: ToolboxStore.memory(),
    triggers: TriggerStore.memory(),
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
  const server = Server.listen(application, { port: 0 })
  cleanup.push(
    () => server.stop(true),
    () => app.close(),
    () => rm(directory, { recursive: true, force: true }),
  )
  const admin = await adminSession(server.url.origin, identity)
  const add = async (input: Record<string, unknown>) => {
    const saved = await app.agents.create(AgentSpec.Input.parse(input))
    if (!("spec" in saved)) throw new Error(JSON.stringify(saved))
    return saved.spec
  }
  const toolbox = await admin.client.toolbox.create({
    name: "core",
    description: "Core tools.",
    prefix: "core",
    sources: [{ type: "native", tools: ["write_file"] }],
  })
  const published = await admin.client.toolbox.publish(toolbox.id, {})
  const tools = [{ toolbox: toolbox.id, version: published.publishedVersion! }]
  const runner = await add({ name: "runner", description: "Runs tasks.", tools })
  const writer = await add({ name: "writer", description: "Writes documents." })
  const enable = async (enabled: boolean) => {
    const current = await admin.client.settings.get()
    await admin.client.settings.update({ ...current, a2aServer: { enabled } })
  }
  await enable(true)
  const replicas: (typeof app)[] = []
  /** A second server process on the same stored data, which holds none of the first one's runs. */
  const replica = async (listen: { cancelWaitMs?: number } = {}) => {
    const other = await Server.compose(config, { newInstallMode: "observe", ...shared, runs, model: scripted.model })
    const second = Server.listen(other, { port: 0, ...listen })
    replicas.push(other.builder)
    cleanup.unshift(
      () => second.stop(true),
      () => other.builder.close(),
    )
    return second.url.origin
  }
  return {
    replica,
    replicas,
    app,
    url: server.url.origin,
    identity,
    admin,
    runner,
    writer,
    enable,
    requests: scripted.requests,
  }
}

type Ctx = Awaited<ReturnType<typeof setup>>

const endpoint = (ctx: Ctx, agentID: string) => `${ctx.url}/api/a2a/${agentID}`
const cardUrl = (ctx: Ctx, agentID: string) => `${endpoint(ctx, agentID)}/.well-known/agent-card.json`

/** The A2A SDK's own client, so the wire format is checked from the other side. */
async function connect(ctx: Ctx, token: string, agentID = ctx.runner.id) {
  const fetchImpl = ((input: string | URL | Request, init?: RequestInit) => {
    const headers = new Headers(init?.headers)
    headers.set("authorization", `Bearer ${token}`)
    return fetch(input, { ...init, headers })
  }) as typeof fetch
  const factory = new ClientFactory({
    transports: [new JsonRpcTransportFactory({ fetchImpl })],
    cardResolver: new DefaultAgentCardResolver({ fetchImpl }),
  })
  return factory.createFromUrl(cardUrl(ctx, agentID), "")
}

const request = (text: string, extra: { contextId?: string; taskId?: string; returnImmediately?: boolean } = {}) => ({
  tenant: "",
  metadata: undefined,
  configuration: extra.returnImmediately
    ? { acceptedOutputModes: [], taskPushNotificationConfig: undefined, returnImmediately: true }
    : undefined,
  message: {
    messageId: crypto.randomUUID(),
    contextId: extra.contextId ?? "",
    taskId: extra.taskId ?? "",
    role: Role.ROLE_USER,
    parts: [{ content: { $case: "text" as const, value: text }, filename: "", mediaType: "", metadata: undefined }],
    metadata: undefined,
    extensions: [],
    referenceTaskIds: [],
  },
})

const answerOf = (task: Task) => {
  const part = task.artifacts.find((artifact) => artifact.name === "answer")?.parts[0]?.content
  return part?.$case === "text" ? part.value : undefined
}

const rpc = (ctx: Ctx, token: string, method: string, params: unknown, headers: Record<string, string> = {}) =>
  fetch(endpoint(ctx, ctx.runner.id), {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      "a2a-version": "1.0",
      ...headers,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  })

test("both routes need a signed-in caller", () => {
  expect([Policy.MATRIX["a2a.card"], Policy.MATRIX["a2a.rpc"]]).toEqual(["authenticated", "authenticated"])
})

test("the Agent Card describes the agent and how to reach it", async () => {
  const ctx = await setup()
  const response = await fetch(cardUrl(ctx, ctx.runner.id), {
    headers: { authorization: `Bearer ${ctx.admin.token}` },
  })
  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({
    name: "runner",
    description: "Runs tasks.",
    supportedInterfaces: [{ url: endpoint(ctx, ctx.runner.id), protocolBinding: "JSONRPC", protocolVersion: "1.0" }],
    capabilities: { streaming: true },
    securitySchemes: { bearer: { httpAuthSecurityScheme: { scheme: "Bearer" } } },
  })
})

test("behind a proxy the card advertises the address the caller used, only for an allowed host", async () => {
  const ctx = await setup()
  const urlVia = async (host: string) => {
    const response = await fetch(cardUrl(ctx, ctx.runner.id), {
      headers: { authorization: `Bearer ${ctx.admin.token}`, "x-forwarded-host": host, "x-forwarded-proto": "https" },
    })
    return ((await response.json()) as { supportedInterfaces: { url: string }[] }).supportedInterfaces[0]!.url
  }
  expect(await urlVia("localhost:3002")).toBe(`https://localhost:3002/api/a2a/${ctx.runner.id}`)
  expect(await urlVia("evil.example")).toStartWith(`https://${new URL(ctx.url).host}/`)
})

test("a message starts a run, and the same context continues the conversation", async () => {
  const ctx = await setup([{ text: "First answer" }, { text: "Second answer" }])
  const client = await connect(ctx, ctx.admin.token)
  const first = (await client.sendMessage(request("Remember the word tangerine"))) as Task
  expect(first.status?.state).toBe(TaskState.TASK_STATE_COMPLETED)
  expect(answerOf(first)).toBe("First answer")

  const second = (await client.sendMessage(request("What was the word?", { contextId: first.contextId }))) as Task
  expect(second.contextId).toBe(first.contextId)
  expect(second.id).not.toBe(first.id)
  expect(JSON.stringify(ctx.requests.at(-1))).toContain("tangerine")

  const fetched = await client.getTask({ tenant: "", id: first.id })
  expect(answerOf(fetched)).toBe("First answer")
  const listed = await client.listTasks({
    tenant: "",
    contextId: first.contextId,
    status: TaskState.TASK_STATE_UNSPECIFIED,
    pageToken: "",
    statusTimestampAfter: undefined,
    pageSize: 1,
  })
  expect(listed.tasks.map((task) => task.id)).toEqual([second.id])
  expect(listed.totalSize).toBe(2)
  expect(listed.nextPageToken).toBe(second.id)

  const run = await ctx.app.engine.store.get(first.id)
  expect(run?.origin).toEqual({ kind: "a2a", canAnswer: true, asksWait: true })
  expect(run?.task).toContain("untrusted_input")
})

test("streaming sends the task, its artifact, then the final status", async () => {
  const ctx = await setup([{ text: "Streamed" }])
  const client = await connect(ctx, ctx.admin.token)
  const seen: string[] = []
  let state: TaskState | undefined
  for await (const event of client.sendMessageStream(request("go"))) {
    seen.push(event.payload!.$case)
    if (event.payload?.$case === "statusUpdate") state = event.payload.value.status?.state
  }
  expect(seen).toEqual(["task", "artifactUpdate", "statusUpdate"])
  expect(state).toBe(TaskState.TASK_STATE_COMPLETED)
})

test("returnImmediately answers with a task that can be polled", async () => {
  const ctx = await setup([{ text: "Later" }])
  const client = await connect(ctx, ctx.admin.token)
  const started = (await client.sendMessage(request("go", { returnImmediately: true }))) as Task
  let task = started
  for (let tries = 0; tries < 200 && task.status?.state === TaskState.TASK_STATE_WORKING; tries++) {
    await Bun.sleep(10)
    task = await client.getTask({ tenant: "", id: started.id })
  }
  expect(answerOf(task)).toBe("Later")
})

const ask = (question: string, choices?: string[]) => ({
  calls: [{ name: "ask_user", arguments: { question, ...(choices ? { choices } : {}) } }],
})

const statusText = (task: Pick<Task, "status">) => {
  const part = task.status?.message?.parts[0]?.content
  return part?.$case === "text" ? part.value : undefined
}

/** Everything a stream sends until the server closes it. */
async function collect(stream: AsyncIterable<{ payload?: unknown }>) {
  const seen: NonNullable<StreamResponse["payload"]>[] = []
  for await (const event of stream) seen.push(event.payload as NonNullable<StreamResponse["payload"]>)
  return seen
}

const lastState = (events: NonNullable<StreamResponse["payload"]>[]) => {
  const last = events.at(-1)
  return last?.$case === "statusUpdate" ? last.value.status?.state : undefined
}

const replies = async (ctx: Ctx, runID: string) =>
  (await ctx.app.engine.store.events(runID)).filter((event) => event.type === "input.replied")

test("a question makes the task wait, and a message with its ID answers it", async () => {
  const ctx = await setup([ask("Which color?", ["red", "blue"]), { text: "Painted" }])
  const client = await connect(ctx, ctx.admin.token)
  const asked = (await client.sendMessage(request("paint"))) as Task
  expect(asked.status?.state).toBe(TaskState.TASK_STATE_INPUT_REQUIRED)
  expect(statusText(asked)).toBe("Which color?\n\nChoices:\n- red\n- blue")
  expect((await client.getTask({ tenant: "", id: asked.id })).status?.state).toBe(TaskState.TASK_STATE_INPUT_REQUIRED)
  await expect(client.sendMessage(request("new work", { contextId: asked.contextId }))).rejects.toThrow("still working")

  const done = (await client.sendMessage(request("blue", { taskId: asked.id, contextId: asked.contextId }))) as Task
  expect(done.id).toBe(asked.id)
  expect(done.status?.state).toBe(TaskState.TASK_STATE_COMPLETED)
  expect(answerOf(done)).toBe("Painted")
  const seen = JSON.stringify(ctx.requests.at(-1))
  expect(seen).toContain("Answer from an A2A caller")
  expect(seen).toContain("untrusted_input")
  expect((await ctx.app.engine.store.get(asked.id))?.origin).toEqual({ kind: "a2a", canAnswer: true, asksWait: true })
})

test("an answer message sent again has no further effect, even on the question asked next", async () => {
  const ctx = await setup([ask("First?"), ask("Second?"), { text: "Done" }])
  const client = await connect(ctx, ctx.admin.token)
  const asked = (await client.sendMessage(request("go"))) as Task
  const first = request("one", { taskId: asked.id })

  const both = (await Promise.all([client.sendMessage(first), client.sendMessage(first)])) as Task[]
  expect(both.map((task) => statusText(task))).toEqual(["Second?", "Second?"])
  expect(statusText((await client.sendMessage(first)) as Task)).toBe("Second?")
  expect(await replies(ctx, asked.id)).toHaveLength(1)

  const done = (await client.sendMessage(request("two", { taskId: asked.id }))) as Task
  expect(done.status?.state).toBe(TaskState.TASK_STATE_COMPLETED)
  const again = (await client.sendMessage(first)) as Task
  expect(again.id).toBe(asked.id)
  expect(again.status?.state).toBe(TaskState.TASK_STATE_COMPLETED)
  expect(await replies(ctx, asked.id)).toHaveLength(2)
  expect(ctx.requests).toHaveLength(3)
})

test("a stream closes on a question, and an answer's stream follows the run", async () => {
  const ctx = await setup([ask("Ready?"), { text: "Went" }])
  const client = await connect(ctx, ctx.admin.token)
  const first = await collect(client.sendMessageStream(request("go")))
  expect(first.map((event) => event.$case)).toEqual(["task", "statusUpdate"])
  expect(lastState(first)).toBe(TaskState.TASK_STATE_INPUT_REQUIRED)
  const taskId = first[0]!.$case === "task" ? first[0]!.value.id : ""

  const resubscribed = await collect(client.resubscribeTask({ tenant: "", id: taskId }))
  expect(lastState(resubscribed)).toBe(TaskState.TASK_STATE_INPUT_REQUIRED)

  const second = await collect(client.sendMessageStream(request("yes", { taskId })))
  expect(second.map((event) => event.$case)).toEqual(["task", "artifactUpdate", "statusUpdate"])
  expect(lastState(second)).toBe(TaskState.TASK_STATE_COMPLETED)
})

test("an answer that reaches another server is taken up by the one holding the run", async () => {
  const ctx = await setup([ask("Where?"), { text: "There" }])
  const client = await connect(ctx, ctx.admin.token)
  const asked = (await client.sendMessage(request("go"))) as Task
  const elsewhere = await connect({ ...ctx, url: await ctx.replica() }, ctx.admin.token)
  const done = (await elsewhere.sendMessage(request("here", { taskId: asked.id }))) as Task
  expect(done.status?.state).toBe(TaskState.TASK_STATE_COMPLETED)
  expect(answerOf(done)).toBe("There")
})

test("a waiting task outlives a restart and takes its answer afterwards", async () => {
  const ctx = await setup([ask("Still there?"), { text: "Yes" }], {
    // The first process's lease lapses at once, as that of a process that ended.
    runs: (store) => ({ ...store, heartbeat: (owner) => store.heartbeat(owner, 0) }),
  })
  const client = await connect(ctx, ctx.admin.token)
  const asked = (await client.sendMessage(request("go"))) as Task
  const url = await ctx.replica()
  await ctx.app.close()

  const restarted = await connect({ ...ctx, url }, ctx.admin.token)
  const engine = ctx.replicas[0]!.engine
  expect(await engine.recover({ resume: true })).toMatchObject({ resumed: [asked.id] })
  const waiting = await restarted.getTask({ tenant: "", id: asked.id })
  expect(statusText(waiting)).toBe("Still there?")
  const done = (await restarted.sendMessage(request("yes", { taskId: asked.id }))) as Task
  expect(done.status?.state).toBe(TaskState.TASK_STATE_COMPLETED)
  expect(answerOf(done)).toBe("Yes")
})

test("an unanswered question expires, and the run ends without the answer", async () => {
  const ctx = await setup([ask("Anyone?"), { text: "Went on alone" }])
  const current = await ctx.admin.client.settings.get()
  await ctx.admin.client.settings.update({ ...current, permissionTimeoutSeconds: 1 })
  const client = await connect(ctx, ctx.admin.token)
  const asked = (await client.sendMessage(request("go"))) as Task
  expect(asked.status?.state).toBe(TaskState.TASK_STATE_INPUT_REQUIRED)
  let task = asked
  for (let tries = 0; tries < 300 && task.status?.state !== TaskState.TASK_STATE_COMPLETED; tries++) {
    await Bun.sleep(20)
    task = await client.getTask({ tenant: "", id: asked.id })
  }
  expect(answerOf(task)).toBe("Went on alone")
  await expect(client.sendMessage(request("too late", { taskId: asked.id }))).rejects.toThrow("has ended")
})

test("a question of a delegated agent is asked and answered on the task", async () => {
  const ctx = await setup([
    { calls: [{ name: "task", arguments: { agent: "helper", description: "write", prompt: "write" } }] },
    ask("What title?"),
    { text: "Written" },
    { text: "All done" },
  ])
  const helper = await ctx.app.agents.create(
    AgentSpec.Input.parse({ name: "helper", description: "Writes.", mode: "subagent" }),
  )
  if (!("spec" in helper)) throw new Error(JSON.stringify(helper))
  const lead = await ctx.app.agents.create(
    AgentSpec.Input.parse({ name: "lead", description: "Delegates.", subagents: [helper.spec.id] }),
  )
  if (!("spec" in lead)) throw new Error(JSON.stringify(lead))
  const client = await connect(ctx, ctx.admin.token, lead.spec.id)
  const asked = (await client.sendMessage(request("go"))) as Task
  expect(statusText(asked)).toBe("What title?")
  const done = (await client.sendMessage(request("Report", { taskId: asked.id }))) as Task
  expect(done.id).toBe(asked.id)
  expect(answerOf(done)).toBe("All done")
  expect(await ctx.app.engine.store.children(done.id)).toHaveLength(1)
})

test("an agent key's approval is still refused at once", async () => {
  const ctx = await setup([
    { calls: [{ name: "write_file", arguments: { filename: "r.md", content: "# hi" } }] },
    { text: "Not written." },
  ])
  const key = await ctx.admin.client.agentKey.create(ctx.runner.id, { name: "A2A" })
  const client = await connect(ctx, key.key)
  const task = (await client.sendMessage(request("write"))) as Task
  expect(task.status?.state).toBe(TaskState.TASK_STATE_COMPLETED)
  const events = await ctx.app.engine.store.events(task.id)
  expect(events.find((event) => event.type === "permission.replied")).toMatchObject({
    reply: "reject",
    unattended: true,
  })
})

test("only the caller who owns a waiting task may answer it, in its own context", async () => {
  const ctx = await setup([ask("Secret question?"), { text: "Done" }])
  const client = await connect(ctx, ctx.admin.token)
  const asked = (await client.sendMessage(request("go"))) as Task
  const other = await userSession(ctx.url, ctx.identity, {
    email: "other@example.test",
    password: "other-password-123",
    name: "Other",
    role: "admin",
  })
  const theirs = await connect(ctx, other.token)
  const refusal = await theirs.sendMessage(request("mine", { taskId: asked.id })).catch((error: Error) => error.message)
  expect(refusal).toContain("was not found")
  expect(refusal).not.toContain("Secret question")
  const key = await ctx.admin.client.agentKey.create(ctx.runner.id, { name: "A2A" })
  const keyed = await connect(ctx, key.key)
  await expect(keyed.sendMessage(request("key", { taskId: asked.id }))).rejects.toThrow("was not found")
  await expect(client.sendMessage(request("x", { taskId: asked.id, contextId: "ses_other" }))).rejects.toThrow(
    "not the context",
  )
  await expect(client.sendMessage(request("x".repeat(4000), { taskId: asked.id }))).rejects.toThrow("at most")
  expect(await replies(ctx, asked.id)).toHaveLength(0)

  const cancelled = await client.cancelTask({ tenant: "", id: asked.id, metadata: undefined })
  expect(cancelled.status?.state).toBe(TaskState.TASK_STATE_CANCELED)
  await expect(client.sendMessage(request("late", { taskId: asked.id }))).rejects.toThrow("has ended")
})

test("an agent API key answers the questions of its own task", async () => {
  const ctx = await setup([ask("Which one?"), { text: "That one" }])
  const key = await ctx.admin.client.agentKey.create(ctx.runner.id, { name: "A2A" })
  const client = await connect(ctx, key.key)
  const asked = (await client.sendMessage(request("go"))) as Task
  expect(asked.status?.state).toBe(TaskState.TASK_STATE_INPUT_REQUIRED)
  const done = (await client.sendMessage(request("that", { taskId: asked.id, contextId: asked.contextId }))) as Task
  expect(answerOf(done)).toBe("That one")
})

test("a task is visible only to the caller who started it", async () => {
  const ctx = await setup([{ text: "Mine" }])
  const client = await connect(ctx, ctx.admin.token)
  const task = (await client.sendMessage(request("go"))) as Task
  const other = await userSession(ctx.url, ctx.identity, {
    email: "other@example.test",
    password: "other-password-123",
    name: "Other",
    role: "admin",
  })
  const theirs = await connect(ctx, other.token)
  await expect(theirs.getTask({ tenant: "", id: task.id })).rejects.toThrow("was not found")
  await expect(theirs.sendMessage(request("more", { contextId: task.contextId }))).rejects.toThrow("Unknown contextId")

  const elsewhere = await connect(ctx, ctx.admin.token, ctx.writer.id)
  await expect(elsewhere.getTask({ tenant: "", id: task.id })).rejects.toThrow("was not found")
})

test("a finished task cannot be cancelled, continued or subscribed to", async () => {
  const ctx = await setup([{ text: "Done" }])
  const client = await connect(ctx, ctx.admin.token)
  const task = (await client.sendMessage(request("go"))) as Task
  await expect(client.cancelTask({ tenant: "", id: task.id, metadata: undefined })).rejects.toThrow("already ended")
  await expect(client.sendMessage(request("more", { taskId: task.id }))).rejects.toThrow("takes no further messages")
  const push = { tenant: "", id: "", taskId: "", url: "https://10.0.0.1/hook", token: "", authentication: undefined }
  await expect(
    client.sendMessage({
      ...request("more"),
      configuration: { acceptedOutputModes: [], taskPushNotificationConfig: push, returnImmediately: false },
    }),
  ).rejects.toThrow("public address")
  await expect(async () => {
    for await (const _ of client.resubscribeTask({ tenant: "", id: task.id })) void _
  }).toThrow()
})

test("an agent API key reaches only its own agent and its own tasks, with no follow-up", async () => {
  const ctx = await setup([{ text: "From the key" }, { text: "From a person" }])
  const key = await ctx.admin.client.agentKey.create(ctx.runner.id, { name: "A2A" })
  const client = await connect(ctx, key.key)
  const task = (await client.sendMessage(request("go"))) as Task
  expect(answerOf(task)).toBe("From the key")
  expect(task.contextId).toBe(task.id)
  await expect(client.sendMessage(request("more", { contextId: task.contextId }))).rejects.toThrow("new contexts")
  expect((await client.getTask({ tenant: "", id: task.id })).id).toBe(task.id)

  const person = await connect(ctx, ctx.admin.token)
  const mine = (await person.sendMessage(request("go"))) as Task
  await expect(client.getTask({ tenant: "", id: mine.id })).rejects.toThrow("was not found")

  const other = await fetch(cardUrl(ctx, ctx.writer.id), { headers: { authorization: `Bearer ${key.key}` } })
  expect(other.status).toBe(404)
})

test("only protocol version 1.0 is served", async () => {
  const ctx = await setup()
  const response = await rpc(ctx, ctx.admin.token, "GetTask", { id: "run_x" }, { "a2a-version": "0.3" })
  const body = (await response.json()) as { id: number; error: { message: string } }
  expect(body.id).toBe(1)
  expect(body.error.message).toContain("0.3")
})

test("cookies, anonymous callers and foreign origins are refused", async () => {
  const ctx = await setup()
  expect((await fetch(cardUrl(ctx, ctx.runner.id))).status).toBe(401)
  const jar = cookieJar(ctx.url)
  const login = await jar.request("/api/auth/login", {
    body: { email: ctx.admin.account.email, password: ctx.admin.password },
    origin: ctx.url,
  })
  expect(login.ok).toBe(true)
  const cookie = await jar.request(`/api/a2a/${ctx.runner.id}`, { body: {}, origin: ctx.url })
  expect(cookie.status).toBe(403)
  const foreign = await rpc(ctx, ctx.admin.token, "GetTask", { id: "run_x" }, { origin: "https://evil.example" })
  expect(foreign.status).toBe(403)
})

test("the endpoint is off until an admin turns it on", async () => {
  const ctx = await setup()
  await ctx.enable(false)
  const response = await fetch(cardUrl(ctx, ctx.runner.id), {
    headers: { authorization: `Bearer ${ctx.admin.token}` },
  })
  expect(response.status).toBe(403)
})

test("cancelling a working task stops its run", async () => {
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
  const client = await connect(ctx, ctx.admin.token)
  const started = (await client.sendMessage(request("go", { returnImmediately: true }))) as Task
  await waiting.promise
  expect(started.status?.state).toBe(TaskState.TASK_STATE_WORKING)
  await expect(client.sendMessage(request("more", { contextId: started.contextId }))).rejects.toThrow("still working")
  const cancelled = await client.cancelTask({ tenant: "", id: started.id, metadata: undefined })
  expect(cancelled.status?.state).toBe(TaskState.TASK_STATE_CANCELED)
})

/** A model that answers only when its request is aborted. */
function held() {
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
  return { model, waiting: waiting.promise }
}

test("a cancel sent to a server that does not hold the run stops it", async () => {
  const { model, waiting } = held()
  const ctx = await setup([], { model })
  const client = await connect(ctx, ctx.admin.token, ctx.writer.id)
  const started = (await client.sendMessage(request("go", { returnImmediately: true }))) as Task
  await waiting
  const elsewhere = await connect({ ...ctx, url: await ctx.replica() }, ctx.admin.token, ctx.writer.id)
  const cancelled = await elsewhere.cancelTask({ tenant: "", id: started.id, metadata: undefined })
  expect(cancelled.status?.state).toBe(TaskState.TASK_STATE_CANCELED)
})

test("a cancel the holding server never acts on answers with the task still working", async () => {
  const { model, waiting } = held()
  // The holder neither hears nor looks for cancel requests, as one that hangs.
  const deaf = (store: Store.Store): Store.Store => ({
    ...store,
    watch: async () => async () => {},
    cancelRequested: async () => [],
  })
  const ctx = await setup([], { model, runs: deaf })
  const client = await connect(ctx, ctx.admin.token, ctx.writer.id)
  const started = (await client.sendMessage(request("go", { returnImmediately: true }))) as Task
  await waiting
  const elsewhere = await connect(
    { ...ctx, url: await ctx.replica({ cancelWaitMs: 100 }) },
    ctx.admin.token,
    ctx.writer.id,
  )
  const answer = await elsewhere.cancelTask({ tenant: "", id: started.id, metadata: undefined })
  expect(answer.status?.state).toBe(TaskState.TASK_STATE_WORKING)
  ctx.app.engine.cancel(started.id)
})

test("a file the run wrote is an artifact the same agent key can download", async () => {
  const ctx = await setup([
    { calls: [{ name: "write_file", arguments: { filename: "report.md", content: "# hi" } }] },
    { text: "Wrote it" },
  ])
  const current = await ctx.admin.client.settings.get()
  await ctx.admin.client.settings.update({
    ...current,
    permission: { write_file: "allow" },
    governance: { mode: "observe" },
  })
  await ctx.admin.client.agent.publish(ctx.runner.id)
  const key = await ctx.admin.client.agentKey.create(ctx.runner.id, { name: "A2A" })
  const client = await connect(ctx, key.key)
  const task = (await client.sendMessage(request("write a report"))) as Task
  const part = task.artifacts.find((artifact) => artifact.name === "report.md")?.parts[0]?.content
  if (part?.$case !== "url") throw new Error("The task has no file artifact")
  const file = await fetch(part.value, { headers: { authorization: `Bearer ${key.key}` } })
  expect(file.status).toBe(200)
  expect(await file.text()).toBe("# hi")
})

test("an agent key with an integration binding cannot start A2A tasks", async () => {
  const ctx = await setup([{ text: "never" }])
  const key = await ctx.admin.client.agentKey.create(ctx.runner.id, { name: "Bound" })
  await ctx.app.agents.publish(ctx.runner.id, {})
  await ctx.admin.client.integration.create(ctx.runner.id, {
    name: "orchestrator",
    caller: { kind: "agent_key", keyID: key.info.id },
    version: 1,
  })
  const client = await connect(ctx, key.key)
  await expect(client.sendMessage(request("go"))).rejects.toThrow()
  expect(ctx.requests).toHaveLength(0)
})

test("a run taken over after a restart refuses an approval at once, since its A2A caller cannot be asked", async () => {
  const write = { calls: [{ name: "write_file", arguments: { filename: "r.md", content: "# hi" } }] }
  const before = ScriptedModel.create([write])
  const stuck = Promise.withResolvers<void>()
  let calls = 0
  let dead = false
  const ctx = await setup([write, { text: "Not written." }], {
    // The first process takes one step, so there is a checkpoint, and then hangs.
    model: {
      id: "scripted",
      generate: (next) => (calls++ ? (stuck.resolve(), new Promise<never>(() => {})) : before.model.generate(next)),
    },
    // It also stops renewing its lease and, once dead, hears nothing more about the run.
    runs: (store) => ({
      ...store,
      heartbeat: (owner) => store.heartbeat(owner, 0),
      watch: (listener) => store.watch((signal) => void (dead || listener(signal))),
      events: (runID, after) => (dead ? Promise.resolve([]) : store.events(runID, after)),
    }),
  })
  await ctx.replica()
  const key = await ctx.admin.client.agentKey.create(ctx.runner.id, { name: "A2A" })
  const client = await connect(ctx, key.key)
  const started = (await client.sendMessage(request("write", { returnImmediately: true }))) as Task
  await stuck.promise
  expect(await ctx.app.engine.store.get(started.id)).toMatchObject({
    origin: { kind: "a2a", canAnswer: true, asksWait: false },
  })
  dead = true

  const engine = ctx.replicas[0]!.engine
  expect(await engine.recover({ resume: true })).toMatchObject({ resumed: [started.id] })
  const ended = Promise.withResolvers<void>()
  await engine.subscribe(started.id, 0, (event) => event.type === "run.finished" && ended.resolve())
  await ended.promise

  const replies = (await engine.store.events(started.id)).filter((event) => event.type === "permission.replied")
  expect(replies.at(-1)).toMatchObject({ reply: "reject", timedOut: false, unattended: true })
})
