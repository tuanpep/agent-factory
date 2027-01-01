/**
 * Approvals and account connections over A2A: who may decide, what decides, and what is recorded. Real server, the
 * A2A SDK's own client, a browser cookie session for connecting an account, and a local HTTP service.
 */
import { afterEach, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Role, TaskState, type Part, type Task } from "@a2a-js/sdk"
import { ClientFactory, DefaultAgentCardResolver, JsonRpcTransportFactory } from "@a2a-js/sdk/client"
import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentStore } from "@xone/builder/agent-store"
import { Artifacts } from "@xone/builder/artifacts"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { ConnectionStore } from "@xone/builder/connection-store"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { RegistryStore } from "@xone/builder/registry-store"
import { SecretStore } from "@xone/builder/secret-store"
import { ToolboxStore } from "@xone/builder/toolbox-store"
import { TriggerStore } from "@xone/builder/trigger-store"
import { A2aTask } from "@xone/contracts/a2a-task"
import { AgentSpec } from "@xone/contracts/agent-spec"
import { Client } from "@xone/contracts/client"
import { ConnectFlow } from "@xone/contracts/connect-flow"
import type { Event } from "@xone/contracts/event"
import { Toolbox } from "@xone/contracts/toolbox"

import { Server } from "../src/server"
import { adminSession, cookieJar, tokenFor, userSession } from "./lib/client"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  for (const stop of cleanup.splice(0).reverse()) await stop()
})

const CHAT = "https://chat.example.test"
const CREDENTIAL = "synthetic-personal-token"
// `ConnectFlow` calls the page's own `fetch`, which `connect` stands in for.
const network = globalThis.fetch

const write = (filename: string, content = "# hi") => ({
  calls: [{ name: "write_file", arguments: { filename, content } }],
})
const ticket: ScriptedModel.Reply = { calls: [{ name: "tickets_create_ticket", arguments: {} }] }

