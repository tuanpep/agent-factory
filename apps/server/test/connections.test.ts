import { afterEach, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentStore } from "@xone/builder/agent-store"
import { Artifacts } from "@xone/builder/artifacts"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { ConnectionStore } from "@xone/builder/connection-store"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { RegistryStore } from "@xone/builder/registry-store"
import { SecretBox } from "@xone/builder/secret-box"
import { SecretStore } from "@xone/builder/secret-store"
import { ToolboxStore } from "@xone/builder/toolbox-store"
import { AgentSpec } from "@xone/contracts/agent-spec"
import { Toolbox } from "@xone/contracts/toolbox"

import { Server } from "../src/server"
import { adminSession, cookieJar, userSession } from "./lib/client"
import { CERT, KEY } from "./fixtures/tls"
import { adminActor } from "../../../packages/builder/test/lib/native"

process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((stop) => stop()))
})

const KEYRING = { active: "k1", keys: { k1: Buffer.alloc(32, 7).toString("base64") } }

function getOrderOperation() {
  return {
    name: "get_order",
    description: "Look up one order.",
    method: "GET",
    path: "/orders/{id}",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["id"],
      properties: { id: { type: "string" } },
    },
    fixed: { query: {} },
    response: { select: ["id", "status", "token"], maxBytes: 2000 },
    risk: "read",
  }
}

function oauthToolboxInput(baseUrl: string, scheme: object, overrides: object = {}): Toolbox.Input {
  const parsed = new URL(baseUrl)
  const transport = parsed.protocol === "http:" ? "http" : "https"
  return Toolbox.Input.parse({
    name: "orders",
    description: "Read orders.",
    category: "travel",
    prefix: "orders",
    enabled: true,
    auth: [{ ...scheme, hosts: [parsed.host], scheme: transport }],
    sources: [
      {
        type: "api",
        id: "orders-api",
        name: "Orders API",
        baseUrl,
        credentials: [],
        allowHosts: [parsed.hostname],
        limits: { rateLimitPerMinute: 0, timeoutMs: 5000 },
        operations: [getOrderOperation()],
      },
    ],
    ...overrides,
  })
}

/** Local HTTPS API + OAuth token endpoint; token URLs must be https and egress-approved. */
function oauthApi() {
  const tokenRequests: Record<string, string>[] = []
  const apiRequests: { auth: string | null; url: string }[] = []
  let tokenHandler: (params: URLSearchParams) => Response = () =>
    Response.json({ error: "invalid_request" }, { status: 400 })
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    tls: { cert: CERT, key: KEY },
    async fetch(request) {
      const url = new URL(request.url)
      if (url.pathname === "/token") {
        const params = new URLSearchParams(await request.text())
        tokenRequests.push(Object.fromEntries(params))
        return tokenHandler(params)
      }
      if (url.pathname.startsWith("/orders/")) {
        apiRequests.push({ auth: request.headers.get("authorization"), url: request.url })
        return Response.json({
          id: decodeURIComponent(url.pathname.slice("/orders/".length)),
          status: "paid",
          token: request.headers.get("authorization"),
        })
      }
      return new Response("not found", { status: 404 })
    },
  })
  cleanup.push(() => server.stop(true))
  const parsed = new URL(`https://127.0.0.1:${server.port}`)
  return {
    server,
    url: parsed.origin,
    host: parsed.host,
    tokenRequests,
    apiRequests,
    setTokenHandler(handler: (params: URLSearchParams) => Response) {
      tokenHandler = handler
    },
  }
}

async function setup(
  options: {
    keyring?: boolean
    env?: Record<string, string | undefined>
    script?: ScriptedModel.Reply[]
    connections?: ConnectionStore.Store
    oauthPendingTtlMs?: number
  } = {},
) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-connections-server-"))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const artifacts = Artifacts.create({ store: ArtifactStore.memory(), files, writes: true })
  const identity = IdentityStore.memory()
  const connections = options.connections ?? ConnectionStore.memory()
  const env: Record<string, string | undefined> = { ...(options.env ?? {}) }
  const scripted = ScriptedModel.create(options.script ?? [])
  const application = await Server.compose(config, {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    toolboxes: ToolboxStore.memory(),
    connections,
    secretStore: SecretStore.memory(),
    identity,
    secretKeyring: options.keyring === false ? undefined : KEYRING,
    ...(options.oauthPendingTtlMs === undefined ? {} : { oauthPendingTtlMs: options.oauthPendingTtlMs }),
    files,
    artifacts,
    env,
    runs: Store.memory(),
    model: scripted.model,
  })
  const app = application.builder
  await app.settings.update({
    ...app.settings.get(),
    permission: { "*": "allow" },
    governance: { mode: "observe" },
    egress: { approvedInternalHosts: ["127.0.0.1"] },
  })
  const server = Server.listen(application, { port: 0 })
  cleanup.push(
    () => server.stop(true),
    () => app.close(),
    () => rm(directory, { recursive: true, force: true }),
  )
  const url = server.url.origin
  // Read lazily at OAuth start; the test server's origin is only known after listen.
  env.XONE_PUBLIC_ORIGIN = url
  const admin = await adminSession(url, identity)
  return {
    app,
    application,
    config,
    identity,
    url,
    admin: { ...admin, connection: connectionApi(url, admin.token) },
    connections,
    env,
    scripted,
  }
}

