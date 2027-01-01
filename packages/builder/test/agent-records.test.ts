import { describe, expect, test } from "bun:test"
import { SQL } from "bun"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { tmpDatabase } from "../../agent/test/lib/postgres"
import { PostgresAgentRecordStore } from "../src/agent-record-store/postgres"
import { PostgresAgentStore } from "../src/agent-store/postgres"
import { PostgresRegistryStore } from "../src/registry-store/postgres"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentSpec } from "@xone/contracts/agent-spec"
import { Id } from "@xone/contracts/id"
import { Settings } from "@xone/contracts/settings"

import { AgentRecordStore } from "../src/agent-record-store"
import { AgentRecords } from "../src/agent-records"
import { AgentStore } from "../src/agent-store"
import { Builder } from "../src/builder"
import { FileStore } from "../src/file-store"
import { Hash } from "../src/hash"
import { RegistryStore } from "../src/registry-store"
import { Revision } from "../src/revision"
import { publishNative } from "./lib/native"

const admin = {
  id: Id.create("user"),
  email: "admin@example.test",
  name: "Admin",
  role: "admin" as const,
}
const person = {
  id: Id.create("user"),
  email: "ada@example.test",
  name: "Ada",
  role: "contributor" as const,
}
const disabled = {
  id: Id.create("user"),
  email: "old@example.test",
  name: "Old",
  role: "contributor" as const,
}
const service = {
  id: Id.create("user"),
  email: "bot@example.test",
  name: "Bot",
  role: "contributor" as const,
}

async function setup(
  options: {
    newInstallMode?: "observe" | "enforce"
    agents?: AgentStore.Store
    registry?: RegistryStore.Store
    records?: AgentRecordStore.Store
    accounts?: {
      id: string
      name: string
      email: string
      role: "admin" | "contributor"
      disabled: boolean
      service?: boolean
    }[]
  } = {},
) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-agent-records-"))
  const config = await Config.load({ directory })
  const agents = options.agents ?? AgentStore.memory()
  const registry = options.registry ?? RegistryStore.memory()
  const records = options.records ?? AgentRecordStore.memory()
  const builder = await Builder.create(config, {
    newInstallMode: options.newInstallMode ?? "observe",
    agents,
    registry,
    files: FileStore.memory(),
    runs: Store.memory(),
    native: { workspaceDir: path.join(directory, "workspace") },
    model: ScriptedModel.create([]).model,
    agentRecords: records,
    ...(options.accounts ? { listAccounts: async () => options.accounts! } : {}),
  })
  return {
    builder,
    agents,
    registry,
    records,
    [Symbol.asyncDispose]: async () => {
      await builder.close()
      await rm(directory, { recursive: true, force: true })
    },
  }
}

