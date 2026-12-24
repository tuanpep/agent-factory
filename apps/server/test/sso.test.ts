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
import { AuditStore } from "@xone/builder/audit-store"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { RegistryStore } from "@xone/builder/registry-store"
import { SecretStore } from "@xone/builder/secret-store"
import { ToolboxStore } from "@xone/builder/toolbox-store"
import type { Auth } from "@xone/contracts/auth"
import { Client } from "@xone/contracts/client"
import { Id } from "@xone/contracts/id"
import type { Settings } from "@xone/contracts/settings"

import { Github } from "../src/auth/github"
import { Oidc } from "../src/auth/oidc"
import { Session } from "../src/auth/session"
import { Server } from "../src/server"
import { Totp } from "../src/auth/totp"
import { ADMIN, adminSession, cookieJar, seedUser, tokenFor, userSession } from "./lib/client"
import { startGithub, type GithubServer, type GithubUser } from "./lib/github"
import { startIdp, type Idp, type IdpClaims } from "./lib/oidc-idp"
import { createAuthenticator } from "./lib/webauthn-authenticator"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((stop) => stop()))
})

const KEY = Buffer.alloc(32, 9).toString("base64")
const KEYRING = { active: "k1", keys: { k1: KEY } }
const CLIENT_SECRET = "client-secret-value-123"

type ProviderOverrides = Partial<Settings.SsoProvider>

