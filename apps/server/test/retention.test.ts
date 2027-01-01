/** AGE-147 and AGE-149: one retention policy, legal holds, deletion that matches its preview, and the memory rule. */
import { afterEach, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import type { Model } from "@xone/agent/model"
import { Store } from "@xone/agent/store"
import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { PostgresStore } from "@xone/agent/store/postgres"
import { AgentStore } from "@xone/builder/agent-store"
import { PostgresAgentStore } from "@xone/builder/agent-store/postgres"
import { AgentTestStore } from "@xone/builder/agent-test-store"
import { PostgresAgentTestStore } from "@xone/builder/agent-test-store/postgres"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { PostgresArtifactStore } from "@xone/builder/artifact-store/postgres"
import { Artifacts } from "@xone/builder/artifacts"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { MemoryStore } from "@xone/builder/memory-store"
import { PostgresMemoryStore } from "@xone/builder/memory-store/postgres"
import { RegistryStore } from "@xone/builder/registry-store"
import { PostgresRegistryStore } from "@xone/builder/registry-store/postgres"
import { LEDGER_KEY } from "@xone/builder/retention"
import { RetentionStore } from "@xone/builder/retention-store"
import { PostgresRetentionStore } from "@xone/builder/retention-store/postgres"
import { Client } from "@xone/contracts/client"
import { Id } from "@xone/contracts/id"
import { Memory } from "@xone/contracts/memory"
import { Retention } from "@xone/contracts/retention"
import { SQL } from "bun"

import { tmpDatabase, url as postgresURL } from "../../../packages/agent/test/lib/postgres"
import { Server } from "../src/server"
import { adminSession, userSession } from "./lib/client"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  for (const stop of cleanup.splice(0)) await stop()
})

const DAY = 24 * 60 * 60 * 1000
const days = (count: number) => ({ kind: "days" as const, days: count })
const forever = { kind: "forever" as const }
const POLICY: Retention.Policy = {
  chats: days(30),
  runs: days(30),
  files: days(30),
  memory: days(30),
  tests: days(30),
  runRecords: forever,
  audit: forever,
  backupDays: 14,
  memoryRules: Retention.DEFAULT_MEMORY_RULES,
}

const model: Model.Info = {
  id: "test-model",
  generate: async () => ({
    message: { role: "assistant", content: "Done." },
    finishReason: "stop",
    usage: { input: 1, output: 1, total: 2 },
  }),
}

/** Object storage in memory that tells which keys it still holds. */
function objects() {
  const keys = new Set<string>()
  const store = FileStore.memory()
  return {
    keys,
    files: {
      ...store,
      put: async (key, data, type) => {
        keys.add(key)
        await store.put(key, data, type)
      },
      remove: async (gone) => {
        gone.forEach((key) => keys.delete(key))
        await store.remove(gone)
      },
    } satisfies FileStore.Store,
  }
}

const memoryStores = () => ({
  runs: Store.memory(),
  agents: AgentStore.memory(),
  registry: RegistryStore.memory(),
  memoryStore: MemoryStore.memory(),
  agentTests: AgentTestStore.memory(),
  artifactStore: ArtifactStore.memory(),
  retention: RetentionStore.memory({ installedAt: new Date(Date.now() - DAY).toISOString() }),
})
type Stores = ReturnType<typeof memoryStores>

const migrations = [
  PostgresStore.migration,
  PostgresAgentStore.migration,
  PostgresRegistryStore.migration,
  PostgresArtifactStore.migration,
  PostgresMemoryStore.migration,
  PostgresAgentTestStore.migration,
  PostgresRetentionStore.migration,
]

async function postgresStores(databaseUrl: string) {
  const sql = Database.open(databaseUrl)
  await Migrations.applyAll(sql, migrations)
  const stores: Stores = {
    runs: PostgresStore.connect(sql),
    agents: PostgresAgentStore.connect(sql),
    registry: PostgresRegistryStore.connect(sql),
    memoryStore: PostgresMemoryStore.connect(sql),
    agentTests: PostgresAgentTestStore.connect(sql),
    artifactStore: PostgresArtifactStore.connect(sql),
    retention: PostgresRetentionStore.connect(sql),
  }
  return { sql, stores }
}

