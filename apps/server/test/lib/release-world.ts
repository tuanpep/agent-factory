/** A server composed as `main.ts` composes it, on an empty PostgreSQL database, with the people of the release story. */
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import type { Model } from "@xone/agent/model"
import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { PostgresStore } from "@xone/agent/store/postgres"
import { PostgresAgentStore } from "@xone/builder/agent-store/postgres"
import { PostgresAgentGrantStore } from "@xone/builder/agent-grant-store/postgres"
import { PostgresAccessRequestStore } from "@xone/builder/access-request-store/postgres"
import { PostgresAgentRequestStore } from "@xone/builder/agent-request-store/postgres"
import { PostgresInboxStore } from "@xone/builder/inbox-store/postgres"
import { PostgresAgentRecordStore } from "@xone/builder/agent-record-store/postgres"
import { PostgresExternalAgentStore } from "@xone/builder/external-agent-store/postgres"
import { PostgresAgentTestStore } from "@xone/builder/agent-test-store/postgres"
import { PostgresAutonomyStore } from "@xone/builder/autonomy-store/postgres"
import { PostgresProjectStore } from "@xone/builder/project-store/postgres"
import { PostgresTestSpendStore } from "@xone/builder/test-spend-store/postgres"
import { PostgresArtifactStore } from "@xone/builder/artifact-store/postgres"
import { PostgresAuditStore } from "@xone/builder/audit-store/postgres"
import { PostgresAuditStreamStore } from "@xone/builder/audit-stream-store/postgres"
import { PostgresChangeStore } from "@xone/builder/change-store/postgres"
import { PostgresChannelStore } from "@xone/builder/channel-store/postgres"
import { PostgresConnectionStore } from "@xone/builder/connection-store/postgres"
import { PostgresDirectoryStore } from "@xone/builder/directory-store/postgres"
import { PostgresIdentityStore } from "@xone/builder/identity-store/postgres"
import { PostgresKnowledgeStore } from "@xone/builder/knowledge-store/postgres"
import { PostgresMemoryStore } from "@xone/builder/memory-store/postgres"
import { PostgresProviderStore } from "@xone/builder/provider-store/postgres"
import { PostgresPushStore } from "@xone/builder/push-store/postgres"
import { PostgresRateLimitStore } from "@xone/builder/rate-limit/postgres"
import { PostgresRegistryStore } from "@xone/builder/registry-store/postgres"
import { PostgresRunFactStore } from "@xone/builder/run-fact-store/postgres"
import { PostgresRetentionStore } from "@xone/builder/retention-store/postgres"
import { PostgresScoreStore } from "@xone/builder/score-store/postgres"
import { PostgresSecretStore } from "@xone/builder/secret-store/postgres"
import { PostgresToolboxStore } from "@xone/builder/toolbox-store/postgres"
import { PostgresTriggerStore } from "@xone/builder/trigger-store/postgres"
import { PostgresWorkspaceStore } from "@xone/builder/workspace-store/postgres"
import { Artifacts } from "@xone/builder/artifacts"
import { FileStore } from "@xone/builder/file-store"
import { Id } from "@xone/contracts/id"
import { Retention } from "@xone/contracts/retention"

import { tmpDatabase } from "../../../../packages/agent/test/lib/postgres"
import { Server } from "../../src/server"
import { adminSession, userSession } from "./client"

const ADAPTERS = [
  PostgresStore,
  PostgresAgentStore,
  PostgresAgentRecordStore,
  PostgresAgentGrantStore,
  PostgresAccessRequestStore,
  PostgresInboxStore,
  PostgresRegistryStore,
  PostgresArtifactStore,
  PostgresToolboxStore,
  PostgresIdentityStore,
  PostgresSecretStore,
  PostgresProviderStore,
  PostgresAuditStore,
  PostgresRateLimitStore,
  PostgresMemoryStore,
  PostgresTriggerStore,
  PostgresScoreStore,
  PostgresAgentTestStore,
  PostgresKnowledgeStore,
  PostgresChannelStore,
  PostgresChangeStore,
  PostgresConnectionStore,
  PostgresWorkspaceStore,
  PostgresPushStore,
  PostgresRunFactStore,
  PostgresAutonomyStore,
  PostgresProjectStore,
  PostgresTestSpendStore,
  PostgresDirectoryStore,
  PostgresAuditStreamStore,
  PostgresExternalAgentStore,
  PostgresRetentionStore,
  PostgresAgentRequestStore,
] as const

type Person = Awaited<ReturnType<typeof userSession>>

