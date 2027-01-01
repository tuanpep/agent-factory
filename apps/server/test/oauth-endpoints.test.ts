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
import { Id } from "@xone/contracts/id"
import type { OAuthSignIn } from "@xone/contracts/oauth-sign-in"
import {
  allowInsecureRequests,
  authorizationCodeGrantRequest,
  calculatePKCECodeChallenge,
  generateRandomCodeVerifier,
  generateRandomState,
  None,
  processAuthorizationCodeResponse,
  processRefreshTokenResponse,
  processRevocationResponse,
  refreshTokenGrantRequest,
  revocationRequest,
  validateAuthResponse,
  type AuthorizationServer,
} from "oauth4webapi"

import { OAuth } from "../src/auth/oauth"
import { Session } from "../src/auth/session"
import { CLIENT_LIMIT } from "../src/handlers/oauth"
import { Server } from "../src/server"
import { adminSession, cookieJar, seedUser, userSession } from "./lib/client"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  for (const stop of cleanup.splice(0).reverse()) await stop()
})

const ORIGIN = "https://studio.example.test"
const RESOURCE = `${ORIGIN}/api/mcp`
const REGISTERED = "http://127.0.0.1/callback"
const RETURN = "http://127.0.0.1:4567/callback"
const VERIFIER = "v".repeat(43)

/** A real server with a client an admin added, and a person signed in with a browser cookie. */
async function setup(options: { enabled?: boolean } = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-oauth-endpoints-"))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const identity = IdentityStore.memory()
  const audit = AuditStore.memory()
  const application = await Server.compose(config, {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    secretStore: SecretStore.memory(),
    identity,
    audit,
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
    runs: Store.memory(),
    model: ScriptedModel.create([]).model,
    env: { XONE_PUBLIC_ORIGIN: ORIGIN },
  })
  const serve = () => {
    const server = Server.listen(application, { port: 0 })
    cleanup.push(() => server.stop(true))
    return server.url.origin
  }
  cleanup.push(
    () => rm(directory, { recursive: true, force: true }),
    () => application.builder.close(),
  )
  const url = serve()
  const configure = (signIn: boolean, endpoint = true) =>
    application.builder.settings.update({
      ...application.builder.settings.current(),
      mcpServer: {
        ...application.builder.settings.current().mcpServer,
        enabled: endpoint,
        signIn: { enabled: signIn, clients: "listed", allowedHosts: [] },
      },
    })
  await configure(options.enabled ?? true)
  const admin = await adminSession(url, identity)
  const client = await admin.client.oauthClient.create({ name: "Desk app", redirectURIs: [REGISTERED] })
  const { account, password } = await seedUser(identity, { email: "person@example.test", role: "contributor" })

  const signedIn = async (base = url) => {
    const jar = cookieJar(base)
    const login = await jar.request("/api/auth/login", {
      body: { email: account.email, password },
      origin: base,
    })
    expect(login.status).toBe(200)
    return Object.assign(jar, {
      post: (route: string, body: unknown) => jar.request(route, { body, origin: base }),
    })
  }
  const person = await signedIn()

  const challenge = await calculatePKCECodeChallenge(VERIFIER)
  /** The query an app opens the consent page with. `undefined` drops a parameter. */
  const query = (changes: Record<string, string | undefined> = {}) =>
    new URLSearchParams(
      Object.entries({
        response_type: "code",
        client_id: client.id,
        redirect_uri: RETURN,
        code_challenge: challenge,
        code_challenge_method: "S256",
        resource: RESOURCE,
        scope: "mcp",
        state: "state-1",
        ...changes,
      }).flatMap(([name, value]) => (value === undefined ? [] : [[name, value]])),
    ).toString()

  const ask = async (changes: Record<string, string | undefined> = {}, jar = person) => {
    const response = await jar.post("/api/oauth/requests", { query: query(changes) })
    expect(response.status).toBe(200)
    return (await response.json()) as OAuthSignIn.RequestResult
  }
  const pending = async (jar = person) => {
    const result = await ask({}, jar)
    if (result.status !== "consent") throw new Error(`Expected consent, got ${result.errorDescription}`)
    return result.requestID
  }
  const decide = (requestID: string, approve = true, jar = person) =>
    jar.post(`/api/oauth/requests/${requestID}/decision`, { approve })
  const code = async () => {
    const response = await decide(await pending())
    expect(response.status).toBe(200)
    const { redirectTo } = (await response.json()) as OAuthSignIn.DecisionResult
    return new URL(redirectTo).searchParams.get("code")!
  }

  const post = (route: "token" | "revoke", body: Record<string, string> | string, headers: object = {}) =>
    fetch(`${url}/api/oauth/${route}`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", ...headers },
      body: typeof body === "string" ? body : new URLSearchParams(body).toString(),
    })
  const exchange = (value: string, changes: Record<string, string> = {}) =>
    post("token", {
      grant_type: "authorization_code",
      client_id: client.id,
      code: value,
      redirect_uri: RETURN,
      code_verifier: VERIFIER,
      ...changes,
    })
  const tokens = async () => (await (await exchange(await code())).json()) as OAuthSignIn.TokenResponse
  const events = async () => (await identity.authEvents()).map((event) => event.type)
  const initialize = (token: string) =>
    fetch(`${url}/api/mcp`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } },
      }),
    })

  return {
    url,
    serve,
    identity,
    audit,
    application,
    admin,
    client,
    account,
    password,
    person,
    signedIn,
    configure,
    query,
    ask,
    pending,
    decide,
    code,
    post,
    exchange,
    tokens,
    events,
    initialize,
  }
}