async function start(stores: Stores, storage = objects(), identity = IdentityStore.memory()) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-retention-"))
  const clock = { offset: 0 }
  const artifacts = Artifacts.create({ store: stores.artifactStore, files: storage.files, writes: true })
  const application = await Server.compose(await Config.load({ directory }), {
    newInstallMode: "observe",
    runs: stores.runs,
    agents: stores.agents,
    registry: stores.registry,
    memoryStore: stores.memoryStore,
    agentTests: stores.agentTests,
    retention: stores.retention,
    retentionNow: () => Date.now() + clock.offset,
    files: storage.files,
    artifacts,
    identity,
    model,
  })
  const server = Server.listen(application, { port: 0 })
  const stop = async () => {
    server.stop(true)
    await application.builder.close()
    await rm(directory, { recursive: true, force: true })
  }
  cleanup.push(stop)
  const retention = stores.retention
  return { url: server.url.origin, app: application.builder, artifacts, clock, storage, identity, retention, stop }
}

async function people(ctx: Awaited<ReturnType<typeof start>>) {
  return {
    admin: await adminSession(ctx.url, ctx.identity),
    second: await userSession(ctx.url, ctx.identity, { email: "second@example.test", role: "admin" }),
    person: await userSession(ctx.url, ctx.identity, { email: "person@example.test" }),
  }
}
type People = Awaited<ReturnType<typeof people>>

/** One chat with an upload, and one run outside any chat. */
async function content(ctx: Awaited<ReturnType<typeof start>>, { admin, person }: People, agentID: string) {
  const session = await person.client.session.create({ agentID })
  const chat = await person.client.run.create({ task: "MARKER chat text", sessionID: session.id })
  const file = await ctx.artifacts.upload(session.id, { filename: "notes.txt", content: "MARKER file" })
  const alone = await admin.client.run.create({ task: "api work", agentID })
  await person.client.run.events(chat.id, { onEvent: () => undefined })
  await admin.client.run.events(alone.id, { onEvent: () => undefined })
  return { sessionID: session.id, chatRunID: chat.id, runID: alone.id, fileKey: `sessions/${session.id}/${file.id}` }
}

async function apply(admin: People["admin"], policy?: Retention.Policy) {
  const preview = await admin.client.retention.preview(policy ? { policy } : {})
  const result = await admin.client.retention.apply({
    asOf: preview.asOf,
    digest: preview.digest,
    ...(policy ? { policy } : {}),
  })
  expect(result.counts).toEqual(preview.counts)
  return result
}