export async function releaseWorld(input: { isolated: boolean; model: Model.Info; cleanup: (() => unknown)[] }) {
  const { cleanup } = input
  const database = await tmpDatabase()
  cleanup.push(() => database[Symbol.asyncDispose]())
  const sql = Database.open(database.url)
  cleanup.push(() => sql.close())
  await Migrations.applyAll(
    sql,
    ADAPTERS.map((adapter) => adapter.migration),
  )
  const directory = await mkdtemp(path.join(tmpdir(), "xone-release-"))
  cleanup.push(() => rm(directory, { recursive: true, force: true }))
  const identity = PostgresIdentityStore.connect(sql)
  const files = FileStore.memory()
  const application = await Server.compose(await Config.load({ directory }), {
    runs: PostgresStore.connect(sql),
    agents: PostgresAgentStore.connect(sql),
    agentRecords: PostgresAgentRecordStore.connect(sql),
    externalAgents: PostgresExternalAgentStore.connect(sql),
    autonomy: PostgresAutonomyStore.connect(sql),
    projects: PostgresProjectStore.connect(sql),
    testSpend: PostgresTestSpendStore.connect(sql),
    agentGrants: PostgresAgentGrantStore.connect(sql),
    accessRequests: PostgresAccessRequestStore.connect(sql),
    agentRequests: PostgresAgentRequestStore.connect(sql),
    inbox: PostgresInboxStore.connect(sql),
    registry: PostgresRegistryStore.connect(sql),
    toolboxes: PostgresToolboxStore.connect(sql),
    identity,
    secretStore: PostgresSecretStore.connect(sql),
    secretKeyring: { active: "k1", keys: { k1: Buffer.alloc(32, 7).toString("base64") } },
    providers: PostgresProviderStore.connect(sql),
    audit: PostgresAuditStore.connect(sql),
    rateLimit: PostgresRateLimitStore.connect(sql),
    memoryStore: PostgresMemoryStore.connect(sql),
    triggers: PostgresTriggerStore.connect(sql),
    scores: PostgresScoreStore.connect(sql),
    agentTests: PostgresAgentTestStore.connect(sql),
    knowledgeStore: PostgresKnowledgeStore.connect(sql),
    channelStore: PostgresChannelStore.connect(sql),
    pushStore: PostgresPushStore.connect(sql),
    changes: PostgresChangeStore.connect(sql),
    connections: PostgresConnectionStore.connect(sql),
    workspaceStore: PostgresWorkspaceStore.connect(sql),
    runFacts: PostgresRunFactStore.connect(sql),
    directoryStore: PostgresDirectoryStore.connect(sql),
    auditStream: PostgresAuditStreamStore.connect(sql),
    retention: PostgresRetentionStore.connect(sql),
    files,
    artifacts: Artifacts.create({ store: PostgresArtifactStore.connect(sql), files, writes: () => true }),
    model: input.model,
  })
  const app = application.builder
  cleanup.push(() => app.close())
  const server = Server.listen(application, { port: 0 })
  cleanup.push(() => server.stop(true))
  const url = server.url.origin

  const admin = await adminSession(url, identity)
  const person = (name: string, role: "admin" | "contributor" = "contributor") =>
    userSession(url, identity, { email: `${name.toLowerCase()}@example.test`, name, role })
  // Without workspace isolation only an admin builds, so the builder and the backup are admins there.
  const building = input.isolated ? "contributor" : "admin"
  const builder = await person("Bianca", building)
  const backup = await person("Boris", building)
  const approver = await person("Pat")
  const erin = await person("Erin")
  const sam = await person("Sam")
  await admin.client.user.update(approver.account.id, { approver: true })

  /** Changes settings the way an admin does: read, change, save. */
  const change = async (next: (settings: Awaited<ReturnType<typeof admin.client.settings.get>>) => object) => {
    const current = await admin.client.settings.get()
    await admin.client.settings.update({ ...current, ...next(current) })
  }
  await change((settings) => ({
    governance: { ...settings.governance, mode: "enforce" },
    workspaces: { enforce: input.isolated },
    // Even a platform that allows every tool must still ask before a write.
    permission: { "*": "allow" },
    permissionTimeoutSeconds: 120,
  }))
  const home = (await admin.client.auth.me()).workspaces[0]!
  await admin.client.workspace.setMembers(home.id, {
    members: [
      { userID: admin.account.id, role: "admin" },
      ...[builder, backup].map((user) => ({ userID: user.account.id, role: "builder" as const })),
      ...[approver, erin, sam].map((user) => ({ userID: user.account.id, role: "viewer" as const })),
    ],
  })

  async function waitFor<T>(read: () => Promise<T>, ok: (value: T) => boolean) {
    let value = await read()
    for (let attempt = 0; attempt < 500 && !ok(value); attempt++) {
      await Bun.sleep(10)
      value = await read()
    }
    if (!ok(value)) throw new Error(`Timed out: ${JSON.stringify(value)}`)
    return value
  }
  const finished = (user: Pick<Person, "client">, runID: string) =>
    waitFor(
      () => user.client.run.get(runID),
      (run) => run.status !== "running",
    )
  const start = async (user: Person, agentID: string, task: string) => {
    const session = await user.client.session.create({ agentID })
    const run = await user.client.run.create({ agentID, sessionID: session.id, task })
    return { sessionID: session.id, runID: run.id }
  }

  const days = (count: number) => ({ kind: "days" as const, days: count })
  const forever = { kind: "forever" as const }
  const retentionPolicy: Retention.Policy = {
    chats: days(90),
    runs: days(90),
    files: days(90),
    memory: days(90),
    tests: days(90),
    runRecords: forever,
    audit: forever,
    backupDays: 14,
    memoryRules: Retention.DEFAULT_MEMORY_RULES,
  }

  return {
    url,
    app,
    admin,
    builder,
    backup,
    approver,
    erin,
    sam,
    retentionPolicy,
    waitFor,
    finished,
    start,
    chat: async (user: Person, agentID: string, task: string) => {
      const { sessionID, runID } = await start(user, agentID, task)
      return { sessionID, run: await finished(user, runID) }
    },
    setQuota: (agentID: string, daily: number) =>
      change((settings) => ({
        quotas: { ...settings.quotas, agents: { ...settings.quotas.agents, [Id.Agent.parse(agentID)]: { daily } } },
      })),
    /** The whole audit stream, pulled from the start. */
    auditExport: async () => {
      const records = []
      let after = 0
      for (;;) {
        const page = await admin.client.audit.stream({ after, limit: 1000 })
        records.push(...page.items)
        if (!page.items.length) return records
        after = Number(page.next)
      }
    },
  }
}