test("the whole code flow, renewal and removal work with oauth4webapi", async () => {
  const ctx = await setup()
  const server: AuthorizationServer = {
    issuer: ORIGIN,
    token_endpoint: `${ctx.url}/api/oauth/token`,
    revocation_endpoint: `${ctx.url}/api/oauth/revoke`,
    authorization_response_iss_parameter_supported: true,
  }
  const client = { client_id: ctx.client.id }
  const insecure = { [allowInsecureRequests]: true }
  const verifier = generateRandomCodeVerifier()
  const state = generateRandomState()

  const asked = await ctx.ask({ code_challenge: await calculatePKCECodeChallenge(verifier), state })
  if (asked.status !== "consent") throw new Error(asked.errorDescription)
  expect(asked).toMatchObject({
    client: { id: ctx.client.id, name: "Desk app", host: null },
    redirectHost: "127.0.0.1:4567",
    loopback: true,
    account: { email: ctx.account.email },
    scopes: ["mcp"],
  })
  const decided = await ctx.decide(asked.requestID)
  expect(decided.headers.get("cache-control")).toBe("no-store")
  const { redirectTo } = (await decided.json()) as OAuthSignIn.DecisionResult
  expect(redirectTo.startsWith(`${RETURN}?`)).toBe(true)
  const answer = validateAuthResponse(server, client, new URL(redirectTo), state)

  const response = await authorizationCodeGrantRequest(server, client, None(), answer, RETURN, verifier, {
    ...insecure,
    additionalParameters: { resource: RESOURCE },
  })
  expect(response.headers.get("cache-control")).toBe("no-store")
  const first = await processAuthorizationCodeResponse(server, client, response)
  expect(first).toMatchObject({ token_type: "bearer", expires_in: 3600, scope: "mcp" })
  expect((await ctx.initialize(first.access_token)).status).toBe(200)

  const renewed = await processRefreshTokenResponse(
    server,
    client,
    await refreshTokenGrantRequest(server, client, None(), first.refresh_token!, insecure),
  )
  expect(renewed.refresh_token).not.toBe(first.refresh_token)
  expect((await ctx.initialize(renewed.access_token)).status).toBe(200)
  expect(await ctx.events()).toEqual(["oauth.granted"])

  await processRevocationResponse(await revocationRequest(server, client, None(), renewed.refresh_token!, insecure))
  expect((await ctx.initialize(renewed.access_token)).status).toBe(401)
  expect((await ctx.initialize(first.access_token)).status).toBe(401)
  expect(await ctx.events()).toEqual(["oauth.granted", "oauth.revoked"])

  const exported = await ctx.admin.client.audit.auth()
  expect(exported.items.filter((item) => item.type.startsWith("oauth.")).map((item) => item.type)).toEqual([
    "oauth.revoked",
    "oauth.granted",
    "oauth.client_added",
  ])
  const recorded = JSON.stringify([await ctx.identity.authEvents(), await ctx.audit.list(), exported])
  const secrets = [
    answer.get("code")!,
    first.access_token,
    first.refresh_token!,
    renewed.access_token,
    renewed.refresh_token!,
  ]
  for (const secret of [...secrets, verifier, state]) {
    expect(recorded).not.toContain(secret)
    expect(recorded).not.toContain(Session.hashToken(secret))
  }
})

