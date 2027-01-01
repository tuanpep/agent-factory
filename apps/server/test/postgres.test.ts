import { expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { PostgresStore } from "@xone/agent/store/postgres"
import { Tool } from "@xone/agent/tool"
import { PostgresAgentStore } from "@xone/builder/agent-store/postgres"
import { AgentTestStore } from "@xone/builder/agent-test-store"
import { PostgresAgentTestStore } from "@xone/builder/agent-test-store/postgres"
import { Artifacts } from "@xone/builder/artifacts"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { PostgresArtifactStore } from "@xone/builder/artifact-store/postgres"
import { PostgresConnectionStore } from "@xone/builder/connection-store/postgres"
import { FileStore } from "@xone/builder/file-store"
import { Hash } from "@xone/builder/hash"
import { PostgresIdentityStore } from "@xone/builder/identity-store/postgres"
import { PostgresMemoryStore } from "@xone/builder/memory-store/postgres"
import { PostgresProviderStore } from "@xone/builder/provider-store/postgres"
import { PostgresRegistryStore } from "@xone/builder/registry-store/postgres"
import { PostgresScoreStore } from "@xone/builder/score-store/postgres"
import { SecretBox } from "@xone/builder/secret-box"
import { PostgresSecretStore } from "@xone/builder/secret-store/postgres"
import { PostgresToolboxStore } from "@xone/builder/toolbox-store/postgres"
import { AgentSpec } from "@xone/contracts/agent-spec"
import { AgentTest } from "@xone/contracts/agent-test"
import type { Auth } from "@xone/contracts/auth"
import { Client } from "@xone/contracts/client"
import { Id } from "@xone/contracts/id"
import { Toolbox } from "@xone/contracts/toolbox"
import { SQL } from "bun"

import { tmpDatabase, url } from "../../../packages/agent/test/lib/postgres"
import { httpMcp } from "../../../packages/builder/test/lib/http-mcp"
import { Server } from "../src/server"
import { ADMIN, seedUser, tokenFor, withCreateDefaults } from "./lib/client"

function makeStores(databaseUrl: string) {
  const sql = Database.open(databaseUrl)
  return {
    sql,
    runs: PostgresStore.connect(sql),
    agents: PostgresAgentStore.connect(sql),
    registry: PostgresRegistryStore.connect(sql),
    toolboxes: PostgresToolboxStore.connect(sql),
    identity: PostgresIdentityStore.connect(sql),
    secretStore: PostgresSecretStore.connect(sql),
    providers: PostgresProviderStore.connect(sql),
    memoryStore: PostgresMemoryStore.connect(sql),
    scores: PostgresScoreStore.connect(sql),
    agentTests: PostgresAgentTestStore.connect(sql),
  }
}

type StoreSet = ReturnType<typeof makeStores>

/** Two real servers with separate stores and builders on one PostgreSQL database. */
async function startPostgresServers(seed?: (stores: StoreSet) => Promise<void>) {
  const database = await tmpDatabase()
  const setupSql = Database.open(database.url)
  await Migrations.applyAll(setupSql, [
    PostgresStore.migration,
    PostgresAgentStore.migration,
    PostgresRegistryStore.migration,
    PostgresArtifactStore.migration,
    PostgresToolboxStore.migration,
    PostgresIdentityStore.migration,
    PostgresSecretStore.migration,
    PostgresProviderStore.migration,
    PostgresMemoryStore.migration,
    PostgresScoreStore.migration,
    PostgresAgentTestStore.migration,
  ])
  await setupSql.close()
  const one = makeStores(database.url)
  const two = makeStores(database.url)
  const admin = await seedUser(one.identity, { ...ADMIN, role: "admin" })
  if (seed) await seed(one)
  const directories: string[] = []
  const started: { server: ReturnType<typeof Server.listen>; close: () => Promise<unknown> }[] = []
  const listen = async (stores: StoreSet) => {
    const directory = await mkdtemp(path.join(tmpdir(), "xone-pg-server-"))
    directories.push(directory)
    const config = await Config.load({ directory })
    const files = FileStore.memory()
    const artifacts = Artifacts.create({ store: ArtifactStore.memory(), files, writes: false })
    const application = await Server.compose(config, {
      newInstallMode: "observe",
      runs: stores.runs,
      agents: stores.agents,
      registry: stores.registry,
      toolboxes: stores.toolboxes,
      identity: stores.identity,
      secretStore: stores.secretStore,
      providers: stores.providers,
      memoryStore: stores.memoryStore,
      scores: stores.scores,
      agentTests: stores.agentTests,
      files,
      artifacts,
      env: {},
      model: ScriptedModel.create([]).model,
    })
    const server = Server.listen(application, { port: 0 })
    started.push({ server, close: () => application.builder.close() })
    return server
  }
  const first = await listen(one)
  const second = await listen(two)
  const token = await tokenFor(first.url.origin, ADMIN.email, ADMIN.password)
  const client = withCreateDefaults(Client.create({ baseUrl: first.url.origin, token }), admin.account.id)
  const secondClient = withCreateDefaults(Client.create({ baseUrl: second.url.origin, token }), admin.account.id)
  return {
    databaseUrl: database.url,
    first,
    second,
    client,
    secondClient,
    token,
    async [Symbol.asyncDispose]() {
      await Promise.all(started.map((entry) => entry.server.stop(true)))
      await Promise.all(started.map((entry) => entry.close()))
      await Promise.all([one.sql.close(), two.sql.close()])
      await Promise.all(directories.map((directory) => rm(directory, { recursive: true, force: true })))
      await database[Symbol.asyncDispose]()
    },
  }
}

test.skipIf(!url)("PostgreSQL: agent test cases and runs persist across connections with retention", async () => {
  await using database = await tmpDatabase()
  const setupSql = Database.open(database.url)
  await Migrations.applyAll(setupSql, [PostgresAgentTestStore.migration])
  await setupSql.close()
  const sqlOne = Database.open(database.url)
  const sqlTwo = Database.open(database.url)
  const one = PostgresAgentTestStore.connect(sqlOne)
  const two = PostgresAgentTestStore.connect(sqlTwo)
  try {
    const agentID = Id.create("agent")
    const testCase = AgentTest.Case.parse({
      id: Id.create("agentTest"),
      agentID,
      name: "refunds",
      task: "Refund order 42",
      assertions: [{ type: "finished_ok" }],
      createdAt: "2026-03-01T00:00:00.000Z",
      updatedAt: "2026-03-01T00:00:00.000Z",
    })
    await one.createCase(testCase)
    expect(await two.getCase(agentID, testCase.id)).toEqual(testCase)
    const runs = Array.from({ length: 4 }, (_, index) =>
      AgentTest.Run.parse({
        id: Id.create("agentTestRun"),
        caseID: testCase.id,
        candidate: { agent: { draft: true }, overrides: [] },
        model: "scripted",
        status: index === 3 ? "passed" : "failed",
        results: [{ index: 0, passed: index === 3 }],
        createdAt: `2026-03-01T00:00:0${index}.000Z`,
        finishedAt: `2026-03-01T00:00:0${index}.100Z`,
      }),
    )
    for (const run of runs) await one.createRun(agentID, run, { keepLast: 2 })
    const kept = await two.listRuns(agentID, testCase.id)
    expect(kept.map((entry) => entry.id)).toEqual([runs[3]!.id, runs[2]!.id])
    expect(kept[0]?.status).toBe("passed")
    expect(AgentTestStore.retainCount(0)).toBe(1)
  } finally {
    await sqlOne.close()
    await sqlTwo.close()
  }
})

test.skipIf(!url)(
  "PostgreSQL: personal access tokens persist, touch, revoke and cascade on user revocation",
  async () => {
    await using database = await tmpDatabase()
    const store = await PostgresIdentityStore.open(database.url)
    const createdAt = "2026-01-01T00:00:00.000Z"
    try {
      const account = {
        id: Id.create("user"),
        email: "pat@example.test",
        name: "Pat",
        role: "contributor" as const,
        passwordHash: "hash",
        disabled: false,
        createdAt,
        updatedAt: createdAt,
      }
      await store.createUser(account)
      const first = {
        id: Id.create("pat"),
        userID: account.id,
        name: "first",
        tokenHash: "hash-pat-1",
        scopes: ["read"] as Auth.Scope[],
        expiresAt: "2026-04-01T00:00:00.000Z",
        createdAt,
        lastUsedAt: null,
      }
      const second = {
        ...first,
        id: Id.create("pat"),
        name: "second",
        tokenHash: "hash-pat-2",
        scopes: ["write"] as Auth.Scope[],
        createdAt: "2026-01-01T00:00:01.000Z",
      }
      await store.createPersonalAccessToken(first)
      await store.createPersonalAccessToken(second)
      expect(await store.personalAccessToken("hash-pat-1")).toEqual(first)
      expect(await store.listPersonalAccessTokensForUser(account.id)).toEqual([first, second])

      const touchedAt = "2026-01-02T00:00:00.000Z"
      expect(await store.touchPersonalAccessToken("hash-pat-1", touchedAt)).toBe(true)
      expect(await store.touchPersonalAccessToken("missing", touchedAt)).toBe(false)
      expect(await store.personalAccessToken("hash-pat-1")).toEqual({ ...first, lastUsedAt: touchedAt })
      expect(await store.deletePersonalAccessTokenForUser("usr_00000000-0000-7000-8000-000000000000", first.id)).toBe(
        false,
      )
      expect(await store.deletePersonalAccessTokenForUser(account.id, first.id)).toBe(true)
      expect(await store.deletePersonalAccessTokenForUser(account.id, first.id)).toBe(false)

      await store.updateUserAndRevokeSessions({ ...account, updatedAt: touchedAt })
      expect(await store.listPersonalAccessTokensForUser(account.id)).toEqual([])
      expect(await store.personalAccessToken("hash-pat-2")).toBeUndefined()
    } finally {
      await store.close()
    }
  },
)

test.skipIf(!url)("PostgreSQL: a stale config write through another server returns typed 409 and reloads", async () => {
  let agentID = ""
  await using ctx = await startPostgresServers(async (stores) => {
    const agent = AgentSpec.Info.parse({ id: Id.create("agent"), name: "shared-agent", prompt: "Before" })
    agentID = agent.id
    await stores.agents.create(agent)
  })
  const updated = await ctx.client.agent.update(agentID, {
    name: "shared-agent",
    prompt: "After",
    revision: 1,
  })
  expect(updated.prompt).toBe("After")

  const agentError = await ctx.secondClient.agent
    .update(agentID, { name: "shared-agent", prompt: "Stale", revision: 1 })
    .catch((cause: unknown) => cause)
  expect(agentError).toMatchObject({
    status: 409,
    fields: [{ path: ["revision"], message: expect.any(String) }],
    current: expect.objectContaining({ id: agentID, prompt: "After" }),
  })
  expect((await ctx.secondClient.agent.get(agentID)).spec.prompt).toBe("After")

  const initial = await ctx.client.settings.get()
  await ctx.client.settings.update({ ...initial, maxSteps: 4 })
  const settingsError = await ctx.secondClient.settings
    .update({ ...initial, maxSteps: 7 })
    .catch((cause: unknown) => cause)
  expect(settingsError).toMatchObject({
    status: 409,
    fields: [{ path: ["revision"], message: expect.any(String) }],
    current: expect.objectContaining({ maxSteps: 4 }),
  })
  expect((await ctx.secondClient.settings.get()).maxSteps).toBe(4)
})

async function waitForLocked(probe: SQL, expected: number, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const [row]: { count: number }[] = await probe`SELECT count(*)::int AS count FROM pg_stat_activity
      WHERE datname = current_database() AND state = 'active' AND wait_event_type = 'Lock'`
    if ((row?.count ?? 0) >= expected) return
    await Bun.sleep(10)
  }
  throw new Error("Requests did not wait on the table lock")
}

