import { expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { PostgresStore } from "@xone/agent/store/postgres"
import { PostgresAgentStore } from "@xone/builder/agent-store/postgres"
import { Artifacts } from "@xone/builder/artifacts"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { PostgresArtifactStore } from "@xone/builder/artifact-store/postgres"
import { PostgresConnectionStore } from "@xone/builder/connection-store/postgres"
import { FileStore } from "@xone/builder/file-store"
import { PostgresIdentityStore } from "@xone/builder/identity-store/postgres"
import { PostgresProviderStore } from "@xone/builder/provider-store/postgres"
import { PostgresRegistryStore } from "@xone/builder/registry-store/postgres"
import { SecretBox } from "@xone/builder/secret-box"
import { PostgresSecretStore } from "@xone/builder/secret-store/postgres"
import { PostgresToolboxStore } from "@xone/builder/toolbox-store/postgres"
import { AgentSpec } from "@xone/contracts/agent-spec"
import { Client } from "@xone/contracts/client"
import { Id } from "@xone/contracts/id"
import { Toolbox } from "@xone/contracts/toolbox"
import { SQL } from "bun"

import { tmpDatabase, url } from "../../../packages/agent/test/lib/postgres"
import { Server } from "../src/server"
import { ADMIN, seedUser, tokenFor } from "./lib/client"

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
  ])
  await setupSql.close()
  const one = makeStores(database.url)
  const two = makeStores(database.url)
  await seedUser(one.identity, { ...ADMIN, role: "admin" })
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
    const server = Server.listen(application, { port: 0 })
    started.push({ server, close: () => application.builder.close() })
    return server
  }
  const first = await listen(one)
  const second = await listen(two)
  const token = await tokenFor(first.url.origin, ADMIN.email, ADMIN.password)
  const client = Client.create({ baseUrl: first.url.origin, token })
  const secondClient = Client.create({ baseUrl: second.url.origin, token })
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

test.skipIf(!url)("PostgreSQL: a stale config write through another server returns typed 409 and reloads", async () => {
  let agentID = ""
  await using ctx = await startPostgresServers(async (stores) => {
    const agent = AgentSpec.Info.parse({ id: Id.create("agent"), name: "shared-agent", prompt: "Before" })
    agentID = agent.id
    await stores.agents.create(agent)
  })
  const updated = await ctx.client.agent.update(agentID, { name: "shared-agent", prompt: "After" })
  expect(updated.prompt).toBe("After")

  const agentError = await ctx.secondClient.agent
    .update(agentID, { name: "shared-agent", prompt: "Stale" })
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
  "PostgreSQL: concurrent duplicate user, agent, registry and toolbox creation returns typed 409s",
  async () => {
    await using ctx = await startPostgresServers()
    const probe = Database.open(ctx.databaseUrl)
    try {
      expectRace(
        await raceUnderTableLock(probe, "account", () => [
          ctx.client.user.create({
            email: "race-user@example.test",
            name: "Race",
            role: "contributor",
            password: "race-password-123",
          }),
          ctx.secondClient.user.create({
            email: "race-user@example.test",
            name: "Race",
            role: "contributor",
            password: "race-password-123",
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
      const sealed = await box.seal(ownerID, "ORDERS_TOKEN", secretValue)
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
      expect(await box.open(connection.secretOwnerID!, connection.secret!, secret.sealed)).toBe(secretValue)
      expect(await box.open(secret.ownerID, secret.name, secret.sealed)).toBe(secretValue)
    } finally {
      await sql.close()
    }
  },
  15000,
)