test("an unconfirmed client or return address is shown and never gets an address to go to", async () => {
  const ctx = await setup()
  const queries = [
    `${ctx.query()}&state=again`,
    `${ctx.query()}&redirect_uri=${encodeURIComponent("https://evil.example.test/")}`,
    ctx.query({ client_id: undefined }),
    ctx.query({ client_id: Id.create("oauthClient") }),
    ctx.query({ client_id: "https://unlisted.example.test/client.json" }),
    ctx.query({ redirect_uri: undefined }),
    ctx.query({ redirect_uri: "http://127.0.0.1:4567/other" }),
    ctx.query({ redirect_uri: "https://evil.example.test/callback" }),
    // A faulty request as well does not turn these into a redirect.
    ctx.query({ redirect_uri: "https://evil.example.test/callback", response_type: "token" }),
    ctx.query({ state: "a\u0000b" }),
  ]
  for (const query of queries) {
    const response = await ctx.person.post("/api/oauth/requests", { query })
    expect(response.status).toBe(400)
    expect(response.headers.get("location")).toBeNull()
    expect(await response.text()).not.toContain("redirectTo")
  }
})

test("a faulty request from a confirmed client is answered with an OAuth error for its return address", async () => {
  const ctx = await setup()
  const cases: [Record<string, string | undefined>, string][] = [
    [{ response_type: "token" }, "unsupported_response_type"],
    [{ code_challenge: undefined }, "invalid_request"],
    [{ code_challenge: "short" }, "invalid_request"],
    [{ code_challenge_method: undefined }, "invalid_request"],
    [{ code_challenge_method: "plain" }, "invalid_request"],
    [{ resource: undefined }, "invalid_target"],
    [{ resource: "https://other.example.test/api/mcp" }, "invalid_target"],
    [{ resource: `${ORIGIN}/api/runs` }, "invalid_target"],
    [{ scope: "mcp admin" }, "invalid_scope"],
  ]
  for (const [changes, error] of cases) {
    const result = await ctx.ask(changes)
    if (result.status !== "error") throw new Error(`Expected ${error}`)
    expect(result.error).toBe(error as typeof result.error)
    const target = new URL(result.redirectTo)
    expect(`${target.origin}${target.pathname}`).toBe(RETURN)
    expect(target.searchParams.get("error")).toBe(error)
    expect(target.searchParams.get("state")).toBe("state-1")
    expect(target.searchParams.get("iss")).toBe(ORIGIN)
    expect(target.searchParams.has("code")).toBe(false)
  }
  // Another spelling of our address, with a query, is still ours; a missing scope means `mcp`.
  const spelled = await ctx.ask({ resource: "HTTPS://Studio.Example.Test/api/mcp?session=true", scope: undefined })
  expect(spelled.status).toBe("consent")
})

test("only the session that made a request can answer it, once", async () => {
  const ctx = await setup()
  const requestID = await ctx.pending()

  const other = await seedUser(ctx.identity, { email: "other@example.test" })
  const stranger = cookieJar(ctx.url)
  await stranger.request("/api/auth/login", {
    body: { email: other.account.email, password: other.password },
    origin: ctx.url,
  })
  const theirs = await stranger.request(`/api/oauth/requests/${requestID}/decision`, {
    body: { approve: true },
    origin: ctx.url,
  })
  expect(theirs.status).toBe(404)
  // The same person in another browser.
  expect((await ctx.decide(requestID, true, await ctx.signedIn())).status).toBe(404)

  expect((await ctx.decide(requestID)).status).toBe(200)
  expect((await ctx.decide(requestID)).status).toBe(404)
})

test("a denial goes back to the app and is recorded", async () => {
  const ctx = await setup()
  const response = await ctx.decide(await ctx.pending(), false)
  const { redirectTo } = (await response.json()) as OAuthSignIn.DecisionResult
  const target = new URL(redirectTo)
  expect(target.searchParams.get("error")).toBe("access_denied")
  expect(target.searchParams.get("state")).toBe("state-1")
  expect(target.searchParams.get("iss")).toBe(ORIGIN)
  expect(target.searchParams.has("code")).toBe(false)
  expect(await ctx.events()).toEqual(["oauth.denied"])
})

