/** AGE-99: pause, suspend and shut down an agent, and refuse every way a run can start. */
import { afterEach, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import type { Model } from "@xone/agent/model"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentRecordStore } from "@xone/builder/agent-record-store"
import { AgentStore } from "@xone/builder/agent-store"
import { Artifacts } from "@xone/builder/artifacts"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { ChangeStore } from "@xone/builder/change-store"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { RegistryStore } from "@xone/builder/registry-store"
import { SecretStore } from "@xone/builder/secret-store"
import { TriggerStore } from "@xone/builder/trigger-store"
import { Api } from "@xone/contracts/api"
import { Client } from "@xone/contracts/client"
import { Toolbox } from "@xone/contracts/toolbox"
import { Trigger } from "@xone/contracts/trigger"

import { DefinitionSync } from "../src/definition-sync"
import { Server } from "../src/server"
import { ChannelSandbox } from "./lib/channel-sandbox"
import { ADMIN, adminSession, cookieJar, userSession } from "./lib/client"
import { enableMcp } from "./lib/mcp"

const UNAVAILABLE = "This agent is unavailable."
const REASON = "The private stop reason."
const INBOUND = "inbound-signing-key-used-by-the-lifecycle-test"
const OUTBOUND = "outbound-signing-key-used-by-the-lifecycle-test"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((stop) => stop()))
})

async function setup(
  model: Model.Info = ScriptedModel.create(Array.from({ length: 20 }, () => ({ text: "Done." }))).model,
) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-agent-lifecycle-"))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const identity = IdentityStore.memory()
  const agents = AgentStore.memory()
  const registry = RegistryStore.memory()
  const records = AgentRecordStore.memory()
  const changes = ChangeStore.memory()
  const triggers = TriggerStore.memory()
  const runs = Store.memory()
  const shared = { agents, registry, agentRecords: records, changes, triggers, runs, identity, files }
  const application = await Server.compose(config, {
    newInstallMode: "observe",
    ...shared,
    secretStore: SecretStore.memory(),
    secretKeyring: { active: "k1", keys: { k1: Buffer.alloc(32, 7).toString("base64") } },
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
    publicUrl: "https://chat.example.test",
    model,
  })
  await enableMcp(application.builder)
  const server = Server.listen(application, { port: 0 })
  cleanup.push(
    () => server.stop(true),
    () => application.builder.close(),
    () => rm(directory, { recursive: true, force: true }),
  )
  const url = server.url.origin
  const admin = await adminSession(url, identity)
  const agent = await admin.client.agent.create({
    name: "orders",
    description: "Takes orders.",
    prompt: "Take orders.",
  })
  return { url, identity, admin, agent, app: application.builder, application, shared, config, model }
}

type Ctx = Awaited<ReturnType<typeof setup>>

async function pause(ctx: Ctx, reason = REASON) {
  const record = await ctx.admin.client.agent.record(ctx.agent.id)
  return ctx.admin.client.agent.pauseRecord(ctx.agent.id, { reason, expectedRevision: record.revision })
}

async function refused(start: () => Promise<unknown>) {
  await expect(start()).rejects.toMatchObject({ status: 403, message: UNAVAILABLE })
}

