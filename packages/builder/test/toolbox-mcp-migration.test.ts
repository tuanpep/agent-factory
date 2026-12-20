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
import { Registry } from "@xone/contracts/registry"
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

function baseline(name: string, description: string, remoteName: string): Toolbox.Definition {
  return Toolbox.Definition.parse({
    name,
    description,
    parameters: { type: "object" },
    strict: false,
    remoteName,
  })
}

test.skipIf(!url)("PostgreSQL migrates registry MCP items and agent McpRefs to published toolboxes", async () => {
  await using database = await tmpDatabase()
  const sql = new SQL(database.url)
  try {
    await applyLegacySchema(sql)
    const registry = PostgresRegistryStore.connect(sql)
    const toolboxes = PostgresToolboxStore.connect(sql)
    const agents = PostgresAgentStore.connect(sql)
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
    const item = Registry.Item.parse({
      id: serverID,
      kind: "mcp",
      name: "echo",
      category: "tools",
      description: "Echo server.",
      spec: { prefix: "echo", transport },
      createdAt: now,
      updatedAt: now,
    })
    const stdio = Registry.Item.parse({
      id: stdioID,
      kind: "mcp",
      name: "local",
      category: "tools",
      description: "Legacy stdio.",
      spec: { prefix: "local", transport: { type: "stdio", command: "echo", args: ["hi"], env: {} } },
      createdAt: now,
      updatedAt: now,
    })
    await registry.create(item)
    await registry.create(stdio)
    const ping = baseline("echo_ping", "[echo] Answer.", "ping")
    const dotted = baseline("echo_a_b", "[echo] Dotted.", "a.b")
    const hidden = baseline("echo_hidden", "[echo] Hidden.", "hidden")
    const record = (definition: Toolbox.Definition, state: "approved" | "pending") => ({
      serverID,
      serverName: "echo",
      toolName: definition.name,
      remoteName: definition.remoteName!,
      baseline: definition,
      current: definition,
      baselineHash: Tool.hash(definition),
      currentHash: Tool.hash(definition),
      state,
      changedAt: null,
      reviewedAt: null,
      note: null,
    })
    await toolboxes.saveMcpDefinition(record(ping, "approved"))
    await toolboxes.saveMcpDefinition(record(dotted, "approved"))
    await toolboxes.saveMcpDefinition(record(hidden, "pending"))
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
    await agents.create(agent)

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
      hash: Hash.sha256(expectedSpec),
    })
    expect(
      state.snapshots
        .filter((entry) => entry.toolboxID === toolboxID && entry.version === 1)
        .map(({ toolName, definition, hash }) => ({ toolName, definition, hash })),
    ).toEqual([
      { toolName: "echo_a_b", definition: dotted, hash: Tool.hash(dotted) },
      { toolName: "echo_ping", definition: ping, hash: Tool.hash(ping) },
    ])
    expect((await PostgresRegistryStore.connect(sql).list()).map((entry) => entry.id)).toEqual([serverID, stdioID])

    const migrated = (await PostgresAgentStore.connect(sql).list()).find((entry) => entry.id === agent.id)
    expect(migrated).toEqual({
      ...agent,
      tools: [
        { toolbox: toolboxID, version: 1, tools: ["ping", "a.b"] },
        { toolbox: existingToolboxID, version: 3, tools: ["keep"], discover: true },
      ],
    })
    expect(Object.keys(migrated!.permission.write_file as Record<string, unknown>)).toEqual(["report*.md", "*"])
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
    const now = new Date().toISOString()
    const serverID = Id.create("mcp")
    const agentID = Id.create("agent")
    await PostgresRegistryStore.connect(sql).create(
      Registry.Item.parse({
        id: serverID,
        kind: "mcp",
        name: "echo",
        category: "tools",
        description: "Echo.",
        spec: { prefix: "echo", transport: { type: "http", url: remote.url } },
        createdAt: now,
        updatedAt: now,
      }),
    )
    const ping = baseline("echo_ping", "[echo] Answer.", "ping")
    const dotted = baseline("echo_a_b", "[echo] Answer.", "a.b")
    const toolboxes = PostgresToolboxStore.connect(sql)
    await toolboxes.saveMcpDefinition({
      serverID,
      serverName: "echo",
      toolName: ping.name,
      remoteName: ping.remoteName!,
      baseline: ping,
      current: ping,
      baselineHash: Tool.hash(ping),
      currentHash: Tool.hash(ping),
      state: "approved",
      changedAt: null,
      reviewedAt: null,
      note: null,
    })
    await toolboxes.saveMcpDefinition({
      serverID,
      serverName: "echo",
      toolName: dotted.name,
      remoteName: dotted.remoteName!,
      baseline: dotted,
      current: dotted,
      baselineHash: Tool.hash(dotted),
      currentHash: Tool.hash(dotted),
      state: "approved",
      changedAt: null,
      reviewedAt: null,
      note: null,
    })
    await PostgresAgentStore.connect(sql).create(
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
  const now = new Date().toISOString()
  const serverID = Id.create("mcp")
  const agentID = Id.create("agent")
  await PostgresRegistryStore.connect(sql).create(
    Registry.Item.parse({
      id: serverID,
      kind: "mcp",
      name: "echo",
      category: "tools",
      description: "Echo.",
      spec: { prefix: "echo", transport: { type: "http", url } },
      createdAt: now,
      updatedAt: now,
    }),
  )
  await PostgresAgentStore.connect(sql).create(
    AgentSpec.Info.parse({
      id: agentID,
      name: "assistant",
      prompt: "Ping.",
      tools: [{ mcp: serverID, tools: ["ping"] }],
    }),
  )
  return { serverID, agentID }
}

async function expectLegacyAgentRuns(sql: SQL, directory: string, agentID: string) {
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
  const config = await Config.load({ directory })
  const scripted = ScriptedModel.create([{ calls: [{ name: "echo_ping", arguments: {} }] }, { text: "Done." }])
  const builder = await Builder.create(config, {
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
    ).toEqual(["echo_ping"])
    const run = await builder.engine.run({ task: "ping", agentID })
    expect(run.status).toBe("completed")
  } finally {
    await builder.close()
  }
}

test.skipIf(!url)("legacy HTTP MCP items without review rows keep their item and McpRefs and still run", async () => {
  await using remote = httpMcp({ names: () => ["ping"] })
  await using database = await tmpDatabase()
  const directory = await mkdtemp(path.join(tmpdir(), "xone-mcp-migration-"))
  const sql = new SQL(database.url)
  try {
    await applyLegacySchema(sql)
    const { serverID, agentID } = await seedLegacyItemAndAgent(sql, remote.url)

    await applyAll(sql)

    const toolboxID = serverID.replace(/^mcp_/, "tbx_")
    expect((await PostgresToolboxStore.connect(sql).load()).heads.some((head) => head.id === toolboxID)).toBe(false)
    const stored = (await PostgresAgentStore.connect(sql).list()).find((entry) => entry.id === agentID)
    expect(stored!.tools).toEqual([{ mcp: serverID, tools: ["ping"] }])
    await expectLegacyAgentRuns(sql, directory, agentID)
    expect(remote.called).toEqual(["ping"])
    const after = await PostgresToolboxStore.connect(sql).load()
    expect(
      after.mcpDefinitions
        .filter((record) => record.serverID === serverID)
        .map((record) => ({ toolName: record.toolName, state: record.state })),
    ).toEqual([{ toolName: "echo_ping", state: "approved" }])
  } finally {
    await sql.close()
    await rm(directory, { recursive: true, force: true })
  }
})

test.skipIf(!url)("servers with changed MCP review rows stay legacy and keep their McpRefs", async () => {
  await using remote = httpMcp({ names: () => ["ping"] })
  await using database = await tmpDatabase()
  const directory = await mkdtemp(path.join(tmpdir(), "xone-mcp-migration-"))
  const sql = new SQL(database.url)
  try {
    await applyLegacySchema(sql)
    const now = new Date().toISOString()
    const { serverID, agentID } = await seedLegacyItemAndAgent(sql, remote.url)
    const cleanID = Id.create("mcp")
    await PostgresRegistryStore.connect(sql).create(
      Registry.Item.parse({
        id: cleanID,
        kind: "mcp",
        name: "clean",
        category: "tools",
        description: "Clean.",
        spec: { prefix: "clean", transport: { type: "http", url: remote.url } },
        createdAt: now,
        updatedAt: now,
      }),
    )
    const toolboxes = PostgresToolboxStore.connect(sql)
    const ping = baseline("echo_ping", "[echo] Answer.", "ping")
    const addBaseline = baseline("echo_add", "[echo] Old add.", "add")
    const addCurrent = baseline("echo_add", "[echo] Changed add.", "add")
    await toolboxes.saveMcpDefinition({
      serverID,
      serverName: "echo",
      toolName: ping.name,
      remoteName: ping.remoteName!,
      baseline: ping,
      current: ping,
      baselineHash: Tool.hash(ping),
      currentHash: Tool.hash(ping),
      state: "approved",
      changedAt: null,
      reviewedAt: null,
      note: null,
    })
    await toolboxes.saveMcpDefinition({
      serverID,
      serverName: "echo",
      toolName: addBaseline.name,
      remoteName: addBaseline.remoteName!,
      baseline: addBaseline,
      current: addCurrent,
      baselineHash: Tool.hash(addBaseline),
      currentHash: Tool.hash(addCurrent),
      state: "changed",
      changedAt: now,
      reviewedAt: null,
      note: null,
    })
    const cleanPing = baseline("clean_ping", "[clean] Answer.", "ping")
    await toolboxes.saveMcpDefinition({
      serverID: cleanID,
      serverName: "clean",
      toolName: cleanPing.name,
      remoteName: cleanPing.remoteName!,
      baseline: cleanPing,
      current: cleanPing,
      baselineHash: Tool.hash(cleanPing),
      currentHash: Tool.hash(cleanPing),
      state: "approved",
      changedAt: null,
      reviewedAt: null,
      note: null,
    })

    await applyAll(sql)

    const toolboxID = serverID.replace(/^mcp_/, "tbx_")
    const heads = (await PostgresToolboxStore.connect(sql).load()).heads
    expect(heads.some((head) => head.id === toolboxID)).toBe(false)
    expect(heads.some((head) => head.id === cleanID.replace(/^mcp_/, "tbx_"))).toBe(true)
    const stored = (await PostgresAgentStore.connect(sql).list()).find((entry) => entry.id === agentID)
    expect(stored!.tools).toEqual([{ mcp: serverID, tools: ["ping"] }])
    await expectLegacyAgentRuns(sql, directory, agentID)
    expect(remote.called).toEqual(["ping"])
  } finally {
    await sql.close()
    await rm(directory, { recursive: true, force: true })
  }
})

test.skipIf(!url)("direct upgrade before mcp_tool_review exists keeps legacy McpRefs and still runs", async () => {
  await using remote = httpMcp({ names: () => ["ping"] })
  await using database = await tmpDatabase()
  const directory = await mkdtemp(path.join(tmpdir(), "xone-mcp-migration-"))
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
    await expectLegacyAgentRuns(sql, directory, agentID)
    expect(remote.called).toEqual(["ping"])
  } finally {
    await sql.close()
    await rm(directory, { recursive: true, force: true })
  }
})