test("approving needs a browser session, an allowed Origin, a recent sign-in and MFA where required", async () => {
  const ctx = await setup()
  const requestID = await ctx.pending()
  const decision = `/api/oauth/requests/${requestID}/decision`
  const body = JSON.stringify({ approve: true })

  for (const route of ["/api/oauth/requests", decision]) {
    const bearer = await fetch(`${ctx.url}${route}`, {
      method: "POST",
      headers: { authorization: `Bearer ${ctx.admin.token}`, "content-type": "application/json" },
      body: route === decision ? body : JSON.stringify({ query: ctx.query() }),
    })
    expect(bearer.status).toBe(403)
    const elsewhere = await ctx.person.request(route, {
      body: { query: ctx.query(), approve: true },
      origin: "https://evil.example.test",
    })
    expect(elsewhere.status).toBe(403)
    expect((await ctx.person.request(route, { body: { query: ctx.query(), approve: true } })).status).toBe(403)
  }

  // Make the session an old one: the sign-in no longer counts.
  const [session] = await ctx.identity.listSessionsForUser(ctx.account.id)
  const hour = 60 * 60 * 1000
  await ctx.identity.deleteSession(session!.tokenHash)
  await ctx.identity.createSession({ ...session!, createdAt: new Date(Date.now() - hour).toISOString() })
  const stale = await ctx.decide(requestID)
  expect(stale.status).toBe(401)
  expect(await stale.json()).toMatchObject({ error: { code: "reauth_required" } })

  // Confirming is stored with the session, so another replica sees it.
  expect((await ctx.person.post("/api/auth/reauth", { password: ctx.password })).status).toBe(200)
  expect((await ctx.identity.session(session!.tokenHash))!.authenticatedAt).toBeDefined()
  const replica = ctx.serve()
  const elsewhere = await fetch(`${replica}${decision}`, {
    method: "POST",
    headers: { cookie: ctx.person.header(), origin: replica, "content-type": "application/json" },
    body,
  })
  expect(elsewhere.status).toBe(200)

  const next = await ctx.pending()
  const settings = ctx.application.builder.settings
  await settings.update({
    ...settings.current(),
    mfa: { ...settings.current().mfa, requireForEveryone: true, graceDays: 0 },
  })
  const unenrolled = await ctx.decide(next)
  expect(unenrolled.status).toBe(403)
  expect(await unenrolled.json()).toMatchObject({ error: { code: "mfa_enrollment_required" } })
})

test("a code works once, only for what was approved, and only while it lasts", async () => {
  const ctx = await setup()
  const refused = async (response: Response, error = "invalid_grant") => {
    expect(response.status).toBe(400)
    expect(response.headers.get("cache-control")).toBe("no-store")
    expect(await response.json()).toMatchObject({ error, error_description: expect.any(String) })
  }
  for (const wrong of [
    { code_verifier: "w".repeat(43) },
    { redirect_uri: "http://127.0.0.1:9999/callback" },
    { resource: "https://other.example.test/api/mcp" },
    { client_id: Id.create("oauthClient") },
  ] as Record<string, string>[]) {
    const code = await ctx.code()
    await refused(await ctx.exchange(code, wrong))
    await refused(await ctx.exchange(code))
  }
  expect(await ctx.identity.listOAuthGrantsForUser(ctx.account.id)).toEqual([])

  const expired = await OAuth.issueCode(
    ctx.identity,
    {
      userID: ctx.account.id,
      clientID: ctx.client.id,
      clientName: "Desk app",
      redirectURI: RETURN,
      codeChallenge: await calculatePKCECodeChallenge(VERIFIER),
      resource: RESOURCE,
      approvals: false,
    },
    new Date(Date.now() - OAuth.CODE_MS),
  )
  await refused(await ctx.exchange(expired))

  const code = await ctx.code()
  const issued = (await (await ctx.exchange(code)).json()) as OAuthSignIn.TokenResponse
  await refused(await ctx.exchange(code))
  expect((await ctx.initialize(issued.access_token)).status).toBe(401)
  expect(await ctx.events()).toEqual(["oauth.granted", "oauth.code_reused"])
})