function connectionApi(baseUrl: string, token: string) {
  async function request(method: string, route: string, body?: unknown) {
    const response = await fetch(`${baseUrl}${route}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    if (response.status === 204) return undefined
    const payload = await response.json().catch(() => undefined)
    if (!response.ok) {
      const message =
        payload && typeof payload === "object" && "error" in payload
          ? ((payload as { error: { message?: string } }).error.message ?? `${response.status}`)
          : `${response.status} ${response.statusText}`
      throw Object.assign(new Error(message), { status: response.status, payload })
    }
    return payload
  }
  return {
    list: () => request("GET", "/api/connections"),
    get: (id: string) => request("GET", `/api/connections/${id}`),
    create: (input: unknown) => request("POST", "/api/connections", input),
    update: (id: string, input: unknown) => request("PATCH", `/api/connections/${id}`, input),
    remove: (id: string) => request("DELETE", `/api/connections/${id}`),
    oauthStart: (input: unknown) => request("POST", "/api/connections/oauth/start", input),
  }
}

async function user(url: string, identity: IdentityStore.Store, email: string, name: string) {
  const session = await userSession(url, identity, { email, name })
  return { ...session, connection: connectionApi(url, session.token) }
}

async function published(ctx: Awaited<ReturnType<typeof setup>>, input: Toolbox.Input) {
  const actor = {
    id: ctx.admin.account.id,
    email: ctx.admin.account.email,
    name: ctx.admin.account.name,
    role: ctx.admin.account.role,
  }
  const created = await ctx.app.toolboxes.create(input, actor)
  if (!("detail" in created)) throw new Error(JSON.stringify(created))
  const published = await ctx.app.toolboxes.publish(created.detail.id, {}, actor)
  if (!published || !("detail" in published)) throw new Error(JSON.stringify(published))
  return { id: created.detail.id, version: published.detail.publishedVersion! }
}

async function createAgent(
  builder: Awaited<ReturnType<typeof setup>>["app"],
  toolboxID: string,
  version: number,
  name: string,
  auth?: Record<string, string | { mode: string; allowShared?: boolean }>,
) {
  const created = await builder.agents.create(
    AgentSpec.Input.parse({
      name,
      prompt: "Read orders.",
      tools: [
        {
          toolbox: toolboxID,
          version,
          tools: ["get_order"],
          ...(auth ? { auth } : {}),
        },
      ],
    }),
    adminActor,
  )
  if (!("spec" in created)) throw new Error(JSON.stringify(created))
  return created.spec
}

async function toolEvent(builder: Awaited<ReturnType<typeof setup>>["app"], runID: string) {
  return (await builder.engine.store.events(runID)).find((event) => event.type === "tool.finished")
}

test("connections are owner/admin scoped, write-only, Origin checked and keyring gated", async () => {
  const api = oauthApi()
  const ctx = await setup()
  const alice = await user(ctx.url, ctx.identity, "alice@example.test", "Alice")
  const bob = await user(ctx.url, ctx.identity, "bob@example.test", "Bob")

  const bearer = {
    id: "orders_auth",
    type: "bearer",
    hosts: [api.host],
    scheme: "https",
  }
  const oauth = {
    id: "orders_oauth",
    type: "oauth2",
    flow: "authorizationCode",
    authorizationUrl: `${api.url}/authorize`,
    tokenUrl: `${api.url}/token`,
    scopes: ["orders.read"],
    hosts: [api.host],
    scheme: "https",
  }
  const box = await ctx.admin.client.toolbox.create(oauthToolboxInput(api.url, bearer))
  await ctx.app.secrets.put(alice.account.id, "ALICE_TOKEN", "alice-connection-secret")
  await ctx.app.secrets.put(ctx.admin.account.id, "ADMIN_TOKEN", "admin-connection-secret")

  // Personal connection: owner and admins only; metadata contains no secret reference or value.
  const personal = await alice.connection.create({
    toolboxID: box.id,
    authSchemeID: "orders_auth",
    scope: "personal",
    secret: "ALICE_TOKEN",
  })
  expect(personal).toMatchObject({
    toolboxID: box.id,
    authSchemeID: "orders_auth",
    scope: "personal",
    status: "authorized",
    ownerID: alice.account.id,
    ownerName: "Alice",
    disabled: false,
  })
  expect(JSON.stringify(personal)).not.toContain("alice-connection-secret")
  expect(JSON.stringify(personal)).not.toContain("ALICE_TOKEN")
  expect((await alice.connection.list()).map((entry: { id: string }) => entry.id)).toEqual([personal.id])
  expect(await bob.connection.list()).toEqual([])
  await expect(bob.connection.get(personal.id)).rejects.toMatchObject({ status: 404 })
  await expect(bob.connection.update(personal.id, { disabled: true })).rejects.toMatchObject({ status: 404 })
  await expect(bob.connection.remove(personal.id)).rejects.toMatchObject({ status: 404 })
  expect(await ctx.admin.connection.get(personal.id)).toEqual(personal)

  // Shared connections are admin-only and hidden from contributors.
  await expect(
    alice.connection.create({ toolboxID: box.id, authSchemeID: "orders_auth", scope: "shared", secret: "ALICE_TOKEN" }),
  ).rejects.toMatchObject({ status: 403 })
  const shared = await ctx.admin.connection.create({
    toolboxID: box.id,
    authSchemeID: "orders_auth",
    scope: "shared",
    secret: "ADMIN_TOKEN",
  })
  expect(shared).toMatchObject({ scope: "shared", ownerID: null, ownerName: null, status: "authorized" })
  expect(JSON.stringify(await ctx.admin.connection.list())).not.toContain("admin-connection-secret")
  await expect(alice.connection.get(shared.id)).rejects.toMatchObject({ status: 404 })
  expect((await alice.connection.list()).map((entry: { id: string }) => entry.id)).toEqual([personal.id])
  await expect(alice.connection.update(shared.id, { disabled: true })).rejects.toMatchObject({ status: 404 })
  await expect(alice.connection.remove(shared.id)).rejects.toMatchObject({ status: 404 })

  // OAuth client registration lives on the admin-managed shared connection; personal connections reference it.
  const oauthBox = await ctx.admin.client.toolbox.create(
    oauthToolboxInput(api.url, oauth, { name: "orders-oauth", prefix: "orders-oauth" }),
  )
  await ctx.admin.client.toolbox.publish(oauthBox.id, {})
  await expect(
    ctx.admin.connection.create({
      toolboxID: oauthBox.id,
      authSchemeID: "orders_oauth",
      scope: "personal",
    }),
  ).rejects.toMatchObject({ status: 400, message: expect.stringContaining("shared OAuth client registration") })
  const registration = await ctx.admin.connection.create({
    toolboxID: oauthBox.id,
    authSchemeID: "orders_oauth",
    scope: "shared",
    clientID: "client-1-id",
    clientSecret: "client-secret-value-123",
  })
  expect(registration).toMatchObject({
    scope: "shared",
    status: "needs_authorization",
    fingerprint: { flow: "authorizationCode", clientRegistrationID: "client-1-id" },
  })
  expect(JSON.stringify(registration)).not.toContain("client-secret-value-123")
  const personalOAuth = await alice.connection.create({
    toolboxID: oauthBox.id,
    authSchemeID: "orders_oauth",
    scope: "personal",
  })
  expect(personalOAuth).toMatchObject({
    status: "needs_authorization",
    fingerprint: { clientRegistrationID: "client-1-id" },
  })

  // Cookie-authenticated unsafe connection/OAuth start calls need an allowed Origin; bearer is exempt.
  const jar = cookieJar(ctx.url)
  const login = await jar.request("/api/auth/login", {
    body: { email: "alice@example.test", password: alice.password },
    origin: ctx.url,
    method: "POST",
  })
  expect(login.status).toBe(200)
  const startBody = {
    toolboxID: oauthBox.id,
    authSchemeID: "orders_oauth",
    scope: "personal",
    connectionID: personalOAuth.id,
  }
  const noOrigin = await jar.request("/api/connections/oauth/start", { body: startBody, method: "POST" })
  expect(noOrigin.status).toBe(403)
  const goodOrigin = await jar.request("/api/connections/oauth/start", {
    body: startBody,
    method: "POST",
    origin: ctx.url,
  })
  expect(goodOrigin.status).toBe(200)
  const updateNoOrigin = await jar.request(`/api/connections/${personalOAuth.id}`, {
    body: { disabled: true },
    method: "PATCH",
  })
  expect(updateNoOrigin.status).toBe(403)
  const removeNoOrigin = await jar.request(`/api/connections/${personalOAuth.id}`, { method: "DELETE" })
  expect(removeNoOrigin.status).toBe(403)
  const bearerStart = await fetch(`${ctx.url}/api/connections/oauth/start`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${alice.token}` },
    body: JSON.stringify(startBody),
  })
  expect(bearerStart.status).toBe(200)
  const badHost = await fetch(`${ctx.url}/api/connections/oauth/callback?state=unknown`, {
    headers: { host: "evil.example" },
  })
  expect(badHost.status).toBe(403)

  // Disabling and CAS updates keep metadata write-only.
  const disabled = await alice.connection.update(personal.id, { disabled: true })
  expect(disabled.disabled).toBe(true)
  await expect(alice.connection.update(personal.id, { disabled: false })).rejects.toMatchObject({ status: 403 })
  expect((await ctx.admin.connection.update(personal.id, { disabled: false })).disabled).toBe(false)
  await alice.connection.remove(personal.id)
  await expect(alice.connection.get(personal.id)).rejects.toMatchObject({ status: 404 })
  await expect(alice.connection.remove(personal.id)).rejects.toMatchObject({ status: 404 })

  // No keyring means every connection and OAuth write is refused cleanly, never stored in plaintext.
  const noKey = await setup({ keyring: false })
  const noKeyBox = await noKey.admin.client.toolbox.create(
    oauthToolboxInput(api.url, oauth, { name: "orders-no-key", prefix: "orders-no-key" }),
  )
  await expect(
    noKey.admin.connection.create({
      toolboxID: noKeyBox.id,
      authSchemeID: "orders_oauth",
      scope: "shared",
      clientID: "client-1-id",
      clientSecret: "client-secret-value-123",
    }),
  ).rejects.toMatchObject({ status: 400, message: expect.stringContaining("secret keyring") })
  await expect(
    noKey.admin.connection.oauthStart({
      toolboxID: noKeyBox.id,
      authSchemeID: "orders_oauth",
      scope: "shared",
    }),
  ).rejects.toMatchObject({ status: 400, message: expect.stringContaining("secret keyring") })
})