test("only the owner, backup or an admin can pause, and the reason stays private", async () => {
  const ctx = await setup()
  const ada = await userSession(ctx.url, ctx.identity, { email: "ada@example.test", name: "Ada" })
  const bob = await userSession(ctx.url, ctx.identity, { email: "bob@example.test", name: "Bob" })
  const record = await ctx.admin.client.agent.record(ctx.agent.id)
  await ctx.admin.client.agent.updateRecord(ctx.agent.id, {
    ownerID: ada.account.id,
    backupOwnerID: bob.account.id,
    expectedRevision: record.revision,
  })
  const owned = await ctx.admin.client.agent.record(ctx.agent.id)
  await expect(
    ctx.admin.client.agent.pauseRecord(ctx.agent.id, { reason: " ", expectedRevision: owned.revision }),
  ).rejects.toMatchObject({ status: 400 })

  const stranger = await userSession(ctx.url, ctx.identity, { email: "cy@example.test" })
  await expect(
    stranger.client.agent.pauseRecord(ctx.agent.id, { reason: REASON, expectedRevision: owned.revision }),
  ).rejects.toMatchObject({ status: 403 })
  await expect(
    ada.client.agent.suspendRecord(ctx.agent.id, { reason: REASON, expectedRevision: owned.revision }),
  ).rejects.toMatchObject({ status: 403 })

  const paused = await ada.client.agent.pauseRecord(ctx.agent.id, { reason: REASON, expectedRevision: owned.revision })
  expect(paused).toMatchObject({ state: "paused", statusReason: REASON })
  await expect(stranger.client.agent.record(ctx.agent.id)).rejects.toMatchObject({ status: 403 })
  await ctx.admin.client.agent.maintainers(ctx.agent.id, { maintainers: [stranger.account.id] })
  expect((await stranger.client.agent.record(ctx.agent.id)).statusReason).toBeNull()
  expect((await ctx.admin.client.agent.record(ctx.agent.id)).statusReason).toBe(REASON)

  await refused(() => ctx.admin.client.run.create({ task: "hi", agentID: ctx.agent.id }))
  const resumed = await bob.client.agent.resumeRecord(ctx.agent.id, {
    reason: "Back.",
    expectedRevision: paused.revision,
  })
  expect(resumed).toMatchObject({ state: "active", statusReason: null })
  const run = await ctx.admin.client.run.create({ task: "hi", agentID: ctx.agent.id })
  expect(run.status).toBe("running")

  const audit = await ctx.admin.client.audit.config()
  expect(audit.items.map((item) => item.type)).toEqual(
    expect.arrayContaining(["config.agent.paused", "config.agent.resumed"]),
  )
  expect(JSON.stringify(audit.items)).not.toContain(REASON)
})

test("a paused agent finishes the run already going and stays readable", async () => {
  const hold = Promise.withResolvers<void>()
  let calls = 0
  const model: Model.Info = {
    id: "held",
    generate: async () => {
      calls++
      if (calls === 1) await hold.promise
      return {
        message: { role: "assistant", content: "Done.", toolCalls: undefined },
        finishReason: "stop",
        usage: { input: 1, output: 1, total: 2 },
      }
    },
  }
  const ctx = await setup(model)
  const session = await ctx.admin.client.session.create({ agentID: ctx.agent.id })
  const run = await ctx.admin.client.run.create({ task: "keep going", sessionID: session.id })
  await pause(ctx)
  hold.resolve()
  await ctx.admin.client.run.events(run.id, { onEvent: () => undefined })
  expect(await ctx.admin.client.run.get(run.id)).toMatchObject({ status: "completed", answer: "Done." })
  expect(await ctx.admin.client.session.get(session.id)).toMatchObject({
    session: { id: session.id, agentID: ctx.agent.id },
  })
  expect(calls).toBe(1)
})

test("suspend stops a run before its next model call", async () => {
  const hold = Promise.withResolvers<void>()
  let calls = 0
  const model: Model.Info = {
    id: "held",
    generate: async () => {
      calls++
      if (calls === 1) await hold.promise
      return {
        message: { role: "assistant", content: "Should not be asked again.", toolCalls: undefined },
        finishReason: "stop",
        usage: { input: 1, output: 1, total: 2 },
      }
    },
  }
  const ctx = await setup(model)
  const run = await ctx.admin.client.run.create({ task: "stop me", agentID: ctx.agent.id })
  const record = await ctx.admin.client.agent.record(ctx.agent.id)
  await ctx.admin.client.agent.suspendRecord(ctx.agent.id, { reason: REASON, expectedRevision: record.revision })
  hold.resolve()
  await ctx.admin.client.run.events(run.id, { onEvent: () => undefined })
  const ended = await ctx.admin.client.run.get(run.id)
  expect(ended.status).not.toBe("running")
  expect(ended.answer ?? "").not.toContain(REASON)
  expect(calls).toBe(1)
  const lifted = await ctx.admin.client.agent.liftRecord(ctx.agent.id, {
    reason: "Cleared.",
    expectedRevision: (await ctx.admin.client.agent.record(ctx.agent.id)).revision,
  })
  expect(lifted.state).toBe("active")
})