test("a renewal keeps to its grant, and a second use of a refresh token ends it", async () => {
  const ctx = await setup()
  const first = await ctx.tokens()
  const renew = (refresh_token: string, extra: Record<string, string> = {}) =>
    ctx.post("token", { grant_type: "refresh_token", client_id: ctx.client.id, refresh_token, ...extra })
  const error = async (response: Response) => ((await response.json()) as OAuthSignIn.TokenError).error
  expect(await error(await renew(first.refresh_token, { scope: "mcp admin" }))).toBe("invalid_scope")
  expect(await error(await renew(first.refresh_token, { resource: "https://other.example.test/api/mcp" }))).toBe(
    "invalid_grant",
  )
  const next = (await (await renew(first.refresh_token, { scope: "mcp" })).json()) as OAuthSignIn.TokenResponse
  expect(await error(await renew(first.refresh_token))).toBe("invalid_grant")
  expect(await error(await renew(next.refresh_token))).toBe("invalid_grant")
  expect(await ctx.events()).toEqual(["oauth.granted", "oauth.refresh_reused"])
})

test("a client that was removed gets nothing more", async () => {
  const ctx = await setup()
  const requestID = await ctx.pending()
  const issued = await ctx.tokens()
  await ctx.admin.client.oauthClient.remove(ctx.client.id)
  expect((await ctx.decide(requestID)).status).toBe(400)
  const renewed = await ctx.post("token", {
    grant_type: "refresh_token",
    client_id: ctx.client.id,
    refresh_token: issued.refresh_token,
  })
  expect(await renewed.json()).toMatchObject({ error: "invalid_grant" })
})

test("the token and revocation endpoints answer as OAuth does", async () => {
  const ctx = await setup()
  const issued = await ctx.tokens()
  const base = { client_id: ctx.client.id }
  const cases: [Response, number, string][] = [
    [await ctx.post("token", base), 400, "invalid_request"],
    [await ctx.post("token", { ...base, grant_type: "password" }), 400, "unsupported_grant_type"],
    [await ctx.post("token", { ...base, grant_type: "authorization_code" }), 400, "invalid_request"],
    [await ctx.post("token", { grant_type: "refresh_token" }), 400, "invalid_request"],
    [await ctx.post("token", `client_id=${ctx.client.id}&client_id=again`), 400, "invalid_request"],
    [await ctx.post("token", "{}", { "content-type": "application/json" }), 400, "invalid_request"],
    [await ctx.post("token", { ...base, client_secret: "s" }), 401, "invalid_client"],
    [await ctx.post("revoke", base, { authorization: "Basic YTpi" }), 401, "invalid_client"],
    [await ctx.post("revoke", base), 400, "invalid_request"],
    [await ctx.post("revoke", { client_id: "ocl_other", token: issued.refresh_token }), 400, "invalid_grant"],
  ]
  for (const [response, status, error] of cases) {
    expect(response.status).toBe(status)
    expect(response.headers.get("cache-control")).toBe("no-store")
    expect(await response.json()).toMatchObject({ error })
  }
  expect((await ctx.initialize(issued.access_token)).status).toBe(200)
  expect((await ctx.post("revoke", { ...base, token: "xone_ort_unknown" })).status).toBe(200)
  // The access token ends the whole grant too, and saying so twice records it once.
  expect((await ctx.post("revoke", { ...base, token: issued.access_token })).status).toBe(200)
  expect((await ctx.post("revoke", { ...base, token: issued.access_token })).status).toBe(200)
  expect((await ctx.initialize(issued.access_token)).status).toBe(401)
  expect(await ctx.events()).toEqual(["oauth.granted", "oauth.revoked"])
})

test("failing calls in one client's name are limited, and do not block the people using it", async () => {
  const ctx = await setup()
  const issued = await ctx.tokens()
  const call = () => ctx.post("token", { client_id: ctx.client.id })
  for (let index = 0; index < CLIENT_LIMIT.maxRequests; index++) expect((await call()).status).toBe(400)
  const limited = await call()
  expect(limited.status).toBe(429)
  expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0)
  expect(await limited.json()).toMatchObject({ error: "temporarily_unavailable" })

  const renewed = await ctx.post("token", {
    grant_type: "refresh_token",
    client_id: ctx.client.id,
    refresh_token: issued.refresh_token,
  })
  expect(renewed.status).toBe(200)
  const { refresh_token } = (await renewed.json()) as OAuthSignIn.TokenResponse
  expect((await ctx.post("revoke", { client_id: ctx.client.id, token: refresh_token })).status).toBe(200)
})