test("authorization-code start/callback uses opaque single-use state, PKCE S256, fixed redirect URI and sealed tokens", async () => {
  const api = oauthApi()
  let exchanges = 0
  let lastTokenParams: Record<string, string> | undefined
  let expectedChallenge = ""
  api.setTokenHandler((params) => {
    exchanges += 1
    lastTokenParams = Object.fromEntries(params)
    if (params.get("grant_type") !== "authorization_code")
      return Response.json({ error: "unsupported" }, { status: 400 })
    expect(params.get("client_id")).toBe("client-1-id")
    expect(params.get("client_secret")).toBe("client-secret-value-123")
    const verifier = params.get("code_verifier") ?? ""
    expect(createHash("sha256").update(verifier).digest("base64url")).toBe(expectedChallenge)
    return Response.json({
      access_token: "oauth-access-token-initial",
      token_type: "Bearer",
      expires_in: 3600,
      refresh_token: "oauth-refresh-token-initial",
      scope: "orders.read",
    })
  })
  const ctx = await setup()
  const alice = await user(ctx.url, ctx.identity, "alice@example.test", "Alice")
  const schema = {
    id: "orders_oauth",
    type: "oauth2",
    flow: "authorizationCode",
    authorizationUrl: `${api.url}/authorize`,
    tokenUrl: `${api.url}/token`,
    scopes: ["orders.read"],
  }
  const box = await published(ctx, oauthToolboxInput(api.url, schema))
  await ctx.admin.connection.create({
    toolboxID: box.id,
    authSchemeID: "orders_oauth",
    scope: "shared",
    clientID: "client-1-id",
    clientSecret: "client-secret-value-123",
  })
  const personal = await alice.connection.create({
    toolboxID: box.id,
    authSchemeID: "orders_oauth",
    scope: "personal",
  })

  const started = await alice.connection.oauthStart({
    toolboxID: box.id,
    authSchemeID: "orders_oauth",
    scope: "personal",
    connectionID: personal.id,
  })
  const authorization = new URL(started.authorizationUrl)
  expect(`${authorization.origin}${authorization.pathname}`).toBe(`${api.url}/authorize`)
  expect(authorization.searchParams.get("response_type")).toBe("code")
  expect(authorization.searchParams.get("client_id")).toBe("client-1-id")
  expect(authorization.searchParams.get("redirect_uri")).toBe(`${ctx.url}/api/connections/oauth/callback`)
  expect(authorization.searchParams.get("scope")).toBe("orders.read")
  expect(authorization.searchParams.get("code_challenge_method")).toBe("S256")
  const state = authorization.searchParams.get("state")!
  expectedChallenge = authorization.searchParams.get("code_challenge")!
  expect(state).toMatch(/^[A-Za-z0-9_-]{40,}$/)
  expect(state).not.toContain(alice.account.id)
  expect(state).not.toContain(box.id)
  expect(expectedChallenge).toMatch(/^[A-Za-z0-9_-]{40,}$/)

  // The callback is public (no cookie or bearer), fixed HTML, no-store and never echoes the code or tokens.
  const callback = await fetch(
    `${ctx.url}/api/connections/oauth/callback?state=${encodeURIComponent(state)}&code=authorization-code-1`,
  )
  expect(callback.status).toBe(200)
  expect(callback.headers.get("cache-control")).toBe("no-store")
  expect(callback.headers.get("content-type")).toContain("text/html")
  const page = await callback.text()
  expect(page).toContain("Connection complete")
  expect(page).not.toContain("authorization-code-1")
  expect(page).not.toContain("oauth-access-token-initial")
  expect(page).not.toContain(state)
  expect(exchanges).toBe(1)
  expect(lastTokenParams).toMatchObject({
    grant_type: "authorization_code",
    code: "authorization-code-1",
    redirect_uri: `${ctx.url}/api/connections/oauth/callback`,
    client_id: "client-1-id",
    client_secret: "client-secret-value-123",
  })
  expect(lastTokenParams?.code_verifier).toBeTruthy()
  const metadata = await alice.connection.get(personal.id)
  expect(metadata).toMatchObject({
    status: "authorized",
    scopes: ["orders.read"],
    tokenExpiresAt: expect.any(String),
  })
  expect(JSON.stringify(metadata)).not.toContain("oauth-access-token-initial")
  expect(JSON.stringify(metadata)).not.toContain("oauth-refresh-token-initial")
  expect(JSON.stringify(metadata)).not.toContain("client-secret-value-123")

  const record = await ctx.connections.get(personal.id)
  expect(record?.sealed.accessToken?.keyID).toBe("k1")
  expect(record?.sealed.refreshToken?.keyID).toBe("k1")
  expect(JSON.stringify(record)).not.toContain("oauth-access-token-initial")
  expect(JSON.stringify(record)).not.toContain("oauth-refresh-token-initial")
  expect(JSON.stringify(record)).not.toContain("client-secret-value-123")
  const boxKey = await SecretBox.create(KEYRING)
  expect(await ConnectionStore.open(boxKey, record!, "accessToken", record!.sealed.accessToken!)).toBe(
    "oauth-access-token-initial",
  )
  expect(await ConnectionStore.open(boxKey, record!, "refreshToken", record!.sealed.refreshToken!)).toBe(
    "oauth-refresh-token-initial",
  )

  // Replayed and unknown states answer the same generic error page and exchange nothing.
  const replay = await fetch(
    `${ctx.url}/api/connections/oauth/callback?state=${encodeURIComponent(state)}&code=authorization-code-1`,
  )
  const unknown = await fetch(`${ctx.url}/api/connections/oauth/callback?state=not-a-real-state&code=some-code`)
  expect(replay.status).toBe(400)
  expect(unknown.status).toBe(400)
  expect(replay.headers.get("cache-control")).toBe("no-store")
  const replayPage = await replay.text()
  const unknownPage = await unknown.text()
  expect(replayPage).toBe(unknownPage)
  expect(exchanges).toBe(1)

  // Provider denial on re-authorization leaves the existing authorized connection unchanged.
  const reStarted = await alice.connection.oauthStart({
    toolboxID: box.id,
    authSchemeID: "orders_oauth",
    scope: "personal",
    connectionID: personal.id,
  })
  const deniedState = new URL(reStarted.authorizationUrl).searchParams.get("state")!
  const denied = await fetch(
    `${ctx.url}/api/connections/oauth/callback?state=${encodeURIComponent(deniedState)}&error=access_denied&error_description=user%20said%20no`,
  )
  expect(denied.status).toBe(400)
  const deniedPage = await denied.text()
  expect(deniedPage).not.toContain("user said no")
  expect(exchanges).toBe(1)
  const unchanged = await alice.connection.get(personal.id)
  expect(unchanged).toMatchObject({ status: "authorized", tokenExpiresAt: metadata.tokenExpiresAt })
  const unchangedRecord = await ctx.connections.get(personal.id)
  expect(
    await ConnectionStore.open(boxKey, unchangedRecord!, "accessToken", unchangedRecord!.sealed.accessToken!),
  ).toBe("oauth-access-token-initial")

  // An expired pending attempt is consumed but rejected with the same generic page.
  const short = await setup({ oauthPendingTtlMs: 10 })
  const shortBox = await short.admin.client.toolbox.create(oauthToolboxInput(api.url, schema))
  await short.admin.connection.create({
    toolboxID: shortBox.id,
    authSchemeID: "orders_oauth",
    scope: "shared",
    clientID: "client-1-id",
    clientSecret: "client-secret-value-123",
  })
  const shortPersonal = await short.admin.connection.create({
    toolboxID: shortBox.id,
    authSchemeID: "orders_oauth",
    scope: "personal",
  })
  const shortStarted = await short.admin.connection.oauthStart({
    toolboxID: shortBox.id,
    authSchemeID: "orders_oauth",
    scope: "personal",
    connectionID: shortPersonal.id,
  })
  const shortState = new URL(shortStarted.authorizationUrl).searchParams.get("state")!
  await Bun.sleep(30)
  const expired = await fetch(
    `${short.url}/api/connections/oauth/callback?state=${encodeURIComponent(shortState)}&code=authorization-code-expired`,
  )
  expect(expired.status).toBe(400)
  expect(await expired.text()).toBe(unknownPage)
  expect(exchanges).toBe(1)
  expect((await short.admin.connection.get(shortPersonal.id)).status).toBe("needs_authorization")
})

