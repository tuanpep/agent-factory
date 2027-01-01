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
import type { Auth } from "@xone/contracts/auth"
import { Client } from "@xone/contracts/client"
import { Id } from "@xone/contracts/id"
import type { Settings } from "@xone/contracts/settings"

import { Session } from "../src/auth/session"
import { Server } from "../src/server"
import { Totp } from "../src/auth/totp"
import { ADMIN, adminSession, cookieJar, seedUser, userSession } from "./lib/client"
import { startIdp, type IdpOptions } from "./lib/oidc-idp"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((stop) => stop()))
})

const KEY = Buffer.alloc(32, 9).toString("base64")
const KEYRING = { active: "k1", keys: { k1: KEY } }
const CLIENT_SECRET = "client-secret-value-123"

type ProviderOverrides = Partial<Settings.SsoProvider>

async function setup(options: { secret?: string | null; idp?: Partial<IdpOptions> } = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-sso-server-"))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const artifacts = Artifacts.create({ store: ArtifactStore.memory(), files, writes: true })
  const identity = IdentityStore.memory()
  const secretStore = SecretStore.memory()
  const application = await Server.compose(config, {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    toolboxes: ToolboxStore.memory(),
    secretStore,
    identity,
    secretKeyring: KEYRING,
    files,
    artifacts,
    env: {},
    runs: Store.memory(),
    model: ScriptedModel.create([]).model,
  })
  const app = application.builder
  const server = Server.listen(application, { port: 0 })
  const clientSecret = options.idp?.clientSecret ?? CLIENT_SECRET
  const idp = startIdp({
    clientID: options.idp?.clientID ?? "client-1",
    clientSecret,
    authMethods: options.idp?.authMethods,
    literalBasic: options.idp?.literalBasic,
    includeIss: options.idp?.includeIss,
  })
  cleanup.push(
    () => server.stop(true),
    () => app.close(),
    () => rm(directory, { recursive: true, force: true }),
    () => idp.close(),
  )
  const url = server.url.origin
  const admin = await adminSession(url, identity)
  if (options.secret !== null)
    await admin.client.secret.put("OIDC_CLIENT_SECRET", { value: options.secret ?? clientSecret })
  async function configure(overrides: ProviderOverrides = {}) {
    const current = await admin.client.settings.get()
    return admin.client.settings.update({
      ...current,
      sso: {
        providers: [
          {
            id: "acme",
            name: "Acme",
            kind: "oidc",
            issuer: idp.issuer,
            clientID: idp.clientID,
            clientSecretRef: "OIDC_CLIENT_SECRET",
            allowedEmailDomains: ["example.test"],
            defaultRole: "contributor",
            autoProvision: true,
            ...overrides,
          },
        ],
      },
    })
  }
  return { app, config, identity, admin, url, idp, configure }
}

function startSso(ctx: { url: string }, provider = "acme", origin: string | null = ctx.url, next?: string) {
  const headers: Record<string, string> = { "content-type": "application/json" }
  if (origin !== null) headers.origin = origin
  return fetch(`${ctx.url}/api/auth/sso/start`, {
    method: "POST",
    headers,
    body: JSON.stringify({ provider, next }),
  })
}

async function begin(ctx: { url: string }, provider = "acme", next?: string) {
  const response = await startSso(ctx, provider, ctx.url, next)
  expect(response.status).toBe(200)
  const setCookies = response.headers.getSetCookie()
  const correlation = setCookies.find((value) => value.startsWith("xone_sso="))
  expect(correlation).toBeTruthy()
  const cookie = correlation?.split(";")[0]
  expect(cookie).toBeTruthy()
  const body = (await response.json()) as Auth.SsoStartResult
  return { authorizationUrl: body.authorizationUrl, cookie: cookie!, setCookie: correlation! }
}

async function callback(ctx: { url: string }, callbackUrl: string, correlationCookie?: string) {
  const headers = new Headers()
  if (correlationCookie) headers.set("cookie", correlationCookie)
  const response = await fetch(callbackUrl, { redirect: "manual", headers })
  const raw = response.headers.getSetCookie()
  const cookie = raw.find((value) => value.startsWith("xone_session="))
  const token = cookie?.split(";")[0]?.slice("xone_session=".length)
  const cleared = raw.some((value) => value.startsWith("xone_sso=;") && /max-age=0/i.test(value))
  return { response, token, cookie, location: response.headers.get("location"), cleared }
}

