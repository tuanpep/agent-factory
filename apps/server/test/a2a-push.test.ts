/**
 * A2A push notifications end to end: real servers, the A2A SDK's own client and a local receiver. The receiver has no
 * certificate, so the sender reaches it over plain HTTP; every other check of the address still runs.
 */
import { afterEach, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Role, TaskState, type Task, type TaskPushNotificationConfig } from "@a2a-js/sdk"
import { ClientFactory, DefaultAgentCardResolver, JsonRpcTransportFactory } from "@a2a-js/sdk/client"
import { Config } from "@xone/agent/config"
import { Model } from "@xone/agent/model"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentStore } from "@xone/builder/agent-store"
import { Artifacts } from "@xone/builder/artifacts"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { ConnectionStore } from "@xone/builder/connection-store"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import type { Push } from "@xone/builder/push"
import { PushStore } from "@xone/builder/push-store"
import { RegistryStore } from "@xone/builder/registry-store"
import { SecretStore } from "@xone/builder/secret-store"
import { ToolboxStore } from "@xone/builder/toolbox-store"
import { TriggerStore } from "@xone/builder/trigger-store"
import { AgentSpec } from "@xone/contracts/agent-spec"
import { Toolbox } from "@xone/contracts/toolbox"
import { HttpRequest } from "@xone/tools/http-request"

import { Server } from "../src/server"
import { adminSession, userSession } from "./lib/client"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  for (const stop of cleanup.splice(0).reverse()) await stop()
})

const write = (filename: string, content = "# hi") => ({
  calls: [{ name: "write_file", arguments: { filename, content } }],
})

/** A receiver that records what it is sent and answers with `answer.status`. */
function receiver() {
  const received: { path: string; headers: Record<string, string>; body: Push.StreamResponse }[] = []
  const answer = { status: 200 }
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: async (request) => {
      received.push({
        path: new URL(request.url).pathname,
        headers: Object.fromEntries(request.headers),
        body: (await request.json()) as Push.StreamResponse,
      })
      return new Response("", { status: answer.status })
    },
  })
  cleanup.push(() => void server.stop(true))
  const at = (hook = "/hook") => received.filter((entry) => entry.path === hook)
  return {
    answer,
    received,
    at,
    states: (hook?: string) => at(hook).map((entry) => entry.body.statusUpdate.status.state),
    url: (hook = "/hook") => `https://127.0.0.1:${server.port}${hook}`,
  }
}