async function raceUnderTableLock(probe: SQL, table: string, requests: () => Promise<unknown>[]) {
  const locked = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const holding = probe.begin(async (tx) => {
    await tx.unsafe(`LOCK TABLE ${table} IN EXCLUSIVE MODE`)
    locked.resolve()
    await release.promise
  })
  try {
    await locked.promise
    const results = Promise.allSettled(requests())
    await waitForLocked(probe, 2)
    release.resolve()
    await holding
    return await results
  } catch (cause) {
    release.resolve()
    await holding.catch(() => {})
    throw cause
  }
}

function expectRace(results: PromiseSettledResult<unknown>[], field: string) {
  const statuses = results.map((result) => (result.status === "fulfilled" ? 201 : result.reason.status)).sort()
  expect(statuses).toEqual([201, 409])
  const failure = results.find((result): result is PromiseRejectedResult => result.status === "rejected")
  expect(failure?.reason).toMatchObject({
    status: 409,
    fields: [{ path: [field], message: expect.stringContaining("already exists") }],
  })
}

test.skipIf(!url)(
  "PostgreSQL: server starts on migrated registry MCP items and McpRefs",
  async () => {
    await using remote = httpMcp({ names: () => ["ping", "add"] })
    await using database = await tmpDatabase()
    const now = new Date().toISOString()
    const serverID = Id.create("mcp")
    const toolboxID = serverID.replace(/^mcp_/, "tbx_")
    const agentID = Id.create("agent")
    const definition = Toolbox.Definition.parse({
      name: "echo_ping",
      description: "[echo] Answer.",
      parameters: { type: "object" },
      strict: false,
      remoteName: "ping",
    })
    const add = Toolbox.Definition.parse({
      name: "echo_add",
      description: "[echo] Answer.",
      parameters: { type: "object" },
      strict: false,
      remoteName: "add",
    })
    const legacy = Database.open(database.url)
    try {
      await Migrations.applyAll(legacy, [
        { scope: PostgresAgentStore.migration.scope, steps: PostgresAgentStore.migration.steps.slice(0, 3) },
        { scope: PostgresRegistryStore.migration.scope, steps: PostgresRegistryStore.migration.steps.slice(0, 4) },
        { scope: PostgresToolboxStore.migration.scope, steps: PostgresToolboxStore.migration.steps.slice(0, 3) },
      ])
      const item = {
        id: serverID,
        kind: "mcp",
        name: "echo",
        category: "tools",
        description: "Echo.",
        spec: { prefix: "echo", transport: { type: "http", url: remote.url } },
        createdAt: now,
        updatedAt: now,
      }
      await legacy`INSERT INTO registry_item (id, kind, name, category, item, created_at, updated_at)
        VALUES (${serverID}, 'mcp', 'echo', 'tools', ${JSON.stringify(item)}::text::json,
          ${now}::timestamptz, ${now}::timestamptz)`
      for (const [toolName, remoteName, entry] of [
        ["echo_ping", "ping", definition],
        ["echo_add", "add", add],
      ] as const) {
        await legacy`INSERT INTO mcp_tool_review
          (server_id, tool_name, server_name, remote_name, baseline, current, baseline_hash, current_hash, state)
          VALUES (${serverID}, ${toolName}, 'echo', ${remoteName}, ${JSON.stringify(entry)}::text::json,
            ${JSON.stringify(entry)}::text::json, ${Tool.hash(entry)}, ${Tool.hash(entry)}, 'approved')`
      }
      // Written as the legacy schema stored it: today's store names columns that schema does not have yet.
      const agent = AgentSpec.Info.parse({
        id: agentID,
        name: "assistant",
        tools: [{ mcp: serverID, tools: ["ping", "add"] }],
      })
      await legacy`INSERT INTO agent (id, name, spec)
        VALUES (${agent.id}, ${agent.name}, ${JSON.stringify(agent)}::text::json)`
    } finally {
      await legacy.close()
    }
    const migrateSql = Database.open(database.url)
    try {
      await Migrations.applyAll(migrateSql, [
        PostgresStore.migration,
        PostgresAgentStore.migration,
        PostgresRegistryStore.migration,
        PostgresArtifactStore.migration,
        PostgresToolboxStore.migration,
        PostgresIdentityStore.migration,
        PostgresSecretStore.migration,
        PostgresProviderStore.migration,
      ])
    } finally {
      await migrateSql.close()
    }
    const stores = makeStores(database.url)
    const directory = await mkdtemp(path.join(tmpdir(), "xone-pg-migration-"))
    let server: ReturnType<typeof Server.listen> | undefined
    let builder: Awaited<ReturnType<typeof Server.compose>>["builder"] | undefined
    try {
      await seedUser(stores.identity, { ...ADMIN, role: "admin" })
      const config = await Config.load({ directory })
      const files = FileStore.memory()
      const artifacts = Artifacts.create({ store: ArtifactStore.memory(), files, writes: false })
      const application = await Server.compose(config, {
        newInstallMode: "observe",
        runs: stores.runs,
        agents: stores.agents,
        registry: stores.registry,
        toolboxes: stores.toolboxes,
        identity: stores.identity,
        secretStore: stores.secretStore,
        providers: stores.providers,
        files,
        artifacts,
        env: {},
        model: ScriptedModel.create([]).model,
      })
      builder = application.builder
      // The fixture's MCP server is on loopback, which egress refuses until an operator approves the host.
      await builder.settings.update({ ...builder.settings.get(), egress: { approvedInternalHosts: ["127.0.0.1"] } })
      server = Server.listen(application, { port: 0 })
      const token = await tokenFor(server.url.origin, ADMIN.email, ADMIN.password)
      const client = Client.create({ baseUrl: server.url.origin, token })
      const agent = await client.agent.get(agentID)
      expect(agent.spec.tools).toEqual([{ toolbox: toolboxID, version: 1, tools: ["ping", "add"] }])
      expect(agent.errors).toEqual([])
      const versions = await client.agent.versions(agentID)
      expect(versions).toHaveLength(1)
      const agentVersion = await client.agent.version(agentID, 1)
      expect(agentVersion.spec.tools).toEqual([{ toolbox: toolboxID, version: 1, tools: ["ping", "add"] }])
      expect(agentVersion.hash).toBe(Hash.sha256(agentVersion.spec))
      const toolbox = await client.toolbox.get(toolboxID)
      expect(toolbox).toMatchObject({
        id: toolboxID,
        draftVersion: 1,
        publishedVersion: 1,
        spec: { name: "echo", prefix: "echo", sources: [{ type: "mcp" }] },
      })
      const version = await client.toolbox.version(toolboxID, 1)
      expect(version.tools.map((tool) => ({ toolName: tool.toolName, hash: tool.hash }))).toEqual([
        { toolName: "echo_add", hash: Tool.hash(add) },
        { toolName: "echo_ping", hash: Tool.hash(definition) },
      ])
    } finally {
      await server?.stop(true)
      await builder?.close()
      await stores.sql.close()
      await rm(directory, { recursive: true, force: true })
    }
  },
  30000,
)

