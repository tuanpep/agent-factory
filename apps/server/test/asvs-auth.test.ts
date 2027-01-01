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
    newInstallMode: "observe",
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
  const publicClient = Client.create({ baseUrl: url })
  return { app, config, identity, url, admin, public: publicClient }
}

type Ctx = Awaited<ReturnType<typeof setup>>

const UNSAFE = new Set(["POST", "PUT", "PATCH", "DELETE"])
const ADMIN_CREDENTIALS = { email: ADMIN.email, password: ADMIN.password }

function tokenFromLink(link: string) {
  const token = new URL(link).searchParams.get("token")
  if (!token) throw new Error("The link has no token")
  return token
}

async function createUser(
  ctx: Ctx,
  input: { email: string; name?: string; role?: Auth.Role; password: string },
) {
  const invited = await ctx.admin.client.user.invite({
    email: input.email,
    name: input.name ?? "User",
    role: input.role ?? "contributor",
  })
  await ctx.public.auth.acceptInvite({ token: tokenFromLink(invited.link), password: input.password })
  return invited.user
}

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
  const attackerJar = cookieJar(ctx.url)
  const attacker = await seedUser(ctx.identity, { email: "attacker@example.test", password: "attacker-password-1" })
  const attackerLogin = await attackerJar.request("/api/auth/login", {
    body: { email: attacker.account.email, password: attacker.password },
    origin: ctx.url,
  })
  expect(attackerLogin.status).toBe(200)
  const attackerToken = attackerJar.cookie("xone_session")!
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
  expect(jsonKeys(body)).toEqual([
    "approver",
    "createdAt",
    "disabled",
    "email",
    "id",
    "name",
    "role",
    "service",
    "updatedAt",
  ])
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

  // Directory routes never accept a cookie, so there is no cookie write to forge.
  const routes = Policy.all().filter(
    (route) => UNSAFE.has(route.method) && !["public", "directory"].includes(Policy.MATRIX[route.key]!),
  )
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
  const current = (await (
    await fetch(`${ctx.url}/api/settings/preferences`, {
      headers: { authorization: `Bearer ${ctx.admin.token}` },
    })
  ).json()) as { revision: number }
  const bearerWrite = await fetch(`${ctx.url}/api/settings/preferences`, {
    method: "PATCH",
    headers: { authorization: `Bearer ${ctx.admin.token}`, "content-type": "application/json" },
    body: JSON.stringify({ pinnedAgentIDs: [], revision: current.revision }),
  })
  expect(bearerWrite.status).toBe(200)
})

// 30 s: production argon2id hashing, over 1 s per operation on a loaded machine.
test("sign-in failures are indistinguishable across unknown, wrong-password and disabled accounts", async () => {
  const ctx = await setup()
  const active = await createUser(ctx, {
    email: "known@example.test",
    name: "Known",
    role: "contributor",
    password: "known-password-123",
  })
  const disabled = await createUser(ctx, {
    email: "disabled@example.test",
    name: "Disabled",
    role: "contributor",
    password: "disabled-password-123",
  })
  await ctx.admin.client.user.update(disabled.id, { disabled: true })

  const cases = [
    { email: active.email, password: "wrong-password-123" },
    { email: "unknown@example.test", password: "wrong-password-123" },
    { email: disabled.email, password: "disabled-password-123" },
    { email: disabled.email, password: "wrong-password-123" },
  ]
  for (const entry of cases) {
    const response = await signIn(ctx.url, entry)
    expect(response.status, entry.email).toBe(401)
    expect(response.headers.get("set-cookie"), entry.email).toBeNull()
    const body = (await response.json()) as { error: { code: string; message: string } }
    expect(body).toEqual({ error: { code: "unauthorized", message: "Invalid email or password" } })
    expect(JSON.stringify(body)).not.toContain(entry.password)
  }
}, 30_000)