async function setup(script: ScriptedModel.Reply[], options: { guarded?: boolean } = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-a2a-push-"))
  cleanup.push(() => rm(directory, { recursive: true, force: true }))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const identity = IdentityStore.memory()
  const scripted = ScriptedModel.create(script)
  const clock = { ahead: 0 }
  const transport = (input: HttpRequest.RequestInput) => {
    const plain = new URL(input.url)
    plain.protocol = "http:"
    return HttpRequest.send({ ...input, url: plain })
  }
  const shared = {
    newInstallMode: "observe" as const,
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    secretStore: SecretStore.memory(),
    secretKeyring: { active: "k1", keys: { k1: Buffer.alloc(32, 9).toString("base64") } },
    connections: ConnectionStore.memory(),
    toolboxes: ToolboxStore.memory(),
    triggers: TriggerStore.memory(),
    runs: Store.memory(),
    pushStore: PushStore.memory(),
    identity,
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
    model: scripted.model,
    // `guarded` leaves the sender as a deployment has it.
    ...(options.guarded
      ? {}
      : {
          pushSend: {
            transport,
            policy: () => ({ approvedInternalHosts: ["127.0.0.1"] }),
            now: () => Date.now() + clock.ahead,
          },
        }),
  }
  /** A server process on the shared stored data. */
  const start = async () => {
    const application = await Server.compose(config, shared)
    const server = Server.listen(application, { port: 0 })
    const stop = async () => {
      server.stop(true)
      await application.builder.close()
    }
    cleanup.push(stop)
    return { application, app: application.builder, url: server.url.origin, stop }
  }
  const first = await start()
  const { app, url } = first
  await app.settings.update({ ...app.settings.get(), egress: { approvedInternalHosts: ["127.0.0.1"] } })
  const admin = await adminSession(url, identity)
  const settings = await admin.client.settings.get()
  await admin.client.settings.update({ ...settings, a2aServer: { enabled: true } })
  const alice = await userSession(url, identity, { email: "alice@example.test" })
  const bob = await userSession(url, identity, { email: "bob@example.test" })

  const api = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => Response.json({ ok: true }) })
  cleanup.push(() => void api.stop(true))
  const host = `127.0.0.1:${api.port}`
  const tickets = await admin.client.toolbox.create(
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
  const core = await admin.client.toolbox.create({
    name: "core",
    description: "Core tools.",
    prefix: "core",
    sources: [{ type: "native", tools: ["write_file"] }],
  })
  const published = async (id: string) => {
    const version = (await admin.client.toolbox.publish(id as never, {})).publishedVersion!
    await admin.client.toolbox.maintainers(id as never, {
      maintainers: [admin.account.id as never],
      visibility: "org",
    })
    return version
  }
  const desk = await admin.client.agent.create(
    AgentSpec.Input.parse({
      name: "desk",
      description: "Helps.",
      prompt: "Help.",
      tools: [
        { toolbox: tickets.id, version: await published(tickets.id), auth: { service: "per-user" } },
        { toolbox: core.id, version: await published(core.id) },
      ],
    }),
  )
  await admin.client.agent.publish(desk.id)

  /** The A2A SDK's own client. */
  const connect = async (token: string, origin = url) => {
    const fetchImpl = ((input: string | URL | Request, init?: RequestInit) => {
      const headers = new Headers(init?.headers)
      headers.set("authorization", `Bearer ${token}`)
      return fetch(input, { ...init, headers })
    }) as typeof fetch
    const factory = new ClientFactory({
      transports: [new JsonRpcTransportFactory({ fetchImpl })],
      cardResolver: new DefaultAgentCardResolver({ fetchImpl }),
    })
    return factory.createFromUrl(`${origin}/api/a2a/${desk.id}/.well-known/agent-card.json`, "")
  }

  /** What the server's own loop does, over and over, until the condition holds. */
  const drive = async (until: () => boolean, servers = [first]) => {
    for (let tries = 0; tries < 400; tries++) {
      await Promise.all(
        servers.map(async ({ application }) => {
          await application.a2aPush.check()
          await application.push.tick()
        }),
      )
      if (until()) return
      await Bun.sleep(10)
    }
    throw new Error("The notification did not arrive")
  }
  /** A few more rounds, for what must not happen. */
  const settle = async (servers = [first]) => {
    let rounds = 0
    await drive(() => ++rounds > 5, servers)
  }
  const runs = () => app.engine.store.listByUser(alice.account.id)
  const ended = async (id: string) => {
    for (let tries = 0; tries < 500; tries++) {
      const run = await app.engine.store.get(id)
      if (run && run.status !== "running") return run
      await Bun.sleep(10)
    }
    throw new Error("The run did not end")
  }
  return { ...first, start, connect, admin, alice, bob, desk, drive, settle, clock, runs, ended, shared, identity }
}

type A2aClient = Awaited<ReturnType<Awaited<ReturnType<typeof setup>>["connect"]>>

const setting = (url: string, extra: Partial<TaskPushNotificationConfig> = {}): TaskPushNotificationConfig => ({
  tenant: "",
  id: "",
  taskId: "",
  url,
  token: "",
  authentication: undefined,
  ...extra,
})