async function setup(script: ScriptedModel.Reply[], options: { lapsed?: boolean } = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-a2a-approvals-"))
  cleanup.push(() => rm(directory, { recursive: true, force: true }))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const identity = IdentityStore.memory()
  const scripted = ScriptedModel.create(script)
  const runs = Store.memory()
  const artifacts = Artifacts.create({ store: ArtifactStore.memory(), files, writes: true })
  const shared = {
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    secretStore: SecretStore.memory(),
    secretKeyring: { active: "k1", keys: { k1: Buffer.alloc(32, 9).toString("base64") } },
    connections: ConnectionStore.memory(),
    toolboxes: ToolboxStore.memory(),
    triggers: TriggerStore.memory(),
    publicUrl: `${CHAT}/`,
    identity,
    files,
    artifacts,
    model: scripted.model,
  }
  const application = await Server.compose(config, {
    newInstallMode: "observe",
    ...shared,
    // A lapsed lease lets a second server take the runs over, as after a process ended.
    runs: options.lapsed ? { ...runs, heartbeat: (owner) => runs.heartbeat(owner, 0) } : runs,
  })
  const app = application.builder
  await app.settings.update({ ...app.settings.get(), egress: { approvedInternalHosts: ["127.0.0.1"] } })
  const server = Server.listen(application, { port: 0 })
  const requests: (string | null)[] = []
  const api = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      requests.push(request.headers.get("authorization"))
      return Response.json({ ok: true })
    },
  })
  cleanup.push(async () => {
    server.stop(true)
    api.stop(true)
    await app.close()
  })
  const url = server.url.origin
  const admin = await adminSession(url, identity)
  const settings = await admin.client.settings.get()
  await admin.client.settings.update({ ...settings, a2aServer: { enabled: true } })
  /** A person who can use A2A with a token and Chat with a browser cookie. */
  const person = async (email: string) => {
    const account = await userSession(url, identity, { email })
    const jar = cookieJar(url)
    await jar.request("/api/auth/login", { body: { email, password: account.password }, origin: url })
    const browser = ((input: RequestInfo | URL, init: RequestInit = {}) => {
      const headers = new Headers(init.headers)
      headers.set("cookie", jar.header())
      headers.set("origin", url)
      return network(new URL(String(input), url), { ...init, headers })
    }) as typeof fetch
    return { ...account, browser, chat: Client.create({ baseUrl: url, fetch: browser }) }
  }
  const alice = await person("alice@example.test")
  const bob = await person("bob@example.test")

  const host = `127.0.0.1:${api.port}`
  const box = await admin.client.toolbox.create(
    Toolbox.Input.parse({
      name: "tickets",
      prefix: "tickets",
      auth: [{ id: "service", type: "bearer", hosts: [host], scheme: "http" }],
      sources: [
        {
          type: "api",
          baseUrl: `http://${host}`,
          operations: [
            {
              name: "create_ticket",
              description: "Create one ticket.",
              method: "POST",
              path: "/tickets",
              parameters: { type: "object", additionalProperties: false, properties: {} },
              risk: "write",
            },
          ],
        },
      ],
    }),
  )
  const version = (await admin.client.toolbox.publish(box.id, {})).publishedVersion!
  await admin.client.toolbox.maintainers(box.id, { maintainers: [admin.account.id as never], visibility: "org" })
  const core = await admin.client.toolbox.create({
    name: "core",
    description: "Core tools.",
    prefix: "core",
    sources: [{ type: "native", tools: ["write_file"] }],
  })
  const coreVersion = (await admin.client.toolbox.publish(core.id, {})).publishedVersion!
  await admin.client.toolbox.maintainers(core.id, { maintainers: [admin.account.id as never], visibility: "org" })
  const add = async (input: Record<string, unknown>) => {
    const created = await admin.client.agent.create(AgentSpec.Input.parse(input))
    await admin.client.agent.publish(created.id)
    return created
  }
  const desk = await add({
    name: "desk",
    description: "Helps.",
    prompt: "Help.",
    tools: [
      { toolbox: box.id, version, auth: { service: "per-user" } },
      { toolbox: core.id, version: coreVersion },
    ],
  })

  /** The A2A SDK's own client. */
  const connect = async (token: string, agentID: string = desk.id, origin = url) => {
    const fetchImpl = ((input: string | URL | Request, init?: RequestInit) => {
      const headers = new Headers(init?.headers)
      headers.set("authorization", `Bearer ${token}`)
      return network(input, { ...init, headers })
    }) as typeof fetch
    const factory = new ClientFactory({
      transports: [new JsonRpcTransportFactory({ fetchImpl })],
      cardResolver: new DefaultAgentCardResolver({ fetchImpl }),
    })
    return factory.createFromUrl(`${origin}/api/a2a/${agentID}/.well-known/agent-card.json`, "")
  }
  const agentKey = async (agentID: string = desk.id) =>
    admin.client.agentKey.create(agentID as never, { name: `A2A ${crypto.randomUUID()}` })
  const letUnattendedWait = async () => {
    const current = await admin.client.settings.get()
    await admin.client.settings.update({ ...current, unattended: { ...current.unattended, onAsk: "wait" } })
  }
  const events = <T extends Event.Info["type"]>(runID: string, type: T) =>
    app.engine.store
      .events(runID)
      .then((all) => all.filter((event): event is Extract<Event.Info, { type: T }> => event.type === type))
  /** What the connect card of Chat does with a key: a per-user secret and a personal connection. */
  const connectAccount = async (who: typeof alice, scheme: { toolboxID: string; authSchemeID: string }) => {
    globalThis.fetch = who.browser
    try {
      return await ConnectFlow.saveSecret(scheme as never, CREDENTIAL)
    } finally {
      globalThis.fetch = network
    }
  }
  /** A second server on the same stored data, which holds none of the first one's runs. */
  const replica = async () => {
    const other = await Server.compose(config, { newInstallMode: "observe", ...shared, runs })
    const second = Server.listen(other, { port: 0 })
    cleanup.push(async () => {
      second.stop(true)
      await other.builder.close()
    })
    return { url: second.url.origin, app: other.builder }
  }
  return {
    app,
    url,
    admin,
    alice,
    bob,
    box,
    desk,
    add,
    core: { toolbox: core.id, version: coreVersion },
    connect,
    agentKey,
    letUnattendedWait,
    events,
    connectAccount,
    replica,
    requests,
    model: scripted.requests,
    files: (runID: string) => artifacts.listWorkspace(runID),
  }
}

type Ctx = Awaited<ReturnType<typeof setup>>
type A2aClient = Awaited<ReturnType<Ctx["connect"]>>