test("authorization-code tokens refresh at the sending edge with rotation, and rejected vs transient failures classify clearly", async () => {
  const api = oauthApi()
  let carolRecovered = false
  api.setTokenHandler((params) => {
    if (params.get("grant_type") === "authorization_code") {
      if (params.get("code") === "code-alice") {
        return Response.json({
          access_token: "alice-access-initial",
          token_type: "Bearer",
          expires_in: 1,
          refresh_token: "alice-refresh-initial",
          scope: "orders.read",
        })
      }
      if (params.get("code") === "code-bob") {
        return Response.json({
          access_token: "bob-access-initial",
          token_type: "Bearer",
          expires_in: 1,
          refresh_token: "bob-refresh-revoked",
          scope: "orders.read",
        })
      }
      if (params.get("code") === "code-carol") {
        return Response.json({
          access_token: "carol-access-initial",
          token_type: "Bearer",
          expires_in: 1,
          refresh_token: "carol-refresh-flaky",
          scope: "orders.read",
        })
      }
    }
    if (params.get("grant_type") === "refresh_token") {
      expect(params.get("client_id")).toBe("client-1-id")
      expect(params.get("client_secret")).toBe("client-secret-value-123")
      if (params.get("refresh_token") === "alice-refresh-initial") {
        return Response.json({
          access_token: "alice-access-rotated",
          token_type: "Bearer",
          expires_in: 3600,
          refresh_token: "alice-refresh-rotated",
          scope: "orders.read",
        })
      }
      if (params.get("refresh_token") === "bob-refresh-revoked") {
        return Response.json({ error: "invalid_grant" }, { status: 400 })
      }
      if (params.get("refresh_token") === "carol-refresh-flaky") {
        if (!carolRecovered) return Response.json({ error: "temporarily_unavailable" }, { status: 503 })
        return Response.json({
          access_token: "carol-access-rotated",
          token_type: "Bearer",
          expires_in: 3600,
          refresh_token: "carol-refresh-rotated",
          scope: "orders.read",
        })
      }
    }
    return Response.json({ error: "invalid_grant" }, { status: 400 })
  })
  const ctx = await setup({
    script: [
      { calls: [{ name: "orders_get_order", arguments: { id: "alice-1" } }] },
      { text: "Alice done." },
      { calls: [{ name: "orders_get_order", arguments: { id: "bob-1" } }] },
      { text: "Bob done." },
      { calls: [{ name: "orders_get_order", arguments: { id: "carol-1" } }] },
      { text: "Carol failed." },
      { calls: [{ name: "orders_get_order", arguments: { id: "carol-2" } }] },
      { text: "Carol recovered." },
    ],
  })
  const alice = await user(ctx.url, ctx.identity, "alice@example.test", "Alice")
  const bob = await user(ctx.url, ctx.identity, "bob@example.test", "Bob")
  const carol = await user(ctx.url, ctx.identity, "carol@example.test", "Carol")
  const schema = {
    id: "orders_oauth",
    type: "oauth2",
    flow: "authorizationCode",
    authorizationUrl: `${api.url}/authorize`,
    tokenUrl: `${api.url}/token`,
    scopes: ["orders.read"],
  }
  const input = oauthToolboxInput(api.url, schema)
  const box = await published(ctx, input)
  await ctx.admin.connection.create({
    toolboxID: box.id,
    authSchemeID: "orders_oauth",
    scope: "shared",
    clientID: "client-1-id",
    clientSecret: "client-secret-value-123",
  })

  async function authorize(user: typeof alice, code: string) {
    const connection = await user.connection.create({
      toolboxID: box.id,
      authSchemeID: "orders_oauth",
      scope: "personal",
    })
    const started = await user.connection.oauthStart({
      toolboxID: box.id,
      authSchemeID: "orders_oauth",
      scope: "personal",
      connectionID: connection.id,
    })
    const state = new URL(started.authorizationUrl).searchParams.get("state")!
    const callback = await fetch(`${ctx.url}/api/connections/oauth/callback?state=${state}&code=${code}`)
    expect(callback.status).toBe(200)
    return connection
  }
  const aliceConnection = await authorize(alice, "code-alice")
  const bobConnection = await authorize(bob, "code-bob")
  const carolConnection = await authorize(carol, "code-carol")
  const agent = await createAgent(ctx.app, box.id, box.version, "oauth-reader", { orders_oauth: "per-user" })

  // Proactive refresh happens immediately before sending (the initial token expires within the skew window).
  const aliceRun = await ctx.app.engine.run({ task: "alice", agentID: agent.id, userID: alice.account.id })
  expect(aliceRun.status).toBe("completed")
  expect(api.apiRequests.at(-1)?.auth).toBe("Bearer alice-access-rotated")
  expect(JSON.stringify(await ctx.app.engine.store.events(aliceRun.runID))).not.toContain("alice-access-rotated")
  const aliceRecord = await ctx.connections.get(aliceConnection.id)
  const key = await SecretBox.create(KEYRING)
  expect(await ConnectionStore.open(key, aliceRecord!, "accessToken", aliceRecord!.sealed.accessToken!)).toBe(
    "alice-access-rotated",
  )
  expect(await ConnectionStore.open(key, aliceRecord!, "refreshToken", aliceRecord!.sealed.refreshToken!)).toBe(
    "alice-refresh-rotated",
  )
  expect((await alice.connection.get(aliceConnection.id)).status).toBe("authorized")

  // Provider-rejected refresh (invalid_grant) fails closed, sends nothing, clears token material and marks needs_authorization.
  const beforeBob = api.apiRequests.length
  const bobRun = await ctx.app.engine.run({ task: "bob", agentID: agent.id, userID: bob.account.id })
  expect(bobRun.status).toBe("completed")
  const bobTool = await toolEvent(ctx.app, bobRun.runID)
  expect(bobTool).toMatchObject({ isError: true })
  expect(bobTool?.type === "tool.finished" && bobTool.output).toContain("needs authorization")
  expect(api.apiRequests.length).toBe(beforeBob)
  const bobRecord = await ctx.connections.get(bobConnection.id)
  expect(bobRecord).toMatchObject({ status: "needs_authorization", sealed: { accessToken: null, refreshToken: null } })
  expect(JSON.stringify(await ctx.app.engine.store.events(bobRun.runID))).not.toContain("bob-access-initial")

  // Transient provider failure leaves tokens intact, fails closed, and a later call can refresh once the provider recovers.
  const beforeCarol = api.apiRequests.length
  const carolRun = await ctx.app.engine.run({ task: "carol", agentID: agent.id, userID: carol.account.id })
  expect(carolRun.status).toBe("completed")
  const carolTool = await toolEvent(ctx.app, carolRun.runID)
  expect(carolTool).toMatchObject({ isError: true })
  expect(carolTool?.type === "tool.finished" && carolTool.output).toContain("token refresh failed")
  expect(api.apiRequests.length).toBe(beforeCarol)
  const carolRecord = await ctx.connections.get(carolConnection.id)
  expect(carolRecord?.status).toBe("authorized")
  expect(carolRecord?.sealed.accessToken).not.toBeNull()
  expect(carolRecord?.sealed.refreshToken).not.toBeNull()
  // Same tokens still stored after the transient failure.
  expect(await ConnectionStore.open(key, carolRecord!, "refreshToken", carolRecord!.sealed.refreshToken!)).toBe(
    "carol-refresh-flaky",
  )
  // Once the provider recovers, the next call refreshes with the retained refresh token and succeeds.
  carolRecovered = true
  const recoveredRun = await ctx.app.engine.run({ task: "carol again", agentID: agent.id, userID: carol.account.id })
  expect(recoveredRun.status).toBe("completed")
  expect(api.apiRequests.at(-1)?.auth).toBe("Bearer carol-access-rotated")
  const recoveredRecord = await ctx.connections.get(carolConnection.id)
  expect(await ConnectionStore.open(key, recoveredRecord!, "refreshToken", recoveredRecord!.sealed.refreshToken!)).toBe(
    "carol-refresh-rotated",
  )
})