test("every start route refuses a paused agent", async () => {
  const ctx = await setup()
  await ctx.admin.client.settings.update({
    ...(await ctx.admin.client.settings.get()),
    a2aServer: { enabled: true },
    egress: { approvedInternalHosts: ["127.0.0.1"] },
  })
  const key = await ctx.admin.client.agentKey.create(ctx.agent.id, { name: "CI" })
  const webhook = await ctx.admin.client.trigger.create(ctx.agent.id, {
    kind: "webhook",
    taskTemplate: "Webhook order",
    runAs: ctx.admin.account.id,
  })
  const cron = await ctx.admin.client.trigger.create(ctx.agent.id, {
    kind: "cron",
    schedule: "* * * * *",
    taskTemplate: "Scheduled order",
    runAs: ctx.admin.account.id,
  })
  const channel = ChannelSandbox.start(OUTBOUND)
  cleanup.push(channel.stop)
  const binding = await ctx.admin.client.channel.create({
    name: "Support",
    agentID: ctx.agent.id,
    workspaceID: "W1",
    outboundURL: channel.url,
    inboundSecret: INBOUND,
    outboundSecret: OUTBOUND,
    approvals: "actions",
  })
  await ctx.admin.client.channel.addSender(binding.id, { senderID: "U-alice", userID: ctx.admin.account.id })
  const testCase = await ctx.admin.client.agentTest.create(ctx.agent.id, {
    name: "Says done",
    task: "Say done",
    assertions: [{ type: "finished_ok" }],
    script: [{ text: "Done." }],
  })
  await pause(ctx)

  const jar = cookieJar(ctx.url)
  expect(
    (
      await jar.request("/api/auth/login", {
        body: { email: ADMIN.email, password: ADMIN.password },
        origin: ctx.url,
      })
    ).ok,
  ).toBe(true)
  const chat = await jar.request("/api/runs", { body: { task: "from chat", agentID: ctx.agent.id }, origin: ctx.url })
  expect(chat.status).toBe(403)
  expect(await chat.text()).toContain(UNAVAILABLE)

  await refused(() => ctx.admin.client.run.create({ task: "from api", agentID: ctx.agent.id }))

  const agui = await fetch(`${ctx.url}${Api.path(Api.routes.run.agUiRun.path, { agentID: ctx.agent.id })}`, {
    method: "POST",
    headers: { authorization: `Bearer ${ctx.admin.token}`, "content-type": "application/json" },
    body: JSON.stringify({
      threadId: "thread-paused",
      runId: crypto.randomUUID(),
      messages: [{ id: "m1", role: "user", content: "hello" }],
    }),
  })
  expect(agui.status).toBe(403)
  expect(await agui.text()).toContain(UNAVAILABLE)

  const studio = await ctx.admin.client.agentTest.run(ctx.agent.id, {
    caseID: testCase.id,
    candidate: { agent: { version: 1 } },
  })
  expect(studio.status).toBe("error")
  expect(studio.error).toContain(UNAVAILABLE)
  expect(studio.error).not.toContain(REASON)

  const due = await ctx.app.triggers.runDue(new Date(Date.now() + 120_000))
  expect(due.started).toEqual([])
  expect(due.failed.some((item) => item.triggerID === cron.trigger.id && item.message.includes(UNAVAILABLE))).toBe(true)

  const hook = await fetch(
    `${ctx.url}${Api.path(Api.routes.trigger.webhook.path, { triggerID: webhook.trigger.id })}`,
    {
      method: "POST",
      headers: { "content-type": "application/json", [Trigger.WEBHOOK_SECRET_HEADER]: webhook.secret! },
      body: JSON.stringify({ order: 1 }),
    },
  )
  expect(hook.status).toBe(403)
  expect(await hook.text()).toContain(UNAVAILABLE)

  const keyed = Client.create({ baseUrl: ctx.url, token: key.key })
  await refused(() => keyed.run.create({ task: "from a key" }))

  const posted = await ChannelSandbox.post(
    ctx.url,
    binding.id,
    {
      type: "message",
      eventID: "E1",
      workspaceID: "W1",
      threadID: "T1",
      senderID: "U-alice",
      text: "hello",
    },
    { secret: INBOUND },
  )
  expect(posted.status).toBe("accepted")
  await ctx.application.channels.tick()
  expect((await ctx.admin.client.run.list()).items).toEqual([])

  const mcp = await mcpCall(ctx, "ask_orders", { task: "hi" })
  expect(JSON.stringify(mcp)).toContain(UNAVAILABLE)
  expect(JSON.stringify(mcp)).not.toContain(REASON)

  const a2a = await fetch(`${ctx.url}/api/a2a/${ctx.agent.id}`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${ctx.admin.token}`,
      "content-type": "application/json",
      "a2a-version": "1.0",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "SendMessage",
      params: {
        message: {
          messageId: crypto.randomUUID(),
          role: "ROLE_USER",
          parts: [{ text: "hi" }],
        },
      },
    }),
  })
  const a2aBody = await a2a.text()
  expect(a2aBody).toContain(UNAVAILABLE)
  expect(a2aBody).not.toContain(REASON)
  expect((await ctx.admin.client.run.list()).items).toEqual([])
})

test("a paused child is not started, and a missed schedule does not all start on resume", async () => {
  const scripted = ScriptedModel.create([
    { calls: [{ name: "task", arguments: { agent: "helper", description: "work", prompt: "Go." } }] },
    { text: "Parent done." },
    { text: "Later." },
  ])
  const ctx = await setup(scripted.model)
  const helper = await ctx.admin.client.agent.create({ name: "helper", prompt: "Help.", mode: "subagent" })
  await ctx.admin.client.agent.saveDraft(ctx.agent.id, {
    ...(await ctx.admin.client.agent.get(ctx.agent.id)).spec,
    subagents: [helper.id],
  })
  await ctx.admin.client.agent.publish(ctx.agent.id, {})
  const helperRecord = await ctx.admin.client.agent.record(helper.id)
  await ctx.admin.client.agent.pauseRecord(helper.id, { reason: REASON, expectedRevision: helperRecord.revision })

  const parent = await ctx.admin.client.run.create({ task: "delegate", agentID: ctx.agent.id })
  await ctx.admin.client.run.events(parent.id, {
    onEvent: (event) => {
      if (event.type === "permission.asked") void ctx.admin.client.permission.reply(event.request.id, "once")
    },
  })
  const children = (await ctx.admin.client.run.list()).items.filter((run) => run.parentRunID === parent.id)
  expect(children).toEqual([])
  expect(scripted.requests).toHaveLength(2)

  const cron = await ctx.admin.client.trigger.create(ctx.agent.id, {
    kind: "cron",
    schedule: "* * * * *",
    taskTemplate: "Scheduled order",
    runAs: ctx.admin.account.id,
  })
  await pause(ctx)
  const missed = new Date(Date.now() + 120_000)
  expect((await ctx.app.triggers.runDue(missed)).started).toEqual([])
  const paused = await ctx.admin.client.agent.record(ctx.agent.id)
  await ctx.admin.client.agent.resumeRecord(ctx.agent.id, { reason: "Back.", expectedRevision: paused.revision })
  expect((await ctx.app.triggers.runDue(missed)).started).toEqual([])
  expect(cron.trigger.id).toBeTruthy()
})

test("another process sees a suspend, and recovery does not continue the run", async () => {
  const hold = Promise.withResolvers<void>()
  let calls = 0
  let dead = false
  const model: Model.Info = {
    id: "held",
    generate: async () => {
      calls++
      // A first step that ends leaves a checkpoint, so recovery would continue this run if nothing refused it.
      if (calls === 1)
        return {
          message: { role: "assistant", content: null, toolCalls: [{ id: "c1", name: "unknown", arguments: "{}" }] },
          finishReason: "tool_calls",
          usage: { input: 1, output: 1, total: 2 },
        }
      if (calls === 2) {
        hold.resolve()
        await new Promise(() => undefined)
      }
      return {
        message: { role: "assistant", content: "continued", toolCalls: undefined },
        finishReason: "stop",
        usage: { input: 1, output: 1, total: 2 },
      }
    },
  }
  const directory = await mkdtemp(path.join(tmpdir(), "xone-agent-lifecycle-sync-"))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const identity = IdentityStore.memory()
  const runs = Store.memory()
  const shared = {
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    agentRecords: AgentRecordStore.memory(),
    changes: ChangeStore.memory(),
    triggers: TriggerStore.memory(),
    identity,
    files,
    runs: {
      ...runs,
      heartbeat: (owner: string) => runs.heartbeat(owner, 0),
      watch: (listener: Parameters<Store.Store["watch"]>[0]) =>
        runs.watch((signal) => {
          if (!dead) listener(signal)
        }),
    },
  }
  const first = await Server.compose(config, {
    newInstallMode: "observe",
    ...shared,
    secretStore: SecretStore.memory(),
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
    model,
  })
  const server = Server.listen(first, { port: 0 })
  cleanup.push(
    () => server.stop(true),
    () => first.builder.close(),
    () => rm(directory, { recursive: true, force: true }),
  )
  const admin = await adminSession(server.url.origin, identity)
  const agent = await admin.client.agent.create({
    name: "orders",
    description: "Takes orders.",
    prompt: "Take orders.",
  })
  const run = await admin.client.run.create({ task: "hang", agentID: agent.id })
  await hold.promise

  const continued = ScriptedModel.create([{ text: "should not run" }])
  const second = await Server.compose(config, {
    newInstallMode: "observe",
    ...shared,
    secretStore: SecretStore.memory(),
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
    model: { ...continued.model, id: model.id },
  })
  cleanup.push(() => second.builder.close())
  const record = await admin.client.agent.record(agent.id)
  await admin.client.agent.suspendRecord(agent.id, { reason: REASON, expectedRevision: record.revision })
  expect(await second.builder.sync()).toBe(true)
  expect(second.builder.agentRecords.refusal(agent.id, "start")).toBe(UNAVAILABLE)
  await expect(
    second.builder.admitRun({ transport: "api", actor: admin.account }, { task: "hi", agentID: agent.id }),
  ).rejects.toThrow(UNAVAILABLE)

  dead = true
  await second.builder.engine.recover({ resume: true })
  for (let attempt = 0; attempt < 100 && (await runs.get(run.id))?.status === "running"; attempt++) await Bun.sleep(20)
  expect(continued.requests).toHaveLength(0)
  expect(calls).toBe(2)
  expect((await runs.get(run.id))?.status).not.toBe("running")
})

test("shutdown revokes keys, keeps the record, and cannot be undone", async () => {
  const ctx = await setup()
  const key = await ctx.admin.client.agentKey.create(ctx.agent.id, { name: "CI" })
  const record = await ctx.admin.client.agent.record(ctx.agent.id)
  const shut = await ctx.admin.client.agent.shutdownRecord(ctx.agent.id, {
    reason: REASON,
    expectedRevision: record.revision,
  })
  expect(shut.state).toBe("offboarded")
  expect(
    (await ctx.admin.client.agentKey.list(ctx.agent.id)).find((item) => item.id === key.info.id)?.revokedAt,
  ).toEqual(expect.any(String))
  expect(await ctx.admin.client.agent.record(ctx.agent.id)).toMatchObject({
    agentID: ctx.agent.id,
    state: "offboarded",
  })
  await refused(() => ctx.admin.client.run.create({ task: "hi", agentID: ctx.agent.id }))
  await expect(
    ctx.admin.client.agent.liftRecord(ctx.agent.id, { reason: "No.", expectedRevision: shut.revision }),
  ).rejects.toMatchObject({ status: 400 })
  const audit = await ctx.admin.client.audit.config()
  expect(audit.items.some((item) => item.type === "config.agent.shutdown")).toBe(true)
})

test("after a suspend, the calls still waiting in the same reply are never sent", async () => {
  const scripted = ScriptedModel.create([
    {
      calls: [
        { name: "shop_place_order", arguments: { id: "1" } },
        { name: "shop_place_order", arguments: { id: "2" } },
      ],
    },
    { text: "Should not be asked." },
  ])
  const sent: string[] = []
  const received = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const shop = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      sent.push(new URL(request.url).pathname)
      received.resolve()
      await release.promise
      return Response.json({ ok: true })
    },
  })
  cleanup.push(() => shop.stop(true))
  const ctx = await setup(scripted.model)
  await ctx.admin.client.settings.update({
    ...(await ctx.admin.client.settings.get()),
    egress: { approvedInternalHosts: ["127.0.0.1"] },
  })
  const box = await ctx.admin.client.toolbox.create(
    Toolbox.Input.parse({
      name: "shop",
      prefix: "shop",
      sources: [
        {
          type: "api",
          id: "shop-api",
          name: "Shop API",
          baseUrl: `http://127.0.0.1:${shop.port}`,
          allowHosts: ["127.0.0.1"],
          operations: [
            {
              name: "place_order",
              description: "Place one order.",
              method: "POST",
              path: "/orders/{id}",
              risk: "write",
              parameters: {
                type: "object",
                additionalProperties: false,
                required: ["id"],
                properties: { id: { type: "string" } },
              },
            },
          ],
        },
      ],
    }),
  )
  const published = await ctx.admin.client.toolbox.publish(box.id, {})
  await ctx.admin.client.agent.saveDraft(ctx.agent.id, {
    ...(await ctx.admin.client.agent.get(ctx.agent.id)).spec,
    tools: [{ toolbox: box.id, version: published.publishedVersion! }],
  })
  await ctx.admin.client.agent.publish(ctx.agent.id, {})

  const run = await ctx.admin.client.run.create({ task: "order twice", agentID: ctx.agent.id })
  const done = ctx.admin.client.run.events(run.id, {
    onEvent: (event) => {
      if (event.type === "permission.asked") void ctx.admin.client.permission.reply(event.request.id, "once")
    },
  })
  await received.promise
  const record = await ctx.admin.client.agent.record(ctx.agent.id)
  await ctx.admin.client.agent.suspendRecord(ctx.agent.id, { reason: REASON, expectedRevision: record.revision })
  release.resolve()
  await done

  expect(sent).toEqual(["/orders/1"])
  expect(scripted.requests).toHaveLength(1)
  expect(await ctx.admin.client.run.get(run.id)).toMatchObject({ status: "blocked", answer: UNAVAILABLE })
})