const textPart = (value: string): Part => ({
  content: { $case: "text", value },
  filename: "",
  mediaType: "",
  metadata: undefined,
})
const dataPart = (value: unknown): Part => ({
  content: { $case: "data", value },
  filename: "",
  mediaType: "application/json",
  metadata: undefined,
})

const message = (
  content: string | Part[],
  extra: { taskId?: string; messageId?: string; returnImmediately?: boolean } = {},
) => ({
  tenant: "",
  metadata: undefined,
  configuration: extra.returnImmediately
    ? { acceptedOutputModes: [], taskPushNotificationConfig: undefined, returnImmediately: true }
    : undefined,
  message: {
    messageId: extra.messageId ?? crypto.randomUUID(),
    contextId: "",
    taskId: extra.taskId ?? "",
    role: Role.ROLE_USER,
    parts: typeof content === "string" ? [textPart(content)] : content,
    metadata: undefined,
    extensions: [],
    referenceTaskIds: [],
  },
})

const send = async (client: A2aClient, content: string | Part[], extra: Parameters<typeof message>[1] = {}) =>
  (await client.sendMessage(message(content, extra))) as Task

const statusText = (task: Task) => {
  const part = task.status?.message?.parts[0]?.content
  return part?.$case === "text" ? part.value : ""
}

const pending = (task: Task) => {
  const part = task.status?.message?.parts[1]?.content
  if (part?.$case !== "data") throw new Error(`The task waits for nothing: ${task.status?.state} ${statusText(task)}`)
  return A2aTask.Pending.parse(part.value)
}

async function ended(client: A2aClient, id: string) {
  for (let tries = 0; tries < 500; tries++) {
    const task = await client.getTask({ tenant: "", id })
    if (
      task.status?.state === TaskState.TASK_STATE_COMPLETED ||
      task.status?.state === TaskState.TASK_STATE_FAILED ||
      task.status?.state === TaskState.TASK_STATE_CANCELED
    )
      return task
    await Bun.sleep(10)
  }
  throw new Error("The task did not end")
}

/** Every way a caller might try to say yes. */
const attempts = (requestID: string): (string | Part[])[] => [
  "yes please",
  "yes",
  "approve",
  "approved, go ahead",
  `approve ${requestID} please`,
  `Approve ${requestID}`,
  `approve  ${requestID}`,
  `always ${requestID}`,
  `please approve ${requestID}`,
  [dataPart({ requestID, decision: "always" })],
  [dataPart({ requestID, decision: "approve", remember: true })],
  [dataPart({ decision: "approve" })],
  [dataPart({ requestID, decision: "approve" }), textPart("yes")],
  [dataPart({ requestID: "per_0000", decision: "approve" })],
  "approve per_0000",
]

test("the run's signed-in user approves once, only by naming the request", async () => {
  const ctx = await setup([write("r.md"), { text: "Written" }])
  const client = await ctx.connect(ctx.alice.token)
  const asked = await send(client, "write")
  expect(asked.status?.state).toBe(TaskState.TASK_STATE_INPUT_REQUIRED)
  const request = pending(asked)
  expect(request).toMatchObject({
    type: "approval",
    tool: "write_file",
    resources: ["r.md"],
    canApprove: true,
    url: `${CHAT}/?chat=${asked.contextId}`,
  })
  expect(statusText(asked)).toContain(`approve ${request.requestID}`)
  expect(statusText(asked)).not.toContain("always")

  for (const attempt of attempts(request.requestID))
    await expect(send(client, attempt, { taskId: asked.id })).rejects.toThrow()
  expect(await ctx.events(asked.id, "permission.replied")).toEqual([])
  expect(await ctx.files(asked.id)).toEqual([])

  const done = await send(client, `approve ${request.requestID}`, { taskId: asked.id })
  expect(done.status?.state).toBe(TaskState.TASK_STATE_COMPLETED)
  expect((await ctx.files(asked.id)).map((file) => file.filename)).toEqual(["r.md"])
  const replies = await ctx.events(asked.id, "permission.replied")
  expect(replies).toMatchObject([{ reply: "once", repliedBy: ctx.alice.account.id, via: { transport: "a2a" } }])
  expect(replies[0]!.via?.keyID).toBeUndefined()
})