async function scenario(stores: Stores) {
  const ctx = await start(stores)
  const who = await people(ctx)
  const { admin, person } = who
  const agent = await admin.client.agent.create({ name: "helper", prompt: "Help." })
  await admin.client.agent.publish(agent.id, {})
  const made = await content(ctx, who, agent.id)
  const namespace = `user:${person.account.id}`
  await ctx.app.memoryStore.save(namespace, "MARKER memory", { source: { by: "user", userID: person.account.id } })
  const now = new Date().toISOString()
  const caseID = Id.create("agentTest")
  await stores.agentTests.createCase({
    id: caseID,
    agentID: agent.id,
    name: "case",
    task: "MARKER test",
    assertions: [{ type: "answer_contains", text: "Done" }],
    revision: 1,
    datasetRevision: 1,
    createdAt: now,
    updatedAt: now,
  } as never)
  const testRun = {
    id: Id.create("agentTestRun"),
    caseID,
    candidate: { agent: { draft: true }, overrides: [] },
    model: "scripted",
    status: "passed",
    results: [],
    createdAt: now,
  }
  await stores.agentTests.createRun(agent.id, testRun as never)
  await stores.agentTests.createExample({
    id: Id.create("sharedExample"),
    agentID: agent.id,
    task: "MARKER question",
    answer: "MARKER answer",
    rating: "up",
    createdAt: now,
  })
  const objectsBefore = [...ctx.storage.keys].filter((key) => key !== LEDGER_KEY)
  expect(objectsBefore).toHaveLength(1)

  // Nothing is chosen, so nothing is due however old it gets.
  ctx.clock.offset = 400 * DAY
  expect(await admin.client.retention.get()).toMatchObject({ policy: null, revision: 0 })
  expect((await admin.client.retention.preview()).counts).toMatchObject({ chats: 0, runs: 0, files: 0, memories: 0 })

  // A policy that would delete is only tried until it is confirmed.
  const preview = await admin.client.retention.preview({ policy: POLICY })
  expect(preview.counts).toMatchObject({ chats: 1, runs: 1, files: 1, memories: 1, tests: 2, heldCopies: 0 })
  expect((await admin.client.retention.get()).policy).toBeNull()
  await expect(
    admin.client.retention.apply({ policy: POLICY, asOf: preview.asOf, digest: "0".repeat(64) }),
  ).rejects.toThrow("Preview again")
  expect(await stores.runs.getSession(made.sessionID)).toBeDefined()

  const result = await apply(admin, POLICY)
  expect(result.held).toBe(0)
  expect(await stores.runs.getSession(made.sessionID)).toBeUndefined()
  expect(await stores.runs.get(made.chatRunID)).toBeUndefined()
  expect(await stores.runs.get(made.runID)).toBeUndefined()
  expect(await stores.memoryStore.list(namespace)).toHaveLength(0)
  expect(await stores.agentTests.listRuns(agent.id, caseID)).toHaveLength(0)
  expect(await stores.agentTests.listExamples(agent.id)).toHaveLength(0)
  // The case is configuration and stays; only its results are data with an age.
  expect(await stores.agentTests.listCases(agent.id)).toHaveLength(1)
  expect(await stores.artifactStore.inventory()).toHaveLength(0)
  expect([...ctx.storage.keys].filter((key) => key !== LEDGER_KEY)).toHaveLength(0)
  expect(await ctx.storage.files.get(made.fileKey)).toBeUndefined()

  // Each deletion is recorded, without content.
  const audit = (await admin.client.audit.config({})).items.filter((item) => item.type.startsWith("config.retention."))
  const deleted = audit.filter((item) => item.type === "config.retention.deleted").map((item) => item.target)
  expect(deleted).toEqual(expect.arrayContaining([made.sessionID, made.runID]))
  expect(deleted).toHaveLength(6)
  expect(JSON.stringify(audit)).not.toContain("MARKER")
  // The list that outlives a database restore names IDs only.
  expect(await (await ctx.storage.files.get(LEDGER_KEY))!.text()).not.toContain("MARKER")
}

test("preview, then apply, deletes exactly what was named", async () => {
  await scenario(memoryStores())
})

test.skipIf(!postgresURL)("PostgreSQL: preview, then apply, deletes exactly what was named", async () => {
  await using database = await tmpDatabase()
  const { sql, stores } = await postgresStores(database.url)
  // Installed before the agent below, so the new-agent rule applies as on a real install.
  await scenario(stores)
  await cleanup.splice(0)[0]!()
  await sql.close()
})