test.skipIf(!url)(
  "PostgreSQL: concurrent duplicate user, agent, registry and toolbox creation returns typed 409s",
  async () => {
    await using ctx = await startPostgresServers()
    const probe = Database.open(ctx.databaseUrl)
    try {
      expectRace(
        await raceUnderTableLock(probe, "account", () => [
          ctx.client.user.invite({
            email: "race-user@example.test",
            name: "Race",
            role: "contributor",
          }),
          ctx.secondClient.user.invite({
            email: "race-user@example.test",
            name: "Race",
            role: "contributor",
          }),
        ]),
        "email",
      )
      expectRace(
        await raceUnderTableLock(probe, "agent", () => [
          ctx.client.agent.create({ name: "race-agent" }),
          ctx.secondClient.agent.create({ name: "race-agent" }),
        ]),
        "name",
      )
      expectRace(
        await raceUnderTableLock(probe, "registry_item", () => [
          ctx.client.registry.create({ kind: "prompt", name: "race-prompt", spec: { body: "x" } }),
          ctx.secondClient.registry.create({ kind: "prompt", name: "race-prompt", spec: { body: "x" } }),
        ]),
        "name",
      )
      const toolbox = {
        name: "race-toolbox",
        description: "Race toolbox.",
        prefix: "racetoolbox",
        sources: [{ type: "native" as const, tools: ["get_current_time" as const] }],
      }
      expectRace(
        await raceUnderTableLock(probe, "toolbox", () => [
          ctx.client.toolbox.create(toolbox),
          ctx.secondClient.toolbox.create(toolbox),
        ]),
        "name",
      )
    } finally {
      await probe.close()
    }
  },
  30000,
)