test("a suspended parent's child run makes no further model or tool call", async () => {
  const held = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  let calls = 0
  const model: Model.Info = {
    id: "held",
    generate: async () => {
      calls++
      const reply = (name: string, args: object) => ({
        message: {
          role: "assistant" as const,
          content: null,
          toolCalls: [{ id: `call-${calls}`, name, arguments: JSON.stringify(args) }],
        },
        finishReason: "tool_calls" as const,
        usage: { input: 1, output: 1, total: 2 },
      })
      if (calls === 1) return reply("task", { agent: "helper", description: "work", prompt: "Go." })
      if (calls === 2) {
        held.resolve()
        await release.promise
        return reply("get_current_time", {})
      }
      return {
        message: { role: "assistant", content: "Should not be asked.", toolCalls: undefined },
        finishReason: "stop",
        usage: { input: 1, output: 1, total: 2 },
      }
    },
  }
  const ctx = await setup(model)
  const helper = await ctx.admin.client.agent.create({ name: "helper", prompt: "Help.", mode: "subagent" })
  await ctx.admin.client.agent.saveDraft(ctx.agent.id, {
    ...(await ctx.admin.client.agent.get(ctx.agent.id)).spec,
    subagents: [helper.id],
  })
  await ctx.admin.client.agent.publish(ctx.agent.id, {})
  const run = await ctx.admin.client.run.create({ task: "delegate", agentID: ctx.agent.id })
  const done = ctx.admin.client.run.events(run.id, {
    onEvent: (event) => {
      if (event.type === "permission.asked") void ctx.admin.client.permission.reply(event.request.id, "once")
    },
  })
  await held.promise
  const record = await ctx.admin.client.agent.record(ctx.agent.id)
  await ctx.admin.client.agent.suspendRecord(ctx.agent.id, { reason: REASON, expectedRevision: record.revision })
  release.resolve()
  await done

  expect(calls).toBe(2)
  expect(await ctx.admin.client.run.get(run.id)).toMatchObject({ status: "blocked" })
})