const message = (
  content: string,
  extra: { taskId?: string; push?: TaskPushNotificationConfig; returnImmediately?: boolean } = {},
) => ({
  tenant: "",
  metadata: undefined,
  configuration: {
    acceptedOutputModes: [],
    taskPushNotificationConfig: extra.push,
    returnImmediately: extra.returnImmediately ?? false,
  },
  message: {
    messageId: crypto.randomUUID(),
    contextId: "",
    taskId: extra.taskId ?? "",
    role: Role.ROLE_USER,
    parts: [{ content: { $case: "text" as const, value: content }, filename: "", mediaType: "", metadata: undefined }],
    metadata: undefined,
    extensions: [],
    referenceTaskIds: [],
  },
})

const send = async (client: A2aClient, content: string, extra: Parameters<typeof message>[1] = {}) =>
  (await client.sendMessage(message(content, extra))) as Task

const statusText = (task: Task) => {
  const part = task.status?.message?.parts[0]?.content
  return part?.$case === "text" ? part.value : undefined
}

const ref = (taskId: string, id: string) => ({ tenant: "", taskId, id })
const listed = async (client: A2aClient, taskId: string) =>
  (await client.listTaskPushNotificationConfig({ tenant: "", taskId, pageSize: 0, pageToken: "" })).configs

test("a receiver hears that a task waits and then completed, with the text the task shows", async () => {
  const content = "key sk-abcdefghijklmnopqrstuvwxyz123456 and card 4111 1111 1111 1111"
  const ctx = await setup([write("r.md", content), { text: "Written" }])
  const hook = receiver()
  const client = await ctx.connect(ctx.alice.token)
  expect((await client.getAgentCard()).capabilities?.pushNotifications).toBe(true)

  const push = setting(hook.url(), {
    token: "caller-token",
    authentication: { scheme: "Bearer", credentials: "caller-credentials" },
  })
  const asked = await send(client, "write", { push })
  expect(asked.status?.state).toBe(TaskState.TASK_STATE_INPUT_REQUIRED)
  await ctx.drive(() => hook.received.length === 1)
  const [first] = hook.received
  expect(first!.headers).toMatchObject({
    "content-type": "application/a2a+json",
    authorization: "Bearer caller-credentials",
    "x-a2a-notification-token": "caller-token",
  })
  expect(first!.body.statusUpdate).toMatchObject({
    taskId: asked.id,
    contextId: asked.contextId,
    status: { state: "TASK_STATE_INPUT_REQUIRED", message: { parts: [{ text: statusText(asked) }] } },
  })
  const sent = JSON.stringify(first!.body)
  expect(sent).toContain("approve ")
  expect(sent).not.toContain("sk-abcdefghijklmnop")
  expect(sent).not.toContain("4111 1111")

  const requestID = /send exactly: approve (\S+)/.exec(statusText(asked)!)![1]
  await ctx.settle()
  expect(hook.received).toHaveLength(1)
  await send(client, `approve ${requestID}`, { taskId: asked.id })
  await ctx.drive(() => hook.received.length === 2)
  await ctx.settle()
  expect(hook.states()).toEqual(["TASK_STATE_INPUT_REQUIRED", "TASK_STATE_COMPLETED"])
  // Told of the end, the settings are gone.
  expect(await listed(client, asked.id)).toEqual([])
})

