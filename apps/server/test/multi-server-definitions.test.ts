import { describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { PostgresStore } from "@xone/agent/store/postgres"
import { AgentStore } from "@xone/builder/agent-store"
import { PostgresAgentStore } from "@xone/builder/agent-store/postgres"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { PostgresArtifactStore } from "@xone/builder/artifact-store/postgres"
import { Artifacts } from "@xone/builder/artifacts"
import { ChangeStore } from "@xone/builder/change-store"
import { PostgresChangeStore } from "@xone/builder/change-store/postgres"
import { ConnectionStore } from "@xone/builder/connection-store"
import { PostgresConnectionStore } from "@xone/builder/connection-store/postgres"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { KnowledgeStore } from "@xone/builder/knowledge-store"
import { PostgresKnowledgeStore } from "@xone/builder/knowledge-store/postgres"
import { ProviderStore } from "@xone/builder/provider-store"
import { PostgresProviderStore } from "@xone/builder/provider-store/postgres"
import { RegistryStore } from "@xone/builder/registry-store"
import { PostgresRegistryStore } from "@xone/builder/registry-store/postgres"
import { SecretStore } from "@xone/builder/secret-store"
import { PostgresSecretStore } from "@xone/builder/secret-store/postgres"
import { ToolboxStore } from "@xone/builder/toolbox-store"
import { PostgresToolboxStore } from "@xone/builder/toolbox-store/postgres"
import { Client } from "@xone/contracts/client"
import { Toolbox } from "@xone/contracts/toolbox"

import { tmpDatabase, url as postgresURL } from "../../../packages/agent/test/lib/postgres"
import { httpMcp } from "../../../packages/builder/test/lib/http-mcp"
import { DefinitionSync } from "../src/definition-sync"
import { Server } from "../src/server"
import { adminSession } from "./lib/client"

type Adapter = "memory" | "postgres"

/** `open` gives one process its stores: the same objects in memory, its own connections to one database otherwise. */
async function storage(adapter: Adapter) {
  if (adapter === "memory") {
    const stores = {
      runs: Store.memory(),
      agents: AgentStore.memory(),
      registry: RegistryStore.memory(),
      secretStore: SecretStore.memory(),
      toolboxes: ToolboxStore.memory(),
      providers: ProviderStore.memory(),
      knowledgeStore: KnowledgeStore.memory(),
      connections: ConnectionStore.memory(),
      changes: ChangeStore.memory(),
      artifactStore: ArtifactStore.memory(),
    }
    return { open: () => stores, close: async () => {} }
  }
  const database = await tmpDatabase()
  const adapters = [
    PostgresStore,
    PostgresAgentStore,
    PostgresRegistryStore,
    PostgresArtifactStore,
    PostgresSecretStore,
    PostgresToolboxStore,
    PostgresProviderStore,
    PostgresKnowledgeStore,
    PostgresConnectionStore,
    PostgresChangeStore,
  ]
  const setup = Database.open(database.url)
  await Migrations.applyAll(
    setup,
    adapters.map((entry) => entry.migration),
  )
  await setup.close()
  const pools: ReturnType<typeof Database.open>[] = []
  return {
    open() {
      const sql = Database.open(database.url)
      pools.push(sql)
      return {
        runs: PostgresStore.connect(sql),
        agents: PostgresAgentStore.connect(sql),
        registry: PostgresRegistryStore.connect(sql),
        secretStore: PostgresSecretStore.connect(sql),
        toolboxes: PostgresToolboxStore.connect(sql),
        providers: PostgresProviderStore.connect(sql),
        knowledgeStore: PostgresKnowledgeStore.connect(sql),
        connections: PostgresConnectionStore.connect(sql),
        changes: PostgresChangeStore.connect(sql),
        artifactStore: PostgresArtifactStore.connect(sql),
      }
    },
    async close() {
      await Promise.all(pools.map((sql) => sql.close()))
      await database[Symbol.asyncDispose]()
    },
  }
}

/** Two servers on one storage, and one admin signed in to both. */
async function pair(adapter: Adapter) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-multi-server-"))
  const config = await Config.load({ directory })
  const database = await storage(adapter)
  // Accounts are read at every request, so sharing this object is as good as sharing a database.
  const identity = IdentityStore.memory()
  const files = FileStore.memory()
  const start = async () => {
    const { artifactStore, ...stores } = database.open()
    const application = await Server.compose(config, {
      newInstallMode: "observe",
      ...stores,
      identity,
      files,
      artifacts: Artifacts.create({ store: artifactStore, files, writes: true }),
      secretKeyring: { active: "k1", keys: { k1: Buffer.alloc(32, 1).toString("base64") } },
      model: ScriptedModel.create([]).model,
    })
    const server = Server.listen(application, { port: 0 })
    return { server, builder: application.builder }
  }
  const first = await start()
  const second = await start()
  const admin = await adminSession(first.server.url.origin, identity)
  return {
    a: { ...first, client: admin.client },
    b: { ...second, client: Client.create({ baseUrl: second.server.url.origin, token: admin.token }) },
    async [Symbol.asyncDispose]() {
      for (const { server, builder } of [first, second]) {
        server.stop(true)
        await builder.close()
      }
      await database.close()
      await rm(directory, { recursive: true, force: true })
    },
  }
}

async function until(found: () => Promise<boolean>, timeoutMs: number) {
  const deadline = Date.now() + timeoutMs
  while (!(await found().catch(() => false))) {
    if (Date.now() > deadline) throw new Error(`Not visible within ${timeoutMs} ms`)
    await Bun.sleep(25)
  }
}