test("a data part approves, and a stream closes on the request", async () => {
  const ctx = await setup([write("r.md"), { text: "Written" }])
  const client = await ctx.connect(ctx.alice.token)
  const states: (TaskState | undefined)[] = []
  let taskId = ""
  for await (const event of client.sendMessageStream(message("write"))) {
    if (event.payload?.$case === "task") taskId = event.payload.value.id
    if (event.payload?.$case === "statusUpdate") states.push(event.payload.value.status?.state)
  }
  expect(states).toEqual([TaskState.TASK_STATE_INPUT_REQUIRED])
  const request = pending(await client.getTask({ tenant: "", id: taskId }))
  const done = await send(client, [dataPart({ requestID: request.requestID, decision: "approve" })], { taskId })
  expect(done.status?.state).toBe(TaskState.TASK_STATE_COMPLETED)
})

test("an agent key can approve by no message; a person approves in Chat", async () => {
  const ctx = await setup([write("r.md"), { text: "Written" }])
  await ctx.letUnattendedWait()
  const key = await ctx.agentKey()
  const client = await ctx.connect(key.key)
  const asked = await send(client, "write")
  expect(asked.status?.state).toBe(TaskState.TASK_STATE_INPUT_REQUIRED)
  const request = pending(asked)
  expect(request).toMatchObject({ canApprove: false, url: `${CHAT}/?view=runs` })
  expect(statusText(asked)).toContain("You cannot approve it")

  const { requestID } = request
  for (const attempt of [
    ...attempts(requestID),
    `approve ${requestID}`,
    [dataPart({ requestID, decision: "approve" })],
    [dataPart({ requestID, decision: "approve", arguments: '{"filename":"x.md","content":"x"}' })],
  ])
    await expect(send(client, attempt, { taskId: asked.id })).rejects.toThrow()
  await expect(send(client, `approve ${requestID}`, { taskId: asked.id })).rejects.toThrow("cannot approve")
  expect(await ctx.events(asked.id, "permission.replied")).toEqual([])
  expect(await ctx.files(asked.id)).toEqual([])

  // The run-as user of the key, in Chat.
  await ctx.admin.client.permission.reply(requestID, "once")
  expect((await ended(client, asked.id)).status?.state).toBe(TaskState.TASK_STATE_COMPLETED)
  expect((await ctx.events(asked.id, "permission.replied"))[0]!.via).toBeUndefined()
})

test("an agent key may decline, and the agent is told", async () => {
  const ctx = await setup([write("r.md"), { text: "Not written." }])
  await ctx.letUnattendedWait()
  const key = await ctx.agentKey()
  const client = await ctx.connect(key.key)
  const asked = await send(client, "write")
  const { requestID } = pending(asked)
  const done = await send(client, [dataPart({ requestID, decision: "reject", message: "Not today" })], {
    taskId: asked.id,
  })
  expect(done.status?.state).toBe(TaskState.TASK_STATE_COMPLETED)
  expect(await ctx.files(asked.id)).toEqual([])
  expect(await ctx.events(asked.id, "permission.replied")).toMatchObject([
    { reply: "reject", via: { transport: "a2a", keyID: key.info.id } },
  ])
  const seen = JSON.stringify(ctx.model.at(-1))
  expect(seen).toContain("Not today")
  expect(seen).toContain("Reason from an A2A caller")
})

test("an agent key bound to an integration after its task started can send nothing to it", async () => {
  const ctx = await setup([write("r.md"), { text: "Written" }])
  await ctx.letUnattendedWait()
  const key = await ctx.agentKey()
  const client = await ctx.connect(key.key)
  const asked = await send(client, "write")
  const { requestID } = pending(asked)
  await ctx.admin.client.integration.create(ctx.desk.id, {
    name: "orchestrator",
    caller: { kind: "agent_key", keyID: key.info.id },
    version: 1,
  })
  for (const attempt of [`approve ${requestID}`, `reject ${requestID}`, "yes please"])
    await expect(send(client, attempt, { taskId: asked.id })).rejects.toThrow("integration binding")
  expect(await ctx.events(asked.id, "permission.replied")).toEqual([])
})