test("a receiver hears that a task failed, was canceled, or waits for an account", async () => {
  const ctx = await setup([
    { error: new Model.Error("provider", "The model is down") },
    write("r.md"),
    { calls: [{ name: "tickets_create_ticket", arguments: {} }] },
  ])
  const hook = receiver()
  const client = await ctx.connect(ctx.alice.token)

  const failed = await send(client, "fail", { push: setting(hook.url("/failed")) })
  expect(failed.status?.state).toBe(TaskState.TASK_STATE_FAILED)
  await ctx.drive(() => hook.at("/failed").length === 1)
  expect(hook.at("/failed")[0]!.body.statusUpdate.status).toMatchObject({
    state: "TASK_STATE_FAILED",
    message: { parts: [{ text: statusText(failed) }] },
  })

  const waiting = await send(client, "write", { push: setting(hook.url("/canceled")) })
  await ctx.drive(() => hook.at("/canceled").length === 1)
  await client.cancelTask({ tenant: "", id: waiting.id, metadata: undefined })
  await ctx.drive(() => hook.at("/canceled").length === 2)
  expect(hook.states("/canceled")).toEqual(["TASK_STATE_INPUT_REQUIRED", "TASK_STATE_CANCELED"])

  const approval = await send(client, "File a ticket.", { push: setting(hook.url("/account")) })
  await ctx.drive(() => hook.at("/account").length === 1)
  const requestID = /send exactly: approve (\S+)/.exec(statusText(approval)!)![1]
  const account = await send(client, `approve ${requestID}`, { taskId: approval.id })
  expect(account.status?.state).toBe(TaskState.TASK_STATE_AUTH_REQUIRED)
  await ctx.drive(() => hook.at("/account").length === 2)
  expect(hook.at("/account")[1]!.body.statusUpdate.status).toMatchObject({
    state: "TASK_STATE_AUTH_REQUIRED",
    message: { parts: [{ text: statusText(account) }] },
  })
})

test("settings are created, read and deleted by the task's caller only, and never give secrets back", async () => {
  const ctx = await setup([write("r.md"), { text: "Written" }])
  const hook = receiver()
  const client = await ctx.connect(ctx.alice.token)
  const asked = await send(client, "write")
  const made = await client.createTaskPushNotificationConfig(
    setting(hook.url(), {
      taskId: asked.id,
      token: "caller-token",
      authentication: { scheme: "Bearer", credentials: "caller-credentials" },
    }),
  )
  expect(made).toMatchObject({ taskId: asked.id, url: hook.url(), token: "", authentication: { credentials: "" } })
  // A task that already waits is told at once, without the server's loop having looked at it first.
  await ctx.application.push.tick()
  expect(hook.states()).toEqual(["TASK_STATE_INPUT_REQUIRED"])
  const read = [await client.getTaskPushNotificationConfig(ref(asked.id, made.id)), ...(await listed(client, asked.id))]
  expect(read).toHaveLength(2)
  expect(JSON.stringify(read)).not.toContain("caller-")

  const keyed = await ctx.admin.client.agentKey.create(ctx.desk.id, { name: "A2A" })
  for (const token of [ctx.bob.token, ctx.admin.token, keyed.key]) {
    const other = await ctx.connect(token)
    for (const attempt of [
      () => other.createTaskPushNotificationConfig(setting(hook.url("/theirs"), { taskId: asked.id })),
      () => other.getTaskPushNotificationConfig(ref(asked.id, made.id)),
      () => listed(other, asked.id),
      () => other.deleteTaskPushNotificationConfig(ref(asked.id, made.id)),
      () => other.sendMessage(message("hi", { taskId: asked.id, push: setting(hook.url("/theirs")) })),
      // A private address is no different: the task is looked at first, and nothing about it is told.
      () => other.createTaskPushNotificationConfig(setting("https://10.0.0.1/hook", { taskId: asked.id })),
    ])
      await expect(attempt()).rejects.toThrow("was not found")
  }
  expect(await listed(client, asked.id)).toHaveLength(1)

  await client.deleteTaskPushNotificationConfig(ref(asked.id, made.id))
  await client.deleteTaskPushNotificationConfig(ref(asked.id, made.id))
  expect(await listed(client, asked.id)).toEqual([])
  await expect(client.getTaskPushNotificationConfig(ref(asked.id, made.id))).rejects.toThrow("no notification setting")
})

