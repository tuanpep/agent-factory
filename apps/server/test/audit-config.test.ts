import { afterEach, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { AgentStore } from "@xone/builder/agent-store"
import { Artifacts } from "@xone/builder/artifacts"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { AuditReport } from "@xone/builder/audit"
import { AuditStore } from "@xone/builder/audit-store"
import { PostgresAuditStore } from "@xone/builder/audit-store/postgres"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { RegistryStore } from "@xone/builder/registry-store"
import { SecretStore } from "@xone/builder/secret-store"

import { tmpDatabase, url } from "../../../packages/agent/test/lib/postgres"
import { Policy } from "../src/auth/policy"
import { Server } from "../src/server"
import { adminSession, userSession } from "./lib/client"

const KEYRING = { active: "k1", keys: { k1: Buffer.alloc(32, 7).toString("base64") } }
const providerKey = "sk-audit-provider-secret-111"
const rotatedProviderKey = "sk-audit-provider-secret-222"
const secretValue = "audit-secret-value-111"
const rotatedSecretValue = "audit-secret-value-222"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((stop) => stop()))
})

async function setup() {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-audit-config-server-"))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const artifacts = Artifacts.create({ store: ArtifactStore.memory(), files, writes: true })
  const identity = IdentityStore.memory()
  const audit = AuditStore.memory()
  const application = await Server.compose(config, {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    secretStore: SecretStore.memory(),
    secretKeyring: KEYRING,
    identity,
    audit,
    files,
    artifacts,
    env: {},
    runs: Store.memory(),
    model: ScriptedModel.create([]).model,
  })
  const app = application.builder
  const server = Server.listen(application, { port: 0 })
  cleanup.push(
    () => server.stop(true),
    () => app.close(),
    () => rm(directory, { recursive: true, force: true }),
  )
  const base = server.url.origin
  const admin = await adminSession(base, identity)
  return { app, identity, audit, url: base, admin }
}

test("audit.config route is admin-only and validates its query", async () => {
  const ctx = await setup()
  expect(Policy.MATRIX["audit.config"]).toBe("admin")
  expect(Policy.match("GET", "/api/audit/config")).toEqual({ key: "audit.config", policy: "admin" })
  expect((await fetch(`${ctx.url}/api/audit/config`)).status).toBe(401)
  const contributor = await userSession(ctx.url, ctx.identity, { email: "dev@example.test" })
  await expect(contributor.client.audit.config()).rejects.toMatchObject({ status: 403 })

  const response = await fetch(`${ctx.url}/api/audit/config`, {
    headers: { authorization: `Bearer ${ctx.admin.token}` },
  })
  expect(response.status).toBe(200)
  expect(response.headers.get("content-disposition")).toMatch(/^attachment; filename="config-audit-.*\.json"$/)
  expect(response.headers.get("cache-control")).toBe("no-store")
  const bad = await fetch(`${ctx.url}/api/audit/config?limit=0`, {
    headers: { authorization: `Bearer ${ctx.admin.token}` },
  })
  expect(bad.status).toBe(400)
  const invalidType = await fetch(`${ctx.url}/api/audit/config?type=unknown.event`, {
    headers: { authorization: `Bearer ${ctx.admin.token}` },
  })
  expect(invalidType.status).toBe(400)
})

