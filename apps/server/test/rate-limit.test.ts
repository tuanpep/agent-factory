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
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { RateLimit } from "@xone/builder/rate-limit"
import { PostgresRateLimitStore } from "@xone/builder/rate-limit/postgres"
import { RegistryStore } from "@xone/builder/registry-store"
import { SecretStore } from "@xone/builder/secret-store"
import { ToolboxStore } from "@xone/builder/toolbox-store"
import { Auth } from "@xone/contracts/auth"
import { Settings } from "@xone/contracts/settings"

import { tmpDatabase, url } from "../../../packages/agent/test/lib/postgres"
import { Throttle } from "../src/auth/throttle"
import { Server } from "../src/server"
import { adminSession, cookieJar, seedUser } from "./lib/client"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((stop) => stop()))
})

async function start(options: { identity: IdentityStore.Store; rateLimit: RateLimit.Store }) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-rate-limit-server-"))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const artifacts = Artifacts.create({ store: ArtifactStore.memory(), files, writes: true })
  const application = await Server.compose(config, {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    toolboxes: ToolboxStore.memory(),
    secretStore: SecretStore.memory(),
    identity: options.identity,
    rateLimit: options.rateLimit,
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
  return { app, url: server.url.origin }
}

async function setup(options: { identity?: IdentityStore.Store; rateLimit?: RateLimit.Store } = {}) {
  const identity = options.identity ?? IdentityStore.memory()
  const rateLimit = options.rateLimit ?? RateLimit.memory()
  const started = await start({ identity, rateLimit })
  const admin = await adminSession(started.url, identity)
  return { ...started, identity, rateLimit, admin }
}

test("Settings.Info carries the rate-limit defaults and contracts cap passwords at 256 characters", () => {
  expect(Settings.Info.parse({}).rateLimit).toEqual({
    email: { maxFailures: 5, windowSeconds: 600, blockSeconds: 600 },
    ip: { maxFailures: 20, windowSeconds: 600, blockSeconds: 600 },
  })
  const max = "x".repeat(256)
  const tooLong = "x".repeat(257)
  expect(Auth.LoginInput.safeParse({ email: "a@example.test", password: max }).success).toBe(true)
  expect(Auth.LoginInput.safeParse({ email: "a@example.test", password: tooLong }).success).toBe(false)
  expect(Auth.AcceptInviteInput.safeParse({ token: "token", password: tooLong }).success).toBe(false)
  expect(Auth.AcceptInviteInput.safeParse({ token: "token", password: max }).success).toBe(true)
  expect(Auth.PasswordInput.safeParse({ currentPassword: tooLong, newPassword: "valid-password-123" }).success).toBe(
    false,
  )
  expect(Auth.PasswordInput.safeParse({ currentPassword: "current", newPassword: tooLong }).success).toBe(false)
  expect(Auth.PasswordInput.safeParse({ currentPassword: max, newPassword: max }).success).toBe(true)
  expect(Auth.AcceptResetInput.safeParse({ token: "token", password: tooLong }).success).toBe(false)
  expect(Auth.AcceptResetInput.safeParse({ token: "token", password: max }).success).toBe(true)
  expect(Auth.AcceptResetInput.safeParse({ token: "token", password: "too-short" }).success).toBe(false)
})

// 30 s: production argon2id hashing, over 1 s per operation on a loaded machine.
test("sign-in blocks per normalized email with 429 rate_limited and Retry-After", async () => {
  const ctx = await setup()
  await seedUser(ctx.identity, { email: "user@example.test", password: "user-password-123" })
  const jar = cookieJar(ctx.url)
  for (let index = 0; index < 5; index += 1) {
    const failed = await jar.request("/api/auth/login", {
      body: { email: " USER@Example.TEST ", password: "wrong-password" },
      origin: ctx.url,
    })
    expect(failed.status).toBe(401)
  }
  const limited = await jar.request("/api/auth/login", {
    body: { email: "user@example.test", password: "user-password-123" },
    origin: ctx.url,
  })
  expect(limited.status).toBe(429)
  expect(limited.headers.get("retry-after")).toMatch(/^\d+$/)
  expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0)
  expect(Number(limited.headers.get("retry-after"))).toBeLessThanOrEqual(600)
  expect(await limited.json()).toEqual({
    error: { code: "rate_limited", message: "Too many sign-in attempts. Try again later." },
  })
  const other = await jar.request("/api/auth/login", {
    body: { email: "other@example.test", password: "wrong-password" },
    origin: ctx.url,
  })
  expect(other.status).toBe(401)
  const loginLimited = await fetch(`${ctx.url}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ctx.url },
    body: JSON.stringify({ email: "user@example.test", password: "user-password-123" }),
  })
  expect(loginLimited.status).toBe(429)
  expect(loginLimited.headers.get("retry-after")).toMatch(/^\d+$/)
  expect(await loginLimited.json()).toMatchObject({ error: { code: "rate_limited" } })
}, 30_000)

// 30 s: production argon2id hashing, over 1 s per operation on a loaded machine.
test("sign-in blocks per IP using the settings threshold across different emails", async () => {
  const ctx = await setup()
  const current = ctx.app.settings.get()
  await ctx.app.settings.update({
    ...current,
    rateLimit: { ...current.rateLimit, ip: { ...current.rateLimit.ip, maxFailures: 3 } },
  })
  const jar = cookieJar(ctx.url)
  for (const email of ["first@example.test", "second@example.test", "third@example.test"]) {
    const failed = await jar.request("/api/auth/login", {
      body: { email, password: "wrong-password" },
      origin: ctx.url,
    })
    expect(failed.status).toBe(401)
  }
  const limited = await jar.request("/api/auth/login", {
    body: { email: "fresh@example.test", password: "wrong-password" },
    origin: ctx.url,
  })
  expect(limited.status).toBe(429)
  expect(limited.headers.get("retry-after")).toMatch(/^\d+$/)
  expect(await limited.json()).toMatchObject({ error: { code: "rate_limited" } })
}, 30_000)

test("throttle helper namespaces login, reset and invite acceptance keys by email and IP", async () => {
  const store = RateLimit.memory()
  const now = 1_700_000_000_000
  const limits = () => ({
    email: { maxFailures: 1, windowSeconds: 60, blockSeconds: 60 },
    ip: { maxFailures: 1, windowSeconds: 60, blockSeconds: 60 },
  })
  const login = Throttle.create(store, limits, "login")
  const reset = Throttle.create(store, limits, "reset")
  const invite = Throttle.create(store, limits, "invite")
  const subject = { email: "user@example.test", ip: "203.0.113.5" }

  await reset.fail(subject, now)
  expect((await reset.blocked(subject, now)).blocked).toBe(true)
  expect((await login.blocked(subject, now)).blocked).toBe(false)
  expect((await invite.blocked(subject, now)).blocked).toBe(false)
  expect((await store.blocked("reset:email:user@example.test", now)).blocked).toBe(true)
  expect((await store.blocked("reset:ip:203.0.113.5", now)).blocked).toBe(true)

  await invite.fail({ email: "user@example.test", ip: null }, now)
  expect((await invite.blocked({ email: "user@example.test", ip: null }, now)).blocked).toBe(true)
  expect((await store.blocked("invite:ip:203.0.113.5", now)).blocked).toBe(false)
})

test.skipIf(!url)("PostgreSQL: sign-in failures persist across server instances", async () => {
  await using database = await tmpDatabase()
  const sql = Database.open(database.url)
  try {
    await Migrations.applyAll(sql, [PostgresRateLimitStore.migration])
    const identity = IdentityStore.memory()
    const rateLimit = PostgresRateLimitStore.connect(sql)
    const first = await setup({ identity, rateLimit })
    await seedUser(identity, { email: "persist@example.test", password: "persist-password-123" })
    const jar = cookieJar(first.url)
    for (let index = 0; index < 5; index += 1) {
      const failed = await jar.request("/api/auth/login", {
        body: { email: "persist@example.test", password: "wrong-password" },
        origin: first.url,
      })
      expect(failed.status).toBe(401)
    }
    const second = await start({ identity, rateLimit })
    const limited = await cookieJar(second.url).request("/api/auth/login", {
      body: { email: "persist@example.test", password: "persist-password-123" },
      origin: second.url,
    })
    expect(limited.status).toBe(429)
    expect(limited.headers.get("retry-after")).toMatch(/^\d+$/)
  } finally {
    await sql.close()
  }
})