async function me(ctx: { url: string }, token: string) {
  const response = await fetch(`${ctx.url}/api/auth/me`, { headers: { cookie: `xone_session=${token}` } })
  expect(response.status).toBe(200)
  return (await response.json()) as Auth.User
}

test("sso: public provider names only, PKCE start, cached discovery, verified auto-provision and single-use state", async () => {
  const ctx = await setup()
  await ctx.configure()
  const providersResponse = await fetch(`${ctx.url}/api/auth/sso/providers`)
  expect(providersResponse.status).toBe(200)
  const providersText = await providersResponse.text()
  expect(JSON.parse(providersText)).toEqual([{ id: "acme", name: "Acme" }])
  expect(providersText).not.toContain(ctx.idp.issuer)
  expect(providersText).not.toContain(ctx.idp.clientID)
  expect(providersText).not.toContain("OIDC_CLIENT_SECRET")

  const started = await begin(ctx)
  const authorizationUrl = started.authorizationUrl
  expect(ctx.idp.discoveryRequests()).toBe(1)
  const params = new URL(authorizationUrl).searchParams
  expect(params.get("client_id")).toBe(ctx.idp.clientID)
  expect(params.get("redirect_uri")).toBe(`${ctx.url}/api/auth/sso/callback`)
  expect(params.get("response_type")).toBe("code")
  expect(params.get("scope")).toContain("openid")
  expect(params.get("code_challenge_method")).toBe("S256")
  expect(params.get("code_challenge")).toBeTruthy()
  expect(params.get("state")).toBeTruthy()
  expect(params.get("nonce")).toBeTruthy()
  // A second start reuses the cached discovery metadata.
  await begin(ctx)
  expect(ctx.idp.discoveryRequests()).toBe(1)

  const authorized = ctx.idp.authorize(authorizationUrl, {
    subject: "sub-alice",
    email: "alice@example.test",
    emailVerified: true,
    name: "Alice",
  })
  const first = await callback(ctx, authorized.callbackUrl, started.cookie)
  expect(first.response.status).toBe(302)
  expect(first.location).toBe(`${ctx.url}/`)
  expect(first.token).toBeTruthy()
  expect(first.cleared).toBe(true)
  expect(await me(ctx, first.token!)).toMatchObject({
    email: "alice@example.test",
    name: "Alice",
    role: "contributor",
  })
  expect(ctx.idp.tokenRequests()).toHaveLength(1)
  expect(ctx.idp.tokenRequests()[0]?.get("code_verifier")).toBeTruthy()
  expect(ctx.idp.tokenRequests()[0]?.get("redirect_uri")).toBe(`${ctx.url}/api/auth/sso/callback`)
  const created = await ctx.identity.userByEmail("alice@example.test")
  expect(created?.email).toBe("alice@example.test")
  expect(await ctx.identity.identity("acme", "sub-alice")).toEqual({
    provider: "acme",
    subject: "sub-alice",
    userID: created!.id,
  })

  // The state was consumed: replaying the callback cannot mint a second session.
  const replay = await callback(ctx, authorized.callbackUrl, started.cookie)
  expect(replay.response.status).toBe(401)
  expect(replay.token).toBeUndefined()

  // A later sign-in with the same subject reuses the linked account instead of provisioning another.
  const next = await begin(ctx)
  const again = ctx.idp.authorize(next.authorizationUrl, {
    subject: "sub-alice",
    email: "alice@example.test",
    emailVerified: true,
    name: "Alice",
  })
  const linked = await callback(ctx, again.callbackUrl, next.cookie)
  expect(linked.response.status).toBe(302)
  expect(await me(ctx, linked.token!)).toMatchObject({ id: created!.id, email: "alice@example.test" })
  expect((await ctx.identity.listUsers()).map((account) => account.email).toSorted()).toEqual(
    [ADMIN.email, "alice@example.test"].toSorted(),
  )
})