test.skipIf(!url)(
  "PostgreSQL: toolbox startup migration keeps each legacy credential and resolves the same secret value",
  async () => {
    await using database = await tmpDatabase()
    const sql = Database.open(database.url)
    try {
      await Migrations.applyAll(sql, [
        { scope: "toolbox", steps: PostgresToolboxStore.migration.steps.slice(0, 3) },
        { scope: "secret", steps: PostgresSecretStore.migration.steps.slice(0, 2) },
      ])
      const ownerID = Id.create("user")
      const toolboxID = Id.create("toolbox")
      const secretValue = "legacy-orders-token"
      const keyring = { active: "k1", keys: { k1: Buffer.alloc(32, 7).toString("base64") } }
      const box = await SecretBox.create(keyring)
      const sealed = await box.seal(ownerID, "ORDERS_TOKEN", secretValue, "user-secret")
      const spec = Toolbox.Spec.parse({
        name: "orders",
        prefix: "orders",
        sources: [
          {
            type: "api",
            baseUrl: "https://api.orders.example.com",
            credentials: [
              {
                secret: "ORDERS_TOKEN",
                header: "Authorization",
                prefix: "Bearer ",
                host: "api.orders.example.com",
                scheme: "https",
              },
            ],
            operations: [
              {
                name: "get_order",
                description: "Look up one order.",
                method: "GET",
                path: "/orders/{id}",
                risk: "read",
              },
            ],
          },
        ],
      })
      const now = new Date().toISOString()
      await sql`INSERT INTO toolbox
        (id, name, enabled, draft_version, published_version, owner_id, env_fallback, created_at, updated_at)
        VALUES (${toolboxID}, 'orders', true, 1, 1, ${ownerID}, false, ${now}::timestamptz, ${now}::timestamptz)`
      await sql`INSERT INTO toolbox_version
        (id, version, spec, hash, status, note, reverted_from, owner_id, env_fallback, created_at, published_at)
        VALUES (${toolboxID}, 1, ${JSON.stringify(spec)}::text::json, ${"a".repeat(64)}, 'published', null, null,
          ${ownerID}, false, ${now}::timestamptz, ${now}::timestamptz)`
      await sql`INSERT INTO user_secret (owner_id, name, key_id, alg, nonce, ciphertext, created_at, updated_at)
        VALUES (${ownerID}, 'ORDERS_TOKEN', ${sealed.keyID}, ${sealed.alg}, ${sealed.nonce}, ${sealed.ciphertext},
          ${now}::timestamptz, ${now}::timestamptz)`

      // Production plan order: the toolbox plan runs before the secret plan.
      await Migrations.applyAll(sql, [PostgresToolboxStore.migration, PostgresSecretStore.migration])

      const toolboxes = PostgresToolboxStore.connect(sql)
      const connections = PostgresConnectionStore.connect(sql)
      const secrets = PostgresSecretStore.connect(sql)
      const version = (await toolboxes.load()).versions.find((entry) => entry.id === toolboxID && entry.version === 1)
      if (!version) throw new Error("Expected the migrated toolbox version")
      const schemes = version.spec.auth ?? []
      expect(schemes).toHaveLength(1)
      expect(schemes[0]).toMatchObject({ type: "bearer", hosts: ["api.orders.example.com"], scheme: "https" })
      const source = version.spec.sources[0]
      if (!source || source.type !== "api") throw new Error("Expected an API source")
      expect(source.credentials).toEqual([])

      const records = await connections.list({ toolboxID, scope: "shared" })
      expect(records).toHaveLength(1)
      const connection = records[0]!
      expect(connection).toMatchObject({
        authSchemeID: schemes[0]!.id,
        scope: "shared",
        status: "authorized",
        ownerID: null,
        secretOwnerID: ownerID,
        envFallback: false,
        secret: "ORDERS_TOKEN",
      })
      expect(Id.Connection.safeParse(connection.id).success).toBe(true)

      const secret = await secrets.get(connection.secretOwnerID!, connection.secret!)
      if (!secret) throw new Error("Expected the legacy secret row to stay in place")
      expect(await box.open(connection.secretOwnerID!, connection.secret!, secret.sealed, "user-secret")).toBe(
        secretValue,
      )
      expect(await box.open(secret.ownerID, secret.name, secret.sealed, "user-secret")).toBe(secretValue)
    } finally {
      await sql.close()
    }
  },
  15000,
)