test("configuration changes emit config facts with actor, target, version and hash, never values", async () => {
  const ctx = await setup()
  const adminID = ctx.admin.account.id

  const agent = await ctx.admin.client.agent.create({ name: "audited", description: "First prompt" })
  await ctx.admin.client.agent.update(agent.id, { ...agent, description: "Second prompt", revision: 1 })

  const trigger = await ctx.admin.client.trigger.create(agent.id, {
    kind: "webhook",
    taskTemplate: "Handle {{ order.id }}",
    runAs: adminID,
  })
  const updatedTrigger = await ctx.admin.client.trigger.update(agent.id, trigger.trigger.id, {
    kind: "webhook",
    taskTemplate: "Handle {{ order.id }} carefully",
    runAs: adminID,
  })
  const rotatedTrigger = await ctx.admin.client.trigger.rotate(agent.id, trigger.trigger.id)
  await ctx.admin.client.trigger.remove(agent.id, trigger.trigger.id)

  const key = await ctx.admin.client.agentKey.create(agent.id, { name: "CI" })
  await ctx.admin.client.agentKey.revoke(agent.id, key.info.id)

  const provider = await ctx.admin.client.provider.create({
    name: "Audited provider",
    models: ["model-a"],
    apiKey: providerKey,
  })
  await ctx.admin.client.provider.update(provider.id, {
    name: "Audited provider",
    models: ["model-a", "model-b"],
    apiKey: rotatedProviderKey,
    revision: provider.revision,
  })
  await ctx.admin.client.provider.remove(provider.id)

  const settings = await ctx.admin.client.settings.get()
  await ctx.admin.client.settings.update({ ...settings, maxSteps: settings.maxSteps + 1 })

  const policy = await ctx.admin.client.registry.create({
    kind: "policy",
    name: "audit-ceiling",
    spec: { rules: {} },
  })
  await ctx.admin.client.settings.setCeiling({ policyID: policy.id, revision: 0 })

  const secret = await ctx.admin.client.secret.put("AUDIT_SECRET", { value: secretValue })
  await ctx.admin.client.secret.put("AUDIT_SECRET", { value: rotatedSecretValue, revision: secret.revision })
  await ctx.admin.client.secret.remove("AUDIT_SECRET")

  await ctx.admin.client.agent.remove(agent.id)

  const exported = await ctx.admin.client.audit.config()
  expect(exported.generatedAt).toEqual(expect.any(String))
  expect(exported.truncated).toBe(false)
  const byType = (type: string) => exported.items.filter((item) => item.type === type)
  for (const type of [
    "config.agent.created",
    "config.agent.updated",
    "config.agent.removed",
    "config.trigger.created",
    "config.trigger.updated",
    "config.trigger.removed",
    "config.trigger.secret_rotated",
    "config.key.created",
    "config.key.revoked",
    "config.provider.created",
    "config.provider.updated",
    "config.provider.removed",
    "config.settings.updated",
    "config.ceiling.updated",
    "config.secret.set",
    "config.secret.removed",
  ])
    expect(byType(type).length, type).toBeGreaterThan(0)

  const hash = expect.stringMatching(/^[0-9a-f]{64}$/)
  expect(byType("config.agent.created")[0]).toMatchObject({
    actor: adminID,
    target: agent.id,
    version: 1,
    hash,
  })
  expect(byType("config.agent.updated")[0]).toMatchObject({
    actor: adminID,
    target: agent.id,
    version: 2,
    hash,
  })
  expect(byType("config.agent.removed")[0]).toMatchObject({
    actor: adminID,
    target: agent.id,
    version: 2,
    hash,
  })
  expect(byType("config.trigger.created")[0]).toMatchObject({
    actor: adminID,
    target: trigger.trigger.id,
    version: 1,
    hash,
  })
  expect(byType("config.trigger.updated")[0]).toMatchObject({
    actor: adminID,
    target: updatedTrigger.trigger.id,
    version: 2,
    hash,
  })
  expect(byType("config.trigger.secret_rotated")[0]).toMatchObject({
    actor: adminID,
    target: rotatedTrigger.trigger.id,
    version: 3,
    hash,
  })
  expect(byType("config.trigger.removed")[0]).toMatchObject({
    actor: adminID,
    target: trigger.trigger.id,
    version: 3,
    hash,
  })
  expect(byType("config.key.created")[0]).toMatchObject({
    actor: adminID,
    target: key.info.id,
    version: null,
    hash,
  })
  expect(byType("config.key.revoked")[0]).toMatchObject({
    actor: adminID,
    target: key.info.id,
    version: null,
    hash,
  })
  expect(byType("config.provider.created")[0]).toMatchObject({
    actor: adminID,
    target: provider.id,
    version: 1,
    hash,
  })
  expect(byType("config.provider.updated")[0]).toMatchObject({
    actor: adminID,
    target: provider.id,
    version: 2,
    hash,
  })
  expect(byType("config.provider.removed")[0]).toMatchObject({
    actor: adminID,
    target: provider.id,
    version: 2,
    hash,
  })
  // A new install stores governance.mode enforce before any admin edit, so that edit is revision 2.
  expect(byType("config.settings.updated")[0]).toMatchObject({
    actor: adminID,
    target: "settings",
    version: 2,
    hash,
  })
  expect(byType("config.ceiling.updated")[0]).toMatchObject({
    actor: adminID,
    target: policy.id,
    version: 1,
    hash,
  })
  expect(byType("config.secret.set").map((item) => item.version)).toEqual([2, 1])
  expect(byType("config.secret.set")[0]).toMatchObject({
    actor: adminID,
    target: `${adminID}:AUDIT_SECRET`,
    hash,
  })
  expect(byType("config.secret.removed")[0]).toMatchObject({
    actor: adminID,
    target: `${adminID}:AUDIT_SECRET`,
    version: 2,
    hash,
  })
  for (const item of exported.items)
    expect(Object.keys(item).toSorted()).toEqual(["actor", "hash", "seq", "target", "time", "type", "version"])

  const ordered = exported.items.toSorted((a, b) => b.time.localeCompare(a.time) || b.seq - a.seq)
  expect(exported.items.map((item) => item.seq)).toEqual(ordered.map((item) => item.seq))
  const filtered = await ctx.admin.client.audit.config({
    actor: adminID,
    type: "config.agent.created",
    target: agent.id,
  })
  expect(filtered.items).toHaveLength(1)
  expect(filtered.items[0]).toMatchObject({ type: "config.agent.created", target: agent.id })
  const limited = await ctx.admin.client.audit.config({ limit: 2 })
  expect(limited.items).toHaveLength(2)
  expect(limited.truncated).toBe(true)
  const future = await ctx.admin.client.audit.config({ from: new Date(Date.now() + 60_000).toISOString() })
  expect(future.items).toEqual([])
  const range = await ctx.admin.client.audit.config({
    from: new Date(Date.now() - 60_000).toISOString(),
    to: new Date(Date.now() + 60_000).toISOString(),
  })
  expect(range.items.length).toBe(exported.items.length)

  const serialized = JSON.stringify(exported)
  for (const secretText of [
    ctx.admin.password,
    ctx.admin.token,
    providerKey,
    rotatedProviderKey,
    secretValue,
    rotatedSecretValue,
    trigger.secret ?? "missing-trigger-secret",
    rotatedTrigger.secret ?? "missing-rotated-secret",
    key.key,
    "First prompt",
    "Second prompt",
    "Handle {{ order.id }}",
  ])
    expect(serialized).not.toContain(secretText)
})

