/** AGE-151: an unattended run of an agent acting as itself reads and writes nothing that is a person's. */
import { afterEach, describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { PostgresStore } from "@xone/agent/store/postgres"
import { AgentRecordStore } from "@xone/builder/agent-record-store"
import { PostgresAgentRecordStore } from "@xone/builder/agent-record-store/postgres"
import { AgentStore } from "@xone/builder/agent-store"
import { Artifacts } from "@xone/builder/artifacts"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { KnowledgeStore } from "@xone/builder/knowledge-store"
import { PostgresKnowledgeStore } from "@xone/builder/knowledge-store/postgres"
import { MemoryStore } from "@xone/builder/memory-store"
import { PostgresMemoryStore } from "@xone/builder/memory-store/postgres"
import { RegistryStore } from "@xone/builder/registry-store"
import { ToolboxStore } from "@xone/builder/toolbox-store"

import { tmpDatabase, url } from "../../../packages/agent/test/lib/postgres"
import { Server } from "../src/server"
import { adminSession } from "./lib/client"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  for (const stop of cleanup.splice(0)) await stop()
})

async function postgresStores() {
  const database = await tmpDatabase()
  const sql = Database.open(database.url)
  await Migrations.applyAll(sql, [
    PostgresStore.migration,
    PostgresAgentRecordStore.migration,
    PostgresMemoryStore.migration,
    PostgresKnowledgeStore.migration,
  ])
  return {
    runs: PostgresStore.connect(sql),
    agentRecords: PostgresAgentRecordStore.connect(sql),
    memoryStore: PostgresMemoryStore.connect(sql),
    knowledgeStore: PostgresKnowledgeStore.connect(sql),
    async close() {
      await sql.close()
      await database[Symbol.asyncDispose]()
    },
  }
}

const memoryStores = async () => ({
  runs: Store.memory(),
  agentRecords: AgentRecordStore.memory(),
  memoryStore: MemoryStore.memory(),
  knowledgeStore: KnowledgeStore.memory(),
  close: async () => {},
})

const script = (): ScriptedModel.Reply[] => [
  { calls: [{ name: "memory_search", arguments: {} }] },
  { calls: [{ name: "memory_save", arguments: { text: "Written by the run" } }] },
  { calls: [{ name: "knowledge_search", arguments: { query: "allowance" } }] },
  { text: "Done." },
]

for (const [name, open, enabled] of [
  ["memory", memoryStores, true],
  ["PostgreSQL", postgresStores, !!url],
] as const) {
  describe.skipIf(!enabled)(`agent identity and personal data on ${name} stores`, () => {
    test("an unattended run reads no person's memory or private knowledge; a person's run is unchanged", async () => {
      const directory = await mkdtemp(path.join(tmpdir(), "xone-agent-identity-memory-"))
      const { close, ...stores } = await open()
      const identity = IdentityStore.memory()
      const files = FileStore.memory()
      const scripted = ScriptedModel.create([...script(), ...script()])
      const application = await Server.compose(await Config.load({ directory }), {
        // This is about whose data a run reads, not about approving releases.
        newInstallMode: "observe",
        ...stores,
        agents: AgentStore.memory(),
        registry: RegistryStore.memory(),
        toolboxes: ToolboxStore.memory(),
        identity,
        files,
        artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
        model: scripted.model,
      })
      const app = application.builder
      await app.settings.update({ ...app.settings.get(), permission: { "*": "allow" } })
      const server = Server.listen(application, { port: 0 })
      cleanup.push(
        () => server.stop(true),
        () => app.close(),
        close,
        () => rm(directory, { recursive: true, force: true }),
      )
      const admin = await adminSession(server.url.origin, identity)
      const own = await admin.client.knowledge.create({ name: "mine" })
      const org = await admin.client.knowledge.create({ name: "company", visibility: "org" })
      await admin.client.knowledge.upload(own.id, new Blob(["PRIVATE allowance is 900."]), "mine.txt")
      await admin.client.knowledge.upload(org.id, new Blob(["PUBLIC allowance is 100."]), "company.txt")
      const toolbox = await admin.client.toolbox.create({
        name: "core",
        description: "Core tools.",
        prefix: "core",
        sources: [{ type: "native", tools: ["memory_save", "memory_search", "knowledge_search"] }],
      })
      const published = await admin.client.toolbox.publish(toolbox.id, {})
      const agent = await admin.client.agent.create({
        name: "clerk",
        prompt: "Help.",
        tools: [{ toolbox: toolbox.id, version: published.publishedVersion! }],
        knowledgeBases: [own.id, org.id],
      })
      await admin.client.agent.publish(agent.id, {})
      const record = await admin.client.agent.record(agent.id)
      await admin.client.agent.actsAsRecord(agent.id, { actsAs: "agent", expectedRevision: record.revision })
      const namespace = `user:${admin.account.id}/agent:${agent.id}`
      await app.memoryStore.save(namespace, "Creator sits by the window", { kind: "preference" })
      const finished = async (runID: string) => {
        for (let attempt = 0; attempt < 500; attempt++) {
          const run = await app.engine.store.get(runID)
          if (run && run.status !== "running") return run
          for (const wait of await admin.client.wait.list(runID)) await admin.client.permission.reply(wait.id, "once")
          await Bun.sleep(20)
        }
        throw new Error(`Run ${runID} did not finish`)
      }
      const seen = () => JSON.stringify(scripted.requests.map((request) => request.messages))

      await admin.client.trigger.create(agent.id, {
        kind: "cron",
        schedule: "* * * * *",
        taskTemplate: "Scheduled allowance check",
        runAs: admin.account.id,
      })
      const due = await app.triggers.runDue(new Date(Date.now() + 120_000))
      const scheduled = await finished(due.started[0]!)
      expect(scheduled).toMatchObject({ status: "completed", userID: admin.account.id })
      expect(seen()).toContain("PUBLIC allowance")
      expect(seen()).not.toContain("PRIVATE allowance")
      expect(seen()).not.toContain("Creator sits by the window")
      expect((await app.memoryStore.list(namespace)).map((entry) => entry.text)).toEqual(["Creator sits by the window"])

      scripted.requests.length = 0
      const asked = await admin.client.run.create({ task: "My allowance check", agentID: agent.id })
      expect((await finished(asked.id)).status).toBe("completed")
      expect(seen()).toContain("PRIVATE allowance")
      expect(seen()).toContain("Creator sits by the window")
      expect((await app.memoryStore.list(namespace)).map((entry) => entry.text)).toContain("Written by the run")
    }, 60_000)
  })
}