test.skipIf(!url)(
  "PostgreSQL: toolbox maintainer migration backfills owners and gives ownerless toolboxes the admins",
  async () => {
    await using database = await tmpDatabase()
    const sql = Database.open(database.url)
    try {
      await Migrations.applyAll(sql, [
        PostgresIdentityStore.migration,
        { scope: "toolbox", steps: PostgresToolboxStore.migration.steps.slice(0, 4) },
      ])
      const adminOne = Id.create("user")
      const adminTwo = Id.create("user")
      const contributor = Id.create("user")
      await sql`INSERT INTO account (id, email, name, role, password_hash) VALUES
        (${adminOne}, 'admin-one@example.test', 'Admin One', 'admin', 'hash'),
        (${adminTwo}, 'admin-two@example.test', 'Admin Two', 'admin', 'hash'),
        (${contributor}, 'contributor@example.test', 'Contributor', 'contributor', 'hash')`
      const ownedID = Id.create("toolbox")
      const legacyID = Id.create("toolbox")
      const now = new Date().toISOString()
      await sql`INSERT INTO toolbox
        (id, name, enabled, draft_version, published_version, owner_id, env_fallback, created_at, updated_at)
        VALUES
        (${ownedID}, 'owned', true, 1, null, ${adminOne}, false, ${now}::timestamptz, ${now}::timestamptz),
        (${legacyID}, 'legacy', true, 1, null, null, true, ${now}::timestamptz, ${now}::timestamptz)`

      await Migrations.applyAll(sql, [PostgresIdentityStore.migration, PostgresToolboxStore.migration])
      const store = PostgresToolboxStore.connect(sql)
      const loaded = await store.load()
      expect(loaded.heads.find((entry) => entry.id === ownedID)?.visibility).toBe("org")
      expect(loaded.heads.find((entry) => entry.id === legacyID)?.visibility).toBe("org")
      expect(loaded.maintainers.filter((entry) => entry.toolboxID === ownedID).map((entry) => entry.userID)).toEqual([
        adminOne,
      ])
      expect(
        loaded.maintainers
          .filter((entry) => entry.toolboxID === legacyID)
          .map((entry) => entry.userID)
          .sort(),
      ).toEqual([adminOne, adminTwo].sort())
      expect(loaded.maintainers.some((entry) => entry.userID === contributor)).toBe(false)
    } finally {
      await sql.close()
    }
  },
  15000,
)