async function setup(
  options: { secret?: string | null; wrap?: (store: IdentityStore.Store) => IdentityStore.Store } = {},
) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-sso-server-"))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const artifacts = Artifacts.create({ store: ArtifactStore.memory(), files, writes: true })
  const memory = IdentityStore.memory()
  const identity = options.wrap?.(memory) ?? memory
  const secretStore = SecretStore.memory()
  const audit = AuditStore.memory()
  const application = await Server.compose(config, {
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    toolboxes: ToolboxStore.memory(),
    secretStore,
    identity,
    audit,
    secretKeyring: KEYRING,
    files,
    artifacts,
    env: {},
    runs: Store.memory(),
    model: ScriptedModel.create([]).model,
  })
  const app = application.builder
  const idp = startIdp({ clientID: "client-1", clientSecret: CLIENT_SECRET })
  const gh = startGithub({ clientID: "client-1", clientSecret: CLIENT_SECRET })
  // Social providers' addresses are fixed, so local ones stand in for them through a test-only option.
  const server = Server.listen(application, { port: 0, ssoIssuers: { google: idp.issuer, github: gh.endpoints } })
  cleanup.push(
    () => server.stop(true),
    () => app.close(),
    () => rm(directory, { recursive: true, force: true }),
    () => idp.close(),
    () => gh.close(),
  )
  const url = server.url.origin
  const admin = await adminSession(url, identity)
  if (options.secret !== null)
    await admin.client.secret.put("OIDC_CLIENT_SECRET", { value: options.secret ?? CLIENT_SECRET })
  async function configure(overrides: ProviderOverrides = {}) {
    const current = await admin.client.settings.get()
    return admin.client.settings.update({
      ...current,
      sso: {
        providers: [
          {
            id: "acme",
            name: "Acme",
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
  const google = (overrides: ProviderOverrides = {}) =>
    configure({ type: "google", issuer: undefined, allowedEmailDomains: ["gmail.com", "example.test"], ...overrides })
  const github = (overrides: ProviderOverrides = {}) => configure({ type: "github", issuer: undefined, ...overrides })
  const auditRecords = async () =>
    (await audit.list()).filter((record) => ["auth.signed_in", "auth.sign_in_failed"].includes(record.type))
  return { app, config, identity, audit, admin, url, idp, gh, configure, google, github, auditRecords }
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

/** Starts, authorizes at the local provider and follows the callback in one browser. */
async function signIn(ctx: { url: string; idp: Idp }, claims: IdpClaims, next?: string) {
  const started = await begin(ctx, "acme", next)
  return callback(ctx, ctx.idp.authorize(started.authorizationUrl, claims).callbackUrl, started.cookie)
}

const failedAt = (ctx: { url: string }, code: Auth.SsoError) => `${ctx.url}/login?ssoError=${code}`

/** Signs in once, then enrolls TOTP with that session. */
async function enrollTotp(ctx: { url: string; idp: Idp }, claims: IdpClaims) {
  const first = await signIn(ctx, claims)
  const headers = { cookie: `xone_session=${first.token}`, origin: ctx.url }
  const started = await fetch(`${ctx.url}/api/auth/mfa/enroll`, { method: "POST", headers })
  const enrollment = (await started.json()) as Auth.MfaEnrollResult
  const step = Totp.stepAt()
  const confirmed = await fetch(`${ctx.url}/api/auth/mfa/confirm`, {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({ code: Totp.code(enrollment.secret, step) }),
  })
  expect(confirmed.status).toBe(200)
  return { secret: enrollment.secret, step }
}

function post(ctx: { url: string }, pathname: string, body: unknown, headers: Record<string, string> = {}) {
  return fetch(`${ctx.url}${pathname}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ctx.url, ...headers },
    body: JSON.stringify(body),
  })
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
  expect(JSON.parse(providersText)).toEqual([{ id: "acme", name: "Acme", type: "oidc" }])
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
  expect(replay.response.status).toBe(302)
  expect(replay.location).toBe("/login?ssoError=expired")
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
  expect(missing.response.status).toBe(302)
  expect(missing.location).toBe("/login?ssoError=expired")
  expect(missing.token).toBeUndefined()
  expect(missing.cleared).toBe(true)
  expect(ctx.idp.tokenRequests()).toHaveLength(0)
  expect(await ctx.identity.userByEmail("carol@example.test")).toBeUndefined()
  expect(await ctx.identity.identity("acme", "sub-carol")).toBeUndefined()

  // A correlation cookie from another browser/start does not match either.
  const other = await begin(ctx)
  const mismatched = await callback(ctx, authorized.callbackUrl, other.cookie)
  expect(mismatched.location).toBe("/login?ssoError=expired")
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
  expect(replay.location).toBe("/login?ssoError=expired")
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
    expect(result.location).toBe(failedAt(ctx, "refused"))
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
  const disabledResult = await callback(ctx, disabledAuthorized.callbackUrl, disabledStart.cookie)
  expect(disabledResult.location).toBe(failedAt(ctx, "refused"))
  expect(await ctx.identity.identity("acme", "sub-disabled")).toBeUndefined()

  // autoProvision off refuses an unknown email on an allowed domain.
  await ctx.configure({ autoProvision: false })
  const start = await begin(ctx)
  const authorized = ctx.idp.authorize(start.authorizationUrl, {
    subject: "sub-new",
    email: "new@example.test",
    emailVerified: true,
  })
  expect((await callback(ctx, authorized.callbackUrl, start.cookie)).location).toBe(failedAt(ctx, "refused"))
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
  expect(blocked.location).toBe(failedAt(ctx, "unavailable"))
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

  const secondStart = await begin(ctx)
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
    expect(result.location).toBe(failedAt(ctx, "failed"))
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

test("sso google: asks which account, and trusts only Gmail and Workspace addresses", async () => {
  const ctx = await setup()
  await ctx.google()
  expect(await (await fetch(`${ctx.url}/api/auth/sso/providers`)).json()).toEqual([
    { id: "acme", name: "Acme", type: "google" },
  ])
  const started = await begin(ctx)
  expect(new URL(started.authorizationUrl).searchParams.get("prompt")).toBe("select_account")

  const gmail = await signIn(ctx, { subject: "g-1", email: "Ann@Gmail.com", emailVerified: true })
  expect(await me(ctx, gmail.token!)).toMatchObject({ email: "ann@gmail.com", role: "contributor" })
  const workspace = await signIn(ctx, {
    subject: "g-2",
    email: "wes@example.test",
    emailVerified: true,
    hd: "example.test",
  })
  expect(await me(ctx, workspace.token!)).toMatchObject({ email: "wes@example.test" })

  // A work address without `hd` belongs to a personal Google account: it neither provisions nor links.
  await seedUser(ctx.identity, { email: "owner@example.test" })
  for (const [subject, email, hd] of [
    ["g-3", "stranger@example.test", undefined],
    ["g-4", "owner@example.test", undefined],
    ["g-5", "owner@example.test", ""],
  ] as const) {
    const refused = await signIn(ctx, { subject, email, emailVerified: true, hd })
    expect(refused.location).toBe(failedAt(ctx, "refused"))
    expect(refused.token).toBeUndefined()
    expect(await ctx.identity.identity("acme", subject)).toBeUndefined()
  }
  expect(await ctx.identity.userByEmail("stranger@example.test")).toBeUndefined()

  const linked = await signIn(ctx, {
    subject: "g-6",
    email: "owner@example.test",
    emailVerified: true,
    hd: "example.test",
  })
  expect(await me(ctx, linked.token!)).toMatchObject({ email: "owner@example.test" })

  // The subject is the identity: a changed address still signs in to the same account.
  const moved = await signIn(ctx, { subject: "g-1", email: "ann@elsewhere.test", emailVerified: false })
  expect(await me(ctx, moved.token!)).toMatchObject({ email: "ann@gmail.com" })
})

test("sso google: a stored oidc provider with Google's issuer keeps parsing and gets Google's rules", async () => {
  const ctx = await setup()
  const settings = await ctx.configure({ issuer: "https://accounts.google.com", defaultRole: "admin" })
  expect(settings.sso.providers[0]).toMatchObject({ type: "oidc", defaultRole: "admin" })
  await seedUser(ctx.identity, { email: "owner@example.test" })

  const refused = await signIn(ctx, { subject: "o-1", email: "owner@example.test", emailVerified: true })
  expect(refused.location).toBe(failedAt(ctx, "refused"))
  const created = await signIn(ctx, {
    subject: "o-2",
    email: "new@example.test",
    emailVerified: true,
    hd: "example.test",
  })
  expect(await me(ctx, created.token!)).toMatchObject({ role: "contributor" })
})

test("sso: a provider that disappears or changes protocol mid-flow is refused before any token exchange", async () => {
  const ctx = await setup()
  for (const [change, code] of [
    [() => ctx.configure({ id: "other" }), "unavailable"],
    [() => ctx.github(), "failed"],
  ] as const) {
    await ctx.configure()
    const started = await begin(ctx)
    const authorized = ctx.idp.authorize(started.authorizationUrl, { subject: "gone" })
    await change()
    const result = await callback(ctx, authorized.callbackUrl, started.cookie)
    expect(result.location).toBe(failedAt(ctx, code))
    expect(result.cleared).toBe(true)
  }
  expect(ctx.idp.tokenRequests()).toHaveLength(0)
})

test("sso: a denied consent is cancelled, and only for the browser that started it", async () => {
  const ctx = await setup()
  await ctx.configure()
  const started = await begin(ctx)
  const state = new URL(started.authorizationUrl).searchParams.get("state")!
  const denied = `${ctx.url}/api/auth/sso/callback?error=access_denied&state=${state}`
  expect((await callback(ctx, denied)).location).toBe("/login?ssoError=expired")
  const result = await callback(ctx, denied, started.cookie)
  expect(result.location).toBe(failedAt(ctx, "cancelled"))
  expect(result.cleared).toBe(true)
  expect((await callback(ctx, denied, started.cookie)).location).toBe("/login?ssoError=expired")

  const other = await begin(ctx)
  const otherState = new URL(other.authorizationUrl).searchParams.get("state")!
  const broken = `${ctx.url}/api/auth/sso/callback?error=server_error&state=${otherState}`
  expect((await callback(ctx, broken, other.cookie)).location).toBe(failedAt(ctx, "failed"))
  expect(ctx.idp.tokenRequests()).toHaveLength(0)
})

test("sso: returns to a same-site next path and ignores anything else", async () => {
  const ctx = await setup()
  await ctx.configure()
  const claims = { subject: "sub-next", email: "next@example.test", emailVerified: true }
  expect((await signIn(ctx, claims, "/agents?tab=runs#top")).location).toBe(`${ctx.url}/agents?tab=runs#top`)
  for (const next of [
    "//evil.example/path",
    "/\\evil.example",
    "/a\\b",
    "https://evil.example/path",
    "javascript:alert(1)",
    "agents",
    "/\nevil",
    "/next\u0000",
    "/next\u007f",
    "/.//evil.example",
    "/a/..//evil.example",
    "/login?next=/",
    "/foo/../login",
    `/${"a".repeat(3000)}`,
    "",
  ])
    expect((await signIn(ctx, claims, next)).location, JSON.stringify(next)).toBe(`${ctx.url}/`)
})

test("sso: a failed sign-in keeps the same-site next path for the next try", async () => {
  const ctx = await setup()
  await ctx.configure({ autoProvision: false })
  const claims = { subject: "sub-retry", email: "retry@example.test", emailVerified: true }
  const refused = await signIn(ctx, claims, "/agents?tab=runs#top")
  expect(refused.location).toBe(`${failedAt(ctx, "refused")}&next=%2Fagents%3Ftab%3Druns%23top`)
  expect((await signIn(ctx, claims, "//evil.example")).location).toBe(failedAt(ctx, "refused"))

  const started = await begin(ctx, "acme", "/secrets")
  const state = new URL(started.authorizationUrl).searchParams.get("state")
  const denied = `${ctx.url}/api/auth/sso/callback?error=access_denied&state=${state}`
  expect((await callback(ctx, denied, started.cookie)).location).toBe(`${failedAt(ctx, "cancelled")}&next=%2Fsecrets`)
})

test("sso audit: success and refusal are recorded without addresses, codes, tokens or subjects", async () => {
  const ctx = await setup()
  await ctx.configure()
  await signIn(ctx, { subject: "sub-audit", email: "audit@example.test", emailVerified: true })
  const disabled = await seedUser(ctx.identity, { email: "off@example.test", disabled: true })
  await signIn(ctx, { subject: "sub-off", email: "off@example.test", emailVerified: true })
  const started = await begin(ctx)
  const failing = ctx.idp.authorize(started.authorizationUrl, { subject: "sub-bad", nonce: "wrong-nonce" })
  await callback(ctx, failing.callbackUrl, started.cookie)

  const account = (await ctx.identity.userByEmail("audit@example.test"))!
  const records = (await ctx.auditRecords()).filter((record) => record.reason !== "password")
  expect(records.map(({ type, actor, subject, reason }) => ({ type, actor, subject, reason }))).toEqual([
    { type: "auth.signed_in", actor: account.id, subject: account.id, reason: "sso:acme" },
    { type: "auth.sign_in_failed", actor: null, subject: disabled.account.id, reason: "refused" },
    { type: "auth.sign_in_failed", actor: null, subject: null, reason: "failed" },
  ])
  const text = JSON.stringify(records)
  for (const secret of ["example.test", "sub-audit", "sub-off", failing.code, "access-token", CLIENT_SECRET])
    expect(text).not.toContain(secret)
})

test("sso audit: a callback without a matching transaction redirects and records nothing", async () => {
  const ctx = await setup()
  await ctx.configure()
  const started = await begin(ctx)
  const authorized = ctx.idp.authorize(started.authorizationUrl, {
    subject: "sub-quiet",
    email: "quiet@example.test",
    emailVerified: true,
  })
  const before = (await ctx.auditRecords()).length
  const unmatched = [
    [`${ctx.url}/api/auth/sso/callback?state=unknown&code=x`, started.cookie],
    [`${ctx.url}/api/auth/sso/callback?code=x`, started.cookie],
    [authorized.callbackUrl, undefined],
    [authorized.callbackUrl, "xone_sso=someone-else"],
  ] as const
  for (const [url, cookie] of unmatched)
    expect((await callback(ctx, url, cookie)).location).toBe("/login?ssoError=expired")
  expect(await ctx.auditRecords()).toHaveLength(before)

  await callback(ctx, authorized.callbackUrl, started.cookie)
  const signedIn = (await ctx.auditRecords()).length
  expect(signedIn).toBe(before + 1)
  expect((await callback(ctx, authorized.callbackUrl, started.cookie)).location).toBe("/login?ssoError=expired")
  expect(await ctx.auditRecords()).toHaveLength(signedIn)
})

test("sso audit: with TOTP, success is recorded once, after the second factor, and next survives", async () => {
  const ctx = await setup()
  await ctx.configure()
  const claims = { subject: "sub-totp", email: "totp@example.test", emailVerified: true }
  const factor = await enrollTotp(ctx, claims)
  const account = (await ctx.identity.userByEmail(claims.email))!
  const signedIn = async () =>
    (await ctx.auditRecords()).filter((record) => record.subject === account.id && record.type === "auth.signed_in")
  expect(await signedIn()).toHaveLength(1)

  const pending = await signIn(ctx, claims, "/agents?tab=runs")
  const location = new URL(pending.location!)
  expect(location.pathname).toBe("/login")
  expect(location.searchParams.get("next")).toBe("/agents?tab=runs")
  expect(await signedIn()).toHaveLength(1)

  const challenge = location.searchParams.get("mfaChallenge")
  expect((await post(ctx, "/api/auth/mfa/verify", { challenge, code: "000000" })).status).toBe(401)
  expect(await signedIn()).toHaveLength(1)
  const verified = await post(ctx, "/api/auth/mfa/verify", {
    challenge,
    code: Totp.code(factor.secret, factor.step + 1),
  })
  expect(verified.status).toBe(200)
  expect((await signedIn()).map((record) => record.reason)).toEqual(["sso:acme", "sso:acme"])
})

test("sso audit: a passkey second factor records the SSO success", async () => {
  const ctx = await setup()
  await ctx.configure()
  const claims = { subject: "sub-key", email: "key@example.test", emailVerified: true }
  const first = await signIn(ctx, claims)
  const authenticator = createAuthenticator({ rpID: new URL(ctx.url).hostname, origin: ctx.url })
  const session = { cookie: `xone_session=${first.token}` }
  const registration = (await (
    await post(ctx, "/api/auth/passkeys/register/options", {}, session)
  ).json()) as Auth.PasskeyRegistrationOptions
  const registered = await post(
    ctx,
    "/api/auth/passkeys/register",
    { name: "Key", response: authenticator.registrationResponse(registration.challenge) },
    session,
  )
  expect(registered.status).toBe(201)

  const pending = await signIn(ctx, claims)
  const challenge = new URL(pending.location!).searchParams.get("mfaChallenge")
  const account = (await ctx.identity.userByEmail(claims.email))!
  const signedIn = async () =>
    (await ctx.auditRecords()).filter((record) => record.subject === account.id && record.type === "auth.signed_in")
  expect(await signedIn()).toHaveLength(1)
  const options = (await (
    await post(ctx, "/api/auth/passkeys/mfa/options", { challenge })
  ).json()) as Auth.PasskeyAuthenticationOptions
  const verified = await post(ctx, "/api/auth/passkeys/mfa/verify", {
    challenge,
    response: authenticator.authenticationResponse(options.challenge),
  })
  expect(verified.status).toBe(200)
  expect((await signedIn()).map((record) => record.reason)).toEqual(["sso:acme", "sso:acme"])
})

/** A password account signed in with a browser cookie, as the settings dialog would be. */
async function browser(ctx: { url: string; identity: IdentityStore.Store }, email: string) {
  const seeded = await seedUser(ctx.identity, { email })
  const jar = cookieJar(ctx.url)
  const response = await jar.request("/api/auth/login", {
    body: { email: seeded.account.email, password: seeded.password },
    origin: ctx.url,
  })
  expect(response.status).toBe(200)
  return { ...seeded, jar, cookie: jar.header() }
}

function startLink(
  ctx: { url: string },
  headers: Record<string, string>,
  next?: string,
  origin: string | null = ctx.url,
) {
  return fetch(`${ctx.url}/api/auth/identities/start`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(origin === null ? {} : { origin }), ...headers },
    body: JSON.stringify({ provider: "acme", next }),
  })
}

/** Starts a connect from one browser session and authorizes it at the provider. */
async function beginLink(ctx: { url: string; idp: Idp }, session: string, claims: IdpClaims, next?: string) {
  const response = await startLink(ctx, { cookie: session }, next)
  expect(response.status).toBe(200)
  const correlation = response.headers.getSetCookie().find((value) => value.startsWith("xone_sso="))!
  const body = (await response.json()) as Auth.SsoStartResult
  return {
    ...ctx.idp.authorize(body.authorizationUrl, claims),
    correlation: correlation.split(";")[0]!,
    setCookie: correlation,
  }
}

const linkRecords = async (ctx: Awaited<ReturnType<typeof setup>>) =>
  (await ctx.audit.list()).filter((record) => record.type.startsWith("auth.identity_"))

test("sso link: connects whatever the email says, without a session, account or challenge", async () => {
  const ctx = await setup()
  await ctx.configure({ autoProvision: false })
  const alice = await browser(ctx, "alice@example.test")
  // A second factor is not asked for again: the session that started the connect already passed it.
  await ctx.identity.updateUser({ ...(await ctx.identity.user(alice.account.id))!, mfa: { secret: "sealed" } })
  const claims = { subject: "sub-link", email: "someone@elsewhere.test", emailVerified: false }
  const users = (await ctx.identity.listUsers()).length
  const sessions = await ctx.identity.listSessionsForUser(alice.account.id)

  const link = await beginLink(ctx, alice.cookie, claims, "/agents?tab=runs#top")
  expect(link.setCookie).toContain("Path=/api/auth/sso")
  expect(link.setCookie).toContain("HttpOnly")
  const done = await callback(ctx, link.callbackUrl, `${alice.cookie}; ${link.correlation}`)
  expect(done.location).toBe(`${ctx.url}/agents?tab=runs&ssoLinked=1#top`)
  expect(done.cookie).toBeUndefined()
  expect(done.cleared).toBe(true)
  expect((await ctx.identity.identity("acme", "sub-link"))?.userID).toBe(alice.account.id)
  expect(await ctx.identity.listUsers()).toHaveLength(users)
  expect(await ctx.identity.listSessionsForUser(alice.account.id)).toHaveLength(sessions.length)

  // Replay is refused, and connecting the same identity again succeeds without a second one.
  const replay = await callback(ctx, link.callbackUrl, `${alice.cookie}; ${link.correlation}`)
  expect(replay.location).toBe("/login?ssoError=expired")
  const again = await beginLink(ctx, alice.cookie, claims)
  const repeated = await callback(ctx, again.callbackUrl, `${alice.cookie}; ${again.correlation}`)
  expect(repeated.location).toBe(`${ctx.url}/?ssoLinked=1`)
  expect(await ctx.identity.identitiesForUser(alice.account.id)).toHaveLength(1)

  expect(
    (
      await alice.jar.request("/api/auth/identities", {
        method: "DELETE",
        origin: ctx.url,
        body: { provider: "acme", subject: "sub-link" },
      })
    ).status,
  ).toBe(204)
  const records = await linkRecords(ctx)
  expect(
    records.map(({ type, actor, subject, outcome, reason }) => ({ type, actor, subject, outcome, reason })),
  ).toEqual(
    (["auth.identity_linked", "auth.identity_unlinked"] as const).map((type) => ({
      type,
      actor: alice.account.id,
      subject: alice.account.id,
      outcome: "ok",
      reason: "sso:acme",
    })),
  )
  expect(JSON.stringify(records)).not.toMatch(/sub-link|elsewhere|example\.test/)
})

test("sso link: start needs a recently authenticated browser session and an allowed Origin", async () => {
  const ctx = await setup()
  await ctx.configure()
  const alice = await browser(ctx, "alice@example.test")
  expect((await startLink(ctx, {})).status).toBe(401)
  expect((await startLink(ctx, { cookie: alice.cookie }, undefined, null)).status).toBe(403)
  expect((await startLink(ctx, { cookie: alice.cookie }, undefined, "http://evil.test")).status).toBe(403)

  const token = await tokenFor(ctx.url, alice.account.email, alice.password)
  expect((await startLink(ctx, { authorization: `Bearer ${token}` })).status).toBe(403)
  const bearer = await Session.create(ctx.identity, alice.account.id)
  expect((await startLink(ctx, { authorization: `Bearer ${bearer.token}` })).status).toBe(403)

  const old = await Session.create(ctx.identity, alice.account.id, new Date(Date.now() - 11 * 60_000))
  const stale = await startLink(ctx, { cookie: `xone_session=${old.token}` })
  expect(stale.status).toBe(401)
  expect(await stale.json()).toMatchObject({ error: { code: "reauth_required" } })

  for (const [email, patch] of [
    ["off@example.test", { disabled: true }],
    ["robot@example.test", { service: true }],
  ] as const) {
    const { account } = await seedUser(ctx.identity, { email })
    await ctx.identity.updateUser({ ...account, ...patch })
    const session = await Session.create(ctx.identity, account.id)
    expect((await startLink(ctx, { cookie: `xone_session=${session.token}` })).status).toBe(401)
  }
})

test("sso link: only the account that started can finish, and only while signed in", async () => {
  const ctx = await setup()
  await ctx.configure()
  const alice = await browser(ctx, "alice@example.test")
  const bob = await browser(ctx, "bob@example.test")
  const claims = { subject: "sub-held", email: "held@example.test", emailVerified: true }
  const attempt = async (session: (correlation: string) => string, before?: () => Promise<unknown>) => {
    const link = await beginLink(ctx, alice.cookie, claims, "/agents")
    await before?.()
    const result = await callback(ctx, link.callbackUrl, session(link.correlation))
    expect(result.cookie).toBeUndefined()
    expect(result.cleared).toBe(true)
    return result.location
  }

  expect(await attempt((correlation) => `${bob.cookie}; ${correlation}`)).toBe(`${ctx.url}/agents?ssoError=expired`)
  expect(await attempt((correlation) => correlation)).toBe(`${ctx.url}/login?ssoError=expired`)
  expect(
    await attempt(
      (correlation) => `${alice.cookie}; ${correlation}`,
      async () => ctx.identity.updateUser({ ...(await ctx.identity.user(alice.account.id))!, disabled: true }),
    ),
  ).toBe(`${ctx.url}/login?ssoError=expired`)
  await ctx.identity.updateUser({ ...(await ctx.identity.user(alice.account.id))!, disabled: false })
  const back = await browser(ctx, "carol@example.test")
  const link = await beginLink(ctx, back.cookie, claims)
  expect((await back.jar.request("/api/auth/logout", { method: "POST", origin: ctx.url })).status).toBe(204)
  const signedOut = await callback(ctx, link.callbackUrl, `${back.cookie}; ${link.correlation}`)
  expect(signedOut.location).toBe(`${ctx.url}/login?ssoError=expired`)

  expect(ctx.idp.tokenRequests()).toHaveLength(0)
  expect(await ctx.identity.identity("acme", "sub-held")).toBeUndefined()
  expect(await ctx.identity.userByEmail("held@example.test")).toBeUndefined()
  expect((await linkRecords(ctx)).map((record) => record.reason)).toEqual(Array(4).fill("sso:acme:expired"))
  expect((await ctx.auditRecords()).filter((record) => record.type === "auth.sign_in_failed")).toEqual([])
})

test("sso link: never moves an identity, and reports a cancelled consent", async () => {
  const ctx = await setup()
  await ctx.configure()
  const alice = await browser(ctx, "alice@example.test")
  const bob = await browser(ctx, "bob@example.test")
  await ctx.identity.createIdentity({ provider: "acme", subject: "sub-bob", userID: bob.account.id })
  const link = await beginLink(ctx, alice.cookie, { subject: "sub-bob" })
  const taken = await callback(ctx, link.callbackUrl, `${alice.cookie}; ${link.correlation}`)
  expect(taken.location).toBe(`${ctx.url}/?ssoError=already_linked`)
  expect(taken.cookie).toBeUndefined()
  expect((await ctx.identity.identity("acme", "sub-bob"))?.userID).toBe(bob.account.id)

  const denied = await beginLink(ctx, alice.cookie, { subject: "sub-none" }, "/agents")
  const state = new URL(denied.callbackUrl).searchParams.get("state")
  const cancelled = await callback(
    ctx,
    `${ctx.url}/api/auth/sso/callback?error=access_denied&state=${state}`,
    `${alice.cookie}; ${denied.correlation}`,
  )
  expect(cancelled.location).toBe(`${ctx.url}/agents?ssoError=cancelled`)
  expect((await linkRecords(ctx)).map(({ outcome, reason }) => ({ outcome, reason }))).toEqual([
    { outcome: "error", reason: "sso:acme:already_linked" },
    { outcome: "error", reason: "sso:acme:cancelled" },
  ])
})

test("sso link: losing the race for an identity is answered like finding it taken", async () => {
  let rival = ""
  // The rival takes the identity between the lookup and the insert, so the real store refuses the second insert.
  const ctx = await setup({
    wrap: (store) => ({
      ...store,
      createIdentity: async (link) => {
        if (rival) await store.createIdentity({ ...link, userID: rival })
        await store.createIdentity(link)
      },
    }),
  })
  await ctx.configure()
  const alice = await browser(ctx, "alice@example.test")
  rival = (await seedUser(ctx.identity, { email: "rival@example.test" })).account.id
  const link = await beginLink(ctx, alice.cookie, { subject: "sub-race" })
  const lost = await callback(ctx, link.callbackUrl, `${alice.cookie}; ${link.correlation}`)
  expect(lost.location).toBe(`${ctx.url}/?ssoError=already_linked`)
  expect((await ctx.identity.identity("acme", "sub-race"))?.userID).toBe(rival)
})

test("sso: a sign-in transaction never connects to the session that is already there", async () => {
  const ctx = await setup()
  await ctx.configure({ autoProvision: false })
  const alice = await browser(ctx, "alice@example.test")
  const claims = { subject: "sub-other", email: "other@example.test", emailVerified: true }
  const started = await begin(ctx)
  const authorized = ctx.idp.authorize(started.authorizationUrl, claims)
  const result = await callback(ctx, authorized.callbackUrl, `${alice.cookie}; ${started.cookie}`)
  expect(result.location).toBe(failedAt(ctx, "refused"))
  expect(await ctx.identity.identitiesForUser(alice.account.id)).toEqual([])
  expect(await linkRecords(ctx)).toEqual([])
})

const octocat: GithubUser = {
  id: 583231,
  login: "octocat",
  emails: [{ email: "octo@example.test", verified: true, primary: true }],
}

async function githubSignIn(ctx: { url: string; gh: GithubServer }, user: GithubUser) {
  const started = await begin(ctx)
  return callback(ctx, ctx.gh.authorize(started.authorizationUrl, user).callbackUrl, started.cookie)
}

async function githubConnect(ctx: { url: string; gh: GithubServer }, session: string, user: GithubUser) {
  const response = await startLink(ctx, { cookie: session })
  expect(response.status).toBe(200)
  const correlation = response.headers.getSetCookie().find((value) => value.startsWith("xone_sso="))!
  const body = (await response.json()) as Auth.SsoStartResult
  const authorized = ctx.gh.authorize(body.authorizationUrl, user)
  return callback(ctx, authorized.callbackUrl, `${session}; ${correlation.split(";")[0]}`)
}

const emails = (ctx: { identity: IdentityStore.Store }) =>
  ctx.identity.listUsers().then((accounts) => accounts.map((account) => account.email).toSorted())

test("sso github: without test endpoints the authorization goes to GitHub, asking for email only", async () => {
  const started = await Github.start({ clientID: "client-1" }, "https://app.example.test/api/auth/sso/callback")
  const url = new URL(started.authorizationUrl)
  expect(`${url.origin}${url.pathname}`).toBe("https://github.com/login/oauth/authorize")
  expect([...url.searchParams.keys()].toSorted()).toEqual([
    "client_id",
    "code_challenge",
    "code_challenge_method",
    "prompt",
    "redirect_uri",
    "scope",
    "state",
  ])
  expect(url.searchParams.get("scope")).toBe("user:email")
  expect(url.searchParams.get("prompt")).toBe("select_account")
  expect(url.searchParams.get("code_challenge_method")).toBe("S256")
  expect(started.nonce).toBeUndefined()
  expect(Github.ENDPOINTS).toMatchObject({
    tokenEndpoint: "https://github.com/login/oauth/access_token",
    apiUrl: "https://api.github.com",
  })
})

test("sso github: listed and started, and provisions a contributor keyed by the numeric ID", async () => {
  const ctx = await setup()
  await ctx.github()
  expect(await (await fetch(`${ctx.url}/api/auth/sso/providers`)).json()).toEqual([
    { id: "acme", name: "Acme", type: "github" },
  ])
  // A private profile address: `/user` says nothing useful, and what it does say is ignored.
  const result = await githubSignIn(ctx, { ...octocat, email: "public@example.test" })
  expect(result.location).toBe(`${ctx.url}/`)
  const account = (await ctx.identity.userByEmail("octo@example.test"))!
  expect(account).toMatchObject({ name: "octocat", role: "contributor" })
  expect(await ctx.identity.userByEmail("public@example.test")).toBeUndefined()
  expect((await ctx.identity.identity("acme", "583231"))?.userID).toBe(account.id)
  expect(ctx.gh.requests()).toEqual(["/login/oauth/access_token", "/user", "/user/emails"])
  expect((await ctx.auditRecords()).filter((record) => record.subject === account.id)).toHaveLength(1)

  // A rename keeps the account; whoever takes the old login is someone else.
  const renamed = await githubSignIn(ctx, { ...octocat, login: "renamed" })
  expect(await me(ctx, renamed.token!)).toMatchObject({ id: account.id })
  const successor = await githubSignIn(ctx, {
    id: 99,
    login: "octocat",
    name: "Someone Else",
    emails: [{ email: "else@example.test", verified: true, primary: true }],
  })
  expect(await me(ctx, successor.token!)).toMatchObject({ email: "else@example.test", name: "Someone Else" })
})

test("sso github: a new account takes the allowed verified primary, otherwise the first alphabetically", async () => {
  const ctx = await setup()
  await ctx.github()
  const address = (email: string, verified = true, primary = false) => ({ email, verified, primary })
  const signedIn = async (id: number, list: GithubUser["emails"]) => {
    const result = await githubSignIn(ctx, { id, login: `user-${id}`, emails: list })
    return (await me(ctx, result.token!)).email
  }

  expect(await signedIn(1, [address("a@example.test"), address("m@example.test", true, true)])).toBe("m@example.test")
  expect(
    await signedIn(2, [
      address("z@example.test"),
      address("b@example.test", false, true),
      address("c@example.test"),
      address("a@elsewhere.test"),
    ]),
  ).toBe("c@example.test")
  expect(
    await signedIn(3, [address("p@elsewhere.test", true, true), address("y@example.test"), address("d@example.test")]),
  ).toBe("d@example.test")

  for (const list of [[], [address("u@example.test", false, true)], [address("o@elsewhere.test", true, true)]]) {
    const refused = await githubSignIn(ctx, { id: 4, login: "nobody", emails: list })
    expect(refused.location).toBe(failedAt(ctx, "refused"))
  }
  expect(await ctx.identity.identity("acme", "4")).toBeUndefined()
})

test("sso github: any verified address of an existing account asks to connect, and creates nothing", async () => {
  const ctx = await setup()
  await ctx.github()
  await seedUser(ctx.identity, { email: "owner@example.test" })
  const before = await emails(ctx)
  const result = await githubSignIn(ctx, {
    ...octocat,
    emails: [
      { email: "fresh@example.test", verified: true, primary: true },
      { email: "Owner@Example.test", verified: true, primary: false },
    ],
  })
  expect(result.location).toBe(failedAt(ctx, "link_required"))
  expect(result.token).toBeUndefined()
  expect(await ctx.identity.identity("acme", "583231")).toBeUndefined()
  expect(await emails(ctx)).toEqual(before)
})

test("sso github: private relay addresses never provision or match, even on an allowed domain", async () => {
  const ctx = await setup()
  await ctx.github({ allowedEmailDomains: ["users.noreply.github.com", "example.test"] })
  const relay = "583231+octocat@users.noreply.github.com"
  await seedUser(ctx.identity, { email: relay })
  const before = await emails(ctx)
  const only = [{ email: relay.toUpperCase(), verified: true, primary: true }]
  expect((await githubSignIn(ctx, { ...octocat, emails: only })).location).toBe(failedAt(ctx, "refused"))
  expect(await emails(ctx)).toEqual(before)

  const result = await githubSignIn(ctx, {
    ...octocat,
    emails: [...only, { email: "real@example.test", verified: true, primary: false }],
  })
  expect(await me(ctx, result.token!)).toMatchObject({ email: "real@example.test" })
})

test("sso github: an existing user connects with no verified email, then signs in", async () => {
  const ctx = await setup()
  await ctx.github({ autoProvision: false })
  const alice = await browser(ctx, "alice@example.test")
  const matching = { ...octocat, emails: [{ email: "alice@example.test", verified: true, primary: true }] }
  expect((await githubSignIn(ctx, matching)).location).toBe(failedAt(ctx, "link_required"))

  const unverified = { ...octocat, emails: [{ email: "other@elsewhere.test", verified: false, primary: true }] }
  const connected = await githubConnect(ctx, alice.cookie, unverified)
  expect(connected.location).toBe(`${ctx.url}/?ssoLinked=1`)
  expect((await ctx.identity.identity("acme", "583231"))?.userID).toBe(alice.account.id)

  const result = await githubSignIn(ctx, unverified)
  expect(await me(ctx, result.token!)).toMatchObject({ id: alice.account.id })

  // The connect needs the addresses call to work, like any sign-in.
  const failed = await githubConnect(ctx, alice.cookie, { ...unverified, id: 7, emailsStatus: 403 })
  expect(failed.location).toBe(`${ctx.url}/?ssoError=failed`)
  expect(await ctx.identity.identity("acme", "7")).toBeUndefined()
})

test("sso github: an MFA-enrolled account still needs its second factor", async () => {
  const ctx = await setup()
  await ctx.github()
  const first = await githubSignIn(ctx, octocat)
  const headers = { cookie: `xone_session=${first.token}` }
  const enrollment = (await (await post(ctx, "/api/auth/mfa/enroll", {}, headers)).json()) as Auth.MfaEnrollResult
  const step = Totp.stepAt()
  const code = Totp.code(enrollment.secret, step)
  expect((await post(ctx, "/api/auth/mfa/confirm", { code }, headers)).status).toBe(200)

  const pending = await githubSignIn(ctx, octocat)
  expect(pending.token).toBeUndefined()
  const challenge = new URL(pending.location!).searchParams.get("mfaChallenge")
  const verified = await post(ctx, "/api/auth/mfa/verify", {
    challenge,
    code: Totp.code(enrollment.secret, step + 1),
  })
  expect(verified.status).toBe(200)
  const account = (await ctx.identity.userByEmail("octo@example.test"))!
  const signedIn = (await ctx.auditRecords()).filter(
    (record) => record.type === "auth.signed_in" && record.subject === account.id,
  )
  expect(signedIn.map((record) => record.reason)).toEqual(["sso:acme", "sso:acme"])
})

test("sso github: a denied consent, an error on HTTP 200 and a failing API all sign nobody in", async () => {
  const ctx = await setup()
  await ctx.github()
  const started = await begin(ctx)
  const state = new URL(started.authorizationUrl).searchParams.get("state")
  const denied = `${ctx.url}/api/auth/sso/callback?error=access_denied&state=${state}`
  expect((await callback(ctx, denied, started.cookie)).location).toBe(failedAt(ctx, "cancelled"))
  expect(ctx.gh.requests()).toEqual([])

  expect((await githubSignIn(ctx, { ...octocat, tokenError: "bad_verification_code" })).location).toBe(
    failedAt(ctx, "failed"),
  )
  expect(ctx.gh.requests()).toEqual(["/login/oauth/access_token"])

  for (const broken of [
    { emailsStatus: 403 },
    { emailsRedirect: `${ctx.gh.endpoints.apiUrl}/user` },
    { id: 0 },
    { id: 2 ** 60 },
  ]) {
    const result = await githubSignIn(ctx, { ...octocat, ...broken })
    expect(result.location).toBe(failedAt(ctx, "failed"))
    expect(result.token).toBeUndefined()
  }
  expect(await emails(ctx)).toEqual([ADMIN.email])
})

test("sso github: a call that hangs is given up on", async () => {
  const ctx = await setup()
  await ctx.github()
  const began = Date.now()
  const results = await Promise.all(
    (["token", "user", "emails"] as const).map((hang) => githubSignIn(ctx, { ...octocat, hang })),
  )
  expect(results.map((result) => result.location)).toEqual(Array(3).fill(failedAt(ctx, "failed")))
  expect(Date.now() - began).toBeLessThan(4000)
  expect(await emails(ctx)).toEqual([ADMIN.email])
})

test("sso github: refuses a code from another transaction and a foreign issuer", async () => {
  const ctx = await setup()
  await ctx.github()
  // A code issued for one PKCE challenge, delivered into a transaction that holds another verifier.
  const mine = await begin(ctx)
  const theirs = await begin(ctx)
  const callbackUrl = new URL(ctx.gh.authorize(mine.authorizationUrl, octocat).callbackUrl)
  const stolen = ctx.gh.authorize(theirs.authorizationUrl, { ...octocat, id: 8 }).code
  callbackUrl.searchParams.set("code", stolen)
  expect((await callback(ctx, callbackUrl.href, mine.cookie)).location).toBe(failedAt(ctx, "failed"))
  expect(ctx.gh.requests()).toEqual(["/login/oauth/access_token"])

  for (const [issuer, location] of [
    ["https://evil.example.test", failedAt(ctx, "failed")],
    [ctx.gh.endpoints.issuer, `${ctx.url}/`],
  ] as const) {
    const started = await begin(ctx)
    const url = new URL(ctx.gh.authorize(started.authorizationUrl, octocat).callbackUrl)
    url.searchParams.set("iss", issuer)
    expect((await callback(ctx, url.href, started.cookie)).location).toBe(location)
  }
  expect(await ctx.identity.identity("acme", "8")).toBeUndefined()
})

/** Everything the server writes to the console while `run` does its work. */
async function logged(run: () => Promise<unknown>) {
  const lines: string[] = []
  const original = { log: console.log, warn: console.warn, error: console.error, info: console.info }
  const capture = (...values: unknown[]) =>
    void lines.push(values.map((value) => (typeof value === "string" ? value : Bun.inspect(value))).join(" "))
  Object.assign(console, { log: capture, warn: capture, error: capture, info: capture })
  try {
    await run()
  } finally {
    Object.assign(console, original)
  }
  return lines
}

test("sso log: a wrong secret, a refused provider and a missing secret are told apart", async () => {
  const wrong = await setup({ secret: "not-the-client-secret" })
  await wrong.configure()
  const claims = { subject: "sub-log", email: "log@example.test", emailVerified: true }
  expect(await logged(() => signIn(wrong, claims))).toEqual([
    "SSO callback failed for provider acme: ResponseBodyError code=OAUTH_RESPONSE_BODY_ERROR status=401 " +
      "oauth=invalid_client",
  ])

  await wrong.github()
  expect(await logged(() => githubSignIn(wrong, octocat))).toEqual([
    "SSO callback failed for provider acme: OperationProcessingError code=OAUTH_INVALID_RESPONSE " +
      "oauth=incorrect_client_credentials",
  ])

  const missing = await setup({ secret: null })
  await missing.configure()
  expect(await logged(() => signIn(missing, claims))).toEqual([
    "SSO callback failed for provider acme: the client secret is missing or cannot be decrypted",
  ])
})

test("sso log: an unreachable provider and a failing or silent API name their stage", async () => {
  const ctx = await setup()
  // A port that was just free and has nobody listening.
  const closed = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() })
  const issuer = `http://127.0.0.1:${closed.port}`
  await closed.stop(true)
  await ctx.configure({ issuer })
  const [start, ...rest] = await logged(() => startSso(ctx))
  expect(rest).toEqual([])
  expect(start).toMatch(/^SSO start failed for provider acme: \w+( code=\w+)?$/)
  expect(start).toContain("code=")

  await ctx.github()
  expect(await logged(() => githubSignIn(ctx, { ...octocat, emailsStatus: 403 }))).toEqual([
    "SSO callback failed for provider acme: GitHubApiError status=403",
  ])
  const [silent] = await logged(() => githubSignIn(ctx, { ...octocat, hang: "user" }))
  expect(silent).toStartWith("SSO callback failed for provider acme: GitHubApiError/TimeoutError")
})

test("sso: a silent OIDC provider is given up on", async () => {
  const silent = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Promise<Response>(() => {}) })
  cleanup.push(() => silent.stop(true))
  const provider = { type: "oidc", issuer: `http://127.0.0.1:${silent.port}`, clientID: "c", timeoutMs: 200 } as const
  const began = Date.now()
  await expect(Oidc.start(provider, "http://localhost/api/auth/sso/callback")).rejects.toThrow()
  expect(Date.now() - began).toBeLessThan(2000)
})