test("sso: binds the callback to the starting browser with a single-use correlation cookie", async () => {
  const ctx = await setup()
  await ctx.configure()
  const started = await begin(ctx)
  expect(started.setCookie).toContain("HttpOnly")
  expect(started.setCookie).toMatch(/SameSite=Lax/i)
  expect(started.setCookie).toContain("Path=/api/auth/sso")
  expect(started.setCookie).toContain("Max-Age=600")
  const authorized = ctx.idp.authorize(started.authorizationUrl, {
    subject: "sub-carol",
    email: "carol@example.test",
    emailVerified: true,
    name: "Carol",
  })

  // A callback without the correlation cookie is refused before any account or token work.
  const missing = await callback(ctx, authorized.callbackUrl)
  expect(missing.response.status).toBe(401)
  expect(missing.token).toBeUndefined()
  expect(missing.cleared).toBe(true)
  expect(ctx.idp.tokenRequests()).toHaveLength(0)
  expect(await ctx.identity.userByEmail("carol@example.test")).toBeUndefined()
  expect(await ctx.identity.identity("acme", "sub-carol")).toBeUndefined()

  // A correlation cookie from another browser/start does not match either.
  const other = await begin(ctx)
  const mismatched = await callback(ctx, authorized.callbackUrl, other.cookie)
  expect(mismatched.response.status).toBe(401)
  expect(mismatched.token).toBeUndefined()
  expect(ctx.idp.tokenRequests()).toHaveLength(0)
  expect(await ctx.identity.userByEmail("carol@example.test")).toBeUndefined()
  expect(await ctx.identity.identity("acme", "sub-carol")).toBeUndefined()

  // The matching browser completes the flow once and clears the correlation cookie.
  const matched = await callback(ctx, authorized.callbackUrl, started.cookie)
  expect(matched.response.status).toBe(302)
  expect(matched.token).toBeTruthy()
  expect(matched.cleared).toBe(true)
  expect(ctx.idp.tokenRequests()).toHaveLength(1)
  expect(await ctx.identity.userByEmail("carol@example.test")).toBeTruthy()

  const replay = await callback(ctx, authorized.callbackUrl, started.cookie)
  expect(replay.response.status).toBe(401)
  expect(replay.token).toBeUndefined()
  expect(ctx.idp.tokenRequests()).toHaveLength(1)
})

test("sso: a browser cookie jar carries the correlation cookie from start to callback", async () => {
  const ctx = await setup()
  await ctx.configure()
  const jar = cookieJar(ctx.url)
  const startResponse = await jar.request("/api/auth/sso/start", { origin: ctx.url, body: { provider: "acme" } })
  expect(startResponse.status).toBe(200)
  expect(jar.cookie("xone_sso")).toBeTruthy()
  const body = (await startResponse.json()) as Auth.SsoStartResult
  const authorized = ctx.idp.authorize(body.authorizationUrl, {
    subject: "sub-jar",
    email: "jar@example.test",
    emailVerified: true,
    name: "Jar User",
  })
  const callbackUrl = new URL(authorized.callbackUrl)
  const callbackResponse = await jar.request(`${callbackUrl.pathname}${callbackUrl.search}`, { redirect: "manual" })
  expect(callbackResponse.status).toBe(302)
  expect(jar.cookie("xone_sso")).toBeUndefined()
  expect(jar.cookie("xone_session")).toBeTruthy()
  const meResponse = await jar.request("/api/auth/me")
  expect(meResponse.status).toBe(200)
  expect(await meResponse.json()).toMatchObject({ email: "jar@example.test", name: "Jar User" })
})

test("sso: links a verified allowed-domain email to an existing account without changing its role", async () => {
  const ctx = await setup()
  await ctx.configure()
  const existing = await seedUser(ctx.identity, {
    email: "existing@example.test",
    name: "Existing Name",
    role: "admin",
  })
  const started = await begin(ctx)
  const authorized = ctx.idp.authorize(started.authorizationUrl, {
    subject: "sub-existing",
    email: "EXISTING@example.test",
    emailVerified: true,
    name: "SSO Name",
  })
  const result = await callback(ctx, authorized.callbackUrl, started.cookie)
  expect(result.response.status).toBe(302)
  const user = await me(ctx, result.token!)
  expect(user).toMatchObject({
    id: existing.account.id,
    email: "existing@example.test",
    name: "Existing Name",
    role: "admin",
  })
  expect(await ctx.identity.identity("acme", "sub-existing")).toEqual({
    provider: "acme",
    subject: "sub-existing",
    userID: existing.account.id,
  })
  expect(await ctx.identity.listUsers()).toHaveLength(2)
})