test.skipIf(!url)(
  "PostgreSQL: invite/reset tokens are single-use and accepting revokes sessions, personal access tokens and tokens",
  async () => {
    await using database = await tmpDatabase()
    const store = await PostgresIdentityStore.open(database.url)
    try {
      const createdAt = "2026-01-01T00:00:00.000Z"
      const account = {
        id: Id.create("user"),
        email: "links@example.test",
        name: "Links",
        role: "contributor" as const,
        passwordHash: null,
        disabled: false,
        createdAt,
        updatedAt: createdAt,
      }
      await store.createUser(account)
      expect((await store.user(account.id))?.passwordHash).toBeNull()
      const invite = {
        id: Id.create("authToken"),
        userID: account.id,
        kind: "invite" as const,
        tokenHash: "hash-link-invite",
        expiresAt: "2026-03-01T00:00:00.000Z",
        createdAt,
      }
      const reset = {
        ...invite,
        id: Id.create("authToken"),
        kind: "reset" as const,
        tokenHash: "hash-link-reset",
      }
      await store.createAuthToken(invite)
      await store.createAuthToken(reset)
      expect(await store.authToken("hash-link-invite")).toEqual(invite)
      await store.createSession({
        tokenHash: "session-links",
        userID: account.id,
        expiresAt: "2026-03-01T00:00:00.000Z",
        createdAt,
      })
      await store.createPersonalAccessToken({
        id: Id.create("pat"),
        userID: account.id,
        name: "links",
        tokenHash: "pat-links",
        scopes: ["read"],
        expiresAt: "2026-03-01T00:00:00.000Z",
        createdAt,
        lastUsedAt: null,
      })
      const now = "2026-01-02T00:00:00.000Z"
      const updated = { ...account, passwordHash: "new-password-hash", updatedAt: now }
      const results = await Promise.all([
        store.consumeAuthToken({ tokenHash: "hash-link-invite", kind: "invite", account: updated, now }),
        store.consumeAuthToken({ tokenHash: "hash-link-invite", kind: "invite", account: updated, now }),
      ])
      expect(results.toSorted()).toEqual([false, true])
      expect(await store.authToken("hash-link-invite")).toBeUndefined()
      expect(await store.authToken("hash-link-reset")).toBeUndefined()
      expect(await store.session("session-links")).toBeUndefined()
      expect(await store.listPersonalAccessTokensForUser(account.id)).toEqual([])
      expect(await store.user(account.id)).toMatchObject({ passwordHash: "new-password-hash", updatedAt: now })

      await store.createAuthToken({ ...invite, id: Id.create("authToken"), tokenHash: "hash-link-temp" })
      await store.deleteAuthTokensForUser(account.id, "reset")
      expect(await store.authToken("hash-link-temp")).toBeDefined()
      await store.deleteAuthToken("hash-link-temp")
      expect(await store.authToken("hash-link-temp")).toBeUndefined()
      await store.createAuthToken({ ...invite, id: Id.create("authToken"), tokenHash: "hash-link-revoke" })
      await store.updateUserAndRevokeSessions(updated)
      expect(await store.authToken("hash-link-revoke")).toBeUndefined()
    } finally {
      await store.close()
    }
  },
)