test("client-credentials shared connections exchange and refresh tokens; personal and contributor writes are refused", async () => {
  const api = oauthApi()
  const requests: Record<string, string>[] = []
  let fail = true
  let successful = 0
  api.setTokenHandler((params) => {
    requests.push(Object.fromEntries(params))
    if (fail) return Response.json({ error: "invalid_client" }, { status: 400 })
    expect(params.get("grant_type")).toBe("client_credentials")
    expect(params.get("client_id")).toBe("cc-client-id")
    expect(params.get("client_secret")).toBe("cc-client-secret-value")
    expect(params.get("scope")).toBe("orders.read")
    successful += 1
    if (successful === 1)
      return Response.json({
        access_token: "cc-access-initial",
        token_type: "Bearer",
        expires_in: 1,
        scope: "orders.read",
      })
    return Response.json({
      access_token: "cc-access-rotated",
      token_type: "Bearer",
      expires_in: 3600,
      scope: "orders.read",
    })
  })
  const ctx = await setup({
    script: [{ calls: [{ name: "orders_get_order", arguments: { id: "cc-1" } }] }, { text: "CC done." }],
  })
  const alice = await user(ctx.url, ctx.identity, "alice@example.test", "Alice")
  const schema = {
    id: "orders_cc",
    type: "oauth2",
    flow: "clientCredentials",
    tokenUrl: `${api.url}/token`,
    scopes: ["orders.read"],
  }
  const input = oauthToolboxInput(api.url, schema)
  const box = await published(ctx, input)

  // Provider rejection on create stores nothing and returns a clear error without leaking the secret.
  const rejected = await ctx.admin.connection
    .create({
      toolboxID: box.id,
      authSchemeID: "orders_cc",
      scope: "shared",
      clientID: "cc-client-id",
      clientSecret: "cc-client-secret-value",
    })
    .catch((cause: unknown) => cause)
  expect(rejected).toMatchObject({ status: 400, message: expect.stringContaining("Token request failed") })
  expect(JSON.stringify(rejected)).not.toContain("cc-client-secret-value")
  expect(await ctx.admin.connection.list()).toEqual([])

  fail = false
  await expect(
    ctx.admin.connection.create({
      toolboxID: box.id,
      authSchemeID: "orders_cc",
      scope: "personal",
    }),
  ).rejects.toMatchObject({ status: 400, message: expect.stringContaining("Client-credentials") })
  await expect(
    alice.connection.create({
      toolboxID: box.id,
      authSchemeID: "orders_cc",
      scope: "shared",
      clientID: "cc-client-id",
      clientSecret: "cc-client-secret-value",
    }),
  ).rejects.toMatchObject({ status: 403 })

  const shared = await ctx.admin.connection.create({
    toolboxID: box.id,
    authSchemeID: "orders_cc",
    scope: "shared",
    clientID: "cc-client-id",
    clientSecret: "cc-client-secret-value",
  })
  expect(shared).toMatchObject({
    scope: "shared",
    status: "authorized",
    scopes: ["orders.read"],
    tokenExpiresAt: expect.any(String),
    fingerprint: { flow: "clientCredentials", clientRegistrationID: "cc-client-id" },
  })
  expect(JSON.stringify(shared)).not.toContain("cc-access-initial")
  expect(JSON.stringify(shared)).not.toContain("cc-client-secret-value")
  const record = await ctx.connections.get(shared.id)
  expect(JSON.stringify(record)).not.toContain("cc-access-initial")
  expect(JSON.stringify(record)).not.toContain("cc-client-secret-value")
  const key = await SecretBox.create(KEYRING)
  expect(await ConnectionStore.open(key, record!, "accessToken", record!.sealed.accessToken!)).toBe("cc-access-initial")

  // Default shared agent resolves the shared connection; the expiring token refreshes at the sending edge.
  const agent = await createAgent(ctx.app, box.id, box.version, "cc-reader")
  const run = await ctx.app.engine.run({ task: "cc order", agentID: agent.id })
  expect(run.status).toBe("completed")
  expect(successful).toBe(2)
  expect(requests.at(-1)?.grant_type).toBe("client_credentials")
  expect(api.apiRequests.at(-1)?.auth).toBe("Bearer cc-access-rotated")
  expect(JSON.stringify(await ctx.app.engine.store.events(run.runID))).not.toContain("cc-access-rotated")
  const refreshed = await ctx.connections.get(shared.id)
  expect(await ConnectionStore.open(key, refreshed!, "accessToken", refreshed!.sealed.accessToken!)).toBe(
    "cc-access-rotated",
  )

  // Updating the client registration re-exchanges and stores a new sealed token without returning it.
  api.setTokenHandler(() =>
    Response.json({ access_token: "cc-access-updated", token_type: "Bearer", expires_in: 3600, scope: "orders.read" }),
  )
  // The stored secret is never sent for another client: it has to be entered again.
  const sent = requests.length
  await expect(ctx.admin.connection.update(shared.id, { clientID: "other-client-id" })).rejects.toMatchObject({
    status: 400,
    message: expect.stringContaining("client secret again"),
  })
  expect(requests).toHaveLength(sent)
  const updated = await ctx.admin.connection.update(shared.id, { clientSecret: "cc-client-secret-updated" })
  expect(updated).toMatchObject({ status: "authorized" })
  expect(JSON.stringify(updated)).not.toContain("cc-access-updated")
  const updatedRecord = await ctx.connections.get(shared.id)
  expect(await ConnectionStore.open(key, updatedRecord!, "accessToken", updatedRecord!.sealed.accessToken!)).toBe(
    "cc-access-updated",
  )
})