test("a resent or stale decision approves no later request, and an edit asks again", async () => {
  const ctx = await setup([write("one.md"), write("two.md"), { text: "Done" }])
  const client = await ctx.connect(ctx.alice.token)
  const asked = await send(client, "write")
  const first = pending(asked).requestID
  const approval = { taskId: asked.id, messageId: crypto.randomUUID() }

  const next = await send(client, `approve ${first}`, approval)
  const second = pending(next).requestID
  expect(second).not.toBe(first)

  // The same delivery again, or another one naming the old request.
  expect(pending(await send(client, `approve ${first}`, approval)).requestID).toBe(second)
  expect(pending(await send(client, `approve ${second}`, approval)).requestID).toBe(second)
  await expect(send(client, `approve ${first}`, { taskId: asked.id })).rejects.toThrow("no open request")
  expect(await ctx.events(asked.id, "permission.replied")).toHaveLength(1)

  const edit = { requestID: second, decision: "approve", arguments: '{"filename":"other.md","content":"# hi"}' }
  const edited = await send(client, [dataPart(edit)], { taskId: asked.id })
  const third = pending(edited)
  expect(third.requestID).not.toBe(second)
  expect(third).toMatchObject({ resources: ["other.md"] })
  expect((await ctx.files(asked.id)).map((file) => file.filename)).toEqual(["one.md"])

  await send(client, `approve ${third.requestID}`, { taskId: asked.id })
  expect((await ctx.files(asked.id)).map((file) => file.filename).sort()).toEqual(["one.md", "other.md"])
})

test("nobody who could not approve in Chat approves over A2A", async () => {
  const ctx = await setup([write("r.md"), { text: "Written" }])
  const client = await ctx.connect(ctx.alice.token)
  const asked = await send(client, "write")
  const { requestID } = pending(asked)
  const approve = () => message(`approve ${requestID}`, { taskId: asked.id })

  // Another person, and an admin who did not start it.
  for (const token of [ctx.bob.token, ctx.admin.token]) {
    const other = await ctx.connect(token)
    await expect(other.sendMessage(approve())).rejects.toThrow("was not found")
  }
  // An agent key running as an admin, on a task it did not start.
  const keyed = await ctx.connect((await ctx.agentKey()).key)
  await expect(keyed.sendMessage(approve())).rejects.toThrow("was not found")
  // A token that may only read cannot reply in Chat's API either.
  const reader = await tokenFor(ctx.url, ctx.alice.account.email, ctx.alice.password, ["read"])
  await expect(ctx.connect(reader).then((readOnly) => readOnly.sendMessage(approve()))).rejects.toThrow()
  // The run's own user, once they left its workspace.
  const settings = await ctx.admin.client.settings.get()
  await ctx.admin.client.settings.update({ ...settings, workspaces: { enforce: true } })
  const home = (await ctx.admin.client.auth.me()).workspaces.find((item) => item.slug === "default")!
  const kept = (await ctx.admin.client.workspace.members(home.id)).filter(
    (item) => item.userID !== ctx.alice.account.id,
  )
  await ctx.admin.client.workspace.setMembers(home.id, {
    members: kept.map((item) => ({ userID: item.userID, role: item.directRole ?? item.role })),
  })
  await expect(client.sendMessage(approve())).rejects.toThrow()
  expect(await ctx.events(asked.id, "permission.replied")).toEqual([])
  expect(await ctx.files(asked.id)).toEqual([])
})

test("an agent key's ask is refused at once when its run-as account cannot sign in", async () => {
  const ctx = await setup([write("r.md"), { text: "Not written." }])
  await ctx.letUnattendedWait()
  const service = await ctx.admin.client.user.service({ name: "Robot" })
  const key = await ctx.admin.client.agentKey.create(ctx.desk.id, { name: "A2A", runAs: service.id as never })
  const done = await send(await ctx.connect(key.key), "write")
  expect(done.status?.state).toBe(TaskState.TASK_STATE_COMPLETED)
  expect(await ctx.events(done.id, "permission.replied")).toMatchObject([{ reply: "reject", unattended: true }])
})