test("sso: refuses unverified email, disallowed domain, disabled account and disabled auto-provision", async () => {
  const ctx = await setup()
  await ctx.configure()
  await seedUser(ctx.identity, { email: "bob@example.test", name: "Bob" })
  const cases = [
    { subject: "sub-unverified", email: "bob@example.test", emailVerified: false },
    { subject: "sub-string", email: "bob@example.test", emailVerified: "true" },
    { subject: "sub-domain", email: "bob@other.test", emailVerified: true },
  ]
  for (const claims of cases) {
    const started = await begin(ctx)
    const authorized = ctx.idp.authorize(started.authorizationUrl, { ...claims, name: "Refused" })
    const result = await callback(ctx, authorized.callbackUrl, started.cookie)
    expect(result.response.status).toBe(403)
    expect(result.token).toBeUndefined()
    expect(await ctx.identity.identity("acme", claims.subject)).toBeUndefined()
  }
  // Disabled existing account is refused and not linked.
  await seedUser(ctx.identity, { email: "disabled@example.test", name: "Disabled", disabled: true })
  const disabledStart = await begin(ctx)
  const disabledAuthorized = ctx.idp.authorize(disabledStart.authorizationUrl, {
    subject: "sub-disabled",
    email: "disabled@example.test",
    emailVerified: true,
  })
  expect((await callback(ctx, disabledAuthorized.callbackUrl, disabledStart.cookie)).response.status).toBe(403)
  expect(await ctx.identity.identity("acme", "sub-disabled")).toBeUndefined()

  // autoProvision off refuses an unknown email on an allowed domain.
  await ctx.configure({ autoProvision: false })
  const start = await begin(ctx)
  const authorized = ctx.idp.authorize(start.authorizationUrl, {
    subject: "sub-new",
    email: "new@example.test",
    emailVerified: true,
  })
  expect((await callback(ctx, authorized.callbackUrl, start.cookie)).response.status).toBe(403)
  expect(await ctx.identity.userByEmail("new@example.test")).toBeUndefined()
  expect(await ctx.identity.identity("acme", "sub-new")).toBeUndefined()
  expect((await ctx.identity.listUsers()).map((account) => account.email).toSorted()).toEqual(
    [ADMIN.email, "bob@example.test", "disabled@example.test"].toSorted(),
  )
})

test("sso: start requires an allowed Origin and the provider secret comes only from admin keyring secrets", async () => {
  const ctx = await setup({ secret: null })
  await ctx.configure()
  expect((await startSso(ctx, "acme", null)).status).toBe(403)
  expect((await startSso(ctx, "acme", "http://evil.test")).status).toBe(403)
  expect((await startSso(ctx, "acme", ctx.url)).status).toBe(200)
  expect((await startSso(ctx, "missing")).status).toBe(404)

  const contributor = await userSession(ctx.url, ctx.identity, { email: "dev@example.test" })
  await contributor.client.secret.put("OIDC_CLIENT_SECRET", { value: CLIENT_SECRET })
  const blockedStart = await begin(ctx)
  const blockedAuthorize = ctx.idp.authorize(blockedStart.authorizationUrl, {
    subject: "sub-secret",
    email: "secret@example.test",
    emailVerified: true,
  })
  const blocked = await callback(ctx, blockedAuthorize.callbackUrl, blockedStart.cookie)
  expect(blocked.response.status).toBe(500)
  expect(blocked.token).toBeUndefined()
  expect(ctx.idp.tokenRequests()).toHaveLength(0)
  expect(await ctx.identity.identity("acme", "sub-secret")).toBeUndefined()

  await ctx.admin.client.secret.put("OIDC_CLIENT_SECRET", { value: CLIENT_SECRET })
  const allowedStart = await begin(ctx)
  const allowedAuthorize = ctx.idp.authorize(allowedStart.authorizationUrl, {
    subject: "sub-secret",
    email: "secret@example.test",
    emailVerified: true,
  })
  const allowed = await callback(ctx, allowedAuthorize.callbackUrl, allowedStart.cookie)
  expect(allowed.response.status).toBe(302)
  expect(allowed.token).toBeTruthy()
  expect(ctx.idp.tokenRequests()).toHaveLength(1)
})

