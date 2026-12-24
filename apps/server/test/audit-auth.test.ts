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
import { ToolboxStore } from "@xone/builder/toolbox-store"
import { Audit } from "@xone/contracts/audit"
import { Client } from "@xone/contracts/client"

import { tmpDatabase, url } from "../../../packages/agent/test/lib/postgres"
import { Policy } from "../src/auth/policy"
import { Server } from "../src/server"
import { ADMIN, adminSession, cookieJar, tokenFor, userSession } from "./lib/client"

const ALICE_EMAIL = "alice@example.test"
const cleanup: (() => unknown)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((stop) => stop()))
})

async function setup() {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-audit-auth-server-"))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const artifacts = Artifacts.create({ store: ArtifactStore.memory(), files, writes: true })
  const identity = IdentityStore.memory()
  const audit = AuditStore.memory()
  const application = await Server.compose(config, {
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    toolboxes: ToolboxStore.memory(),
    secretStore: SecretStore.memory(),
    identity,
    audit,
    files,
    artifacts,
    env: {},
    runs: Store.memory(),
    model: ScriptedModel.create([]).model,
  })
  const app = application.builder
  await app.settings.update({
    ...app.settings.get(),
    permission: { "*": "allow" },
    egress: { approvedInternalHosts: ["127.0.0.1"] },
  })
  const server = Server.listen(application, { port: 0 })
  cleanup.push(
    () => server.stop(true),
    () => app.close(),
    () => rm(directory, { recursive: true, force: true }),
  )
  const url = server.url.origin
  const admin = await adminSession(url, identity)
  return { app, identity, audit, url, admin }
}

test("audit.auth route is admin-only and validates its query", async () => {
  const ctx = await setup()
  expect(Policy.MATRIX["audit.auth"]).toBe("admin")
  expect(Policy.match("GET", "/api/audit/auth")).toEqual({ key: "audit.auth", policy: "admin" })
  expect((await fetch(`${ctx.url}/api/audit/auth`)).status).toBe(401)
  const contributor = await userSession(ctx.url, ctx.identity, { email: "dev@example.test" })
  await expect(contributor.client.audit.auth()).rejects.toMatchObject({ status: 403 })

  const response = await fetch(`${ctx.url}/api/audit/auth`, {
    headers: { authorization: `Bearer ${ctx.admin.token}` },
  })
  expect(response.status).toBe(200)
  expect(response.headers.get("content-disposition")).toMatch(/^attachment; filename="auth-audit-.*\.json"$/)
  expect(response.headers.get("cache-control")).toBe("no-store")
  const bad = await fetch(`${ctx.url}/api/audit/auth?limit=0`, {
    headers: { authorization: `Bearer ${ctx.admin.token}` },
  })
  expect(bad.status).toBe(400)
  const invalidType = await fetch(`${ctx.url}/api/audit/auth?type=unknown.event`, {
    headers: { authorization: `Bearer ${ctx.admin.token}` },
  })
  expect(invalidType.status).toBe(400)
})