test("a hold keeps what a person deletes, for its owner only, until it is released", async () => {
  const ctx = await start(memoryStores())
  const who = await people(ctx)
  const { admin, second, person } = who
  const agent = await admin.client.agent.create({ name: "helper", prompt: "Help." })
  await admin.client.agent.publish(agent.id, {})
  const made = await content(ctx, who, agent.id)
  const namespace = `user:${person.account.id}`
  const memory = await ctx.app.memoryStore.save(namespace, "MARKER memory", {
    source: { by: "user", userID: person.account.id },
  })
  // Until a policy is saved or a hold placed, an older files age limit keeps working as before.
  expect(await ctx.app.retention.legacyPaused()).toBe(false)
  await apply(admin, POLICY)
  expect(await ctx.app.retention.legacyPaused()).toBe(true)
  const hold = await admin.client.retention.placeHold({
    target: { kind: "user", id: person.account.id },
    reason: "Dispute",
  })

  // The policy leaves what is held.
  ctx.clock.offset = 90 * DAY
  const preview = await admin.client.retention.preview()
  expect(preview.counts).toMatchObject({ chats: 0, files: 0, memories: 0, runs: 1 })
  expect(preview.held).toBe(3)

  // The person's own delete hides it from them and everyone but the owner.
  await person.client.session.remove(made.sessionID)
  await person.client.memory.remove(memory.id, { purge: true })
  await expect(person.client.session.get(made.sessionID)).rejects.toThrow()
  await expect(second.client.session.get(made.sessionID)).rejects.toThrow()
  expect(await person.client.memory.list()).toHaveLength(0)
  await expect(second.client.retention.held(hold.id)).rejects.toThrow("owner")
  await expect(person.client.retention.held(hold.id)).rejects.toThrow()
  await expect(second.client.retention.releaseHold(hold.id)).rejects.toThrow("owner")
  const items = await admin.client.retention.held(hold.id)
  expect(items.map((item) => item.kind).toSorted()).toEqual(["chat", "memory"])
  expect(JSON.stringify(items)).toContain("MARKER chat text")
  const chat = items.find((item) => item.kind === "chat")!
  const blob = await admin.client.retention.heldFile(hold.id, chat.id, chat.files[0]!.id)
  expect(await blob.text()).toBe("MARKER file")
  expect(ctx.storage.keys.has(made.fileKey)).toBe(true)
  expect((await admin.client.retention.preview()).counts).toMatchObject({ files: 0, heldCopies: 0 })

  // Released: the copies are deleted by the next confirmed preview, not before.
  await admin.client.retention.releaseHold(hold.id)
  expect(await ctx.retention.items()).toHaveLength(2)
  const result = await apply(admin)
  expect(result.counts).toMatchObject({ heldCopies: 2, files: 1 })
  expect(await ctx.retention.items()).toHaveLength(0)
  expect(ctx.storage.keys.has(made.fileKey)).toBe(false)
})

/** The same people, signed in to another server on the same accounts. */
const signedIn = (url: string, who: People) => ({
  admin: { ...who.admin, client: Client.create({ baseUrl: url, token: who.admin.token }) },
  person: { ...who.person, client: Client.create({ baseUrl: url, token: who.person.token }) },
})

test("shared agents made since the policy have no memory until a period is chosen", async () => {
  const ctx = await start(memoryStores())
  const { admin, person } = await people(ctx)
  const agent = await admin.client.agent.create({ name: "helper", prompt: "Help." })
  const namespace = Memory.sharedNamespace(agent.id)
  expect(await person.client.retention.memoryRule({ agentID: agent.id })).toMatchObject({ off: "period_not_set" })
  await expect(ctx.app.memoryStore.save(namespace, "A fact", { source: { by: "maintainer" } })).rejects.toThrow(
    "how long memory is kept",
  )
  await apply(admin, { ...POLICY, memory: days(30) })
  expect((await person.client.retention.memoryRule({ agentID: agent.id })).off).toBeUndefined()
  const saved = await ctx.app.memoryStore.save(namespace, "A fact", { source: { by: "maintainer" } })
  // The period is the latest an entry may expire, whatever was asked for.
  const longer = await ctx.app.memoryStore.save(namespace, "Another", {
    source: { by: "maintainer" },
    expiresAt: new Date(Date.now() + 900 * DAY).toISOString(),
  })
  for (const entry of [saved, longer])
    expect(Date.parse(entry.expiresAt!)).toBeLessThanOrEqual(Date.now() + 30 * DAY + 60_000)
})

