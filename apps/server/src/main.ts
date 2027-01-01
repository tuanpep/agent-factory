import path from "node:path"

import { AppsFrames } from "./apps-frames"
import { Config } from "@xone/agent/config"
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
import { Artifacts } from "@xone/builder/artifacts"
import { PostgresAuditStore } from "@xone/builder/audit-store/postgres"
import { PostgresAuditStreamStore } from "@xone/builder/audit-stream-store/postgres"
import type { Builder } from "@xone/builder/builder"
import { PostgresChangeStore } from "@xone/builder/change-store/postgres"
import { PostgresChannelStore } from "@xone/builder/channel-store/postgres"
import { S3FileStore } from "@xone/builder/file-store/s3"
import { PostgresConnectionStore } from "@xone/builder/connection-store/postgres"
import { PostgresDirectoryStore } from "@xone/builder/directory-store/postgres"
import { PostgresIdentityStore } from "@xone/builder/identity-store/postgres"
import { PostgresKnowledgeStore } from "@xone/builder/knowledge-store/postgres"
import { Mailer } from "@xone/builder/mailer"
import { MemoryExtraction } from "@xone/builder/memory-extraction"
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
import { Hosts } from "@xone/contracts/hosts"
import { Bootstrap } from "./bootstrap"
import { DefinitionSync } from "./definition-sync"
import { Lease } from "./lease"
import { Metrics } from "./metrics"
import { Server } from "./server"
import { Shutdown } from "./shutdown"
import { Telemetry } from "./telemetry"