test("login, logout, password change and user update emit safe audit facts with filters", async () => {
  const ctx = await setup()
  const alice = await userSession(ctx.url, ctx.identity, {
    email: "alice@example.test",
    name: "Alice",
    password: "alice-password-123",
  })

  const jar = cookieJar(ctx.url)
  const login = await jar.request("/api/auth/login", {
    body: { email: ALICE_EMAIL, password: "alice-password-123" },
    origin: ctx.url,
    headers: { "user-agent": "AuditBrowser/1.0" },
  })
  expect(login.status).toBe(200)
  const sessions = await jar.request("/api/auth/sessions")
  expect(sessions.status).toBe(200)
  expect(((await sessions.json()) as { current: boolean }[]).filter((session) => session.current)).toHaveLength(1)

  const wrong = await jar.request("/api/auth/login", {
    body: { email: ALICE_EMAIL, password: "wrong-password" },
    origin: ctx.url,
    headers: { "user-agent": "AuditBrowser/1.0" },
  })
  expect(wrong.status).toBe(401)

  const logout = await jar.request("/api/auth/logout", { method: "POST", origin: ctx.url })
  expect(logout.status).toBe(204)

  const oldToken = await tokenFor(ctx.url, ALICE_EMAIL, "alice-password-123")
  const aliceClient = Client.create({ baseUrl: ctx.url, token: oldToken })
  await aliceClient.auth.password({
    currentPassword: "alice-password-123",
    newPassword: "alice-new-password-456",
  })

  await ctx.admin.client.user.update(alice.account.id, { role: "admin", disabled: true })
  await ctx.admin.client.user.update(alice.account.id, { disabled: false, role: "contributor" })
  const resetLink = await ctx.admin.client.user.resetLink(alice.account.id)
  const resetToken = new URL(resetLink.link).searchParams.get("token")!
  await Client.create({ baseUrl: ctx.url }).auth.acceptReset({
    token: resetToken,
    password: "alice-reset-password-789",
  })

  const exported = await ctx.admin.client.audit.auth()
  expect(exported.generatedAt).toEqual(expect.any(String))
  expect(exported.truncated).toBe(false)
  const types = exported.items.map((item) => item.type)
  expect(types).toContain("auth.signed_in")
  expect(types).toContain("auth.sign_in_failed")
  expect(types).toContain("auth.signed_out")
  expect(types).toContain("auth.password_changed")
  expect(types).toContain("auth.password_reset_requested")
  expect(types).toContain("user.role_changed")
  expect(types).toContain("user.disabled")

  const signedIn = (await ctx.admin.client.audit.auth({ user: alice.account.id, type: "auth.signed_in" })).items
  expect(signedIn.length).toBeGreaterThan(0)
  expect(signedIn[0]).toMatchObject({
    type: "auth.signed_in",
    actor: alice.account.id,
    subject: alice.account.id,
    outcome: "ok",
    reason: "password",
  })
  expect(
    signedIn.some((item) => item.userAgent === "AuditBrowser/1.0" && (item.ip === "127.0.0.1" || item.ip === "::1")),
  ).toBe(true)

  const failed = (await ctx.admin.client.audit.auth({ user: alice.account.id, type: "auth.sign_in_failed" })).items
  expect(failed[0]).toMatchObject({
    actor: null,
    subject: alice.account.id,
    outcome: "error",
    reason: "invalid_credentials",
  })

  const roleChanged = (await ctx.admin.client.audit.auth({ user: alice.account.id, type: "user.role_changed" })).items
  expect(roleChanged.map((item) => item.reason)).toEqual(["admin->contributor", "contributor->admin"])
  expect(roleChanged.every((item) => item.actor === ctx.admin.account.id)).toBe(true)
  const disabled = (await ctx.admin.client.audit.auth({ user: alice.account.id, type: "user.disabled" })).items
  expect(disabled.map((item) => item.reason)).toEqual(["enabled", "disabled"])

  const ordered = exported.items.toSorted((a, b) => b.time.localeCompare(a.time) || b.seq - a.seq)
  expect(exported.items.map((item) => item.seq)).toEqual(ordered.map((item) => item.seq))
  const limited = await ctx.admin.client.audit.auth({ limit: 2 })
  expect(limited.items).toHaveLength(2)
  expect(limited.truncated).toBe(true)
  const future = await ctx.admin.client.audit.auth({ from: new Date(Date.now() + 60_000).toISOString() })
  expect(future.items).toEqual([])
  const range = await ctx.admin.client.audit.auth({
    from: new Date(Date.now() - 60_000).toISOString(),
    to: new Date(Date.now() + 60_000).toISOString(),
  })
  expect(range.items.length).toBe(exported.items.length)

  const serialized = JSON.stringify(exported)
  for (const secret of [
    ADMIN.password,
    "alice-password-123",
    "alice-new-password-456",
    "alice-reset-password-789",
    resetToken,
    ctx.admin.token,
    oldToken,
  ]) {
    expect(serialized).not.toContain(secret)
  }
})