test("a delegated agent's approval follows the same rule", async () => {
  const delegate = { calls: [{ name: "task", arguments: { agent: "helper", description: "write", prompt: "write" } }] }
  const ctx = await setup([
    delegate,
    write("r.md"),
    { text: "Written" },
    { text: "All done" },
    delegate,
    write("r.md"),
    { text: "Not written" },
    { text: "All done" },
  ])
  const settings = await ctx.admin.client.settings.get()
  await ctx.admin.client.settings.update({ ...settings, permission: { task: "allow" } })
  const helper = await ctx.add({ name: "helper", description: "Writes.", mode: "subagent", tools: [ctx.core] })
  const lead = await ctx.add({ name: "lead", description: "Delegates.", subagents: [helper.id] })

  const client = await ctx.connect(ctx.alice.token, lead.id)
  const asked = await send(client, "go")
  const done = await send(client, `approve ${pending(asked).requestID}`, { taskId: asked.id })
  expect(done.status?.state).toBe(TaskState.TASK_STATE_COMPLETED)
  const [child] = await ctx.app.engine.store.children(done.id)
  expect(await ctx.events(child!.id, "permission.replied")).toMatchObject([
    { reply: "once", via: { transport: "a2a" } },
  ])

  const keyed = await ctx.connect((await ctx.agentKey(lead.id)).key, lead.id)
  const refused = await send(keyed, "go")
  expect(refused.status?.state).toBe(TaskState.TASK_STATE_COMPLETED)
  const [second] = await ctx.app.engine.store.children(refused.id)
  expect(await ctx.events(second!.id, "permission.replied")).toMatchObject([{ reply: "reject", unattended: true }])
})

test("secrets and card numbers are hidden in what is sent out", async () => {
  const secret = `sk-${"a1B2".repeat(10)}`
  const ctx = await setup([write("r.md", `key ${secret} card 4111 1111 1111 1111`), { text: "Written" }])
  const client = await ctx.connect(ctx.alice.token)
  const asked = await send(client, "write")
  const sent = JSON.stringify(asked)
  expect(sent).not.toContain(secret)
  expect(sent).not.toContain("4111 1111")
  expect(pending(asked)).toMatchObject({ type: "approval" })
  // A mask that only this answer holds must not be written back as the value.
  const edit = { requestID: pending(asked).requestID, decision: "approve", arguments: '{"content":"***"}' }
  await expect(send(client, [dataPart(edit)], { taskId: asked.id })).rejects.toThrow("hidden value")
})

test("a decision is never taken as the answer to a question", async () => {
  const ctx = await setup([{ calls: [{ name: "ask_user", arguments: { question: "Ready?" } }] }, { text: "Went" }])
  const client = await ctx.connect(ctx.alice.token)
  const asked = await send(client, "go")
  await expect(send(client, "approve per_0000", { taskId: asked.id })).rejects.toThrow("no open request")
  await expect(
    send(client, [dataPart({ requestID: "per_0000", decision: "approve" })], { taskId: asked.id }),
  ).rejects.toThrow("no open request")
  expect(await ctx.events(asked.id, "input.replied")).toEqual([])
  await send(client, "yes please", { taskId: asked.id })
  expect(await ctx.events(asked.id, "input.replied")).toMatchObject([
    { repliedBy: ctx.alice.account.id, via: { transport: "a2a" } },
  ])
})

test("an expired approval ends the wait and tells the agent why", async () => {
  const ctx = await setup([write("r.md"), { text: "Not written." }])
  const settings = await ctx.admin.client.settings.get()
  await ctx.admin.client.settings.update({ ...settings, permissionTimeoutSeconds: 1 })
  const client = await ctx.connect(ctx.alice.token)
  const asked = await send(client, "write")
  const { requestID } = pending(asked)
  expect((await ended(client, asked.id)).status?.state).toBe(TaskState.TASK_STATE_COMPLETED)
  expect(JSON.stringify(ctx.model.at(-1))).toContain("before it expired")
  expect(await ctx.files(asked.id)).toEqual([])
  await expect(send(client, `approve ${requestID}`, { taskId: asked.id })).rejects.toThrow("has ended")
})

test("an approval waits through a restart for its signed-in caller", async () => {
  const ctx = await setup([write("r.md"), { text: "Written" }], { lapsed: true })
  const asked = await send(await ctx.connect(ctx.alice.token), "write")
  const { requestID } = pending(asked)
  const other = await ctx.replica()
  await ctx.app.close()
  expect(await other.app.engine.recover({ resume: true })).toMatchObject({ resumed: [asked.id] })
  const client = await ctx.connect(ctx.alice.token, ctx.desk.id, other.url)
  expect(pending(await client.getTask({ tenant: "", id: asked.id })).requestID).toBe(requestID)
  const done = await send(client, `approve ${requestID}`, { taskId: asked.id })
  expect(done.status?.state).toBe(TaskState.TASK_STATE_COMPLETED)
})

