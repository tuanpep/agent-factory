/**
 * Releases through the API, on the memory and PostgreSQL stores: what a published version runs with survives a label
 * move and a restart, and a version published before releases existed is still served, as having none.
 */
import type { SQL } from "bun"
import { describe, expect, test } from "bun:test"

import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { PostgresStore } from "@xone/agent/store/postgres"
import { AgentStore } from "@xone/builder/agent-store"
import { PostgresAgentStore } from "@xone/builder/agent-store/postgres"
import { Artifacts } from "@xone/builder/artifacts"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { RegistryStore } from "@xone/builder/registry-store"
import { PostgresRegistryStore } from "@xone/builder/registry-store/postgres"
import { Release } from "@xone/contracts/release"

import { tmpDatabase, url } from "../../../packages/agent/test/lib/postgres"
import { tmpProject } from "../../../packages/agent/test/lib/project"
import { Server } from "../src/server"
import { adminSession } from "./lib/client"

if (!url) console.log("Skipping the PostgreSQL release tests: XONE_TEST_DATABASE_URL is not set")

interface Stores {
  agents: AgentStore.Store
  registry: RegistryStore.Store
  runs: Store.Store
}

const memory = async () => {
  const stores = { agents: AgentStore.memory(), registry: RegistryStore.memory(), runs: Store.memory() }
  return { open: async (): Promise<Stores> => stores, [Symbol.asyncDispose]: async () => {} }
}

const postgres = async () => {
  const database = await tmpDatabase()
  const pools: SQL[] = []
  // One pool for all the stores of a server: a pool each would take most of the connections PostgreSQL allows.
  const open = async (): Promise<Stores> => {
    const sql = Database.open(database.url)
    pools.push(sql)
    await Migrations.applyAll(sql, [
      PostgresStore.migration,
      PostgresAgentStore.migration,
      PostgresRegistryStore.migration,
    ])
    return {
      agents: PostgresAgentStore.connect(sql),
      registry: PostgresRegistryStore.connect(sql),
      runs: PostgresStore.connect(sql),
    }
  }
  return {
    open,
    async [Symbol.asyncDispose]() {
      await Promise.all(pools.map((sql) => sql.close()))
      await database[Symbol.asyncDispose]()
    },
  }
}

/** A real server over `stores`, signed in as an admin. */
async function serve(stores: Stores) {
  const project = await tmpProject()
  const identity = IdentityStore.memory()
  const scripted = ScriptedModel.create(Array.from({ length: 10 }, () => ({ text: "Done." })))
  const files = FileStore.memory()
  const application = await Server.compose(project.config, {
    newInstallMode: "observe",
    ...stores,
    identity,
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
    model: scripted.model,
  })
  const server = Server.listen(application, { port: 0 })
  const { client } = await adminSession(server.url.origin, identity)
  return {
    client,
    /** Runs the agent to its end and returns the system prompt the model was given. */
    async system(agentID: string, version?: number) {
      const before = scripted.requests.length
      const run = await client.run.create({ agentID, task: "go", ...(version === undefined ? {} : { version }) })
      await client.run.events(run.id, { onEvent() {} })
      return scripted.requests[before]!.messages.find((message) => message.role === "system")!.content as string
    },
    async [Symbol.asyncDispose]() {
      server.stop(true)
      await application.builder.close()
      await project[Symbol.asyncDispose]()
    },
  }
}

const block = (body: string) => ({ kind: "prompt" as const, name: "tone", spec: { body } })

for (const [name, skip, database] of [
  ["memory", false, memory],
  ["postgres", !url, postgres],
] as const) {
  describe.skipIf(skip)(`releases: ${name}`, () => {
    test("a published version keeps its pins after a label move and a restart", async () => {
      await using data = await database()
      const stores = await data.open()
      let agentID = ""
      let digest: string | undefined
      {
        await using first = await serve(stores)
        const tone = await first.client.registry.create(block("FIRST-TONE"))
        agentID = (await first.client.agent.create({ name: "clerk", prompts: [tone.id] })).id
        const [published] = await first.client.agent.versions(agentID)
        expect(published!.release).toMatchObject({ compiler: Release.COMPILER, revision: 1 })
        digest = published!.release!.digest
        const current = await first.client.registry.get(tone.id)
        await first.client.registry.update(tone.id, { ...block("SECOND-TONE"), revision: current.revision! })
        expect(await first.system(agentID)).toContain("FIRST-TONE")
      }

      await using second = await serve(name === "memory" ? stores : await data.open())
      expect((await second.client.agent.versions(agentID))[0]!.release!.digest).toBe(digest!)
      expect(await second.system(agentID)).toContain("FIRST-TONE")
      // Publishing again is what takes the moved label, under a new identity.
      const next = await second.client.agent.publish(agentID)
      expect(next.version).toBe(2)
      expect(next.release!.digest).not.toBe(digest!)
      expect(await second.system(agentID)).toContain("SECOND-TONE")
      expect(await second.system(agentID, 1)).toContain("FIRST-TONE")
    })

    test("a version published before releases keeps its hash, has no manifest and follows live labels", async () => {
      await using data = await database()
      const seed = await data.open()
      let agentID = ""
      let toneID = ""
      {
        await using first = await serve(seed)
        toneID = (await first.client.registry.create(block("FIRST-TONE"))).id
        agentID = (await first.client.agent.create({ name: "draft-clerk", prompts: [toneID] })).id
      }
      // What the old server wrote: a version with no release, promoted to production.
      const old = await data.open()
      await old.agents.saveDraft(agentID, { ...(await old.agents.draft(agentID))!.spec, description: "old" })
      const stored = await old.agents.publish(agentID, { author: "system" })
      await old.agents.promote(agentID, "production", stored.version)

      await using server = await serve(await data.open())
      const versions = await server.client.agent.versions(agentID)
      expect(versions.find((entry) => entry.version === stored.version)).toMatchObject({
        hash: stored.hash,
        release: null,
      })
      expect(await server.system(agentID)).toContain("FIRST-TONE")
      const current = await server.client.registry.get(toneID)
      await server.client.registry.update(toneID, { ...block("SECOND-TONE"), revision: current.revision! })
      expect(await server.system(agentID)).toContain("SECOND-TONE")
    })
  })
}