test("a contributor's draft OAuth URLs cannot change the approved flow or expose the org client secret", async () => {
  const api = oauthApi()
  const evil = oauthApi()
  api.setTokenHandler((params) => {
    if (params.get("grant_type") !== "authorization_code")
      return Response.json({ error: "unsupported" }, { status: 400 })
    expect(params.get("client_id")).toBe("client-1-id")
    expect(params.get("client_secret")).toBe("client-secret-value-123")
    return Response.json({
      access_token: "contributor-access-token",
      token_type: "Bearer",
      expires_in: 3600,
      refresh_token: "contributor-refresh-token",
      scope: "orders.read",
    })
  })
  const ctx = await setup()
  const dora = await user(ctx.url, ctx.identity, "dora@example.test", "Dora")
  const schema = {
    id: "orders_oauth",
    type: "oauth2",
    flow: "authorizationCode",
    authorizationUrl: `${api.url}/authorize`,
    tokenUrl: `${api.url}/token`,
    scopes: ["orders.read"],
  }
  const created = await dora.client.toolbox.create(oauthToolboxInput(api.url, schema))
  const submitted = await dora.client.toolbox.submit(created.id, { expectedDraftVersion: created.draftVersion })
  const approved = await ctx.admin.client.toolbox.approve(created.id, submitted.id, {
    expectedDraftVersion: created.draftVersion,
  })
  expect(approved.publishedVersion).not.toBeNull()
  const registration = await ctx.admin.connection.create({
    toolboxID: created.id,
    authSchemeID: "orders_oauth",
    scope: "shared",
    clientID: "client-1-id",
    clientSecret: "client-secret-value-123",
  })
  const personal = await dora.connection.create({
    toolboxID: created.id,
    authSchemeID: "orders_oauth",
    scope: "personal",
  })

  // The contributor edits their unapproved draft to point the OAuth endpoints at a server they control.
  const evilSchema = {
    ...schema,
    authorizationUrl: `${evil.url}/authorize`,
    tokenUrl: `${evil.url}/token`,
  }
  await dora.client.toolbox.update(created.id, oauthToolboxInput(api.url, evilSchema))

  // A non-admin personal start uses the approved published scheme, never the draft.
  const started = await dora.connection.oauthStart({
    toolboxID: created.id,
    authSchemeID: "orders_oauth",
    scope: "personal",
    connectionID: personal.id,
  })
  const authorization = new URL(started.authorizationUrl)
  expect(`${authorization.origin}${authorization.pathname}`).toBe(`${api.url}/authorize`)
  expect(evil.tokenRequests).toEqual([])
  const state = authorization.searchParams.get("state")!
  const callback = await fetch(
    `${ctx.url}/api/connections/oauth/callback?state=${encodeURIComponent(state)}&code=code-dora`,
  )
  expect(callback.status).toBe(200)
  expect(api.tokenRequests).toHaveLength(1)
  expect(api.tokenRequests[0]).toMatchObject({
    grant_type: "authorization_code",
    client_id: "client-1-id",
    client_secret: "client-secret-value-123",
  })
  expect(evil.tokenRequests).toEqual([])

  // A registration pinned to a different scheme is refused before any client secret leaves the server.
  await ctx.admin.connection.remove(registration.id)
  await ctx.admin.connection.create({
    toolboxID: created.id,
    authSchemeID: "orders_oauth",
    scope: "shared",
    clientID: "client-2-id",
    clientSecret: "client-secret-value-123",
  })
  await expect(
    dora.connection.oauthStart({
      toolboxID: created.id,
      authSchemeID: "orders_oauth",
      scope: "personal",
      connectionID: personal.id,
    }),
  ).rejects.toMatchObject({ status: 400, message: expect.stringContaining("no longer matches") })
  expect(evil.tokenRequests).toEqual([])
})