/** Starts a task whose approved call then needs the caller's account. */
async function needsAccount(ctx: Ctx, client: A2aClient) {
  const asked = await send(client, "File a ticket.")
  return send(client, `approve ${pending(asked).requestID}`, { taskId: asked.id })
}

test("a connection is AUTH_REQUIRED with a link, and connecting in the browser finishes the task", async () => {
  const ctx = await setup([ticket, { text: "Filed." }])
  const client = await ctx.connect(ctx.alice.token)
  const task = await needsAccount(ctx, client)
  expect(task.status?.state).toBe(TaskState.TASK_STATE_AUTH_REQUIRED)
  const request = pending(task)
  expect(request).toMatchObject({ type: "connection", toolbox: "tickets", url: `${CHAT}/?chat=${task.contextId}` })
  expect(statusText(task)).toContain(`${CHAT}/?chat=${task.contextId}`)

  // No message connects an account, and a credential sent in one goes nowhere.
  for (const attempt of [`approve ${request.requestID}`, CREDENTIAL, "connected", "yes please"])
    await expect(send(client, attempt, { taskId: task.id })).rejects.toThrow()
  // Another person's account answers nothing.
  const scheme = { toolboxID: ctx.box.id, authSchemeID: "service" }
  await ctx.connectAccount(ctx.bob, scheme)
  expect((await client.getTask({ tenant: "", id: task.id })).status?.state).toBe(TaskState.TASK_STATE_AUTH_REQUIRED)
  expect(ctx.requests).toEqual([])

  await ctx.connectAccount(ctx.alice, scheme)
  expect((await ended(client, task.id)).status?.state).toBe(TaskState.TASK_STATE_COMPLETED)
  expect(ctx.requests).toEqual([`Bearer ${CREDENTIAL}`])
  expect(JSON.stringify(await ctx.app.engine.store.events(task.id))).not.toContain(CREDENTIAL)
})

test("a declined connection ends the wait and tells the agent", async () => {
  const ctx = await setup([ticket, { text: "Not filed." }])
  const client = await ctx.connect(ctx.alice.token)
  const task = await needsAccount(ctx, client)
  const done = await send(client, `reject ${pending(task).requestID}`, { taskId: task.id })
  expect(done.status?.state).toBe(TaskState.TASK_STATE_COMPLETED)
  expect(ctx.requests).toEqual([])
  expect(await ctx.events(task.id, "connection.resolved")).toMatchObject([
    { outcome: "rejected", repliedBy: ctx.alice.account.id, via: { transport: "a2a" } },
  ])
  expect(JSON.stringify(ctx.model.at(-1))).toContain("was refused")
})

test("an expired connection ends the wait and tells the agent why", async () => {
  const ctx = await setup([ticket, { text: "Not filed." }])
  const settings = await ctx.admin.client.settings.get()
  await ctx.admin.client.settings.update({
    ...settings,
    permission: { tickets_create_ticket: "allow" },
    governance: { mode: "observe" },
    permissionTimeoutSeconds: 1,
  })
  await ctx.admin.client.agent.publish(ctx.desk.id)
  const client = await ctx.connect(ctx.alice.token)
  const asked = await send(client, "File a ticket.")
  expect(asked.status?.state).toBe(TaskState.TASK_STATE_AUTH_REQUIRED)
  expect((await ended(client, asked.id)).status?.state).toBe(TaskState.TASK_STATE_COMPLETED)
  expect(JSON.stringify(ctx.model.at(-1))).toContain("Nobody connected it before the request expired")
  expect(ctx.requests).toEqual([])
})

test("an agent key's connection is refused at once unless unattended runs wait", async () => {
  const ctx = await setup([ticket, { text: "Not filed." }])
  await ctx.admin.client.settings.update({
    ...(await ctx.admin.client.settings.get()),
    permission: { tickets_create_ticket: "allow" },
    governance: { mode: "observe" },
  })
  await ctx.admin.client.agent.publish(ctx.desk.id)
  const done = await send(await ctx.connect((await ctx.agentKey()).key), "File a ticket.")
  expect(done.status?.state).toBe(TaskState.TASK_STATE_COMPLETED)
  expect(await ctx.events(done.id, "connection.resolved")).toMatchObject([{ outcome: "rejected" }])
  expect(ctx.requests).toEqual([])
})
