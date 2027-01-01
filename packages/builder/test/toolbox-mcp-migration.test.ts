import { SQL } from "bun"
import { expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { Migrations } from "@xone/agent/store/migrations"
import { Tool } from "@xone/agent/tool"
import { AgentSpec } from "@xone/contracts/agent-spec"
import { Id } from "@xone/contracts/id"
import { Settings } from "@xone/contracts/settings"
import { Toolbox } from "@xone/contracts/toolbox"

import { tmpDatabase, url } from "../../agent/test/lib/postgres"
import { PostgresAgentStore } from "../src/agent-store/postgres"
import { Builder } from "../src/builder"
import { FileStore } from "../src/file-store"
import { Hash } from "../src/hash"
import { PostgresRegistryStore } from "../src/registry-store/postgres"
import { PostgresToolboxStore } from "../src/toolbox-store/postgres"
import { httpMcp } from "./lib/http-mcp"

/** The schema before the MCP migration steps were appended. */
async function applyLegacySchema(sql: SQL) {
  await Migrations.applyAll(sql, [
    { scope: PostgresAgentStore.migration.scope, steps: PostgresAgentStore.migration.steps.slice(0, 3) },
    { scope: PostgresRegistryStore.migration.scope, steps: PostgresRegistryStore.migration.steps.slice(0, 4) },
    { scope: PostgresToolboxStore.migration.scope, steps: PostgresToolboxStore.migration.steps.slice(0, 3) },
  ])
}

async function applyAll(sql: SQL) {
  await Migrations.applyAll(sql, [
    PostgresAgentStore.migration,
    PostgresRegistryStore.migration,
    PostgresToolboxStore.migration,
  ])
}

async function seedLegacyItem(
  sql: SQL,
  options: {
    id: string
    name: string
    description: string
    spec: Record<string, unknown>
    category?: string
    now?: string
  },
) {
  const now = options.now ?? new Date().toISOString()
  const category = options.category ?? "tools"
  const item = {
    id: options.id,
    kind: "mcp",
    name: options.name,
    category,
    description: options.description,
    spec: options.spec,
    createdAt: now,
    updatedAt: now,
  }
  await sql`INSERT INTO registry_item (id, kind, name, category, item, created_at, updated_at)
    VALUES (${options.id}, 'mcp', ${options.name}, ${category}, ${JSON.stringify(item)}::text::json,
      ${now}::timestamptz, ${now}::timestamptz)`
}

function baseline(name: string, description: string, remoteName: string): Toolbox.Definition {
  return Toolbox.Definition.parse({
    name,
    description,
    parameters: { type: "object" },
    strict: false,
    remoteName,
  })
}

async function seedLegacyReview(
  sql: SQL,
  options: {
    serverID: string
    serverName: string
    serverDescription: string
    definition: Toolbox.Definition
    current?: Toolbox.Definition
    state: "approved" | "changed" | "pending"
  },
) {
  const current = options.current ?? options.definition
  await sql`INSERT INTO mcp_tool_review
    (server_id, tool_name, server_name, remote_name, baseline, current, baseline_hash, current_hash, state)
    VALUES (${options.serverID}, ${options.definition.name}, ${options.serverName}, ${options.definition.remoteName!},
      ${JSON.stringify(options.definition)}::text::json, ${JSON.stringify(current)}::text::json,
      ${Tool.hash(options.definition)}, ${Tool.hash(current)}, ${options.state})`
}

/** Written as the legacy schema stored it: today's store names columns that schema does not have yet. */
async function seedLegacyAgent(sql: SQL, agent: AgentSpec.Info) {
  await sql`INSERT INTO agent (id, name, spec) VALUES (${agent.id}, ${agent.name}, ${JSON.stringify(agent)}::text::json)`
}

async function tableExists(sql: SQL, table: string) {
  const [row] = await sql`SELECT to_regclass(${table}) AS name`
  return row?.name !== null && row?.name !== undefined
}

test.skipIf(!url)("PostgreSQL migrates registry MCP items and agent McpRefs to published toolboxes", async () => {
  await using database = await tmpDatabase()
  const sql = new SQL(database.url)
  try {
    await applyLegacySchema(sql)
    const now = new Date().toISOString()
    const serverID = Id.create("mcp")
    const stdioID = Id.create("mcp")
    const toolboxID = serverID.replace(/^mcp_/, "tbx_")
    const existingToolboxID = Id.create("toolbox")
    const transport = {
      type: "http" as const,
      url: "http://127.0.0.1:1/mcp",
      headers: { "x-key": "value", authorization: "Bearer ${env:TOKEN}" },
    }
    await seedLegacyItem(sql, {
      id: serverID,
      name: "echo",
      description: "Echo server.",
      spec: { prefix: "echo", transport },
      now,
    })
    await seedLegacyItem(sql, {
      id: stdioID,
      name: "local",
      description: "Legacy stdio.",
      spec: { prefix: "local", transport: { type: "stdio", command: "echo", args: ["hi"], env: {} } },
      now,
    })
    const ping = baseline("echo_ping", "[echo] Answer.", "ping")
    const dotted = baseline("echo_a_b", "[echo] Dotted.", "a.b")
    const hidden = baseline("echo_hidden", "[echo] Hidden.", "hidden")
    await seedLegacyReview(sql, {
      serverID,
      serverName: "echo",
      serverDescription: "Echo server.",
      definition: ping,
      state: "approved",
    })
    await seedLegacyReview(sql, {
      serverID,
      serverName: "echo",
      serverDescription: "Echo server.",
      definition: dotted,
      state: "approved",
    })
    await seedLegacyReview(sql, {
      serverID,
      serverName: "echo",
      serverDescription: "Echo server.",
      definition: hidden,
      state: "pending",
    })
    const agent = AgentSpec.Info.parse({
      id: Id.create("agent"),
      name: "assistant",
      prompt: "Use echo.",
      permission: { write_file: { "report*.md": "deny", "*": "allow" } },
      tools: [
        { mcp: serverID, tools: ["ping", "a_b"] },
        { toolbox: existingToolboxID, version: 3, tools: ["keep"], discover: true },
      ],
    })
    await seedLegacyAgent(sql, agent)

    await applyAll(sql)

    const state = await PostgresToolboxStore.connect(sql).load()
    const head = state.heads.find((entry) => entry.id === toolboxID)
    expect(head).toMatchObject({
      id: toolboxID,
      name: "echo",
      enabled: true,
      draftVersion: 1,
      publishedVersion: 1,
      ownerID: null,
      envFallback: true,
      deletedAt: null,
    })
    expect(state.heads.some((entry) => entry.id === stdioID.replace(/^mcp_/, "tbx_"))).toBe(false)
    const versions = state.versions.filter((entry) => entry.id === toolboxID)
    expect(versions).toHaveLength(1)
    const expectedSpec = Toolbox.Spec.parse({
      name: "echo",
      description: "Echo server.",
      category: "tools",
      prefix: "echo",
      enabled: true,
      sources: [{ type: "mcp", transport }],
    })
    expect(versions[0]).toMatchObject({
      id: toolboxID,
      version: 1,
      status: "published",
      note: null,
      revertedFrom: null,
      ownerID: null,
      envFallback: true,
      spec: expectedSpec,
      hash: Hash.toolboxSpec(expectedSpec),
    })
    expect(
      state.snapshots
        .filter((entry) => entry.toolboxID === toolboxID && entry.version === 1)
        .map(({ toolName, definition, hash }) => ({ toolName, definition, hash })),
    ).toEqual([
      { toolName: "echo_a_b", definition: dotted, hash: Tool.hash(dotted) },
      { toolName: "echo_ping", definition: ping, hash: Tool.hash(ping) },
    ])
    expect(await PostgresRegistryStore.connect(sql).list()).toEqual([])
    expect(await tableExists(sql, "mcp_tool_review")).toBe(false)

    const migrated = (await PostgresAgentStore.connect(sql).list()).find((entry) => entry.id === agent.id)
    expect(migrated).toEqual({
      ...agent,
      tools: [
        { toolbox: toolboxID, version: 1, tools: ["ping", "a.b"] },
        { toolbox: existingToolboxID, version: 3, tools: ["keep"], discover: true },
      ],
    })
    expect(Object.keys(migrated!.permission.write_file as Record<string, unknown>)).toEqual(["report*.md", "*"])
    const migratedVersions = await PostgresAgentStore.connect(sql).versions(agent.id)
    expect(migratedVersions).toHaveLength(1)
    expect(migratedVersions[0]!.spec.tools).toEqual([
      { toolbox: toolboxID, version: 1, tools: ["ping", "a.b"] },
      { toolbox: existingToolboxID, version: 3, tools: ["keep"], discover: true },
    ])
    expect(migratedVersions[0]!.hash).toBe(Hash.sha256(migratedVersions[0]!.spec))
  } finally {
    await sql.close()
  }
})

test.skipIf(!url)("migrated MCP toolboxes compile and run agents from their snapshots", async () => {
  await using remote = httpMcp({ names: () => ["ping", "a.b"] })
  await using database = await tmpDatabase()
  const directory = await mkdtemp(path.join(tmpdir(), "xone-mcp-migration-"))
  const sql = new SQL(database.url)
  try {
    await applyLegacySchema(sql)
    const serverID = Id.create("mcp")
    const agentID = Id.create("agent")
    await seedLegacyItem(sql, {
      id: serverID,
      name: "echo",
      description: "Echo.",
      spec: { prefix: "echo", transport: { type: "http", url: remote.url } },
    })
    const ping = baseline("echo_ping", "[echo] Answer.", "ping")
    const dotted = baseline("echo_a_b", "[echo] Answer.", "a.b")
    await seedLegacyReview(sql, {
      serverID,
      serverName: "echo",
      serverDescription: "Echo.",
      definition: ping,
      state: "approved",
    })
    await seedLegacyReview(sql, {
      serverID,
      serverName: "echo",
      serverDescription: "Echo.",
      definition: dotted,
      state: "approved",
    })
    await seedLegacyAgent(
      sql,
      AgentSpec.Info.parse({
        id: agentID,
        name: "assistant",
        prompt: "Ping.",
        tools: [{ mcp: serverID, tools: ["ping", "a_b"] }],
      }),
    )

    await applyAll(sql)
    const toolboxID = serverID.replace(/^mcp_/, "tbx_")
    const migrated = (await PostgresAgentStore.connect(sql).list()).find((entry) => entry.id === agentID)
    expect(migrated!.tools).toEqual([{ toolbox: toolboxID, version: 1, tools: ["ping", "a.b"] }])
    const versions = await PostgresAgentStore.connect(sql).versions(agentID)
    expect(versions.map((version) => version.spec.tools)).toEqual([
      [{ toolbox: toolboxID, version: 1, tools: ["ping", "a.b"] }],
    ])
    expect(versions[0]!.hash).toBe(Hash.sha256(versions[0]!.spec))
    const registry = PostgresRegistryStore.connect(sql)
    const registryState = await registry.state()
    await registry.setSettings(
      Settings.Info.parse({
        permission: { echo_a_b: "allow" },
        registry: { allowEnv: [] },
        egress: { approvedInternalHosts: ["127.0.0.1"] },
      }),
      registryState.settings.revision,
    )
    const config = await Config.load({ directory })
    const scripted = ScriptedModel.create([{ calls: [{ name: "echo_a_b", arguments: {} }] }, { text: "Done." }])
    const builder = await Builder.create(config, {
      newInstallMode: "observe",
      agents: PostgresAgentStore.connect(sql),
      registry,
      toolboxes: PostgresToolboxStore.connect(sql),
      files: FileStore.memory(),
      native: { workspaceDir: path.join(directory, "workspace") },
      runs: Store.memory(),
      model: scripted.model,
    })
    try {
      const detail = builder.agents.get(agentID)!
      expect(detail.errors).toEqual([])
      expect(
        builder.engine.agents
          .get(agentID)!
          .tools.map((tool) => tool.name)
          .toSorted(),
      ).toEqual(["echo_a_b", "echo_ping"])
      const run = await builder.engine.run({ task: "ping", agentID })
      expect(run.status).toBe("completed")
      expect(remote.called).toEqual(["a.b"])
    } finally {
      await builder.close()
    }
  } finally {
    await sql.close()
    await rm(directory, { recursive: true, force: true })
  }
})

async function seedLegacyItemAndAgent(sql: SQL, url: string) {
  const serverID = Id.create("mcp")
  const agentID = Id.create("agent")
  await seedLegacyItem(sql, {
    id: serverID,
    name: "echo",
    description: "Echo.",
    spec: { prefix: "echo", transport: { type: "http", url } },
  })
  await seedLegacyAgent(
    sql,
    AgentSpec.Info.parse({
      id: agentID,
      name: "assistant",
      prompt: "Ping.",
      tools: [{ mcp: serverID, tools: ["ping"] }],
    }),
  )
  return { serverID, agentID }
}

async function expectRetiredAgentFails(sql: SQL, agentID: string) {
  const registry = PostgresRegistryStore.connect(sql)
  const registryState = await registry.state()
  await registry.setSettings(
    Settings.Info.parse({
      permission: { echo_ping: "allow" },
      registry: { allowEnv: [] },
      egress: { approvedInternalHosts: ["127.0.0.1"] },
    }),
    registryState.settings.revision,
  )
  const directory = await mkdtemp(path.join(tmpdir(), "xone-mcp-migration-"))
  const config = await Config.load({ directory })
  const builder = await Builder.create(config, {
    newInstallMode: "observe",
    agents: PostgresAgentStore.connect(sql),
    registry,
    toolboxes: PostgresToolboxStore.connect(sql),
    files: FileStore.memory(),
    native: { workspaceDir: path.join(directory, "workspace") },
    runs: Store.memory(),
    model: ScriptedModel.create([]).model,
  })
  try {
    const detail = builder.agents.get(agentID)!
    expect(detail.errors).toEqual([
      expect.objectContaining({
        path: ["tools", 0, "mcp"],
        message: expect.stringContaining("no longer supported"),
      }),
    ])
  } finally {
    await builder.close()
    await rm(directory, { recursive: true, force: true })
  }
}

test.skipIf(!url)(
  "legacy HTTP MCP items without review rows are removed and McpRefs become compile errors",
  async () => {
    await using remote = httpMcp({ names: () => ["ping"] })
    await using database = await tmpDatabase()
    const sql = new SQL(database.url)
    try {
      await applyLegacySchema(sql)
      const { serverID, agentID } = await seedLegacyItemAndAgent(sql, remote.url)

      await applyAll(sql)

      const toolboxID = serverID.replace(/^mcp_/, "tbx_")
      expect((await PostgresToolboxStore.connect(sql).load()).heads.some((head) => head.id === toolboxID)).toBe(false)
      const stored = (await PostgresAgentStore.connect(sql).list()).find((entry) => entry.id === agentID)
      expect(stored!.tools).toEqual([{ mcp: serverID, tools: ["ping"] }])
      expect(await PostgresRegistryStore.connect(sql).list()).toEqual([])
      expect(await tableExists(sql, "mcp_tool_review")).toBe(false)
      await expectRetiredAgentFails(sql, agentID)
      expect(remote.called).toEqual([])
    } finally {
      await sql.close()
    }
  },
)

test.skipIf(!url)("servers with changed MCP review rows keep McpRefs while clean servers migrate", async () => {
  await using remote = httpMcp({ names: () => ["ping"] })
  await using database = await tmpDatabase()
  const sql = new SQL(database.url)
  try {
    await applyLegacySchema(sql)
    const now = new Date().toISOString()
    const { serverID, agentID } = await seedLegacyItemAndAgent(sql, remote.url)
    const cleanID = Id.create("mcp")
    await seedLegacyItem(sql, {
      id: cleanID,
      name: "clean",
      description: "Clean.",
      spec: { prefix: "clean", transport: { type: "http", url: remote.url } },
      now,
    })
    const ping = baseline("echo_ping", "[echo] Answer.", "ping")
    const addBaseline = baseline("echo_add", "[echo] Old add.", "add")
    const addCurrent = baseline("echo_add", "[echo] Changed add.", "add")
    await seedLegacyReview(sql, {
      serverID,
      serverName: "echo",
      serverDescription: "Echo.",
      definition: ping,
      state: "approved",
    })
    await seedLegacyReview(sql, {
      serverID,
      serverName: "echo",
      serverDescription: "Echo.",
      definition: addBaseline,
      current: addCurrent,
      state: "changed",
    })
    const cleanPing = baseline("clean_ping", "[clean] Answer.", "ping")
    await seedLegacyReview(sql, {
      serverID: cleanID,
      serverName: "clean",
      serverDescription: "Clean.",
      definition: cleanPing,
      state: "approved",
    })

    await applyAll(sql)

    const toolboxID = serverID.replace(/^mcp_/, "tbx_")
    const heads = (await PostgresToolboxStore.connect(sql).load()).heads
    expect(heads.some((head) => head.id === toolboxID)).toBe(false)
    expect(heads.some((head) => head.id === cleanID.replace(/^mcp_/, "tbx_"))).toBe(true)
    const stored = (await PostgresAgentStore.connect(sql).list()).find((entry) => entry.id === agentID)
    expect(stored!.tools).toEqual([{ mcp: serverID, tools: ["ping"] }])
    expect(await PostgresRegistryStore.connect(sql).list()).toEqual([])
    await expectRetiredAgentFails(sql, agentID)
  } finally {
    await sql.close()
  }
})

test.skipIf(!url)(
  "direct upgrade before mcp_tool_review exists retires the registry item and keeps McpRefs as errors",
  async () => {
    await using remote = httpMcp({ names: () => ["ping"] })
    await using database = await tmpDatabase()
    const sql = new SQL(database.url)
    try {
      await Migrations.applyAll(sql, [
        { scope: PostgresAgentStore.migration.scope, steps: PostgresAgentStore.migration.steps.slice(0, 3) },
        { scope: PostgresRegistryStore.migration.scope, steps: PostgresRegistryStore.migration.steps.slice(0, 4) },
        { scope: PostgresToolboxStore.migration.scope, steps: PostgresToolboxStore.migration.steps.slice(0, 1) },
      ])
      const { serverID, agentID } = await seedLegacyItemAndAgent(sql, remote.url)

      await applyAll(sql)

      const toolboxID = serverID.replace(/^mcp_/, "tbx_")
      expect((await PostgresToolboxStore.connect(sql).load()).heads.some((head) => head.id === toolboxID)).toBe(false)
      const stored = (await PostgresAgentStore.connect(sql).list()).find((entry) => entry.id === agentID)
      expect(stored!.tools).toEqual([{ mcp: serverID, tools: ["ping"] }])
      expect(await PostgresRegistryStore.connect(sql).list()).toEqual([])
      expect(await tableExists(sql, "mcp_tool_review")).toBe(false)
      await expectRetiredAgentFails(sql, agentID)
    } finally {
      await sql.close()
    }
  },
)