test("sso: an MFA-enrolled account receives a pending challenge instead of a session and completes it with mfaVerify", async () => {
  const ctx = await setup()
  await ctx.configure()
  const firstStart = await begin(ctx)
  const firstAuthorized = ctx.idp.authorize(firstStart.authorizationUrl, {
    subject: "sub-mfa",
    email: "mfa-sso@example.test",
    emailVerified: true,
    name: "MFA SSO",
  })
  const first = await callback(ctx, firstAuthorized.callbackUrl, firstStart.cookie)
  expect(first.response.status).toBe(302)
  expect(first.token).toBeTruthy()

  const cookieHeaders = { cookie: `xone_session=${first.token}`, origin: ctx.url }
  const started = await fetch(`${ctx.url}/api/auth/mfa/enroll`, { method: "POST", headers: cookieHeaders })
  expect(started.status).toBe(200)
  const enrollment = (await started.json()) as Auth.MfaEnrollResult
  const step = Totp.stepAt()
  const confirmed = await fetch(`${ctx.url}/api/auth/mfa/confirm`, {
    method: "POST",
    headers: { ...cookieHeaders, "content-type": "application/json" },
    body: JSON.stringify({ code: Totp.code(enrollment.secret, step) }),
  })
  expect(confirmed.status).toBe(200)

  const secondStart = await begin(ctx, "acme", "/oauth/authorize?state=1")
  const secondAuthorized = ctx.idp.authorize(secondStart.authorizationUrl, {
    subject: "sub-mfa",
    email: "mfa-sso@example.test",
    emailVerified: true,
    name: "MFA SSO",
  })
  const second = await callback(ctx, secondAuthorized.callbackUrl, secondStart.cookie)
  expect(second.response.status).toBe(302)
  expect(second.token).toBeUndefined()
  expect(second.cookie).toBeUndefined()
  expect(second.location).toStartWith(`${ctx.url}/login?mfaChallenge=`)
  const challenge = new URL(second.location!).searchParams.get("mfaChallenge")
  expect(challenge).toBeTruthy()
  expect(new URL(second.location!).searchParams.get("next")).toBe("/oauth/authorize?state=1")

  const verified = await fetch(`${ctx.url}/api/auth/mfa/verify`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ctx.url },
    body: JSON.stringify({ challenge, code: Totp.code(enrollment.secret, step + 1) }),
  })
  expect(verified.status).toBe(200)
  const cookie = verified.headers.getSetCookie().find((value) => value.startsWith("xone_session="))
  expect(cookie).toBeTruthy()
  expect(await me(ctx, cookie!.split(";")[0]!.slice("xone_session=".length))).toMatchObject({
    email: "mfa-sso@example.test",
  })
})

test("sso: rejects ID tokens with a wrong issuer, audience or nonce before touching accounts", async () => {
  const ctx = await setup()
  await ctx.configure()
  const overrides = [{ issuer: "http://127.0.0.1:1" }, { audience: "different-client" }, { nonce: "wrong-nonce" }]
  for (const [index, override] of overrides.entries()) {
    const started = await begin(ctx)
    const authorized = ctx.idp.authorize(started.authorizationUrl, {
      subject: `sub-invalid-${index}`,
      email: `invalid-${index}@example.test`,
      emailVerified: true,
      ...override,
    })
    const result = await callback(ctx, authorized.callbackUrl, started.cookie)
    expect(result.response.status).toBe(401)
    expect(result.token).toBeUndefined()
  }
  expect((await ctx.identity.listUsers()).map((account) => account.email)).toEqual([ADMIN.email])
  expect(await ctx.identity.identity("acme", "sub-invalid-0")).toBeUndefined()
})