describe("agent records", () => {
  test("a new install starts governance in enforce and stores a record for each new agent", async () => {
    await using ctx = await setup({
      newInstallMode: "enforce",
      accounts: [{ ...admin, disabled: false }],
    })
    expect(ctx.builder.settings.get().governance.mode).toBe("enforce")
    const created = await ctx.builder.agents.create(
      { ...AgentSpec.Input.parse({ name: "helper", prompt: "Help." }), ownerID: admin.id, purpose: "Help people." },
      admin,
    )
    if (!("spec" in created)) throw new Error(JSON.stringify(created))
    const record = ctx.builder.agentRecords.get(created.spec.id, admin)
    expect(record).toMatchObject({
      agentID: created.spec.id,
      scope: "company",
      state: "active",
      ownerID: admin.id,
      ownerConfirmedAt: null,
      purpose: "Help people.",
      riskTier: null,
      actsAs: "user",
    })
    const draft = await ctx.builder.agents.createDraft(
      {
        ...AgentSpec.Input.parse({ name: "sketch", prompt: "Draft." }),
        ownerID: admin.id,
        purpose: "Sketch.",
      },
      admin,
    )
    if (!("spec" in draft)) throw new Error(JSON.stringify(draft))
    expect(ctx.builder.agentRecords.get(draft.spec.id, admin)?.state).toBe("configuring")
  })

  test("backfills every stored agent and a second start writes nothing", async () => {
    const agents = AgentStore.memory()
    const registry = RegistryStore.memory()
    const records = AgentRecordStore.memory()
    await registry.setSettings(Settings.Info.parse({}), 0)
    const published = AgentSpec.Info.parse({
      id: Id.create("agent"),
      name: "published",
      prompt: "Published.",
    })
    const draftOnly = AgentSpec.Info.parse({
      id: Id.create("agent"),
      name: "draft-only",
      prompt: "Draft.",
    })
    const none = AgentSpec.Info.parse({ id: Id.create("agent"), name: "none", prompt: "None." })
    const onlyDisabled = AgentSpec.Info.parse({
      id: Id.create("agent"),
      name: "disabled",
      prompt: "Disabled.",
    })
    await agents.create(published)
    await agents.publish(published.id, { author: admin.id })
    await agents.saveMaintainers(published.id, [disabled.id, person.id, admin.id])
    await agents.create(draftOnly)
    await agents.saveMaintainers(draftOnly.id, [service.id, person.id])
    await agents.create(none)
    await agents.create(onlyDisabled)
    await agents.saveMaintainers(onlyDisabled.id, [disabled.id, service.id])
    const hash = (await agents.versions(published.id))[0]!.hash
    expect(hash).toBe(Hash.agent(published))

    const accounts = [
      { ...admin, disabled: false },
      { ...person, disabled: false },
      { ...disabled, disabled: true },
      { ...service, disabled: false, service: true },
    ]
    await using first = await setup({ agents, registry, records, accounts })
    expect(first.builder.settings.get().governance.mode).toBe("observe")
    expect(first.builder.agentRecords.list(admin)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          agentID: published.id,
          state: "active",
          ownerID: person.id,
          ownerConfirmedAt: null,
        }),
        expect.objectContaining({ agentID: draftOnly.id, state: "configuring", ownerID: person.id }),
        expect.objectContaining({ agentID: none.id, ownerID: null, state: "configuring" }),
        expect.objectContaining({ agentID: onlyDisabled.id, ownerID: null }),
      ]),
    )
    expect((await agents.versions(published.id))[0]!.hash).toBe(hash)
    const snapshot = await records.list()
    await first.builder.close()

    await using second = await setup({ agents, registry, records, accounts })
    expect(await records.list()).toEqual(snapshot)
    expect((await agents.versions(published.id))[0]!.hash).toBe(hash)
    expect(second.builder.agentRecords.get(published.id, admin)?.ownerID).toBe(person.id)
  })

  test("removing an agent drops its record and keeps the version hash out of the record", async () => {
    await using ctx = await setup({ accounts: [{ ...admin, disabled: false }] })
    const created = await ctx.builder.agents.create(
      { ...AgentSpec.Input.parse({ name: "temp", prompt: "Temp." }), ownerID: admin.id, purpose: "Temp." },
      admin,
    )
    if (!("spec" in created)) throw new Error(JSON.stringify(created))
    const exported = await ctx.builder.agents.export(created.spec.id, {}, admin)
    expect(JSON.stringify(exported)).not.toContain("ownerConfirmedAt")
    expect(await ctx.builder.agents.remove(created.spec.id, admin)).toBe(true)
    expect(ctx.builder.agentRecords.get(created.spec.id, admin)).toBeUndefined()
  })

  test("disabling an owner moves the agent to its backup or pauses it", async () => {
    const accounts = [
      { ...admin, disabled: false },
      { ...person, disabled: false },
      { id: Id.create("user"), name: "Bea", email: "bea@example.test", role: "contributor" as const, disabled: false },
    ]
    const backup = accounts[2]!
    await using ctx = await setup({ accounts })
    const kept = await ctx.builder.agents.create(
      {
        ...AgentSpec.Input.parse({ name: "kept", prompt: "Kept." }),
        ownerID: person.id,
        backupOwnerID: backup.id,
        purpose: "Keep going.",
      },
      admin,
    )
    const paused = await ctx.builder.agents.create(
      {
        ...AgentSpec.Input.parse({ name: "alone", prompt: "Alone." }),
        ownerID: person.id,
        purpose: "No backup.",
      },
      admin,
    )
    if (!("spec" in kept) || !("spec" in paused)) throw new Error("create failed")
    accounts[1]!.disabled = true
    const moved = await ctx.builder.agentRecords.handOver(person.id, admin)
    expect(moved).toHaveLength(2)
    expect(ctx.builder.agentRecords.get(kept.spec.id, admin)).toMatchObject({
      ownerID: backup.id,
      backupOwnerID: null,
      ownerConfirmedAt: null,
      state: "active",
    })
    expect(ctx.builder.agentRecords.get(paused.spec.id, admin)).toMatchObject({
      ownerID: person.id,
      state: "paused",
      statusReason: "The owner was disabled.",
    })
    expect(await ctx.builder.agentRecords.handOver(person.id, admin)).toEqual([])
    accounts[1]!.disabled = false
    expect(ctx.builder.agentRecords.get(kept.spec.id, admin)?.ownerID).toBe(backup.id)
    expect(ctx.builder.agentRecords.get(paused.spec.id, admin)?.state).toBe("paused")
  })

  test("a hand-over that loses a race on one record tries that agent again", async () => {
    const accounts = [
      { ...admin, disabled: false },
      { ...person, disabled: false },
    ]
    const records = AgentRecordStore.memory()
    let conflicts = 0
    await using ctx = await setup({
      accounts,
      records: {
        ...records,
        save: (...input) =>
          conflicts-- > 0 ? Promise.reject(new Revision.ConflictError("changed")) : records.save(...input),
      },
    })
    const created = await ctx.builder.agents.create(
      { ...AgentSpec.Input.parse({ name: "alone", prompt: "Alone." }), ownerID: person.id, purpose: "No backup." },
      admin,
    )
    if (!("spec" in created)) throw new Error("create failed")
    accounts[1]!.disabled = true
    conflicts = 1
    expect(await ctx.builder.agentRecords.handOver(person.id, admin)).toHaveLength(1)
    expect(ctx.builder.agentRecords.get(created.spec.id, admin)?.state).toBe("paused")
  })

  test("tightening a tier applies at once and loosening waits for a release", async () => {
    await using ctx = await setup({ accounts: [{ ...admin, disabled: false }] })
    const files = await publishNative(ctx.builder, { name: "files", tools: ["write_file"] })
    const created = await ctx.builder.agents.create(
      {
        ...AgentSpec.Input.parse({
          name: "helper",
          prompt: "Help.",
          tools: [{ toolbox: files.id, version: files.version }],
          permission: { write_file: "allow" },
        }),
        ownerID: admin.id,
        purpose: "Help people.",
      },
      admin,
    )
    if (!("spec" in created)) throw new Error(JSON.stringify(created))
    await ctx.builder.settings.update({ ...ctx.builder.settings.get(), governance: { mode: "enforce" } })
    const before = ctx.builder.agentRecords.get(created.spec.id, admin)!
    const tightened = await ctx.builder.agentRecords.setTier(
      created.spec.id,
      { riskTier: "read-only", expectedRevision: before.revision },
      admin,
    )
    if (!tightened || !("revision" in tightened)) throw new Error(JSON.stringify(tightened))
    expect(tightened).toMatchObject({ riskTier: "read-only", liveTier: "read-only" })
    expect(ctx.builder.engine.agents.get(created.spec.id)?.permission?.write_file).toBe("deny")
    const loosened = await ctx.builder.agentRecords.setTier(
      created.spec.id,
      { riskTier: "assisted", expectedRevision: tightened.revision },
      admin,
    )
    if (!loosened || !("revision" in loosened)) throw new Error(JSON.stringify(loosened))
    expect(loosened).toMatchObject({ riskTier: "assisted", liveTier: "read-only" })
    expect(ctx.builder.engine.agents.get(created.spec.id)?.permission?.write_file).toBe("deny")
    const report = (await ctx.builder.governance.observe(admin)).find((row) => row.agentID === created.spec.id)
    expect(report?.pendingRelease).toBe(true)
    const published = await ctx.builder.agents.publish(created.spec.id, {}, admin)
    if (!published || !("version" in published)) throw new Error(JSON.stringify(published))
    // Publishing is not a release under enforcement: the looser tier waits for a second person.
    expect(ctx.builder.agentRecords.get(created.spec.id, admin)?.liveTier).toBe("read-only")
    const second = { ...admin, id: Id.create("user"), name: "Second" }
    await ctx.builder.approvals.approve(`${created.spec.id}.${published.version.version}`, {}, second)
    expect(ctx.builder.agentRecords.get(created.spec.id, admin)).toMatchObject({
      riskTier: "assisted",
      liveTier: "assisted",
    })
    expect(ctx.builder.engine.agents.get(created.spec.id)?.permission?.write_file).toBe("ask")
  })

  test("proposed owner skips disabled people and service accounts", () => {
    expect(
      AgentRecords.proposedOwner(
        [disabled.id, service.id, person.id],
        [
          { id: disabled.id, disabled: true },
          { id: service.id, disabled: false, service: true },
          { id: person.id, disabled: false },
        ],
      ),
    ).toBe(person.id)
    expect(AgentRecords.proposedOwner([disabled.id], [{ id: disabled.id, disabled: true }])).toBeNull()
    expect(AgentRecords.proposedOwner([], [])).toBeNull()
  })

  test.skipIf(!process.env.XONE_TEST_DATABASE_URL)(
    "PostgreSQL backfill writes each record once and leaves version hashes unchanged",
    async () => {
      await using database = await tmpDatabase()
      const agents = await PostgresAgentStore.open(database.url)
      const records = await PostgresAgentRecordStore.open(database.url)
      const registry = RegistryStore.memory()
      await registry.setSettings(Settings.Info.parse({}), 0)
      const published = AgentSpec.Info.parse({
        id: Id.create("agent"),
        name: "published",
        prompt: "Published.",
      })
      await agents.create(published)
      await agents.publish(published.id, { author: admin.id })
      await agents.saveMaintainers(published.id, [person.id])
      const hash = (await agents.versions(published.id))[0]!.hash
      const accounts = [
        { ...admin, disabled: false },
        { ...person, disabled: false },
      ]
      await using first = await setup({ agents, registry, records, accounts })
      expect(first.builder.agentRecords.get(published.id, admin)).toMatchObject({
        ownerID: person.id,
        state: "active",
        ownerConfirmedAt: null,
      })
      const snapshot = await records.list()
      await first.builder.close()
      await using second = await setup({ agents, registry, records, accounts })
      expect(second.builder.agentRecords.list(admin)).toEqual(snapshot)
      expect((await agents.versions(published.id))[0]!.hash).toBe(hash)
      await agents.close()
      await records.close()
    },
  )
})