async function verifyConfigStore(store: AuditStore.Store) {
  const auth = await store.append(
    {
      type: "auth.signed_in",
      actor: "usr_00000000-0000-7000-8000-000000000001",
      subject: "usr_00000000-0000-7000-8000-000000000001",
      ip: "127.0.0.1",
      userAgent: "Agent/1",
      outcome: "ok",
      reason: "password",
    },
    "2026-01-01T00:00:00.000Z",
  )
  const first = await store.appendConfig(
    {
      type: "config.agent.created",
      actor: "usr_00000000-0000-7000-8000-000000000001",
      target: "agt_00000000-0000-7000-8000-000000000001",
      version: 1,
      hash: "a".repeat(64),
    },
    "2026-01-02T00:00:00.000Z",
  )
  const second = await store.appendConfig(
    {
      type: "config.settings.updated",
      actor: "usr_00000000-0000-7000-8000-000000000002",
      target: "settings",
      version: 4,
      hash: "b".repeat(64),
    },
    "2026-01-03T00:00:00.000Z",
  )
  expect(first.seq).toBeGreaterThan(auth.seq)
  expect(second.seq).toBeGreaterThan(first.seq)
  expect(await store.list()).toEqual([auth])
  expect(await store.listConfig()).toEqual([first, second])
  expect(Object.keys(store)).not.toContain("update")
  expect(Object.keys(store)).not.toContain("delete")

  const exported = await AuditReport.config(store, { actor: "usr_00000000-0000-7000-8000-000000000002" })
  expect(exported.items).toEqual([second])
  expect((await AuditReport.config(store, { type: "config.agent.created" })).items).toEqual([first])
  expect((await AuditReport.config(store, { target: "agt_00000000-0000-7000-8000-000000000001" })).items).toEqual([
    first,
  ])
  expect(
    (
      await AuditReport.config(store, {
        from: "2026-01-02T12:00:00.000Z",
        to: "2026-01-04T00:00:00.000Z",
      })
    ).items,
  ).toEqual([second])
}

test("config audit store is append-only with monotonic sequences and report filters", async () => {
  await verifyConfigStore(AuditStore.memory())
})

test.skipIf(!url)("PostgreSQL: config audit store appends monotonically and filters reports", async () => {
  await using database = await tmpDatabase()
  const sql = Database.open(database.url)
  try {
    await Migrations.applyAll(sql, [PostgresAuditStore.migration])
    await verifyConfigStore(PostgresAuditStore.connect(sql))
  } finally {
    await sql.close()
  }
})