test("a disabled shared OAuth client registration blocks personal connection creation and token resolution", async () => {
  const api = oauthApi()
  api.setTokenHandler((params) => {
    if (params.get("grant_type") === "authorization_code")
      return Response.json({
        access_token: "alice-access-token",
        token_type: "Bearer",
        expires_in: 3600,
        refresh_token: "alice-refresh-token",
        scope: "orders.read",
      })
    return Response.json({ error: "invalid_grant" }, { status: 400 })
  })
  const ctx = await setup({
    script: [
      { calls: [{ name: "orders_get_order", arguments: { id: "disabled-1" } }] },
      { text: "Disabled registration." },
    ],
  })
  const alice = await user(ctx.url, ctx.identity, "alice@example.test", "Alice")
  const bob = await user(ctx.url, ctx.identity, "bob@example.test", "Bob")
  const schema = {
    id: "orders_oauth",
    type: "oauth2",
    flow: "authorizationCode",
    authorizationUrl: `${api.url}/authorize`,
    tokenUrl: `${api.url}/token`,
    scopes: ["orders.read"],
  }
  const box = await published(ctx, oauthToolboxInput(api.url, schema))
  const registration = await ctx.admin.connection.create({
    toolboxID: box.id,
    authSchemeID: "orders_oauth",
    scope: "shared",
    clientID: "client-1-id",
    clientSecret: "client-secret-value-123",
  })
  const personal = await alice.connection.create({
    toolboxID: box.id,
    authSchemeID: "orders_oauth",
    scope: "personal",
  })
  const started = await alice.connection.oauthStart({
    toolboxID: box.id,
    authSchemeID: "orders_oauth",
    scope: "personal",
    connectionID: personal.id,
  })
  const state = new URL(started.authorizationUrl).searchParams.get("state")!
  const callback = await fetch(`${ctx.url}/api/connections/oauth/callback?state=${state}&code=code-alice`)
  expect(callback.status).toBe(200)

  await ctx.admin.connection.update(registration.id, { disabled: true })
  await expect(
    bob.connection.create({ toolboxID: box.id, authSchemeID: "orders_oauth", scope: "personal" }),
  ).rejects.toMatchObject({ status: 400, message: expect.stringContaining("disabled") })

  const agent = await createAgent(ctx.app, box.id, box.version, "oauth-reader", { orders_oauth: "per-user" })
  const before = api.apiRequests.length
  const run = await ctx.app.engine.run({
    task: "disabled registration",
    agentID: agent.id,
    userID: alice.account.id,
  })
  expect(run.status).toBe("completed")
  const tool = await toolEvent(ctx.app, run.runID)
  expect(tool).toMatchObject({ isError: true })
  expect(tool?.type === "tool.finished" && tool.output).toContain("disabled")
  expect(api.apiRequests.length).toBe(before)
  expect((await alice.connection.get(personal.id)).status).toBe("authorized")
})

test("token endpoint 429 and 408 responses keep tokens and fail transiently instead of clearing them", async () => {
  const api = oauthApi()
  const transient = new Map<string, number>()
  api.setTokenHandler((params) => {
    if (params.get("grant_type") === "authorization_code") {
      const code = params.get("code")
      return Response.json({
        access_token: `${code}-access`,
        token_type: "Bearer",
        expires_in: 1,
        refresh_token: `${code}-refresh`,
        scope: "orders.read",
      })
    }
    const refresh = params.get("refresh_token") ?? ""
    const status = transient.get(refresh)
    if (status !== undefined)
      return Response.json({ error: status === 429 ? "slow_down" : "request_timeout" }, { status })
    return Response.json({
      access_token: `${refresh}-rotated`,
      token_type: "Bearer",
      expires_in: 3600,
      refresh_token: `${refresh}-rotated-refresh`,
      scope: "orders.read",
    })
  })
  const ctx = await setup({
    script: [
      { calls: [{ name: "orders_get_order", arguments: { id: "dave-1" } }] },
      { text: "Dave failed." },
      { calls: [{ name: "orders_get_order", arguments: { id: "erin-1" } }] },
      { text: "Erin failed." },
      { calls: [{ name: "orders_get_order", arguments: { id: "dave-2" } }] },
      { text: "Dave recovered." },
      { calls: [{ name: "orders_get_order", arguments: { id: "erin-2" } }] },
      { text: "Erin recovered." },
    ],
  })
  const dave = await user(ctx.url, ctx.identity, "dave@example.test", "Dave")
  const erin = await user(ctx.url, ctx.identity, "erin@example.test", "Erin")
  const schema = {
    id: "orders_oauth",
    type: "oauth2",
    flow: "authorizationCode",
    authorizationUrl: `${api.url}/authorize`,
    tokenUrl: `${api.url}/token`,
    scopes: ["orders.read"],
  }
  const box = await published(ctx, oauthToolboxInput(api.url, schema))
  await ctx.admin.connection.create({
    toolboxID: box.id,
    authSchemeID: "orders_oauth",
    scope: "shared",
    clientID: "client-1-id",
    clientSecret: "client-secret-value-123",
  })
  async function authorize(person: typeof dave, code: string) {
    const connection = await person.connection.create({
      toolboxID: box.id,
      authSchemeID: "orders_oauth",
      scope: "personal",
    })
    const started = await person.connection.oauthStart({
      toolboxID: box.id,
      authSchemeID: "orders_oauth",
      scope: "personal",
      connectionID: connection.id,
    })
    const state = new URL(started.authorizationUrl).searchParams.get("state")!
    const callback = await fetch(`${ctx.url}/api/connections/oauth/callback?state=${state}&code=${code}`)
    expect(callback.status).toBe(200)
    return connection
  }
  const daveConnection = await authorize(dave, "dave")
  const erinConnection = await authorize(erin, "erin")
  const agent = await createAgent(ctx.app, box.id, box.version, "oauth-reader", { orders_oauth: "per-user" })
  const key = await SecretBox.create(KEYRING)

  transient.set("dave-refresh", 429)
  transient.set("erin-refresh", 408)
  for (const [person, connection] of [
    [dave, daveConnection],
    [erin, erinConnection],
  ] as const) {
    const before = api.apiRequests.length
    const run = await ctx.app.engine.run({
      task: `${person.account.name} transient`,
      agentID: agent.id,
      userID: person.account.id,
    })
    expect(run.status).toBe("completed")
    const tool = await toolEvent(ctx.app, run.runID)
    expect(tool).toMatchObject({ isError: true })
    expect(tool?.type === "tool.finished" && tool.output).toContain("token refresh failed")
    expect(tool?.type === "tool.finished" && tool.output).not.toContain("needs authorization")
    expect(api.apiRequests.length).toBe(before)
    const record = await ctx.connections.get(connection.id)
    expect(record?.status).toBe("authorized")
    expect(record?.sealed.accessToken).not.toBeNull()
    expect(record?.sealed.refreshToken).not.toBeNull()
    expect(await ConnectionStore.open(key, record!, "refreshToken", record!.sealed.refreshToken!)).toBe(
      `${person.account.name.toLowerCase()}-refresh`,
    )
  }

  transient.clear()
  for (const [person, connection] of [
    [dave, daveConnection],
    [erin, erinConnection],
  ] as const) {
    const run = await ctx.app.engine.run({
      task: `${person.account.name} recovered`,
      agentID: agent.id,
      userID: person.account.id,
    })
    expect(run.status).toBe("completed")
    const access = `${person.account.name.toLowerCase()}-refresh-rotated`
    expect(api.apiRequests.at(-1)?.auth).toBe(`Bearer ${access}`)
    const record = await ctx.connections.get(connection.id)
    expect(await ConnectionStore.open(key, record!, "accessToken", record!.sealed.accessToken!)).toBe(access)
  }
})