const adapters = [
  {
    name: "memory",
    skip: false,
    open: async () => ({
      agents: AgentStore.memory(),
      registry: RegistryStore.memory(),
      records: AgentRecordStore.memory(),
      [Symbol.asyncDispose]: async () => {},
    }),
  },
  {
    name: "PostgreSQL",
    skip: !process.env.XONE_TEST_DATABASE_URL,
    open: async () => {
      const database = await tmpDatabase()
      const agents = await PostgresAgentStore.open(database.url)
      const registry = await PostgresRegistryStore.open(database.url)
      const records = await PostgresAgentRecordStore.open(database.url)
      return {
        agents,
        registry,
        records,
        [Symbol.asyncDispose]: async () => {
          await Promise.all([agents.close(), registry.close?.(), records.close()])
          await database[Symbol.asyncDispose]()
        },
      }
    },
  },
]

for (const adapter of adapters) {
  describe.skipIf(adapter.skip)(`MCP serving default, ${adapter.name} stores`, () => {
    const agent = () => AgentSpec.Info.parse({ id: Id.create("agent"), name: "existing", prompt: "Help." })

    test("a new install starts with MCP off, and an admin's choice survives restarts", async () => {
      await using stores = await adapter.open()
      await using first = await setup(stores)
      expect(first.builder.settings.get().mcpServer.enabled).toBe(false)
      await first.builder.agents.create(AgentSpec.Input.parse({ name: "helper", prompt: "Help." }), admin)

      await using second = await setup(stores)
      expect(second.builder.settings.get().mcpServer.enabled).toBe(false)
      const current = second.builder.settings.get()
      await second.builder.settings.update({ ...current, mcpServer: { ...current.mcpServer, enabled: true } }, admin)

      await using third = await setup(stores)
      expect(third.builder.settings.get().mcpServer.enabled).toBe(true)
    })

    test("an existing install that never saved any setting keeps serving MCP", async () => {
      await using stores = await adapter.open()
      await stores.agents.create(agent())
      await using ctx = await setup(stores)
      expect(ctx.builder.settings.get().mcpServer.enabled).toBe(true)
    })

    test("an existing install that turned MCP off stays off", async () => {
      await using stores = await adapter.open()
      await stores.agents.create(agent())
      const settings = Settings.Info.parse({ mcpServer: { enabled: false } })
      await stores.registry.setSettings(settings, 0)
      await using ctx = await setup(stores)
      expect(ctx.builder.settings.get().mcpServer.enabled).toBe(false)
    })
  })
}

test.skipIf(!process.env.XONE_TEST_DATABASE_URL)(
  "PostgreSQL settings saved without an MCP section keep MCP served",
  async () => {
    await using database = await tmpDatabase()
    const registry = await PostgresRegistryStore.open(database.url)
    await registry.setSettings(Settings.Info.parse({}), 0)
    const sql = new SQL(database.url)
    await sql`UPDATE setting SET value = (value::jsonb - 'mcpServer')::json WHERE key = 'settings'`
    await sql.close()
    await using ctx = await setup({ registry })
    expect(ctx.builder.settings.get().mcpServer.enabled).toBe(true)
    await registry.close?.()
  },
)