test("another process picks up a suspend within seconds without being asked", async () => {
  const ctx = await setup()
  const second = await Server.compose(ctx.config, {
    ...ctx.shared,
    changes: ctx.shared.changes,
    secretStore: SecretStore.memory(),
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files: ctx.shared.files, writes: true }),
    model: ctx.model,
  })
  const stop = DefinitionSync.keep(second.builder.sync)
  cleanup.push(
    () => second.builder.close(),
    () => stop(),
  )
  expect(second.builder.agentRecords.refusal(ctx.agent.id, "start")).toBeUndefined()
  const record = await ctx.admin.client.agent.record(ctx.agent.id)
  await ctx.admin.client.agent.suspendRecord(ctx.agent.id, { reason: REASON, expectedRevision: record.revision })

  const deadline = Date.now() + DefinitionSync.INTERVAL_MS * 2
  while (!second.builder.agentRecords.refusal(ctx.agent.id, "continue") && Date.now() < deadline) await Bun.sleep(50)
  expect(second.builder.agentRecords.refusal(ctx.agent.id, "continue")).toBe(UNAVAILABLE)
})

test("only an admin lifts or shuts down, and each action is audited", async () => {
  const ctx = await setup()
  const ada = await userSession(ctx.url, ctx.identity, { email: "ada@example.test", name: "Ada" })
  const record = await ctx.admin.client.agent.record(ctx.agent.id)
  const owned = await ctx.admin.client.agent.updateRecord(ctx.agent.id, {
    ownerID: ada.account.id,
    expectedRevision: record.revision,
  })
  const suspended = await ctx.admin.client.agent.suspendRecord(ctx.agent.id, {
    reason: REASON,
    expectedRevision: owned.revision,
  })
  const input = { reason: REASON, expectedRevision: suspended.revision }
  await expect(ada.client.agent.liftRecord(ctx.agent.id, input)).rejects.toMatchObject({ status: 403 })
  await expect(ada.client.agent.shutdownRecord(ctx.agent.id, input)).rejects.toMatchObject({ status: 403 })
  await expect(ada.client.agent.pauseRecord(ctx.agent.id, input)).rejects.toMatchObject({ status: 400 })
  const lifted = await ctx.admin.client.agent.liftRecord(ctx.agent.id, input)
  await ctx.admin.client.agent.shutdownRecord(ctx.agent.id, { reason: REASON, expectedRevision: lifted.revision })

  const audit = await ctx.admin.client.audit.config()
  const actions = audit.items.filter((item) => item.target === ctx.agent.id && item.actor === ctx.admin.account.id)
  expect(actions.map((item) => item.type)).toEqual(
    expect.arrayContaining(["config.agent.suspended", "config.agent.lifted", "config.agent.shutdown"]),
  )
})

async function mcpCall(ctx: Ctx, name: string, args: object) {
  const headers = {
    authorization: `Bearer ${ctx.admin.token}`,
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
  }
  const initialized = await fetch(`${ctx.url}/api/mcp`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } },
    }),
  })
  const session = initialized.headers.get("mcp-session-id")
  await fetch(`${ctx.url}/api/mcp`, {
    method: "POST",
    headers: { ...headers, "mcp-session-id": session! },
    body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
  })
  const response = await fetch(`${ctx.url}/api/mcp`, {
    method: "POST",
    headers: { ...headers, "mcp-session-id": session! },
    body: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name, arguments: args } }),
  })
  const text = await response.text()
  return text
}