test("rate-limited sign-in attempts emit auth.rate_limited", async () => {
  const ctx = await setup()
  const alice = await userSession(ctx.url, ctx.identity, {
    email: ALICE_EMAIL,
    name: "Alice",
    password: "alice-password-123",
  })
  const jar = cookieJar(ctx.url)
  for (let index = 0; index < 5; index += 1)
    await jar.request("/api/auth/login", {
      body: { email: ALICE_EMAIL, password: "wrong-password" },
      origin: ctx.url,
    })
  const limited = await jar.request("/api/auth/login", {
    body: { email: ALICE_EMAIL, password: "alice-password-123" },
    origin: ctx.url,
  })
  expect(limited.status).toBe(429)
  const records = await ctx.admin.client.audit.auth({ user: alice.account.id, type: "auth.rate_limited" })
  expect(records.items).toHaveLength(1)
  expect(records.items[0]).toMatchObject({
    actor: null,
    subject: alice.account.id,
    outcome: "error",
    reason: "rate_limited",
  })
})

async function verifyAuditStore(store: AuditStore.Store) {
  const first = await store.append(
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
  const second = await store.append(
    {
      type: "user.role_changed",
      actor: "usr_00000000-0000-7000-8000-000000000001",
      subject: "usr_00000000-0000-7000-8000-000000000002",
      ip: "127.0.0.1",
      userAgent: "Agent/1",
      outcome: "ok",
      reason: "contributor->admin",
    },
    "2026-01-02T00:00:00.000Z",
  )
  expect(first.seq).toBe(1)
  expect(second.seq).toBe(2)
  expect(await store.list()).toHaveLength(2)
  expect(Object.keys(store)).not.toContain("update")
  expect(Object.keys(store)).not.toContain("delete")

  const exported = await AuditReport.auth(store, { user: "usr_00000000-0000-7000-8000-000000000002" })
  expect(exported.items).toEqual([second])
  expect((await AuditReport.auth(store, { type: "auth.signed_in" })).items).toEqual([first])
  expect(
    (
      await AuditReport.auth(store, {
        from: "2026-01-01T12:00:00.000Z",
        to: "2026-01-03T00:00:00.000Z",
      })
    ).items,
  ).toEqual([second])
}

/** Written by the release after this one, so a rollback to this one can still read and export the log. */
async function verifyIdentityTypes(store: AuditStore.Store) {
  const user = "usr_00000000-0000-7000-8000-000000000001"
  for (const type of ["auth.identity_linked", "auth.identity_unlinked"] as const)
    await store.append({
      type,
      actor: user,
      subject: user,
      ip: null,
      userAgent: null,
      outcome: "ok",
      reason: "sso:acme",
    })
  const exported = Audit.AuthExport.parse(await AuditReport.auth(store, {}))
  expect(exported.items.map((item) => item.type).toSorted()).toEqual([
    "auth.identity_linked",
    "auth.identity_unlinked",
  ])
}

test("auth audit reads connected and disconnected sign-in method records", async () => {
  await verifyIdentityTypes(AuditStore.memory())
})

test.skipIf(!url)("PostgreSQL: auth audit reads connected and disconnected sign-in method records", async () => {
  await using database = await tmpDatabase()
  const sql = Database.open(database.url)
  try {
    await Migrations.applyAll(sql, [PostgresAuditStore.migration])
    await verifyIdentityTypes(PostgresAuditStore.connect(sql))
  } finally {
    await sql.close()
  }
})

test("auth audit store is append-only with monotonic sequences and report filters", async () => {
  await verifyAuditStore(AuditStore.memory())
})

test.skipIf(!url)("PostgreSQL: auth audit store appends monotonically and filters reports", async () => {
  await using database = await tmpDatabase()
  const sql = Database.open(database.url)
  try {
    await Migrations.applyAll(sql, [PostgresAuditStore.migration])
    await verifyAuditStore(PostgresAuditStore.connect(sql))
  } finally {
    await sql.close()
  }
})