test("sso log: nothing the provider or the browser wrote is repeated", async () => {
  const ctx = await setup()
  await ctx.github()
  const lines = await logged(async () => {
    await githubSignIn(ctx, { ...octocat, tokenError: "mallory@example.test" })
    const started = await begin(ctx)
    const state = new URL(started.authorizationUrl).searchParams.get("state")
    const injected = new URLSearchParams({
      state: state!,
      error: "leaked_by_mallory",
      error_description: "mallory@example.test https://evil.example.test",
    })
    await callback(ctx, `${ctx.url}/api/auth/sso/callback?${injected}`, started.cookie)
    // A cancelled consent is the person's choice, not a failure.
    const denied = await begin(ctx)
    const deniedState = new URL(denied.authorizationUrl).searchParams.get("state")
    await callback(ctx, `${ctx.url}/api/auth/sso/callback?error=access_denied&state=${deniedState}`, denied.cookie)
  })
  expect(lines).toEqual([
    "SSO callback failed for provider acme: OperationProcessingError code=OAUTH_INVALID_RESPONSE",
    "SSO callback failed for provider acme: AuthorizationResponseError code=OAUTH_AUTHORIZATION_RESPONSE_ERROR",
  ])
})

test("sso github: no token reaches a response, a log or an audit record", async () => {
  const ctx = await setup()
  await ctx.github()
  const seen: unknown[] = []
  const codes: string[] = []
  const lines = await logged(async () => {
    for (const user of [octocat, { ...octocat, id: 2, emailsStatus: 500 }, { ...octocat, id: 0 }]) {
      const started = await begin(ctx)
      const authorized = ctx.gh.authorize(started.authorizationUrl, user)
      codes.push(authorized.code, authorized.params.get("state")!)
      const result = await callback(ctx, authorized.callbackUrl, started.cookie)
      seen.push([...result.response.headers], await result.response.text())
      if (result.token) seen.push(await me(ctx, result.token))
    }
  })
  // The two failures, and nothing in them about who signed in, what was exchanged or where.
  expect(lines).toHaveLength(2)
  for (const value of [...codes, "583231", "octocat", "@", "http", "127.0.0.1"])
    expect(lines.join("\n")).not.toContain(value)
  seen.push(lines, await ctx.audit.list(), await ctx.identity.listUsers())
  const account = (await ctx.identity.userByEmail("octo@example.test"))!
  seen.push(await ctx.identity.identitiesForUser(account.id), await ctx.identity.listSessionsForUser(account.id))
  expect(ctx.gh.tokens()).toHaveLength(6)
  const everything = JSON.stringify(seen)
  for (const token of [...ctx.gh.tokens(), CLIENT_SECRET]) expect(everything).not.toContain(token)
  expect(everything).not.toMatch(/gh[ur]_/)
})