test("a private address is refused, and a message with one starts nothing", async () => {
  const ctx = await setup([{ text: "Done" }], { guarded: true })
  const client = await ctx.connect(ctx.alice.token)
  for (const url of [
    "https://127.0.0.1/hook",
    "https://10.0.0.1/hook",
    "https://192.168.1.1/hook",
    "https://169.254.169.254/latest",
    "https://[::1]/hook",
    "https://localhost/hook",
    "http://example.com/hook",
  ])
    await expect(send(client, "go", { push: setting(url) })).rejects.toThrow("notification address")
  expect(await ctx.runs()).toEqual([])

  const task = await send(client, "go")
  await expect(
    client.createTaskPushNotificationConfig(setting("https://10.0.0.1/hook", { taskId: task.id })),
  ).rejects.toThrow("public address")
  expect(await listed(client, task.id)).toEqual([])
})

test("a receiver that recovers gets the update; one that never does affects nothing", async () => {
  const ctx = await setup([{ text: "Done" }, { text: "Also done" }])
  const hook = receiver()
  hook.answer.status = 500
  const client = await ctx.connect(ctx.alice.token)
  const task = await send(client, "go", { push: setting(hook.url("/later")) })
  expect(task.status?.state).toBe(TaskState.TASK_STATE_COMPLETED)
  await ctx.drive(() => hook.at("/later").length === 1)
  hook.answer.status = 200
  ctx.clock.ahead += 60_000
  await ctx.drive(() => hook.at("/later").length === 2)
  await ctx.settle()
  expect(hook.states("/later")).toEqual(["TASK_STATE_COMPLETED", "TASK_STATE_COMPLETED"])
  expect(await listed(client, task.id)).toEqual([])

  hook.answer.status = 500
  const other = await send(client, "go", { push: setting(hook.url("/never")) })
  expect(other.status?.state).toBe(TaskState.TASK_STATE_COMPLETED)
  for (let attempt = 1; attempt <= 8; attempt++) {
    await ctx.drive(() => hook.at("/never").length === attempt)
    ctx.clock.ahead += 2 * 3_600_000
  }
  await ctx.settle()
  expect(hook.at("/never")).toHaveLength(8)
  expect((await client.getTask({ tenant: "", id: other.id })).status?.state).toBe(TaskState.TASK_STATE_COMPLETED)
  expect(await ctx.application.push.watched()).toEqual([])
})

test("what ended while no server was looking is told after a restart", async () => {
  const ctx = await setup([write("r.md"), { text: "Written" }])
  const hook = receiver()
  const client = await ctx.connect(ctx.alice.token)
  const asked = await send(client, "write", { push: setting(hook.url()) })
  const requestID = /send exactly: approve (\S+)/.exec(statusText(asked)!)![1]
  await send(client, `approve ${requestID}`, { taskId: asked.id })
  await ctx.ended(asked.id)
  expect(hook.received).toEqual([])
  await ctx.stop()

  const next = await ctx.start()
  await ctx.drive(() => hook.received.length > 0, [next])
  await ctx.settle([next])
  // The waiting notification that was never sent gave way to the end.
  expect(hook.states()).toEqual(["TASK_STATE_COMPLETED"])
})

test("two servers looking at once deliver each change once", async () => {
  const ctx = await setup([write("r.md"), { text: "Written" }])
  const hook = receiver()
  const client = await ctx.connect(ctx.alice.token)
  const streamed: string[] = []
  for await (const event of client.sendMessageStream(message("write", { push: setting(hook.url()) })))
    if (event.payload?.$case === "task") streamed.push(event.payload.value.id)
  const asked = await client.getTask({ tenant: "", id: streamed[0]! })
  const servers = [ctx, await ctx.start()]
  await ctx.drive(() => hook.received.length === 1, servers)
  await ctx.settle(servers)
  const requestID = /send exactly: approve (\S+)/.exec(statusText(asked)!)![1]
  await send(client, `approve ${requestID}`, { taskId: asked.id })
  await ctx.drive(() => hook.received.length === 2, servers)
  await ctx.settle(servers)
  expect(hook.states()).toEqual(["TASK_STATE_INPUT_REQUIRED", "TASK_STATE_COMPLETED"])
})

