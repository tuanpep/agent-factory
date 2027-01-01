import { afterEach, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentStore } from "@xone/builder/agent-store"
import { PostgresAgentStore } from "@xone/builder/agent-store/postgres"
import { Artifacts } from "@xone/builder/artifacts"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { AuditStore } from "@xone/builder/audit-store"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { RegistryStore } from "@xone/builder/registry-store"
import { SecretStore } from "@xone/builder/secret-store"
import { Client } from "@xone/contracts/client"

import { tmpDatabase } from "../../../packages/agent/test/lib/postgres"
import { Server } from "../src/server"
import { adminSession, userSession } from "./lib/client"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((stop) => stop()))
})

async function setup(
  agents: AgentStore.Store = AgentStore.memory(),
  script: ScriptedModel.Reply[] = [{ text: "Done." }],
) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-agent-retire-"))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const identity = IdentityStore.memory()
  const audit = AuditStore.memory()
  const runs = Store.memory()
  const scripted = ScriptedModel.create(script)
  const application = await Server.compose(config, {
    newInstallMode: "observe",
    agents,
    registry: RegistryStore.memory(),
    secretStore: SecretStore.memory(),
    identity,
    audit,
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
    runs,
    model: scripted.model,
  })
  const server = Server.listen(application, { port: 0 })
  cleanup.push(
    () => server.stop(true),
    () => application.builder.close(),
    () => rm(directory, { recursive: true, force: true }),
  )
  const admin = await adminSession(server.url.origin, identity)
  return { url: server.url.origin, identity, admin, audit, agents, runs, scripted, app: application.builder }
}

async function retireKeepsHistory(agents: AgentStore.Store) {
  const ctx = await setup(agents)
  const created = await ctx.admin.client.agent.create({ name: "orders", prompt: "Take orders." })
  const draft = await ctx.admin.client.agent.saveDraft(created.id, { ...created, prompt: "Take more orders." })
  const published = await ctx.admin.client.agent.publish(created.id, { expectedDraftRevision: draft.revision })
  await ctx.admin.client.agent.promote(created.id, "production", { version: published.version })

  const opened = await ctx.admin.client.agent.openChange(created.id, { baseVersion: published.version })
  const edited = await ctx.admin.client.agent.updateChange(created.id, opened.id, {
    ...created,
    prompt: "Changed orders.",
    expectedRevision: opened.revision,
  })
  await ctx.admin.client.agent.submitChange(created.id, opened.id, { expectedRevision: edited.revision })
  const approved = await ctx.admin.client.agent.approveChange(created.id, opened.id, {
    expectedRevision: edited.revision,
    note: "Ship it",
  })

  const rejectedOpen = await ctx.admin.client.agent.openChange(created.id, {
    baseVersion: approved.review!.publishedVersion!,
  })
  const rejectedEdit = await ctx.admin.client.agent.updateChange(created.id, rejectedOpen.id, {
    ...created,
    prompt: "Rejected orders.",
    expectedRevision: rejectedOpen.revision,
  })
  await ctx.admin.client.agent.submitChange(created.id, rejectedOpen.id, { expectedRevision: rejectedEdit.revision })
  await ctx.admin.client.agent.rejectChange(created.id, rejectedOpen.id, {
    expectedRevision: rejectedEdit.revision,
    note: "Not yet",
  })

  const versions = await ctx.admin.client.agent.versions(created.id)
  expect(versions.length).toBeGreaterThan(1)
  const record = await ctx.admin.client.agent.record(created.id)
  await ctx.admin.client.agent.updateRecord(created.id, {
    purpose: "Take orders.",
    expectedRevision: record.revision,
  })
  await ctx.admin.client.agent.remove(created.id)

  expect((await ctx.admin.client.agent.list()).some((agent) => agent.id === created.id)).toBe(false)
  await expect(ctx.admin.client.run.create({ agentID: created.id, task: "Run it." })).rejects.toThrow(/Unknown agent/)
  await expect(ctx.admin.client.run.create({ agentID: created.id, task: "Draft.", draft: true })).rejects.toThrow(
    /Unknown agent/,
  )
  await expect(ctx.admin.client.run.create({ agentID: created.id, task: "Pinned.", version: 1 })).rejects.toThrow(
    /Unknown agent/,
  )
  await expect(ctx.admin.client.session.create({ agentID: created.id })).rejects.toThrow(/Unknown agent|not found/i)
  await expect(ctx.admin.client.agent.draft(created.id)).rejects.toMatchObject({ status: 404 })

  const kept = await ctx.admin.client.agent.versions(created.id)
  expect(kept.map((entry) => entry.version)).toEqual(versions.map((entry) => entry.version))
  expect((await ctx.admin.client.agent.version(created.id, 1)).spec.prompt).toBe("Take orders.")
  const approvals = await ctx.admin.client.agent.changes(created.id)
  expect(approvals.map((change) => change.id).toSorted()).toEqual([opened.id, rejectedOpen.id].toSorted())
  expect(await ctx.admin.client.agent.change(created.id, opened.id)).toMatchObject({ state: "approved" })

  const contributor = await userSession(ctx.url, ctx.identity, { email: "ada@example.test", role: "contributor" })
  await expect(contributor.client.agent.versions(created.id)).rejects.toMatchObject({ status: 404 })
  await expect(contributor.client.agent.changes(created.id)).rejects.toMatchObject({ status: 404 })

  const again = await ctx.admin.client.agent.create({ name: "orders", prompt: "New orders." })
  expect(again.id).not.toBe(created.id)
  expect(again.name).toBe("orders")

  const audit = await ctx.admin.client.audit.config()
  const named = (type: string) => audit.items.filter((item) => item.type === type && item.target === created.id)
  for (const type of [
    "config.agent.draft_saved",
    "config.agent.published",
    "config.agent.promoted",
    "config.agent.approved",
    "config.agent.rejected",
    "config.agent.owner_changed",
    "config.agent.removed",
  ]) {
    expect(named(type).length, type).toBe(1)
    expect(named(type)[0]).toMatchObject({ actor: ctx.admin.account.id, target: created.id })
  }
  expect(JSON.stringify(audit.items)).not.toContain("Take orders.")
  expect(JSON.stringify(audit.items)).not.toContain("Changed orders.")
}