// 30 s: production argon2id hashing, over 1 s per operation on a loaded machine.
test("sign-in timing does not reveal whether an account exists (dummy hash verify)", async () => {
  const ctx = await setup()
  // Created through the API so the stored hash uses production argon2id parameters, like the dummy hash.
  const known = await createUser(ctx, {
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
}, 30_000)

// 30 s: production argon2id hashing, over 1 s per operation on a loaded machine.
test("public recovery, MFA and SSO routes fail closed and cannot link or overwrite accounts", async () => {
  const ctx = await setup()
  const existing = await createUser(ctx, {
    email: "link@example.test",
    name: "Link",
    role: "contributor",
    password: "link-password-123",
  })
  const before = (await ctx.identity.listUsers()).map((account) => ({ ...account }))

  expect(Object.keys(Api.routes.auth)).not.toContain("token")
  expect(await (await fetch(`${ctx.url}/api/auth/sso/providers`)).json()).toEqual([])

  const forgotKnown = await fetch(`${ctx.url}/api/auth/forgot-password`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ctx.url },
    body: JSON.stringify({ email: existing.email }),
  })
  expect(forgotKnown.status).toBe(200)
  expect(await forgotKnown.json()).toEqual({ ok: true })
  expect(forgotKnown.headers.get("set-cookie")).toBeNull()
  const forgotUnknown = await fetch(`${ctx.url}/api/auth/forgot-password`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ctx.url },
    body: JSON.stringify({ email: "nobody@example.test" }),
  })
  expect(forgotUnknown.status).toBe(200)
  expect(await forgotUnknown.json()).toEqual({ ok: true })
  expect(forgotUnknown.headers.get("set-cookie")).toBeNull()

  const bogusChallenge = await fetch(`${ctx.url}/api/auth/mfa/verify`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ctx.url },
    body: JSON.stringify({ challenge: "unknown-challenge", code: "123456" }),
  })
  expect(bogusChallenge.status).toBe(401)
  expect(bogusChallenge.headers.get("set-cookie")).toBeNull()
  expect(await bogusChallenge.json()).toMatchObject({ error: { code: "unauthorized" } })

  const sessionsBefore = await ctx.identity.listSessionsForUser(existing.id)
  const bogusCallback = await fetch(`${ctx.url}/api/auth/sso/callback?state=unknown&code=attacker`, {
    headers: { cookie: "xone_sso=attacker" },
  })
  expect(bogusCallback.status).toBe(401)
  expect(bogusCallback.headers.get("set-cookie") ?? "").not.toContain("xone_session=")
  expect(await ctx.identity.listSessionsForUser(existing.id)).toEqual(sessionsBefore)

  for (const endpoint of ["/api/auth/oidc/callback", "/api/auth/oauth/callback", "/api/auth/callback"]) {
    const response = await fetch(`${ctx.url}${endpoint}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: ctx.url },
      body: JSON.stringify({ email: existing.email, state: "state", id_token: "x" }),
    })
    expect(response.status, endpoint).toBe(404)
    expect(response.headers.get("set-cookie"), endpoint).toBeNull()
    expect(await response.json()).toEqual({ error: { code: "not_found", message: "Not found" } })
  }

  // No email-based account linking or overwrite: duplicate invites conflict and leave the original password intact.
  const duplicate = await ctx.admin.client.user
    .invite({
      email: existing.email.toUpperCase(),
      name: "Linked Attacker",
      role: "admin",
    })
    .catch((cause: unknown) => cause)
  expect(duplicate).toMatchObject({ status: 409 })
  const after = await ctx.identity.listUsers()
  expect(after).toHaveLength(before.length)
  expect(after.find((account) => account.id === existing.id)?.passwordHash).toBe(
    before.find((account) => account.id === existing.id)?.passwordHash,
  )
  expect((await signIn(ctx.url, { email: existing.email, password: "link-password-123" })).status).toBe(200)
  expect((await signIn(ctx.url, { email: existing.email, password: "attacker-password-123" })).status).toBe(401)
}, 30_000)

// 30 s: production argon2id hashing, over 1 s per operation on a loaded machine.
test("password sign-in is the only credential exchange; empty requests never create a session", async () => {
  const ctx = await setup()
  const contributor = await createUser(ctx, {
    email: "paths@example.test",
    name: "Paths",
    role: "contributor",
    password: "paths-password-123",
  })
  const credentials = { email: contributor.email, password: "paths-password-123" }

  const login = await signIn(ctx.url, credentials)
  expect(login.status).toBe(200)
  expect(cookieValue(login)).toBeTruthy()
  const loginBody = (await login.json()) as Record<string, unknown>
  expect(loginBody).not.toHaveProperty("token")

  // The old password-for-bearer-session grant is gone; tokens come only from POST /api/tokens for signed-in callers.
  const removedGrant = await fetch(`${ctx.url}/api/auth/token`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(credentials),
  })
  expect(removedGrant.status).toBe(404)
  expect(removedGrant.headers.get("set-cookie")).toBeNull()

  const throttleUser = await createUser(ctx, {
    email: "paths-throttle@example.test",
    name: "Throttle",
    role: "contributor",
    password: "throttle-password-123",
  })
  for (let attempt = 0; attempt < 5; attempt += 1) {
    expect(
      (await signIn(ctx.url, { email: throttleUser.email, password: "wrong-password-123" })).status,
      `login failure ${attempt}`,
    ).toBe(401)
  }
  const blockedLogin = await signIn(ctx.url, { email: throttleUser.email, password: "throttle-password-123" })
  expect(blockedLogin.status).toBe(429)
  expect(blockedLogin.headers.get("set-cookie")).toBeNull()
  expect(await blockedLogin.json()).toMatchObject({
    error: { code: "rate_limited", message: "Too many sign-in attempts. Try again later." },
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
}, 30_000)

test("session tokens are 256-bit opaque reference tokens stored only as digests with a seven-day absolute lifetime", async () => {
  const ctx = await setup()
  const firstLogin = await signIn(ctx.url)
  const secondLogin = await signIn(ctx.url)
  expect(firstLogin.status).toBe(200)
  expect(secondLogin.status).toBe(200)
  const first = cookieValue(firstLogin)!
  const second = cookieValue(secondLogin)!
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
  expect(Date.parse(session!.idleExpiresAt) - Date.parse(session!.createdAt)).toBe(Session.IDLE_TIMEOUT_SECONDS * 1000)
  expect(Session.MAX_AGE_SECONDS).toBe(7 * 24 * 60 * 60)
})

// 30 s: production argon2id hashing, over 1 s per operation on a loaded machine.
test("logout revokes only the current session; password change, reset and disable revoke every session", async () => {
  const ctx = await setup()
  const created = await createUser(ctx, {
    email: "sessions@example.test",
    name: "Sessions",
    role: "contributor",
    password: "sessions-password-123",
  })
  const credentials = { email: created.email, password: "sessions-password-123" }

  const jar1 = cookieJar(ctx.url)
  const jar2 = cookieJar(ctx.url)
  expect((await jar1.request("/api/auth/login", { body: credentials, origin: ctx.url })).status).toBe(200)
  expect((await jar2.request("/api/auth/login", { body: credentials, origin: ctx.url })).status).toBe(200)
  const session1 = jar1.cookie("xone_session")!
  const session2 = jar2.cookie("xone_session")!
  const personalToken = await tokenFor(ctx.url, credentials.email, credentials.password)
  expect((await fetch(`${ctx.url}/api/auth/me`, { headers: { cookie: `xone_session=${session1}` } })).status).toBe(200)
  expect((await fetch(`${ctx.url}/api/auth/me`, { headers: { cookie: `xone_session=${session2}` } })).status).toBe(200)
  expect((await fetch(`${ctx.url}/api/auth/me`, { headers: { authorization: `Bearer ${personalToken}` } })).status).toBe(
    200,
  )

  // Cookie logout revokes the cookie session and clears the cookie; the other session and token stay valid.
  const cookieLogout = await jar1.request("/api/auth/logout", { method: "POST", origin: ctx.url })
  expect(cookieLogout.status).toBe(204)
  expect(cookieLogout.headers.get("set-cookie")).toContain("Max-Age=0")
  expect((await fetch(`${ctx.url}/api/auth/me`, { headers: { cookie: `xone_session=${session1}` } })).status).toBe(401)
  expect((await fetch(`${ctx.url}/api/auth/me`, { headers: { cookie: `xone_session=${session2}` } })).status).toBe(200)
  expect((await fetch(`${ctx.url}/api/auth/me`, { headers: { authorization: `Bearer ${personalToken}` } })).status).toBe(
    200,
  )

  // Password change requires the current password and policy; a successful change revokes every session and token.
  const client = Client.create({ baseUrl: ctx.url, token: personalToken })
  await expect(
    client.auth.password({ currentPassword: "wrong-current-password", newPassword: "new-sessions-pass-456" }),
  ).rejects.toMatchObject({ status: 401 })
  await expect(
    client.auth.password({ currentPassword: credentials.password, newPassword: "short" }),
  ).rejects.toMatchObject({ status: 400 })
  expect((await fetch(`${ctx.url}/api/auth/me`, { headers: { authorization: `Bearer ${personalToken}` } })).status).toBe(
    200,
  )

  const changedResponse = await fetch(`${ctx.url}/api/auth/password`, {
    method: "POST",
    headers: { authorization: `Bearer ${personalToken}`, "content-type": "application/json" },
    body: JSON.stringify({ currentPassword: credentials.password, newPassword: "new-sessions-pass-456" }),
  })
  expect(changedResponse.status).toBe(200)
  const changed = (await changedResponse.json()) as Record<string, unknown>
  expect(jsonKeys(changed)).toEqual([
    "approver",
    "createdAt",
    "disabled",
    "email",
    "id",
    "name",
    "role",
    "service",
    "updatedAt",
  ])
  expect(JSON.stringify(changed)).not.toContain("new-sessions-pass-456")
  expect(JSON.stringify(changed)).not.toContain("passwordHash")
  expect((await fetch(`${ctx.url}/api/auth/me`, { headers: { cookie: `xone_session=${session2}` } })).status).toBe(401)
  expect((await fetch(`${ctx.url}/api/auth/me`, { headers: { authorization: `Bearer ${personalToken}` } })).status).toBe(
    401,
  )
  await expect(tokenFor(ctx.url, credentials.email, credentials.password)).rejects.toThrow()
  const secondToken = await tokenFor(ctx.url, credentials.email, "new-sessions-pass-456")
  expect(secondToken).toBeTruthy()

  // Admin reset link revokes every session and never returns the new password.
  const issued = await ctx.admin.client.user.resetLink(created.id)
  const reset = await ctx.public.auth.acceptReset({
    token: tokenFromLink(issued.link),
    password: "reset-sessions-pass-789",
  })
  expect(reset.email).toBe(created.email)
  expect(JSON.stringify(reset)).not.toContain("reset-sessions-pass-789")
  expect(JSON.stringify(reset)).not.toContain("passwordHash")
  expect((await fetch(`${ctx.url}/api/auth/me`, { headers: { authorization: `Bearer ${secondToken}` } })).status).toBe(
    401,
  )
  await expect(tokenFor(ctx.url, credentials.email, "new-sessions-pass-456")).rejects.toThrow()
  const thirdToken = await tokenFor(ctx.url, credentials.email, "reset-sessions-pass-789")
  expect(thirdToken).toBeTruthy()

  // Disabling the account revokes bearer and cookie sessions alike.
  const jar3 = cookieJar(ctx.url)
  const login3 = await jar3.request("/api/auth/login", {
    body: { email: credentials.email, password: "reset-sessions-pass-789" },
    origin: ctx.url,
  })
  expect(login3.status).toBe(200)
  const sealedCookieToken = jar3.cookie("xone_session")!
  await ctx.admin.client.user.update(created.id, { disabled: true })
  expect((await fetch(`${ctx.url}/api/auth/me`, { headers: { authorization: `Bearer ${thirdToken}` } })).status).toBe(
    401,
  )
  expect(
    (await fetch(`${ctx.url}/api/auth/me`, { headers: { cookie: `xone_session=${sealedCookieToken}` } })).status,
  ).toBe(401)
  expect((await signIn(ctx.url, { email: credentials.email, password: "reset-sessions-pass-789" })).status).toBe(401)
}, 30_000)

// 30 s: production argon2id hashing, over 1 s per operation on a loaded machine.
test("password policy accepts any composition and 64+ characters, preserves exact input, and rejects short passwords", async () => {
  const ctx = await setup()
  const longSimple = "a".repeat(64)
  const user = await createUser(ctx, {
    email: "policy@example.test",
    name: "Policy",
    role: "contributor",
    password: longSimple,
  })
  expect(user.email).toBe("policy@example.test")
  expect((await signIn(ctx.url, { email: user.email, password: longSimple })).status).toBe(200)
  expect((await signIn(ctx.url, { email: user.email, password: "a".repeat(63) })).status).toBe(401)

  const spaced = "Case-Sensitive Passphrase 123!"
  const exact = await createUser(ctx, {
    email: "exact@example.test",
    name: "Exact",
    role: "contributor",
    password: spaced,
  })
  expect(exact.email).toBe("exact@example.test")
  expect((await signIn(ctx.url, { email: exact.email, password: spaced })).status).toBe(200)
  expect((await signIn(ctx.url, { email: exact.email, password: spaced.toLowerCase() })).status).toBe(401)
  expect((await signIn(ctx.url, { email: exact.email, password: ` ${spaced}` })).status).toBe(401)

  for (const shortPassword of ["12345678", "12345678901"]) {
    const invited = await ctx.admin.client.user.invite({
      email: `short-${shortPassword.length}@example.test`,
      name: "Short",
      role: "contributor",
    })
    await expect(
      ctx.public.auth.acceptInvite({ token: tokenFromLink(invited.link), password: shortPassword }),
    ).rejects.toMatchObject({ status: 400 })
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
  expect((await signIn(ctx.url, { email: user.email, password: longNew })).status).toBe(200)
  expect((await signIn(ctx.url, { email: user.email, password: longSimple })).status).toBe(401)
  const shortReset = await ctx.admin.client.user.resetLink(user.id)
  await expect(
    ctx.public.auth.acceptReset({ token: tokenFromLink(shortReset.link), password: "12345678901" }),
  ).rejects.toMatchObject({ status: 400 })
  const reset = await ctx.admin.client.user.resetLink(user.id)
  const accepted = await ctx.public.auth.acceptReset({
    token: tokenFromLink(reset.link),
    password: "c".repeat(64),
  })
  expect(accepted.email).toBe(user.email)
  expect((await signIn(ctx.url, { email: user.email, password: "c".repeat(64) })).status).toBe(200)
}, 30_000)

test("session tokens and credentials never leak in auth, user, error or audit responses", async () => {
  const ctx = await setup()
  const jar = cookieJar(ctx.url)
  const login = await jar.request("/api/auth/login", { body: ADMIN_CREDENTIALS, origin: ctx.url })
  expect(login.status).toBe(200)
  const loginText = await login.text()
  const cookieToken = jar.cookie("xone_session")!
  const loginBody = JSON.parse(loginText) as Record<string, unknown>
  expect(loginBody).not.toHaveProperty("token")
  expect(jsonKeys(loginBody)).toEqual([
    "approver",
    "createdAt",
    "disabled",
    "email",
    "id",
    "name",
    "role",
    "service",
    "updatedAt",
  ])
  expect(loginText).not.toContain(cookieToken)
  expect(loginText).not.toContain(ADMIN.password)
  expect(loginText).not.toContain("passwordHash")
  const setCookie = login.headers.get("set-cookie") ?? ""
  expect(setCookie).toContain("HttpOnly")
  expect(setCookie).toContain("SameSite=Lax")
  expect(setCookie).not.toContain("Domain")

  const tokenResponse = await fetch(`${ctx.url}/api/tokens`, {
    method: "POST",
    headers: {
      cookie: jar.header(),
      origin: ctx.url,
      "content-type": "application/json",
    },
    body: JSON.stringify({ name: "asvs-leak-check", scopes: ["read", "write", "admin"] }),
  })
  expect(tokenResponse.status).toBe(201)
  const tokenText = await tokenResponse.text()
  const tokenBody = JSON.parse(tokenText) as Auth.CreatedToken
  const bearerToken = tokenBody.token
  expect(tokenText).not.toContain(ADMIN.password)
  expect(tokenText).not.toContain("passwordHash")
  expect(jsonKeys(tokenBody)).toEqual(["createdAt", "expiresAt", "id", "lastUsedAt", "name", "scopes", "token"])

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

  const invitedResponse = await fetch(`${ctx.url}/api/users/invite`, {
    method: "POST",
    headers: { authorization: `Bearer ${ctx.admin.token}`, "content-type": "application/json" },
    body: JSON.stringify({ email: "leak@example.test", name: "Leak", role: "contributor" }),
  })
  expect(invitedResponse.status).toBe(201)
  const invitedText = await invitedResponse.text()
  for (const secret of ["passwordHash", "$argon2", bearerToken, cookieToken]) {
    expect(invitedText).not.toContain(secret)
  }
  const invited = JSON.parse(invitedText) as Auth.IssuedLink
  const resetResponse = await fetch(`${ctx.url}/api/users/${invited.user.id}/reset-link`, {
    method: "POST",
    headers: { authorization: `Bearer ${ctx.admin.token}` },
  })
  expect(resetResponse.status).toBe(200)
  const resetText = await resetResponse.text()
  for (const secret of ["passwordHash", "$argon2", bearerToken, cookieToken]) {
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

  const logout = await jar.request("/api/auth/logout", { method: "POST", origin: ctx.url })
  expect(logout.status).toBe(204)
  expect(await logout.text()).toBe("")
})

test("auth contracts contain no password hints, knowledge-based answers or stored-token fields", () => {
  expect(Object.keys(Auth.User.shape).toSorted()).toEqual([
    "agentID",
    "approver",
    "createdAt",
    "disabled",
    "email",
    "id",
    "name",
    "region",
    "role",
    "service",
    "updatedAt",
  ])
  const schemas = {
    LoginInput: Auth.LoginInput,
    InviteUserInput: Auth.InviteUserInput,
    UpdateUserInput: Auth.UpdateUserInput,
    PasswordInput: Auth.PasswordInput,
    AcceptInviteInput: Auth.AcceptInviteInput,
    AcceptResetInput: Auth.AcceptResetInput,
    ReauthInput: Auth.ReauthInput,
    ForgotPasswordInput: Auth.ForgotPasswordInput,
    CreateTokenInput: Auth.CreateTokenInput,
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