test("a tighter memory rule wins, and reaches stored memory after a preview", async () => {
  const ctx = await start(memoryStores())
  const { admin, person } = await people(ctx)
  await apply(admin, POLICY)
  const namespace = `user:${person.account.id}`
  const source = { by: "user" as const, userID: person.account.id }
  await ctx.app.memoryStore.save(namespace, "Likes short answers", { kind: "preference", source })
  await ctx.app.memoryStore.save(namespace, "Works in finance", { kind: "fact", source })
  const tighter = { ...POLICY, memoryRules: { ...POLICY.memoryRules, kinds: ["preference" as const] } }

  expect((await admin.client.retention.preview({ policy: tighter })).counts.memories).toBe(1)
  expect(await person.client.memory.list()).toHaveLength(2)
  await apply(admin, tighter)
  expect((await person.client.memory.list()).map((entry) => entry.kind)).toEqual(["preference"])
  await expect(ctx.app.memoryStore.save(namespace, "Another fact", { kind: "fact", source })).rejects.toThrow(
    "does not allow",
  )
})

test("only administrators reach the policy and holds", async () => {
  const ctx = await start(memoryStores())
  const { person } = await people(ctx)
  await expect(person.client.retention.get()).rejects.toThrow()
  await expect(person.client.retention.preview({ policy: POLICY })).rejects.toThrow()
  await expect(person.client.retention.holds()).rejects.toThrow()
  expect(await person.client.retention.memoryRule()).toMatchObject({ period: null })
})

test.skipIf(!postgresURL)(
  "PostgreSQL: after restoring a backup, later deletions and holds are applied before use",
  async () => {
    await using database = await tmpDatabase()
    const storage = objects()
    const identity = IdentityStore.memory()
    const first = await postgresStores(database.url)
    const ctx = await start(first.stores, storage, identity)
    const who = await people(ctx)
    const agent = await who.admin.client.agent.create({ name: "helper", prompt: "Help." })
    await who.admin.client.agent.publish(agent.id, {})
    const gone = await content(ctx, who, agent.id)
    const kept = await content(ctx, who, agent.id)
    await ctx.stop()
    cleanup.length = 0
    await first.sql.close()

    // The backup: a copy of the database as it is now.
    const admin = new SQL(postgresURL!)
    const name = new URL(database.url).pathname.slice(1)
    const backup = `${name}_backup`
    await admin.unsafe(`CREATE DATABASE ${backup} TEMPLATE ${name}`)
    cleanup.push(async () => {
      await admin.unsafe(`DROP DATABASE IF EXISTS ${backup} WITH (FORCE)`)
      await admin.close()
    })

    const live = await postgresStores(database.url)
    const running = await start(live.stores, storage, identity)
    const after = signedIn(running.url, who)
    await after.person.client.session.remove(gone.sessionID)
    await after.admin.client.retention.placeHold({
      target: { kind: "session", id: kept.sessionID },
      reason: "Dispute",
    })
    await after.person.client.session.remove(kept.sessionID)
    await running.stop()
    await live.sql.close()

    const url = new URL(database.url)
    url.pathname = `/${backup}`
    const restored = await postgresStores(url.href)
    const again = await start(restored.stores, storage, identity)
    expect(await restored.stores.runs.getSession(gone.sessionID)).toBeDefined()
    expect(await again.app.retention.replay()).toBeGreaterThan(0)
    expect(await restored.stores.runs.getSession(gone.sessionID)).toBeUndefined()
    expect(await restored.stores.runs.get(gone.chatRunID)).toBeUndefined()
    expect(storage.keys.has(gone.fileKey)).toBe(false)
    // The hold came back with the ledger, so its chat was copied again and its file stayed.
    expect(await restored.stores.retention.items()).toMatchObject([{ sourceID: kept.sessionID, kind: "chat" }])
    expect(storage.keys.has(kept.fileKey)).toBe(true)
    expect(await again.app.retention.replay()).toBe(0)
    await again.stop()
    cleanup.splice(0, cleanup.length - 1)
    await restored.sql.close()
  },
  30_000,
)