/** Ends a waiting task after `lose`, and returns what its setting's receiver was sent. */
async function endsAfter(
  ctx: Awaited<ReturnType<typeof setup>>,
  token: string,
  lose: (taskID: string) => Promise<unknown>,
) {
  const hook = receiver()
  const client = await ctx.connect(token)
  const asked = await send(client, "write", { push: setting(hook.url()) })
  await ctx.drive(() => hook.received.length === 1)
  await lose(asked.id)
  await ctx.app.engine.cancelAnywhere(asked.id)
  await ctx.ended(asked.id)
  await ctx.settle()
  expect(await ctx.application.push.watched()).toEqual([])
  return hook.states()
}

test("nothing more is sent once the creator's account is disabled", async () => {
  const ctx = await setup([write("r.md")])
  const states = await endsAfter(ctx, ctx.alice.token, () =>
    ctx.admin.client.user.update(ctx.alice.account.id, { disabled: true }),
  )
  expect(states).toEqual(["TASK_STATE_INPUT_REQUIRED"])
})

test("nothing more is sent once the creator has left the run's workspace", async () => {
  const ctx = await setup([write("r.md")])
  const states = await endsAfter(ctx, ctx.alice.token, async () => {
    const settings = await ctx.admin.client.settings.get()
    await ctx.admin.client.settings.update({ ...settings, workspaces: { enforce: true } })
    const home = (await ctx.admin.client.auth.me()).workspaces.find((item) => item.slug === "default")!
    const kept = (await ctx.admin.client.workspace.members(home.id)).filter(
      (item) => item.userID !== ctx.alice.account.id,
    )
    await ctx.admin.client.workspace.setMembers(home.id, {
      members: kept.map((item) => ({ userID: item.userID, role: item.directRole ?? item.role })),
    })
  })
  expect(states).toEqual(["TASK_STATE_INPUT_REQUIRED"])
})

test("an agent key is told what it may see, until it is bound or revoked", async () => {
  const ctx = await setup([write("r.md"), write("r.md"), write("r.md")])
  const current = await ctx.admin.client.settings.get()
  await ctx.admin.client.settings.update({ ...current, unattended: { ...current.unattended, onAsk: "wait" } })
  const key = () => ctx.admin.client.agentKey.create(ctx.desk.id, { name: `A2A ${crypto.randomUUID()}` })

  const hook = receiver()
  const live = await key()
  const client = await ctx.connect(live.key)
  const asked = await send(client, "write", { push: setting(hook.url()) })
  await ctx.drive(() => hook.received.length === 1)
  expect(hook.received[0]!.body.statusUpdate.status.message!.parts[0]!.text).toContain("You cannot approve it")
  await ctx.app.engine.cancelAnywhere(asked.id)
  await ctx.drive(() => hook.received.length === 2)

  const revoked = await key()
  expect(
    await endsAfter(ctx, revoked.key, () => ctx.admin.client.agentKey.revoke(ctx.desk.id, revoked.info.id)),
  ).toEqual(["TASK_STATE_INPUT_REQUIRED"])

  const bound = await key()
  const states = await endsAfter(ctx, bound.key, async (taskID) => {
    await ctx.admin.client.integration.create(ctx.desk.id, {
      name: "orchestrator",
      caller: { kind: "agent_key", keyID: bound.info.id },
      version: 1,
    })
    const refused = await ctx.connect(bound.key)
    for (const attempt of [
      () => refused.createTaskPushNotificationConfig(setting(hook.url(), { taskId: taskID })),
      () => listed(refused, taskID),
      () => refused.sendMessage(message("go", { push: setting(hook.url()) })),
    ])
      await expect(attempt()).rejects.toThrow("integration binding")
  })
  expect(states).toEqual(["TASK_STATE_INPUT_REQUIRED"])
})