for (const adapter of ["memory", "postgres"] as const) {
  describe.skipIf(adapter === "postgres" && !postgresURL)(`two servers on ${adapter}`, () => {
    test("a change on one server is visible on the other within the sync interval", async () => {
      await using servers = await pair(adapter)
      const { a, b } = servers
      const stop = DefinitionSync.keep(b.builder.sync, { intervalMs: 50 })
      try {
        const prompt = await a.client.registry.create({ kind: "prompt", name: "tone", spec: { body: "Calm." } })
        const agent = await a.client.agent.create({ name: "shared", prompt: "First.", skills: [] })
        await a.client.secret.put("SHARED_TOKEN", { value: "a-secret-value" })
        const provider = await a.client.provider.create({ name: "p", models: ["m"], apiKey: "sk-shared-key" })
        const base = await a.client.knowledge.create({ name: "handbook", description: "", visibility: "org" })
        const settings = await a.client.settings.get()
        await a.client.settings.update({ ...settings, maxSteps: 4 })
        await a.client.registry.labelGate(prompt.id, "production", { requireTests: true })
        // Within the interval plus one reload, well inside the stated two seconds.
        await until(async () => (await b.client.settings.get()).maxSteps === 4, DefinitionSync.INTERVAL_MS)
        await until(
          async () => (await b.builder.registry.getLabelGate(prompt.id, "production"))?.requireTests === true,
          DefinitionSync.INTERVAL_MS,
        )
        expect((await b.client.agent.get(agent.id)).spec.prompt).toBe("First.")
        expect((await b.client.registry.get(prompt.id)).spec).toEqual({ body: "Calm." })
        expect((await b.client.secret.list()).map((entry) => entry.name)).toEqual(["SHARED_TOKEN"])
        expect((await b.client.provider.get(provider.id)).models).toEqual(["m"])
        expect((await b.client.knowledge.list()).map((entry) => entry.id)).toEqual([base.id])

        await a.client.agent.remove(agent.id)
        await until(async () => b.builder.agents.get(agent.id) === undefined, DefinitionSync.INTERVAL_MS)
      } finally {
        stop()
      }
    })

    test("a write based on what another server has since changed is refused", async () => {
      await using servers = await pair(adapter)
      const { a, b } = servers
      const agent = await a.client.agent.create({ name: "edited", prompt: "First." })
      const prompt = await a.client.registry.create({ kind: "prompt", name: "shared", spec: { body: "One." } })
      await b.builder.sync()
      const read = await b.client.agent.get(agent.id)
      const settings = await b.client.settings.get()

      await a.client.agent.update(agent.id, { ...read.spec, prompt: "From A.", revision: read.revision })
      await a.client.registry.update(prompt.id, {
        kind: "prompt",
        name: "shared",
        spec: { body: "Two." },
        revision: 1,
      })
      await a.client.settings.update({ ...settings, maxSteps: 4 })

      // B has not synced; its writes catch up first.
      const staleAgent = await b.client.agent
        .update(agent.id, { ...read.spec, prompt: "From B.", revision: read.revision })
        .catch((cause: unknown) => cause)
      expect(staleAgent).toMatchObject({ status: 409 })
      const stalePrompt = await b.client.registry
        .update(prompt.id, { kind: "prompt", name: "shared", spec: { body: "Three." }, revision: 1 })
        .catch((cause: unknown) => cause)
      expect(stalePrompt).toMatchObject({ status: 409 })
      const staleSettings = await b.client.settings
        .update({ ...settings, maxSteps: 7 })
        .catch((cause: unknown) => cause)
      expect(staleSettings).toMatchObject({ status: 409 })
      expect((await b.client.agent.get(agent.id)).spec.prompt).toBe("From A.")
      expect((await a.client.settings.get()).maxSteps).toBe(4)

      // A name taken on one server is taken on the other.
      await a.client.registry.create({ kind: "prompt", name: "once", spec: { body: "A." } })
      const duplicate = await b.client.registry
        .create({ kind: "prompt", name: "once", spec: { body: "B." } })
        .catch((cause: unknown) => cause)
      expect(duplicate).toMatchObject({ status: 400 })
    })

    test("the other server connects the MCP source of a toolbox it has not seen", async () => {
      await using servers = await pair(adapter)
      await using remote = httpMcp({ tools: () => [{ name: "ping", inputSchema: { type: "object" } }] })
      const { a, b } = servers
      const settings = await a.client.settings.get()
      await a.client.settings.update({ ...settings, egress: { approvedInternalHosts: ["127.0.0.1"] } })

      const created = await a.client.toolbox.create(
        Toolbox.Input.parse({
          name: "echo",
          prefix: "echo",
          sources: [{ type: "mcp", transport: { type: "http", url: remote.url, headers: {} } }],
        }),
      )
      expect(await b.builder.sync()).toBe(true)
      const validation = await b.client.toolbox.validate(created.id)
      expect(validation.tools.map((tool) => tool.toolName)).toEqual(["echo_ping"])
      expect(await b.builder.sync()).toBe(false)
    })

    test("a full reload picks up a change that was never recorded", async () => {
      await using servers = await pair(adapter)
      const { a, b } = servers
      const record = await a.client.registry.create({ kind: "prompt", name: "unrecorded", spec: { body: "One." } })
      await b.builder.sync()
      const stop = DefinitionSync.keep(b.builder.sync, { intervalMs: 20, fullMs: 50 })
      try {
        await a.client.registry.remove(record.id)
        await until(async () => b.builder.registry.get(record.id) === undefined, DefinitionSync.INTERVAL_MS)
      } finally {
        stop()
      }
    })
  })
}