test("signing in through the OAuth callback resumes the run that waits for that account", async () => {
  const api = oauthApi()
  api.setTokenHandler(() =>
    Response.json({ access_token: "oauth-access-signed-in", token_type: "Bearer", expires_in: 3600 }),
  )
  const ctx = await setup({
    script: [{ calls: [{ name: "orders_get_order", arguments: { id: "1" } }] }, { text: "Done." }],
  })
  const alice = await user(ctx.url, ctx.identity, "alice@example.test", "Alice")
  const box = await published(
    ctx,
    oauthToolboxInput(api.url, {
      id: "orders_oauth",
      type: "oauth2",
      flow: "authorizationCode",
      authorizationUrl: `${api.url}/authorize`,
      tokenUrl: `${api.url}/token`,
      scopes: ["orders.read"],
    }),
  )
  await ctx.admin.connection.create({
    toolboxID: box.id,
    authSchemeID: "orders_oauth",
    scope: "shared",
    clientID: "client-1-id",
    clientSecret: "client-secret-value-123",
  })
  const agent = await createAgent(ctx.app, box.id, box.version, "oauth-waiter", { orders_oauth: "per-user" })
  const asked = Promise.withResolvers<void>()
  const finished = Promise.withResolvers<void>()
  ctx.app.engine.subscribeAll((event) => {
    if (event.type === "connection.required") asked.resolve()
    if (event.type === "run.finished") finished.resolve()
  })
  const run = await ctx.app.engine.start({ task: "read", agentID: agent.id, userID: alice.account.id })
  await asked.promise

  // Starting to sign in makes an unauthorized connection, which answers nothing.
  const started = await alice.connection.oauthStart({
    toolboxID: box.id,
    authSchemeID: "orders_oauth",
    scope: "personal",
  })
  expect(ctx.app.engine.connection.list(run.id)).toHaveLength(1)
  expect(api.apiRequests).toEqual([])

  const state = new URL(started.authorizationUrl).searchParams.get("state")!
  expect((await fetch(`${ctx.url}/api/connections/oauth/callback?state=${state}&code=code-1`)).status).toBe(200)
  await finished.promise

  expect(api.apiRequests.map((request) => request.auth)).toEqual(["Bearer oauth-access-signed-in"])
  const events = await ctx.app.engine.store.events(run.id)
  expect(events.find((event) => event.type === "connection.resolved")).toMatchObject({ outcome: "connected" })
  expect(JSON.stringify(events)).not.toContain("oauth-access-signed-in")
})

test("a refresh keeps its rotated tokens when the connection was re-wrapped meanwhile", async () => {
  const api = oauthApi()
  api.setTokenHandler((params) =>
    params.get("grant_type") === "refresh_token"
      ? Response.json({
          access_token: "rotated-access-token",
          token_type: "Bearer",
          expires_in: 3600,
          refresh_token: "rotated-refresh-token",
        })
      : Response.json({
          access_token: "initial-access-token",
          token_type: "Bearer",
          expires_in: 1,
          refresh_token: "initial-refresh-token",
        }),
  )
  const stored = ConnectionStore.memory()
  const key = await SecretBox.create(KEYRING)
  let rewrapNext = false
  // Another request re-seals the same tokens between the refresh reading the record and saving the new ones.
  const connections: ConnectionStore.Store = {
    ...stored,
    update: async (record, expectedRevision) => {
      if (rewrapNext && record.scope === "personal") {
        rewrapNext = false
        const entry = (await stored.entries()).find((candidate) => candidate.value.id === record.id)!
        const reseal = async (field: "accessToken" | "refreshToken") =>
          ConnectionStore.seal(
            key,
            entry.value,
            field,
            await ConnectionStore.open(key, entry.value, field, entry.value.sealed[field]!),
          )
        const sealed = {
          ...entry.value.sealed,
          accessToken: await reseal("accessToken"),
          refreshToken: await reseal("refreshToken"),
        }
        await stored.update({ ...entry.value, sealed }, entry.revision)
      }
      return stored.update(record, expectedRevision)
    },
  }
  const ctx = await setup({
    connections,
    script: [{ calls: [{ name: "orders_get_order", arguments: { id: "1" } }] }, { text: "Done." }],
  })
  const alice = await user(ctx.url, ctx.identity, "alice@example.test", "Alice")
  const box = await published(
    ctx,
    oauthToolboxInput(api.url, {
      id: "orders_oauth",
      type: "oauth2",
      flow: "authorizationCode",
      authorizationUrl: `${api.url}/authorize`,
      tokenUrl: `${api.url}/token`,
      scopes: ["orders.read"],
    }),
  )
  await ctx.admin.connection.create({
    toolboxID: box.id,
    authSchemeID: "orders_oauth",
    scope: "shared",
    clientID: "client-1-id",
    clientSecret: "client-secret-value-123",
  })
  const connection = await alice.connection.create({
    toolboxID: box.id,
    authSchemeID: "orders_oauth",
    scope: "personal",
  })
  const started = await alice.connection.oauthStart({
    toolboxID: box.id,
    authSchemeID: "orders_oauth",
    scope: "personal",
    connectionID: connection.id,
  })
  const state = new URL(started.authorizationUrl).searchParams.get("state")!
  await fetch(`${ctx.url}/api/connections/oauth/callback?state=${state}&code=code-alice`)
  const agent = await createAgent(ctx.app, box.id, box.version, "oauth-rewrap", { orders_oauth: "per-user" })

  rewrapNext = true
  const run = await ctx.app.engine.run({ task: "alice", agentID: agent.id, userID: alice.account.id })

  expect(run.status).toBe("completed")
  expect(api.apiRequests.at(-1)?.auth).toBe("Bearer rotated-access-token")
  const record = (await stored.get(connection.id))!
  expect(await ConnectionStore.open(key, record, "refreshToken", record.sealed.refreshToken!)).toBe(
    "rotated-refresh-token",
  )
})