test("sso: lists linked identities and refuses unlinking the last sign-in method", async () => {
  const ctx = await setup()
  await ctx.configure()
  const now = new Date().toISOString()
  const account = {
    id: Id.create("user"),
    email: "sso-only@example.test",
    name: "SSO only",
    role: "contributor" as const,
    passwordHash: "",
    disabled: false,
    createdAt: now,
    updatedAt: now,
  }
  await ctx.identity.createUser(account)
  await ctx.identity.createIdentity({ provider: "acme", subject: "sub-one", userID: account.id })
  const session = await Session.create(ctx.identity, account.id)
  const client = Client.create({ baseUrl: ctx.url, token: session.token })

  expect(await client.auth.identities()).toEqual([{ provider: "acme", name: "Acme", subject: "sub-one" }])
  await expect(client.auth.unlinkIdentity("acme", "sub-one")).rejects.toMatchObject({
    status: 409,
    message: "Cannot unlink the last sign-in method",
  })
  await expect(client.auth.unlinkIdentity("acme", "missing")).rejects.toMatchObject({ status: 404 })

  await ctx.identity.createIdentity({ provider: "acme", subject: "sub-two", userID: account.id })
  await client.auth.unlinkIdentity("acme", "sub-one")
  expect(await client.auth.identities()).toEqual([{ provider: "acme", name: "Acme", subject: "sub-two" }])
  await expect(client.auth.unlinkIdentity("acme", "sub-two")).rejects.toMatchObject({ status: 409 })

  const passwordUser = await seedUser(ctx.identity, { email: "password@example.test" })
  await ctx.identity.createIdentity({ provider: "acme", subject: "sub-pass", userID: passwordUser.account.id })
  const passwordSession = await Session.create(ctx.identity, passwordUser.account.id)
  const passwordClient = Client.create({ baseUrl: ctx.url, token: passwordSession.token })
  expect(await passwordClient.auth.identities()).toHaveLength(1)
  await passwordClient.auth.unlinkIdentity("acme", "sub-pass")
  expect(await passwordClient.auth.identities()).toEqual([])
})

test("sso: Google-shaped client IDs and secrets succeed when the provider supports client_secret_post", async () => {
  const clientID = "1234567890-abc_def.apps.googleusercontent.com"
  const clientSecret = "GOCSPX-secret_value.with-chars"
  const ctx = await setup({
    idp: {
      clientID,
      clientSecret,
      authMethods: ["client_secret_post", "client_secret_basic"],
      literalBasic: true,
      includeIss: true,
    },
  })
  await ctx.configure({ clientID })
  const started = await begin(ctx)
  const authorized = ctx.idp.authorize(started.authorizationUrl, {
    subject: "sub-google",
    email: "google@example.test",
    emailVerified: true,
    name: "Google User",
  })
  expect(new URL(authorized.callbackUrl).searchParams.get("iss")).toBe(ctx.idp.issuer)
  const result = await callback(ctx, authorized.callbackUrl, started.cookie)
  expect(result.response.status).toBe(302)
  expect(result.token).toBeTruthy()
  expect(await me(ctx, result.token!)).toMatchObject({ email: "google@example.test", name: "Google User" })
  const call = ctx.idp.tokenCalls()[0]
  expect(call?.authorization).toBeNull()
  expect(call?.body.get("client_id")).toBe(clientID)
  expect(call?.body.get("client_secret")).toBe(clientSecret)
})

test("sso: falls back to client_secret_basic when discovery does not advertise client_secret_post", async () => {
  const ctx = await setup({
    idp: { authMethods: ["client_secret_basic"] },
  })
  await ctx.configure()
  const started = await begin(ctx)
  const authorized = ctx.idp.authorize(started.authorizationUrl, {
    subject: "sub-basic",
    email: "basic@example.test",
    emailVerified: true,
    name: "Basic User",
  })
  const result = await callback(ctx, authorized.callbackUrl, started.cookie)
  expect(result.response.status).toBe(302)
  expect(result.token).toBeTruthy()
  const call = ctx.idp.tokenCalls()[0]
  expect(call?.authorization?.startsWith("Basic ")).toBe(true)
  expect(call?.body.get("client_secret")).toBeNull()
})

test("sso: returns to the path it started from, and nowhere else", async () => {
  const ctx = await setup()
  await ctx.configure()
  const finish = async (next: string) => {
    const started = await begin(ctx, "acme", next)
    const authorized = ctx.idp.authorize(started.authorizationUrl, {
      subject: "sub-alice",
      email: "alice@example.test",
      emailVerified: true,
    })
    return (await callback(ctx, authorized.callbackUrl, started.cookie)).location
  }
  const request = "/oauth/authorize?client_id=ocl_one&redirect_uri=http%3A%2F%2F127.0.0.1%2Fcb&state=a%20b"
  expect(await finish(request)).toBe(`${ctx.url}${request}`)
  for (const next of ["https://evil.test/", "//evil.test/", "/\\evil.test", "/a/..//evil.test", "/login"])
    expect(await finish(next)).toBe(`${ctx.url}/`)
})