test("every route does nothing while signing in is off", async () => {
  const ctx = await setup({ enabled: false })
  const off = async () => {
    const responses = [
      await ctx.person.post("/api/oauth/requests", { query: ctx.query() }),
      await ctx.decide(Id.create("oauthRequest")),
      await ctx.exchange("xone_oac_unknown"),
      await ctx.post("revoke", { client_id: ctx.client.id, token: "xone_ort_unknown" }),
    ]
    expect(responses.map((response) => response.status)).toEqual([404, 404, 404, 404])
  }
  await off()
  await ctx.configure(true, false)
  await off()

  // Turned off later, a code and a pending request are dead.
  await ctx.configure(true)
  const requestID = await ctx.pending()
  const code = await ctx.code()
  await ctx.configure(false)
  expect((await ctx.decide(requestID)).status).toBe(404)
  expect((await ctx.exchange(code)).status).toBe(404)
  expect(await ctx.events()).toEqual([])
})

test("a person lists and removes their own connected apps, and an admin anyone's", async () => {
  const ctx = await setup()
  const first = await ctx.tokens()
  const second = await ctx.tokens()
  const other = await userSession(ctx.url, ctx.identity, { email: "other@example.test", role: "contributor" })
  const mine = async () => (await (await ctx.person.request("/api/oauth/grants")).json()) as OAuthSignIn.Grant[]
  const remove = (grantID: string) =>
    ctx.person.request(`/api/oauth/grants/${grantID}`, { method: "DELETE", origin: ctx.url })

  const listed = await mine()
  expect(listed).toHaveLength(2)
  expect(listed[0]).toMatchObject({
    userID: ctx.account.id,
    clientID: ctx.client.id,
    clientName: "Desk app",
    redirectHost: "127.0.0.1:4567",
    approvals: false,
  })
  expect(JSON.stringify(listed)).not.toContain(Session.hashToken(first.access_token))

  // Someone else sees nothing of it, and learns nothing by guessing an ID.
  expect(await other.client.oauth.grants()).toEqual([])
  await expect(other.client.oauth.grants(ctx.account.id)).rejects.toMatchObject({ status: 403 })
  await expect(other.client.oauth.removeGrant(listed[0]!.id)).rejects.toMatchObject({ status: 404 })
  // Another site cannot use the person's cookie to remove one.
  expect(
    (await ctx.person.request(`/api/oauth/grants/${listed[0]!.id}`, { method: "DELETE", origin: null })).status,
  ).toBe(403)

  // With signing in turned off the tokens stop, and removing still works, so they stay stopped once it is back on.
  await ctx.configure(false)
  expect((await ctx.initialize(first.access_token)).status).toBe(401)
  expect((await remove(listed[0]!.id)).status).toBe(204)
  await ctx.configure(true)
  expect((await ctx.initialize(second.access_token)).status).toBe(200)
  expect((await ctx.initialize(first.access_token)).status).toBe(401)
  expect((await remove(listed[0]!.id)).status).toBe(404)
  expect(await mine()).toHaveLength(1)

  expect(await ctx.admin.client.oauth.grants(ctx.account.id)).toHaveLength(1)
  await ctx.admin.client.oauth.removeGrant(listed[1]!.id)
  expect((await ctx.initialize(second.access_token)).status).toBe(401)
  expect(await mine()).toEqual([])
  const revoked = (await ctx.identity.authEvents()).filter((event) => event.type === "oauth.revoked")
  expect(revoked.map((event) => JSON.parse(event.detail!).reason)).toEqual(["person", "admin"])
  const exported = await ctx.admin.client.audit.auth({ type: "oauth.revoked" })
  expect(exported.items.map((item) => [item.reason, item.actor, item.subject])).toEqual([
    ["admin", ctx.admin.account.id, ctx.account.id],
    ["person", ctx.account.id, ctx.account.id],
  ])
})
