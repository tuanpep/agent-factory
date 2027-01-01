/** AGE-95: waiting requests reach the right person, wait, and leave the list when they close. */
import { afterEach, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentRecordStore } from "@xone/builder/agent-record-store"
import { AgentStore } from "@xone/builder/agent-store"
import { Artifacts } from "@xone/builder/artifacts"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { RegistryStore } from "@xone/builder/registry-store"
import { SecretStore } from "@xone/builder/secret-store"
import { ToolboxStore } from "@xone/builder/toolbox-store"
import { TriggerStore } from "@xone/builder/trigger-store"
import { Client } from "@xone/contracts/client"
import { Toolbox } from "@xone/contracts/toolbox"

import { Server } from "../src/server"
import { ADMIN, adminSession, tokenFor, userSession } from "./lib/client"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((stop) => stop()))
})

const write = { calls: [{ name: "write_file", arguments: { filename: "r.md", content: "# hi" } }] }

type Shared = {
  runs: Store.Store
  agents: AgentStore.Store
  agentRecords: AgentRecordStore.Store
  registry: RegistryStore.Store
  identity: IdentityStore.Store
  files: FileStore.Store
  toolboxes: ToolboxStore.Store
  triggers: TriggerStore.Store
}

async function setup(script: ScriptedModel.Reply[], shared?: Shared, options: { lapsed?: boolean } = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-inbox-"))
  const config = await Config.load({ directory })
  const files = shared?.files ?? FileStore.memory()
  const identity = shared?.identity ?? IdentityStore.memory()
  const agents = shared?.agents ?? AgentStore.memory()
  const agentRecords = shared?.agentRecords ?? AgentRecordStore.memory()
  const registry = shared?.registry ?? RegistryStore.memory()
  const toolboxes = shared?.toolboxes ?? ToolboxStore.memory()
  const triggers = shared?.triggers ?? TriggerStore.memory()
  const runs = shared?.runs ?? Store.memory()
  const leased = options.lapsed ? { ...runs, heartbeat: (owner: string) => runs.heartbeat(owner, 0) } : runs
  const application = await Server.compose(config, {
    newInstallMode: "observe",
    agents,
    agentRecords,
    registry,
    toolboxes,
    triggers,
    secretStore: SecretStore.memory(),
    identity,
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
    runs: leased,
    model: ScriptedModel.create(script).model,
  })
  const app = application.builder
  if (!shared)
    await app.settings.update({
      ...app.settings.get(),
      permission: { "*": "allow", write_file: "ask" },
      runLimits: { total: 1 },
    })
  const server = Server.listen(application, { port: 0 })
  cleanup.push(
    () => server.stop(true),
    () => app.close(),
    () => rm(directory, { recursive: true, force: true }),
  )
  const admin = shared
    ? {
        account: (await identity.listUsers()).find((user) => user.email === ADMIN.email)!,
        client: Client.create({
          baseUrl: server.url.origin,
          token: await tokenFor(server.url.origin, ADMIN.email, ADMIN.password),
        }),
      }
    : await adminSession(server.url.origin, identity)
  if (shared)
    return {
      app,
      identity,
      admin,
      url: server.url.origin,
      agent: { id: "" },
      runs,
      agents,
      agentRecords,
      registry,
      files,
      toolboxes,
      triggers,
    }
  const toolbox = await admin.client.toolbox.create(
    Toolbox.Input.parse({
      name: "core",
      description: "Core tools.",
      prefix: "core",
      sources: [{ type: "native", tools: ["write_file", "list_files"] }],
    }),
  )
  const published = await admin.client.toolbox.publish(toolbox.id, {})
  const agent = await admin.client.agent.create({
    name: "writer",
    prompt: "Write.",
    tools: [{ toolbox: toolbox.id, version: published.publishedVersion! }],
  })
  return {
    app,
    identity,
    admin,
    url: server.url.origin,
    agent,
    runs,
    agents,
    agentRecords,
    registry,
    files,
    toolboxes,
    triggers,
  }
}

async function waitFor<T>(read: () => Promise<T>, ok: (value: T) => boolean) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const value = await read()
    if (ok(value)) return value
    await Bun.sleep(20)
  }
  throw new Error("Timed out")
}

test("an unattended owned run waits, survives a restart and continues after an answer", async () => {
  const first = await setup([write, { text: "Done." }], undefined, { lapsed: true })
  const key = await first.admin.client.agentKey.create(first.agent.id, { name: "CI" })
  const keyed = Client.create({ baseUrl: first.url, token: key.key })
  const run = await keyed.run.create({ task: "write a report" })
  const listed = await waitFor(
    () => first.admin.client.wait.list(run.id),
    (waits) => waits.length === 1,
  )
  expect(listed[0]?.kind).toBe("approval")
  expect((await first.admin.client.inbox.count()).waiting).toBe(1)

  await first.app.close()
  const second = await setup([{ text: "Done." }], {
    runs: first.runs,
    agents: first.agents,
    agentRecords: first.agentRecords,
    registry: first.registry,
    identity: first.identity,
    files: first.files,
    toolboxes: first.toolboxes,
    triggers: first.triggers,
  })
  expect(await second.app.engine.recover({ resume: true })).toMatchObject({ resumed: [run.id] })
  const again = await waitFor(
    () => second.admin.client.wait.list(run.id),
    (waits) => waits.length === 1,
  )
  await second.admin.client.wait.reply(again[0]!.id, { action: "once" })
  const finished = await waitFor(
    () => second.admin.client.run.get(run.id),
    (info) => info.status !== "running",
  )
  expect(finished.status).toBe("completed")
  expect(await second.admin.client.wait.list(run.id)).toEqual([])
  expect((await second.admin.client.inbox.list()).items.filter((item) => item.kind === "approval")).toEqual([])
})