test("retiring an agent stops it, frees its name and keeps versions for an admin", async () => {
  await retireKeepsHistory(AgentStore.memory())
})

test("removing an agent stops the run it is in the middle of", async () => {
  const ctx = await setup(AgentStore.memory(), [
    { calls: [{ name: "ask_user", arguments: { question: "Which order?" } }] },
    { text: "Should not run." },
  ])
  const created = await ctx.admin.client.agent.create({ name: "orders", prompt: "Take orders." })
  const run = await ctx.admin.client.run.create({ agentID: created.id, task: "Run it." })
  let waits = await ctx.admin.client.wait.list(run.id)
  for (let attempt = 0; attempt < 200 && !waits.length; attempt++) {
    await Bun.sleep(10)
    waits = await ctx.admin.client.wait.list(run.id)
  }
  await ctx.admin.client.agent.remove(created.id)
  const asked = ctx.scripted.requests.length
  await ctx.admin.client.wait.reply(waits[0]!.id, { action: "answer", data: { answer: "The first." } })
  let stored = await ctx.runs.get(run.id)
  for (let attempt = 0; attempt < 200 && stored?.status === "running"; attempt++) {
    await Bun.sleep(10)
    stored = await ctx.runs.get(run.id)
  }
  expect(stored?.status).not.toBe("running")
  expect(ctx.scripted.requests.length).toBe(asked)
})

test("a removed agent takes no start from its schedule, its key or an old chat", async () => {
  const ctx = await setup(
    AgentStore.memory(),
    Array.from({ length: 4 }, () => ({ text: "Done." })),
  )
  const created = await ctx.admin.client.agent.create({ name: "orders", prompt: "Take orders." })
  const session = await ctx.admin.client.session.create({ agentID: created.id })
  const key = await ctx.admin.client.agentKey.create(created.id, { name: "CI" })
  await ctx.admin.client.trigger.create(created.id, {
    kind: "cron",
    schedule: "* * * * *",
    taskTemplate: "Order",
    runAs: ctx.admin.account.id,
  })
  await ctx.admin.client.agent.remove(created.id)

  expect((await ctx.app.triggers.runDue(new Date(Date.now() + 120_000))).started).toEqual([])
  const keyed = Client.create({ baseUrl: ctx.url, token: key.key })
  await expect(keyed.run.create({ task: "hi" })).rejects.toThrow()
  await expect(ctx.admin.client.run.create({ task: "hi", sessionID: session.id })).rejects.toThrow()
  expect(await ctx.runs.list(10)).toEqual([])
})

test.skipIf(!process.env.XONE_TEST_DATABASE_URL)(
  "PostgreSQL retirement keeps versions and lets the name be reused",
  async () => {
    await using database = await tmpDatabase()
    const agents = await PostgresAgentStore.open(database.url)
    cleanup.push(() => agents.close())
    await retireKeepsHistory(agents)
  },
)
