/** AGE-152: lifting a suspension gives back what the suspension took, and nothing an admin had disabled. */
import { afterEach, describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { AgentRecordStore } from "@xone/builder/agent-record-store"
import { PostgresAgentRecordStore } from "@xone/builder/agent-record-store/postgres"
import { AgentStore } from "@xone/builder/agent-store"
import { Artifacts } from "@xone/builder/artifacts"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { ConnectionStore } from "@xone/builder/connection-store"
import { PostgresConnectionStore } from "@xone/builder/connection-store/postgres"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { RegistryStore } from "@xone/builder/registry-store"
import { SecretStore } from "@xone/builder/secret-store"
import { ToolboxStore } from "@xone/builder/toolbox-store"
import { Toolbox } from "@xone/contracts/toolbox"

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
  await Migrations.applyAll(sql, [PostgresAgentRecordStore.migration, PostgresConnectionStore.migration])
  return {
    agentRecords: PostgresAgentRecordStore.connect(sql),
    connections: PostgresConnectionStore.connect(sql),
    async close() {
      await sql.close()
      await database[Symbol.asyncDispose]()
    },
  }
}

const memoryStores = async () => ({
  agentRecords: AgentRecordStore.memory(),
  connections: ConnectionStore.memory(),
  close: async () => {},
})

for (const [name, open, enabled] of [
  ["memory", memoryStores, true],
  ["PostgreSQL", postgresStores, !!url],
] as const) {
  describe.skipIf(!enabled)(`suspending an agent on ${name} stores`, () => {
    test("lifting leaves the connections an admin disabled by hand disabled", async () => {
      const directory = await mkdtemp(path.join(tmpdir(), "xone-agent-suspension-"))
      const { close, ...stores } = await open()
      const identity = IdentityStore.memory()
      const files = FileStore.memory()
      const application = await Server.compose(await Config.load({ directory }), {
        ...stores,
        agents: AgentStore.memory(),
        registry: RegistryStore.memory(),
        toolboxes: ToolboxStore.memory(),
        secretStore: SecretStore.memory(),
        secretKeyring: { active: "k1", keys: { k1: Buffer.alloc(32, 7).toString("base64") } },
        identity,
        files,
        artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
        runs: Store.memory(),
        model: ScriptedModel.create([]).model,
      })
      const app = application.builder
      const server = Server.listen(application, { port: 0 })
      cleanup.push(
        () => server.stop(true),
        () => app.close(),
        close,
        () => rm(directory, { recursive: true, force: true }),
      )
      const admin = await adminSession(server.url.origin, identity)
      const agent = await admin.client.agent.create({ name: "clerk", prompt: "Help." })
      await admin.client.agent.publish(agent.id, {})
      const record = await admin.client.agent.record(agent.id)
      await admin.client.agent.actsAsRecord(agent.id, { actsAs: "agent", expectedRevision: record.revision })
      await app.secrets.put(admin.account.id, "TOKEN", "token-value")
      const connect = async (prefix: string) => {
        const box = await admin.client.toolbox.create(
          Toolbox.Input.parse({
            name: prefix,
            description: "Orders.",
            prefix,
            auth: [{ id: "orders_auth", type: "bearer", hosts: ["api.example.test"], scheme: "https" }],
            sources: [
              {
                type: "api",
                id: "orders-api",
                name: "Orders API",
                baseUrl: "https://api.example.test",
                operations: [
                  {
                    name: "ping",
                    description: "Ping.",
                    method: "GET",
                    path: "/ping",
                    parameters: { type: "object", additionalProperties: false, properties: {} },
                    risk: "read",
                  },
                ],
              },
            ],
          }),
        )
        const created = await app.connections.create(
          { toolboxID: box.id, authSchemeID: "orders_auth", scope: "agent", agentID: agent.id, secret: "TOKEN" },
          admin.account,
        )
        if (!("connection" in created)) throw new Error(JSON.stringify(created))
        return created.connection.id
      }
      const untouched = await connect("untouched")
      const before = await connect("before")
      const during = await connect("during")
      const disabled = async () =>
        Promise.all(
          [untouched, before, during].map(async (id) => (await app.connections.get(id, admin.account))?.disabled),
        )
      const move = async (action: "suspendRecord" | "liftRecord") => {
        const live = await admin.client.agent.record(agent.id)
        await admin.client.agent[action](agent.id, { reason: "Check it.", expectedRevision: live.revision })
      }

      await app.connections.update(before, { disabled: true }, admin.account)
      await move("suspendRecord")
      expect(await disabled()).toEqual([true, true, true])
      await app.connections.update(during, { disabled: true }, admin.account)
      await move("liftRecord")
      expect(await disabled()).toEqual([false, true, true])
    })
  })
}
