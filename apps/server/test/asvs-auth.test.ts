import { afterEach, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentStore } from "@xone/builder/agent-store"
import { Artifacts } from "@xone/builder/artifacts"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { RegistryStore } from "@xone/builder/registry-store"
import { SecretStore } from "@xone/builder/secret-store"
import { ToolboxStore } from "@xone/builder/toolbox-store"
import { Api } from "@xone/contracts/api"
import { Auth } from "@xone/contracts/auth"
import { Client } from "@xone/contracts/client"

import { Policy } from "../src/auth/policy"
import { Session } from "../src/auth/session"
import { Server } from "../src/server"
import { ADMIN, adminSession, cookieJar, seedUser, tokenFor } from "./lib/client"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((stop) => stop()))
})

async function setup() {
  const slot = process.env.FACTORY_SLOT ?? "0"
  const directory = await mkdtemp(path.join(tmpdir(), `xone-asvs-auth-${slot}-`))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const artifacts = Artifacts.create({ store: ArtifactStore.memory(), files, writes: true })
  const identity = IdentityStore.memory()
  const application = await Server.compose(config, {
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    toolboxes: ToolboxStore.memory(),
    secretStore: SecretStore.memory(),
    identity,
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
  return { app, config, identity, url, admin }
}

const UNSAFE = new Set(["POST", "PUT", "PATCH", "DELETE"])
const ADMIN_CREDENTIALS = { email: ADMIN.email, password: ADMIN.password }

function signIn(
  url: string,
  credentials: { email: string; password: string } = ADMIN_CREDENTIALS,
  options: { origin?: string | null; cookie?: string } = {},
) {
  const headers: Record<string, string> = { "content-type": "application/json" }
  if (options.origin !== null) headers.origin = options.origin ?? url
  if (options.cookie) headers.cookie = options.cookie
  return fetch(`${url}/api/auth/login`, {
    method: "POST",
    headers,
    body: JSON.stringify(credentials),
  })
}

function tokenExchange(
  url: string,
  credentials: { email: string; password: string },
  headers: Record<string, string> = {},
) {
  return fetch(`${url}/api/auth/token`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(credentials),
  })
}

function cookieValue(response: Response) {
  const header = response.headers.get("set-cookie") ?? ""
  return /(?:^|;\s*)xone_session=([^;]+)/.exec(header)?.[1]
}

function jsonKeys(value: object) {
  return Object.keys(value).toSorted()
}

function median(values: number[]) {
  const sorted = values.toSorted((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? (sorted[middle - 1]! + sorted[middle]!) / 2 : sorted[middle]!
}

test("session fixation: login rotates a pre-set cookie session and returns no token in the body", async () => {
  const ctx = await setup()
  const attacker = await seedUser(ctx.identity, { email: "attacker@example.test", password: "attacker-password-1" })
  const attackerToken = await tokenFor(ctx.url, attacker.account.email, attacker.password)
  expect((await ctx.identity.session(Session.hashToken(attackerToken)))?.userID).toBe(attacker.account.id)

  const response = await signIn(ctx.url, ADMIN_CREDENTIALS, {
    origin: ctx.url,
    cookie: `xone_session=${attackerToken}`,
  })
  expect(response.status).toBe(200)
  const body = (await response.json()) as Record<string, unknown>
  const token = cookieValue(response)
  expect(token).toBeTruthy()
  expect(token).not.toBe(attackerToken)
  expect(body).not.toHaveProperty("token")
  expect(jsonKeys(body)).toEqual(["createdAt", "disabled", "email", "id", "name", "role", "updatedAt"])
  expect(body.email).toBe(ADMIN.email)
  expect(JSON.stringify(body)).not.toContain(token!)
  expect(JSON.stringify(body)).not.toContain(attackerToken)

  // The pre-set session cannot be replayed after the victim's login, and the new token belongs to the victim.
  expect((await fetch(`${ctx.url}/api/auth/me`, { headers: { cookie: `xone_session=${attackerToken}` } })).status).toBe(
    401,
  )
  expect(await ctx.identity.session(Session.hashToken(attackerToken))).toBeUndefined()
  const me = await fetch(`${ctx.url}/api/auth/me`, { headers: { cookie: `xone_session=${token}` } })
  expect(me.status).toBe(200)
  expect(((await me.json()) as { email: string }).email).toBe(ADMIN.email)
  expect((await ctx.identity.session(Session.hashToken(token!)))?.userID).toBe(ctx.admin.account.id)

  // A fresh login with an existing cookie also rotates that cookie session.
  const jar = cookieJar(ctx.url)
  const first = await jar.request("/api/auth/login", { body: ADMIN_CREDENTIALS, origin: ctx.url })
  expect(first.status).toBe(200)
  const firstToken = jar.cookie("xone_session")!
  const second = await jar.request("/api/auth/login", { body: ADMIN_CREDENTIALS, origin: ctx.url })
  expect(second.status).toBe(200)
  const secondToken = jar.cookie("xone_session")!
  expect(secondToken).not.toBe(firstToken)
  expect((await fetch(`${ctx.url}/api/auth/me`, { headers: { cookie: `xone_session=${firstToken}` } })).status).toBe(
    401,
  )
  expect((await fetch(`${ctx.url}/api/auth/me`, { headers: { cookie: `xone_session=${secondToken}` } })).status).toBe(
    200,
  )
})

test("cookie-authenticated unsafe routes require an allowed Origin (CSRF), while bearer is exempt", async () => {
  const ctx = await setup()
  const jar = cookieJar(ctx.url)
  const login = await jar.request("/api/auth/login", { body: ADMIN_CREDENTIALS, origin: ctx.url })
  expect(login.status).toBe(200)
  expect(await login.text()).not.toContain(jar.cookie("xone_session")!)

  const routes = Policy.all().filter((route) => UNSAFE.has(route.method) && Policy.MATRIX[route.key] !== "public")
  expect(routes.length).toBeGreaterThan(20)
  for (const route of routes) {
    const pathname = route.path.replace(/:\w+/g, "sample")
    const missing = await jar.request(pathname, {
      method: route.method,
      body: route.method === "DELETE" ? undefined : {},
    })
    expect(missing.status, `${route.key} without Origin`).toBe(403)
    expect(await missing.json()).toMatchObject({ error: { code: "forbidden" } })
    const evil = await jar.request(pathname, {
      method: route.method,
      body: route.method === "DELETE" ? undefined : {},
      origin: "http://evil.example",
    })
    expect(evil.status, `${route.key} with cross-site Origin`).toBe(403)
    expect(await evil.json()).toMatchObject({ error: { code: "forbidden" } })
  }

  // Login is origin-checked too, including missing, cross-site, suffix and null origins.
  for (const origin of [null, "http://evil.example", "http://127.0.0.1.evil.example", "null"]) {
    const refused = await signIn(ctx.url, ADMIN_CREDENTIALS, { origin })
    expect(refused.status, `login origin ${String(origin)}`).toBe(403)
    expect(await refused.json()).toMatchObject({ error: { code: "forbidden" } })
  }
  const allowed = await signIn(ctx.url, ADMIN_CREDENTIALS)
  expect(allowed.status).toBe(200)
  expect(cookieValue(allowed)).toBeTruthy()

  // Safe methods do not need Origin. Bearer-auth writes are exempt because they do not use ambient credentials.
  expect((await jar.request("/api/auth/me")).status).toBe(200)
  const bearerWrite = await fetch(`${ctx.url}/api/settings/preferences`, {
    method: "PATCH",
    headers: { authorization: `Bearer ${ctx.admin.token}`, "content-type": "application/json" },
    body: JSON.stringify({ pinnedAgentIDs: [] }),
  })
  expect(bearerWrite.status).toBe(200)
})

test("sign-in failures are indistinguishable across unknown, wrong-password and disabled accounts", async () => {
  const ctx = await setup()
  const active = await ctx.admin.client.user.create({
    email: "known@example.test",
    name: "Known",
    role: "contributor",
    password: "known-password-123",
  })
  const disabled = await ctx.admin.client.user.create({
    email: "disabled@example.test",
    name: "Disabled",
    role: "contributor",
    password: "disabled-password-123",
  })
  await ctx.admin.client.user.update(disabled.id, { disabled: true })

  const cases = [
    { path: "/api/auth/login", email: active.email, password: "wrong-password-123" },
    { path: "/api/auth/login", email: "unknown@example.test", password: "wrong-password-123" },
    { path: "/api/auth/login", email: disabled.email, password: "disabled-password-123" },
    { path: "/api/auth/login", email: disabled.email, password: "wrong-password-123" },
    { path: "/api/auth/token", email: active.email, password: "wrong-password-123" },
    { path: "/api/auth/token", email: "unknown@example.test", password: "wrong-password-123" },
    { path: "/api/auth/token", email: disabled.email, password: "disabled-password-123" },
  ]
  for (const entry of cases) {
    const response =
      entry.path === "/api/auth/login"
        ? await signIn(ctx.url, { email: entry.email, password: entry.password })
        : await tokenExchange(ctx.url, { email: entry.email, password: entry.password })
    expect(response.status, `${entry.path} ${entry.email}`).toBe(401)
    expect(response.headers.get("set-cookie"), `${entry.path} ${entry.email}`).toBeNull()
    const body = (await response.json()) as { error: { code: string; message: string } }
    expect(body).toEqual({ error: { code: "unauthorized", message: "Invalid email or password" } })
    expect(JSON.stringify(body)).not.toContain(entry.password)
  }
})

test("sign-in timing does not reveal whether an account exists (dummy hash verify)", async () => {
  const ctx = await setup()
  // Created through the API so the stored hash uses production argon2id parameters, like the dummy hash.
  const known = await ctx.admin.client.user.create({
    email: "timing-known@example.test",
    name: "Timing",
    role: "contributor",
    password: "timing-known-password-1",
  })
  const warm = await signIn(ctx.url, { email: "timing-warm@example.test", password: "wrong-password-123" })
  expect(warm.status).toBe(401)
  await warm.text()

  async function timed(request: () => Promise<Response>) {
    const start = performance.now()
    const response = await request()
    await response.text()
    expect(response.status).toBe(401)
    return performance.now() - start
  }

  const knownTimes: number[] = []
  const unknownTimes: number[] = []
  for (let index = 0; index < 4; index += 1) {
    const unknown = () =>
      signIn(ctx.url, { email: `timing-unknown-${crypto.randomUUID()}@example.test`, password: "wrong-password-123" })
    const wrong = () => signIn(ctx.url, { email: known.email, password: "wrong-password-123" })
    if (index % 2 === 0) {
      unknownTimes.push(await timed(unknown))
      knownTimes.push(await timed(wrong))
    } else {
      knownTimes.push(await timed(wrong))
      unknownTimes.push(await timed(unknown))
    }
  }
  const ratio = median(unknownTimes) / median(knownTimes)
  // A missing dummy verify returns almost immediately; both paths must spend comparable argon2id time.
  expect(ratio).toBeGreaterThan(0.25)
  expect(ratio).toBeLessThan(4)
})

test("no forgot-password, MFA or OIDC/IdP routes exist; unknown requests cannot link or overwrite accounts", async () => {
  const ctx = await setup()
  const existing = await ctx.admin.client.user.create({
    email: "link@example.test",
    name: "Link",
    role: "contributor",
    password: "link-password-123",
  })
  const before = await ctx.identity.listUsers()
  expect(Object.keys(Api.routes.auth).toSorted()).toEqual(["login", "logout", "me", "password", "token"])
  expect(
    Policy.all()
      .filter((route) => Policy.MATRIX[route.key] === "public")
      .map((route) => route.key)
      .toSorted(),
  ).toEqual(["auth.login", "auth.token", "health.get"])

  const endpoints = [
    "/api/auth/forgot-password",
    "/api/auth/password/reset",
    "/api/auth/reset-password",
    "/api/auth/mfa",
    "/api/auth/mfa/verify",
    "/api/auth/oidc/callback",
    "/api/auth/oauth/callback",
    "/api/auth/callback",
  ]
  for (const endpoint of endpoints) {
    for (const email of [existing.email, "nobody@example.test"]) {
      const response = await fetch(`${ctx.url}${endpoint}`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: ctx.url },
        body: JSON.stringify({
          email,
          password: "attacker-password-123",
          code: "123456",
          state: "state",
          id_token: "x",
        }),
      })
      expect(response.status, `${endpoint} ${email}`).toBe(404)
      expect(response.headers.get("set-cookie"), `${endpoint} ${email}`).toBeNull()
      expect(await response.json()).toEqual({ error: { code: "not_found", message: "Not found" } })
    }
  }
  expect((await ctx.identity.listUsers()).map((account) => ({ ...account }))).toEqual(before)

  // No email-based account linking or overwrite: duplicate emails conflict and leave the original password intact.
  const duplicate = await ctx.admin.client.user
    .create({
      email: existing.email.toUpperCase(),
      name: "Linked Attacker",
      role: "admin",
      password: "attacker-password-123",
    })
    .catch((cause: unknown) => cause)
  expect(duplicate).toMatchObject({ status: 409 })
  const after = await ctx.identity.listUsers()
  expect(after).toHaveLength(before.length)
  expect(after.find((account) => account.id === existing.id)?.passwordHash).toBe(
    before.find((account) => account.id === existing.id)?.passwordHash,
  )
  expect((await tokenExchange(ctx.url, { email: existing.email, password: "link-password-123" })).status).toBe(200)
  expect((await tokenExchange(ctx.url, { email: existing.email, password: "attacker-password-123" })).status).toBe(401)
})

test("both session-creating paths share sign-in controls and no request without credentials creates a session", async () => {
  const ctx = await setup()
  const contributor = await ctx.admin.client.user.create({
    email: "paths@example.test",
    name: "Paths",
    role: "contributor",
    password: "paths-password-123",
  })
  const credentials = { email: contributor.email, password: "paths-password-123" }

  const login = await signIn(ctx.url, credentials)
  expect(login.status).toBe(200)
  const cookieToken = cookieValue(login)
  expect(cookieToken).toBeTruthy()
  const loginBody = (await login.json()) as Record<string, unknown>
  expect(loginBody).not.toHaveProperty("token")

  const tokenResponse = await tokenExchange(ctx.url, credentials)
  expect(tokenResponse.status).toBe(200)
  expect(tokenResponse.headers.get("set-cookie")).toBeNull()
  const tokenBody = (await tokenResponse.json()) as Auth.TokenResult
  const bearerToken = tokenBody.token
  expect(bearerToken).not.toBe(cookieToken)
  expect(bearerToken).toMatch(/^[A-Za-z0-9_-]{43}$/)
  expect(Buffer.from(bearerToken, "base64url")).toHaveLength(32)
  expect(bearerToken).not.toContain(".")
  expect(tokenBody.user).not.toHaveProperty("passwordHash")
  expect((await ctx.identity.session(Session.hashToken(bearerToken)))?.userID).toBe(contributor.id)
  expect(await ctx.identity.session(bearerToken)).toBeUndefined()

  // The two session-creating paths share the per-email throttle: switching endpoints cannot bypass it.
  const throttleUser = await ctx.admin.client.user.create({
    email: "paths-throttle@example.test",
    name: "Throttle",
    role: "contributor",
    password: "throttle-password-123",
  })
  const throttleCredentials = { email: throttleUser.email, password: "wrong-password-123" }
  for (const attempt of [0, 1, 2]) {
    expect((await signIn(ctx.url, throttleCredentials)).status, `login failure ${attempt}`).toBe(401)
  }
  for (const attempt of [0, 1]) {
    expect((await tokenExchange(ctx.url, throttleCredentials)).status, `token failure ${attempt}`).toBe(401)
  }
  const blockedLogin = await signIn(ctx.url, { email: throttleUser.email, password: "throttle-password-123" })
  expect(blockedLogin.status).toBe(429)
  expect(blockedLogin.headers.get("set-cookie")).toBeNull()
  expect(await blockedLogin.json()).toMatchObject({
    error: { code: "unauthorized", message: "Too many sign-in attempts. Try again later." },
  })
  const blockedToken = await tokenExchange(ctx.url, { email: throttleUser.email, password: "throttle-password-123" })
  expect(blockedToken.status).toBe(429)
  expect(blockedToken.headers.get("set-cookie")).toBeNull()
  expect(await blockedToken.json()).toMatchObject({
    error: { code: "unauthorized", message: "Too many sign-in attempts. Try again later." },
  })

  // Explicit user action is required: unauthenticated/safe requests and failed bodies never create a session.
  const anonymousMe = await fetch(`${ctx.url}/api/auth/me`)
  expect(anonymousMe.status).toBe(401)
  expect(anonymousMe.headers.get("set-cookie")).toBeNull()
  const emptyLogin = await fetch(`${ctx.url}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ctx.url },
    body: "{}",
  })
  expect(emptyLogin.status).toBe(400)
  expect(emptyLogin.headers.get("set-cookie")).toBeNull()
  const emptyToken = await fetch(`${ctx.url}/api/auth/token`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  })
  expect(emptyToken.status).toBe(400)
  expect(emptyToken.headers.get("set-cookie")).toBeNull()
})

test("session tokens are 256-bit opaque reference tokens stored only as digests with a seven-day absolute lifetime", async () => {
  const ctx = await setup()
  const first = await tokenFor(ctx.url, ADMIN.email, ADMIN.password)
  const second = await tokenFor(ctx.url, ADMIN.email, ADMIN.password)
  expect(first).not.toBe(second)
  for (const token of [first, second]) {
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(Buffer.from(token, "base64url")).toHaveLength(32)
    expect(token).not.toContain(".")
    expect(await ctx.identity.session(token)).toBeUndefined()
  }
  const hash = Session.hashToken(first)
  expect(hash).toMatch(/^[a-f0-9]{64}$/)
  const session = await ctx.identity.session(hash)
  expect(session).toBeDefined()
  expect(session!.tokenHash).toBe(hash)
  expect(Date.parse(session!.expiresAt) - Date.parse(session!.createdAt)).toBe(Session.MAX_AGE_SECONDS * 1000)
  expect(Session.MAX_AGE_SECONDS).toBe(7 * 24 * 60 * 60)
})

test("logout revokes only the current session; password change, reset and disable revoke every session", async () => {
  const ctx = await setup()
  const created = await ctx.admin.client.user.create({
    email: "sessions@example.test",
    name: "Sessions",
    role: "contributor",
    password: "sessions-password-123",
  })
  const credentials = { email: created.email, password: "sessions-password-123" }
  const token1 = await tokenFor(ctx.url, credentials.email, credentials.password)
  const token2 = await tokenFor(ctx.url, credentials.email, credentials.password)
  const jar = cookieJar(ctx.url)
  const login = await jar.request("/api/auth/login", { body: credentials, origin: ctx.url })
  expect(login.status).toBe(200)
  const cookieSessionToken = jar.cookie("xone_session")!
  expect((await fetch(`${ctx.url}/api/auth/me`, { headers: { authorization: `Bearer ${token1}` } })).status).toBe(200)
  expect((await fetch(`${ctx.url}/api/auth/me`, { headers: { authorization: `Bearer ${token2}` } })).status).toBe(200)
  expect(
    (await fetch(`${ctx.url}/api/auth/me`, { headers: { cookie: `xone_session=${cookieSessionToken}` } })).status,
  ).toBe(200)

  // Logout through a bearer token revokes that token only; the other sessions stay valid.
  const bearerLogout = await fetch(`${ctx.url}/api/auth/logout`, {
    method: "POST",
    headers: { authorization: `Bearer ${token1}` },
  })
  expect(bearerLogout.status).toBe(204)
  expect(await bearerLogout.text()).toBe("")
  expect((await fetch(`${ctx.url}/api/auth/me`, { headers: { authorization: `Bearer ${token1}` } })).status).toBe(401)
  expect((await fetch(`${ctx.url}/api/auth/me`, { headers: { authorization: `Bearer ${token2}` } })).status).toBe(200)
  expect(
    (await fetch(`${ctx.url}/api/auth/me`, { headers: { cookie: `xone_session=${cookieSessionToken}` } })).status,
  ).toBe(200)

  // Cookie logout revokes the cookie session and clears the cookie; the remaining bearer session stays valid.
  const cookieLogout = await jar.request("/api/auth/logout", { method: "POST", origin: ctx.url })
  expect(cookieLogout.status).toBe(204)
  expect(cookieLogout.headers.get("set-cookie")).toContain("Max-Age=0")
  expect(
    (await fetch(`${ctx.url}/api/auth/me`, { headers: { cookie: `xone_session=${cookieSessionToken}` } })).status,
  ).toBe(401)
  expect((await fetch(`${ctx.url}/api/auth/me`, { headers: { authorization: `Bearer ${token2}` } })).status).toBe(200)

  // Password change requires the current password and policy; a successful change revokes every session.
  const token3 = await tokenFor(ctx.url, credentials.email, credentials.password)
  const client = Client.create({ baseUrl: ctx.url, token: token2 })
  await expect(
    client.auth.password({ currentPassword: "wrong-current-password", newPassword: "new-sessions-pass-456" }),
  ).rejects.toMatchObject({ status: 401 })
  await expect(
    client.auth.password({ currentPassword: credentials.password, newPassword: "short" }),
  ).rejects.toMatchObject({ status: 400 })
  expect((await fetch(`${ctx.url}/api/auth/me`, { headers: { authorization: `Bearer ${token2}` } })).status).toBe(200)

  const changedResponse = await fetch(`${ctx.url}/api/auth/password`, {
    method: "POST",
    headers: { authorization: `Bearer ${token2}`, "content-type": "application/json" },
    body: JSON.stringify({ currentPassword: credentials.password, newPassword: "new-sessions-pass-456" }),
  })
  expect(changedResponse.status).toBe(200)
  const changed = (await changedResponse.json()) as Record<string, unknown>
  expect(jsonKeys(changed)).toEqual(["createdAt", "disabled", "email", "id", "name", "role", "updatedAt"])
  expect(JSON.stringify(changed)).not.toContain("new-sessions-pass-456")
  expect(JSON.stringify(changed)).not.toContain("passwordHash")
  expect(changedResponse.headers.get("set-cookie")).toContain("Max-Age=0")
  for (const token of [token2, token3]) {
    expect((await fetch(`${ctx.url}/api/auth/me`, { headers: { authorization: `Bearer ${token}` } })).status).toBe(401)
  }
  await expect(tokenFor(ctx.url, credentials.email, credentials.password)).rejects.toThrow()
  const token4 = await tokenFor(ctx.url, credentials.email, "new-sessions-pass-456")
  expect(token4).toBeTruthy()

  // Admin password reset revokes every session and never returns the new password.
  const reset = await ctx.admin.client.user.resetPassword(created.id, { password: "reset-sessions-pass-789" })
  expect(reset.email).toBe(created.email)
  expect(JSON.stringify(reset)).not.toContain("reset-sessions-pass-789")
  expect(JSON.stringify(reset)).not.toContain("passwordHash")
  expect((await fetch(`${ctx.url}/api/auth/me`, { headers: { authorization: `Bearer ${token4}` } })).status).toBe(401)
  await expect(tokenFor(ctx.url, credentials.email, "new-sessions-pass-456")).rejects.toThrow()
  const token5 = await tokenFor(ctx.url, credentials.email, "reset-sessions-pass-789")
  expect(token5).toBeTruthy()

  // Disabling the account revokes bearer and cookie sessions alike.
  const jar2 = cookieJar(ctx.url)
  const login2 = await jar2.request("/api/auth/login", {
    body: { email: credentials.email, password: "reset-sessions-pass-789" },
    origin: ctx.url,
  })
  expect(login2.status).toBe(200)
  const sealedCookieToken = jar2.cookie("xone_session")!
  await ctx.admin.client.user.update(created.id, { disabled: true })
  expect((await fetch(`${ctx.url}/api/auth/me`, { headers: { authorization: `Bearer ${token5}` } })).status).toBe(401)
  expect(
    (await fetch(`${ctx.url}/api/auth/me`, { headers: { cookie: `xone_session=${sealedCookieToken}` } })).status,
  ).toBe(401)
  expect((await signIn(ctx.url, { email: credentials.email, password: "reset-sessions-pass-789" })).status).toBe(401)
  expect((await tokenExchange(ctx.url, { email: credentials.email, password: "reset-sessions-pass-789" })).status).toBe(
    401,
  )
})

test("password policy accepts any composition and 64+ characters, preserves exact input, and rejects short passwords", async () => {
  const ctx = await setup()
  const longSimple = "a".repeat(64)
  const user = await ctx.admin.client.user.create({
    email: "policy@example.test",
    name: "Policy",
    role: "contributor",
    password: longSimple,
  })
  expect(user.email).toBe("policy@example.test")
  expect((await tokenExchange(ctx.url, { email: user.email, password: longSimple })).status).toBe(200)
  expect((await tokenExchange(ctx.url, { email: user.email, password: "a".repeat(63) })).status).toBe(401)

  const spaced = "Case-Sensitive Passphrase 123!"
  const exact = await ctx.admin.client.user.create({
    email: "exact@example.test",
    name: "Exact",
    role: "contributor",
    password: spaced,
  })
  expect(exact.email).toBe("exact@example.test")
  expect((await tokenExchange(ctx.url, { email: exact.email, password: spaced })).status).toBe(200)
  expect((await tokenExchange(ctx.url, { email: exact.email, password: spaced.toLowerCase() })).status).toBe(401)
  expect((await tokenExchange(ctx.url, { email: exact.email, password: ` ${spaced}` })).status).toBe(401)

  for (const shortPassword of ["12345678", "12345678901"]) {
    const created = await ctx.admin.client.user
      .create({
        email: `short-${shortPassword.length}@example.test`,
        name: "Short",
        role: "contributor",
        password: shortPassword,
      })
      .catch((cause: unknown) => cause)
    expect(created).toMatchObject({ status: 400 })
  }

  // Password change and admin reset accept 64+ characters and reject short ones.
  const token = await tokenFor(ctx.url, user.email, longSimple)
  const client = Client.create({ baseUrl: ctx.url, token })
  const longNew = "b".repeat(128)
  await expect(client.auth.password({ currentPassword: longSimple, newPassword: "12345678901" })).rejects.toMatchObject(
    { status: 400 },
  )
  const changed = await client.auth.password({ currentPassword: longSimple, newPassword: longNew })
  expect(changed.email).toBe(user.email)
  expect((await tokenExchange(ctx.url, { email: user.email, password: longNew })).status).toBe(200)
  expect((await tokenExchange(ctx.url, { email: user.email, password: longSimple })).status).toBe(401)
  await expect(ctx.admin.client.user.resetPassword(user.id, { password: "12345678901" })).rejects.toMatchObject({
    status: 400,
  })
  const reset = await ctx.admin.client.user.resetPassword(user.id, { password: "c".repeat(64) })
  expect(reset.email).toBe(user.email)
  expect((await tokenExchange(ctx.url, { email: user.email, password: "c".repeat(64) })).status).toBe(200)
})

test("session tokens and credentials never leak in auth, user, error or audit responses", async () => {
  const ctx = await setup()
  const jar = cookieJar(ctx.url)
  const login = await jar.request("/api/auth/login", { body: ADMIN_CREDENTIALS, origin: ctx.url })
  expect(login.status).toBe(200)
  const loginText = await login.text()
  const cookieToken = jar.cookie("xone_session")!
  const loginBody = JSON.parse(loginText) as Record<string, unknown>
  expect(loginBody).not.toHaveProperty("token")
  expect(jsonKeys(loginBody)).toEqual(["createdAt", "disabled", "email", "id", "name", "role", "updatedAt"])
  expect(loginText).not.toContain(cookieToken)
  expect(loginText).not.toContain(ADMIN.password)
  expect(loginText).not.toContain("passwordHash")
  const setCookie = login.headers.get("set-cookie") ?? ""
  expect(setCookie).toContain("HttpOnly")
  expect(setCookie).toContain("SameSite=Lax")
  expect(setCookie).not.toContain("Domain")

  const tokenResponse = await tokenExchange(ctx.url, ADMIN_CREDENTIALS)
  expect(tokenResponse.status).toBe(200)
  expect(tokenResponse.headers.get("set-cookie")).toBeNull()
  const tokenText = await tokenResponse.text()
  const tokenBody = JSON.parse(tokenText) as Auth.TokenResult
  const bearerToken = tokenBody.token
  expect(tokenText).not.toContain(ADMIN.password)
  expect(tokenText).not.toContain("passwordHash")
  expect(tokenBody.user).not.toHaveProperty("passwordHash")
  expect(jsonKeys(tokenBody)).toEqual(["expiresAt", "token", "user"])

  const sessionHeaders: Record<string, string>[] = [
    { cookie: `xone_session=${cookieToken}` },
    { authorization: `Bearer ${bearerToken}` },
  ]
  for (const headers of sessionHeaders) {
    const me = await fetch(`${ctx.url}/api/auth/me`, { headers })
    expect(me.status).toBe(200)
    const text = await me.text()
    expect(text).not.toContain(cookieToken)
    expect(text).not.toContain(bearerToken)
    expect(text).not.toContain(ADMIN.password)
    expect(text).not.toContain("passwordHash")
    expect(text).not.toContain("$argon2")
  }

  const users = await fetch(`${ctx.url}/api/users`, {
    headers: { authorization: `Bearer ${ctx.admin.token}` },
  })
  expect(users.status).toBe(200)
  const usersText = await users.text()
  for (const secret of [cookieToken, bearerToken, ADMIN.password, ctx.admin.token, "passwordHash", "$argon2"]) {
    expect(usersText).not.toContain(secret)
  }

  const createdResponse = await fetch(`${ctx.url}/api/users`, {
    method: "POST",
    headers: { authorization: `Bearer ${ctx.admin.token}`, "content-type": "application/json" },
    body: JSON.stringify({
      email: "leak@example.test",
      name: "Leak",
      role: "contributor",
      password: "leak-password-123",
    }),
  })
  expect(createdResponse.status).toBe(201)
  const createdText = await createdResponse.text()
  for (const secret of ["leak-password-123", "passwordHash", "$argon2", bearerToken, cookieToken]) {
    expect(createdText).not.toContain(secret)
  }
  const created = JSON.parse(createdText) as Auth.User
  const resetText = await (
    await fetch(`${ctx.url}/api/users/${created.id}/password`, {
      method: "POST",
      headers: { authorization: `Bearer ${ctx.admin.token}`, "content-type": "application/json" },
      body: JSON.stringify({ password: "leak-reset-456" }),
    })
  ).text()
  for (const secret of ["leak-password-123", "leak-reset-456", "passwordHash", "$argon2", bearerToken, cookieToken]) {
    expect(resetText).not.toContain(secret)
  }

  const fakeToken = "super-secret-invalid-bearer-token"
  const invalidMe = await fetch(`${ctx.url}/api/auth/me`, { headers: { authorization: `Bearer ${fakeToken}` } })
  expect(invalidMe.status).toBe(401)
  expect(await invalidMe.text()).not.toContain(fakeToken)
  const wrongPassword = "super-secret-wrong-password"
  const failedLogin = await signIn(ctx.url, { email: ADMIN.email, password: wrongPassword })
  expect(failedLogin.status).toBe(401)
  expect(await failedLogin.text()).not.toContain(wrongPassword)

  const audit = await fetch(`${ctx.url}/api/audit/toolbox-calls`, {
    headers: { authorization: `Bearer ${bearerToken}` },
  })
  expect(audit.status).toBe(200)
  expect(audit.headers.get("cache-control")).toBe("no-store")
  const auditText = await audit.text()
  for (const secret of [cookieToken, bearerToken, ctx.admin.token, ADMIN.password, "passwordHash", "$argon2"]) {
    expect(auditText).not.toContain(secret)
  }

  const logout = await fetch(`${ctx.url}/api/auth/logout`, {
    method: "POST",
    headers: { authorization: `Bearer ${bearerToken}` },
  })
  expect(logout.status).toBe(204)
  expect(await logout.text()).toBe("")
})

test("auth contracts contain no password hints, knowledge-based answers or stored-token fields", () => {
  expect(Object.keys(Auth.User.shape).toSorted()).toEqual([
    "createdAt",
    "disabled",
    "email",
    "id",
    "name",
    "role",
    "updatedAt",
  ])
  const schemas = {
    LoginInput: Auth.LoginInput,
    CreateUserInput: Auth.CreateUserInput,
    UpdateUserInput: Auth.UpdateUserInput,
    PasswordInput: Auth.PasswordInput,
    ResetPasswordInput: Auth.ResetPasswordInput,
    TokenResult: Auth.TokenResult,
  }
  for (const [name, schema] of Object.entries(schemas)) {
    const keys = Object.keys(schema.shape)
    expect(
      keys.some((key) => /hint|question|answer|passwordHash|sessionToken/i.test(key)),
      name,
    ).toBe(false)
  }
  expect(Object.keys(Auth.PasswordInput.shape).toSorted()).toEqual(["currentPassword", "newPassword"])
})