const config = await Config.load({ env: process.env }).catch((cause: unknown) => {
  console.error(cause instanceof Error ? cause.message : cause)
  process.exit(1)
})
const sql = Database.open(config.databaseURL)
const adapters = [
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
await Migrations.applyAll(
  sql,
  adapters.map((adapter) => adapter.migration),
).catch((cause: unknown) => {
  console.error("Cannot prepare PostgreSQL (XONE_DATABASE_URL):", cause instanceof Error ? cause.message : cause)
  process.exit(1)
})
const [
  runAdapter,
  agentAdapter,
  agentRecordAdapter,
  agentGrantAdapter,
  accessRequestAdapter,
  inboxAdapter,
  registryAdapter,
  ,
  toolboxAdapter,
  identityAdapter,
  secretAdapter,
  providerAdapter,
  auditAdapter,
  rateLimitAdapter,
  memoryAdapter,
  triggerAdapter,
  scoreAdapter,
  agentTestAdapter,
  knowledgeAdapter,
  channelAdapter,
  changeAdapter,
  connectionAdapter,
  workspaceAdapter,
  pushAdapter,
  runFactAdapter,
  autonomyAdapter,
  projectAdapter,
  testSpendAdapter,
  directoryAdapter,
  auditStreamAdapter,
  externalAgentAdapter,
  retentionAdapter,
  agentRequestAdapter,
] = adapters
const runs = runAdapter.connect(sql)
const store = agentAdapter.connect(sql)
const agentRecords = agentRecordAdapter.connect(sql)
const agentGrants = agentGrantAdapter.connect(sql)
const accessRequests = accessRequestAdapter.connect(sql)
const inbox = inboxAdapter.connect(sql)
const registry = registryAdapter.connect(sql)
const toolboxes = toolboxAdapter.connect(sql)
const identity = identityAdapter.connect(sql)
const secretStore = secretAdapter.connect(sql)
const providers = providerAdapter.connect(sql)
const audit = auditAdapter.connect(sql)
const rateLimit = rateLimitAdapter.connect(sql)
const memoryStore = memoryAdapter.connect(sql)
const memoryJobs = memoryAdapter.connectJobs(sql)
const triggers = triggerAdapter.connect(sql)
const scores = scoreAdapter.connect(sql)
const agentTests = agentTestAdapter.connect(sql)
const knowledgeStore = knowledgeAdapter.connect(sql)
const channelStore = channelAdapter.connect(sql)
const changes = changeAdapter.connect(sql)
const connections = connectionAdapter.connect(sql)
const workspaceStore = workspaceAdapter.connect(sql)
const pushStore = pushAdapter.connect(sql)
const runFacts = runFactAdapter.connect(sql)
const retentionStore = retentionAdapter.connect(sql)
const autonomy = autonomyAdapter.connect(sql)
const projects = projectAdapter.connect(sql)
const testSpend = testSpendAdapter.connect(sql)
const directoryStore = directoryAdapter.connect(sql)
const auditStream = auditStreamAdapter.connect(sql)
const secretKeyring = await Bootstrap.secretKeyring(process.env).catch((cause: unknown) => {
  console.error("Invalid secret keyring configuration:", cause instanceof Error ? cause.message : cause)
  process.exit(1)
})
const createdAdmin = await Bootstrap.admin(identity, process.env).catch((cause: unknown) => {
  console.error(cause instanceof Error ? cause.message : cause)
  process.exit(1)
})
if (createdAdmin) console.log("Created the bootstrap admin account.")
const initialSettings = await registry.settings()
let activeApp: Builder.Info | undefined
const files = S3FileStore.open(config.files)
const linkSecret = process.env.XONE_ARTIFACT_LINK_SECRET?.trim()
const artifacts = Artifacts.create({
  store: PostgresArtifactStore.connect(sql),
  files,
  writes: () => activeApp?.settings.current().artifactWrites ?? initialSettings.artifactWrites,
  // The older files age limit stops once a retention policy is saved, and waits while a legal hold stands.
  retentionDays: () =>
    activeApp?.retention.governs()
      ? undefined
      : (activeApp?.settings.current().artifactRetentionDays ?? initialSettings.artifactRetentionDays),
  keep: async () => !activeApp || (await activeApp.retention.legacyPaused()),
  ...(linkSecret ? { linkSecret } : {}),
  report: (entry) => console.info("artifact", entry),
})
const mailer = openMailer(process.env)
// Checked before anything is opened: a wrong apps origin must stop the server, not quietly weaken the sandbox.
const appsFrames = AppsFrames.configure(process.env, Hosts.parse(process.env.XONE_ALLOWED_HOSTS))
const application = await Server.compose(config, {
  runs,
  agents: store,
  agentRecords,
  externalAgents: externalAgentAdapter.connect(sql),
  autonomy,
  projects,
  testSpend,
  agentGrants,
  accessRequests,
  agentRequests: agentRequestAdapter.connect(sql),
  inbox,
  registry,
  toolboxes,
  identity,
  secretStore,
  secretKeyring,
  providers,
  audit,
  rateLimit,
  memoryStore,
  triggers,
  scores,
  agentTests,
  knowledgeStore,
  channelStore,
  pushStore,
  changes,
  connections,
  workspaceStore,
  runFacts,
  directoryStore,
  auditStream,
  retention: retentionStore,
  files,
  artifacts,
  env: process.env,
  mailer,
  publicUrl: process.env.XONE_PUBLIC_URL,
  ...(appsFrames ? { appsFrames } : {}),
})
// Subscribe before recovering orphaned runs so resumed and interrupted runs are traced too. No endpoint, no exporter.
const telemetry = Telemetry.start(application.builder.engine, Telemetry.fromEnv(process.env), {
  scores: application.builder.scores,
  providers: application.builder.providers,
  settings: application.builder.settings,
  content: (endpoint) => application.builder.processing.allows("telemetry", endpoint),
})
const app = application.builder
activeApp = app
// Subscribed before recovery too, so the runs it closes are counted. The queues are shared by every process.
const metrics = Metrics.start(app.engine, Metrics.fromEnv(process.env), {
  channel_events: async () => (await channelStore.openEvents()).filter((event) => event.state === "received").length,
  channel_deliveries: async () => (await channelStore.due(new Date().toISOString())).length,
  pending_waits: async () => (await runs.waits({ status: "pending" })).length,
})
const memoryExtraction = MemoryExtraction.create({
  runs: app.engine.store,
  memories: app.memoryStore,
  agents: app.engine.agents,
  agentStore: store,
  jobs: memoryJobs,
  settings: () => app.settings.current(),
  modelFor: ({ agent }) => {
    const configured = app.settings.current().memory.extractionModel
    if (!configured) return app.engine.modelFor(agent)
    const providers = app.providers.list()
    const provider =
      providers.find((candidate) => candidate.models.includes(configured)) ??
      (agent.provider === undefined ? undefined : app.providers.get(agent.provider)) ??
      providers[0]
    if (!provider) return app.engine.modelFor(agent)
    return app.engine.modelFor({ ...agent, provider: provider.id, model: configured })
  },
})
void artifacts.sweep()
const artifactSweep = setInterval(() => void artifacts.sweep(), Artifacts.SWEEP_MS)
// Runs whose process died continue from their last checkpoint; those without one are closed as interrupted.
// A process that just died still holds its lease, so its runs are picked up by a later sweep.
// A restored database backup gets later deletions applied again before anyone can sign in. A list that cannot be read
// stops the start.
const replayed = await app.retention.replay()
if (replayed) console.log(`Deleted ${replayed} item(s) again that were deleted after the restored backup.`)
const recovered = await app.engine.recover({ resume: app.settings.current().recovery.resume })
metrics.recovered(recovered)
// The lease is renewed on its own timer, not by the sweep below, using the live settings lease length.
const stopLease = Lease.keep(
  app.engine,
  () => app.settings.current().recovery.leaseSeconds * 1000,
  metrics.leaseRenewalFailed,
)
// Agents, registry items, toolboxes and settings another process changed are picked up here.
const stopDefinitionSync = DefinitionSync.keep(app.sync)
let stopped = false
let sweepTimer: ReturnType<typeof setTimeout> | undefined
// Due cron triggers are claimed by compare-and-swap inside the same periodic loop as orphan recovery.
const runCron = async () => {
  const due = await app.triggers.runDue().catch((cause: unknown) => {
    console.error("Could not check cron triggers; trying again at the next sweep.", cause)
    return undefined
  })
  if (!due) return
  if (due.started.length) console.log(`Started ${due.started.length} run(s) from cron triggers.`)
  for (const failure of due.failed)
    console.error(`Cron trigger ${failure.triggerID} could not start a run: ${failure.message}`)
}
await runCron()
const runMemoryExtraction = async () => {
  const extracted = await memoryExtraction.runDue().catch((cause: unknown) => {
    console.error("Could not process background memory extraction; trying again at the next sweep.", cause)
    return undefined
  })
  if (extracted?.processed) console.log(`Extracted memories from ${extracted.processed} run(s).`)
}
// Unused personal agents are warned about and removed. Looking once an hour is often enough for days of notice.
let expiryChecked = 0
const runExpiry = async () => {
  if (Date.now() - expiryChecked < 3_600_000) return
  expiryChecked = Date.now()
  const swept = await app.myAgents.sweep().catch((cause: unknown) => {
    console.error("Could not check unused personal agents; trying again in an hour.", cause)
    return undefined
  })
  if (swept?.removed.length) console.log(`Removed ${swept.removed.length} unused personal agent(s).`)
}
const sweep = async () => {
  void runExpiry()
  const recovery = app.settings.current().recovery
  const later = await app.engine.recover({ resume: recovery.resume }).catch((cause: unknown) => {
    console.error("Could not look for orphaned runs; trying again at the next sweep.", cause)
    return undefined
  })
  if (later) {
    metrics.recovered(later)
    if (later.resumed.length) console.log(`Resumed ${later.resumed.length} run(s) from a dead process.`)
    if (later.interrupted.length)
      console.log(`Marked ${later.interrupted.length} run(s) from a dead process as interrupted.`)
  }
  if (later?.incompatible?.length)
    console.log(`Left ${later.incompatible.length} run(s) for a worker that can continue them.`)
  await app.agentRecords.enforceOwners().catch((cause: unknown) => {
    console.error("Could not check that every agent has an owner; trying again at the next sweep.", cause)
  })
  await runCron()
  // Not awaited: slow model calls must not delay the next recovery or cron check.
  void runMemoryExtraction()
  if (stopped) return
  sweepTimer = setTimeout(() => void sweep(), Math.max(1, (app.settings.current().recovery.leaseSeconds * 1000) / 3))
}
sweepTimer = setTimeout(() => void sweep(), Math.max(1, (app.settings.current().recovery.leaseSeconds * 1000) / 3))
// A second origin, serving only the sandbox page of MCP apps. Nothing listens unless it is configured.
const appsServer = appsFrames
  ? AppsFrames.listen(application.builder, appsFrames, process.env.XONE_HOST ?? "127.0.0.1")
  : undefined
if (appsServer) console.log(`MCP app sandbox on port ${appsServer.port}, public address ${appsFrames!.origin}`)
const server = Server.listen(application, {
  port: config.port,
  // Local only unless told otherwise; the container sets XONE_HOST=0.0.0.0.
  hostname: process.env.XONE_HOST ?? "127.0.0.1",
  log: true,
  // The names a browser or a site proxy uses to reach this server; anything else is refused (DNS rebinding).
  allowedHosts: Hosts.parse(process.env.XONE_ALLOWED_HOSTS),
  cookieSecure: Bootstrap.cookieSecure(process.env),
})

const modelProviders = app.providers.list()
console.log(
  `xone server on ${server.url} (${modelProviders.length} model provider${modelProviders.length === 1 ? "" : "s"}, workspace ${path.resolve(config.directory, app.settings.current().workspace)})`,
)
if (recovered.interrupted.length) {
  console.log(`Marked ${recovered.interrupted.length} run(s) from a previous process as interrupted.`)
}
if (recovered.resumed.length) console.log(`Resumed ${recovered.resumed.length} run(s) from a previous process.`)
// Channel messages that wait, and replies owed to a channel, are picked up once a second.
let channelTimer: ReturnType<typeof setTimeout> | undefined
const channelSweep = async () => {
  await application.channels
    .tick()
    .catch((cause: unknown) => console.error("Could not process messaging channels; trying again.", cause))
  if (!stopped) channelTimer = setTimeout(() => void channelSweep(), 1000)
}
void channelSweep()
// Push notifications owed to A2A callers. Not tied to the channel loop, so a slow receiver delays nothing else.
let pushTimer: ReturnType<typeof setTimeout> | undefined
const pushSweep = async () => {
  // Looks at every task with a setting, so a change is told whichever server the run is on, also after a restart.
  await application.a2aPush
    .check()
    .catch((cause: unknown) => console.error("Could not check tasks for notifications; trying again.", cause))
  await application.push
    .tick()
    .catch((cause: unknown) => console.error("Could not deliver push notifications; trying again.", cause))
  if (!stopped) pushTimer = setTimeout(() => void pushSweep(), 1000)
}
void pushSweep()
// Audit records are numbered and pushed from here. Its own loop, so a slow receiver delays nothing else.
let auditTimer: ReturnType<typeof setTimeout> | undefined
const auditSweep = async () => {
  await app.auditStream
    .tick()
    .catch((cause: unknown) => console.error("Could not collect audit records; trying again.", cause))
  if (!stopped) auditTimer = setTimeout(() => void auditSweep(), 1000)
}
void auditSweep()
// Runs that finished before facts were kept, or whose fact could not be stored, get one now. A page at a time.
void app.runFacts
  .backfill()
  .then((added) => added && console.log(`Recorded the facts of ${added} finished run(s).`))
  .catch((cause: unknown) => console.error("Could not record the facts of finished runs.", cause))
// Extraction can make model calls for many finished runs, so it starts after the server is listening.
void runMemoryExtraction()

let shuttingDown = false
const shutdown = () => {
  if (shuttingDown) return
  shuttingDown = true
  stopped = true
  stopLease()
  stopDefinitionSync()
  if (sweepTimer !== undefined) clearTimeout(sweepTimer)
  clearInterval(artifactSweep)
  if (channelTimer !== undefined) clearTimeout(channelTimer)
  if (pushTimer !== undefined) clearTimeout(pushTimer)
  if (auditTimer !== undefined) clearTimeout(auditTimer)
  // Cancelled now, not after the drain, so no new model call starts while requests finish.
  const extractionClosed = memoryExtraction.close()
  void Shutdown.stop({
    server,
    close: async () => {
      // First: its last export still reads the queues from the stores.
      await metrics.close()
      await application.channels.close()
      await application.a2aPush.close()
      await application.push.close()
      await telemetry.close()
      await extractionClosed
      await appsServer?.stop(true)
      await app.close()
      await sql.close()
    },
  })
    .catch((cause: unknown) => console.error("Shutdown did not close cleanly:", cause))
    .finally(() => process.exit(0))
}
process.on("SIGINT", shutdown)
process.on("SIGTERM", shutdown)

/** Reads optional mail configuration. Without XONE_MAILER the server sends no mail and returns copyable links. */
function openMailer(env: Record<string, string | undefined>): Mailer.Port | undefined {
  const mode = env.XONE_MAILER?.trim().toLowerCase()
  if (!mode) return undefined
  if (mode === "console") return Mailer.console()
  if (mode !== "smtp") throw new Error('XONE_MAILER must be "console" or "smtp"')
  const host = env.XONE_SMTP_HOST?.trim()
  if (!host) throw new Error("XONE_SMTP_HOST is required when XONE_MAILER=smtp")
  const rawPort = env.XONE_SMTP_PORT?.trim()
  const port = rawPort ? Number(rawPort) : undefined
  if (port !== undefined && (!Number.isInteger(port) || port < 1 || port > 65535))
    throw new Error("XONE_SMTP_PORT must be an integer between 1 and 65535")
  const from = env.XONE_MAIL_FROM?.trim()
  if (!from) throw new Error("XONE_MAIL_FROM is required when XONE_MAILER=smtp")
  const secure = ["1", "true"].includes(env.XONE_SMTP_SECURE?.trim().toLowerCase() ?? "")
  const user = env.XONE_SMTP_USER?.trim()
  return Mailer.smtp({
    host,
    port,
    secure,
    user: user || undefined,
    password: user ? (env.XONE_SMTP_PASSWORD ?? "") : undefined,
    from,
  })
}