test("a former owner cannot answer, and two people never see each other's requests", async () => {
  const ctx = await setup([write, { text: "Done." }, write, { text: "Done." }])
  const ada = await userSession(ctx.url, ctx.identity, { email: "ada@example.test", name: "Ada" })
  const bob = await userSession(ctx.url, ctx.identity, { email: "bob@example.test", name: "Bob" })
  const record = await ctx.admin.client.agent.record(ctx.agent.id)
  await ctx.admin.client.agent.updateRecord(ctx.agent.id, {
    ownerID: ada.account.id,
    backupOwnerID: bob.account.id,
    expectedRevision: record.revision,
  })
  const switched = await ctx.admin.client.agent.record(ctx.agent.id)
  await ctx.admin.client.agent.actsAsRecord(ctx.agent.id, { actsAs: "agent", expectedRevision: switched.revision })

  const key = await ctx.admin.client.agentKey.create(ctx.agent.id, { name: "CI" })
  const keyed = Client.create({ baseUrl: ctx.url, token: key.key })
  const run = await keyed.run.create({ task: "write a report" })
  const [wait] = await waitFor(
    () => ada.client.wait.list(run.id),
    (waits) => waits.length === 1,
  )
  expect(await bob.client.wait.list(run.id)).toHaveLength(1)
  expect(await ctx.admin.client.inbox.list()).toMatchObject({ total: 0 })
  expect((await ada.client.inbox.list()).total).toBe(1)
  expect((await bob.client.inbox.list()).total).toBe(1)

  const moved = await ctx.admin.client.agent.record(ctx.agent.id)
  await ctx.admin.client.agent.updateRecord(ctx.agent.id, {
    ownerID: bob.account.id,
    backupOwnerID: null,
    expectedRevision: moved.revision,
  })
  await expect(ada.client.wait.reply(wait!.id, { action: "once" })).rejects.toMatchObject({ status: 404 })
  expect(await ada.client.wait.list(run.id)).toEqual([])
  await bob.client.wait.reply(wait!.id, { action: "once" })
  await waitFor(
    () => ctx.admin.client.run.get(run.id),
    (info) => info.status !== "running",
  )
})

test("many waiting runs do not stop a new run, and a closed request leaves the list", async () => {
  const ctx = await setup([write, write, { text: "One." }, { text: "Two." }, { text: "Three." }])
  const key = await ctx.admin.client.agentKey.create(ctx.agent.id, { name: "CI" })
  const keyed = Client.create({ baseUrl: ctx.url, token: key.key })
  const first = await keyed.run.create({ task: "write one" })
  await waitFor(
    () => ctx.admin.client.wait.list(first.id),
    (waits) => waits.length === 1,
  )
  const second = await keyed.run.create({ task: "write two" })
  await waitFor(
    () => ctx.admin.client.wait.list(second.id),
    (waits) => waits.length === 1,
  )
  const third = await ctx.admin.client.run.create({ task: "hello", agentID: ctx.agent.id })
  expect(third.status).toBe("running")

  const page = await ctx.admin.client.inbox.list({ kind: "approval", limit: 1, offset: 0 })
  expect(page.total).toBe(2)
  expect(page.items).toHaveLength(1)
  const [open] = await ctx.admin.client.wait.list(first.id)
  await ctx.admin.client.wait.reply(open!.id, { action: "reject" })
  await waitFor(
    () => ctx.admin.client.inbox.list({ kind: "approval" }),
    (listed) => listed.total === 1,
  )
  await ctx.admin.client.run.cancel(second.id)
  await waitFor(
    () => ctx.admin.client.inbox.list({ kind: "approval" }),
    (listed) => listed.total === 0,
  )
})

test("an expired request leaves the list", async () => {
  const ctx = await setup([write, { text: "Not written." }])
  const settings = ctx.app.settings.get()
  await ctx.app.settings.update({ ...settings, unattended: { ...settings.unattended, waitSeconds: 1 } })
  const key = await ctx.admin.client.agentKey.create(ctx.agent.id, { name: "CI" })
  const keyed = Client.create({ baseUrl: ctx.url, token: key.key })
  const run = await keyed.run.create({ task: "write a report" })
  await waitFor(
    () => ctx.admin.client.inbox.list({ kind: "approval" }),
    (listed) => listed.total === 1,
  )
  const finished = await waitFor(
    () => ctx.admin.client.run.get(run.id),
    (info) => info.status !== "running",
  )
  expect(finished.status).toBe("completed")
  expect((await ctx.admin.client.inbox.list({ kind: "approval" })).total).toBe(0)
})
