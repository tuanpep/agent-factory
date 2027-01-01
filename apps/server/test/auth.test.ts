import { afterEach, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import type { Model } from "@xone/agent/model"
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
import { Toolbox } from "@xone/contracts/toolbox"

import { Policy } from "../src/auth/policy"
import { Session } from "../src/auth/session"
import { Server } from "../src/server"
import { ADMIN, adminSession, cookieJar, tokenFor, userSession } from "./lib/client"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((stop) => stop()))
})

function tokenFromLink(link: string) {
  const token = new URL(link).searchParams.get("token")
  if (!token) throw new Error("The link has no token")
  return token
}

const KEY = Buffer.alloc(32, 7).toString("base64")
const KEYRING = { active: "k1", keys: { k1: KEY } }

async function setup(
  options: {
    keyring?: { active: string; keys: Record<string, string> }
    env?: Record<string, string | undefined>
    cookieSecure?: boolean
    sessionCleanupMs?: number
    script?: ScriptedModel.Reply[]
    model?: Model.Info
  } = {},
) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-auth-server-"))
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
    secretKeyring: options.keyring,
    files,
    artifacts,
    env: options.env ?? {},
    runs: Store.memory(),
    model: options.model ?? ScriptedModel.create(options.script ?? []).model,
  })
  const app = application.builder
  await app.settings.update({
    ...app.settings.get(),
    permission: { "*": "allow" },
    egress: { approvedInternalHosts: ["127.0.0.1"] },
  })
  const server = Server.listen(application, {
    port: 0,
    cookieSecure: options.cookieSecure,
    sessionCleanupMs: options.sessionCleanupMs,
  })
  cleanup.push(
    () => server.stop(true),
    () => app.close(),
    () => rm(directory, { recursive: true, force: true }),
  )
  const url = server.url.origin
  const admin = await adminSession(url, identity)
  return { app, config, identity, url, admin }
}

function orderOperation(responseSelect = ["id", "status"]): object {
  return {
    name: "get_order",
    description: "Look up one order.",
    method: "GET",
    path: "/orders/{id}",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["id"],
      properties: { id: { type: "string", description: "Order ID" } },
    },
    fixed: { query: {} },
    response: { select: responseSelect, maxBytes: 2000 },
    risk: "read",
  }
}

function toolboxInput(
  overrides: object = {},
  secretName = "ORDERS_TOKEN",
  baseUrl = "http://127.0.0.1:1",
): Toolbox.Input {
  const host = new URL(baseUrl).hostname
  return Toolbox.Input.parse({
    name: "orders",
    description: "Read orders.",
    category: "travel",
    prefix: "orders",
    enabled: true,
    sources: [
      {
        type: "api",
        id: "orders-api",
        name: "Orders API",
        baseUrl,
        credentials: [{ secret: secretName, header: "Authorization", prefix: "Bearer ", host, scheme: "http" }],
        allowHosts: [host],
        limits: {
          timeoutMs: 5000,
          maxRequestBytes: 4096,
          maxResponseBytes: 2000,
          maxRedirects: 3,
          retries: 0,
          rateLimitPerMinute: 0,
        },
        operations: [orderOperation()],
      },
    ],
    ...overrides,
  })
}

function openToolboxInput(overrides: object = {}, operations: object[] = [orderOperation()]): Toolbox.Input {
  return Toolbox.Input.parse({
    name: "orders",
    description: "Read orders.",
    category: "common",
    prefix: "orders",
    enabled: true,
    sources: [
      {
        type: "api",
        id: "orders-api",
        name: "Orders API",
        baseUrl: "http://127.0.0.1:1",
        credentials: [],
        allowHosts: ["127.0.0.1"],
        limits: {
          timeoutMs: 5000,
          maxRequestBytes: 4096,
          maxResponseBytes: 2000,
          maxRedirects: 3,
          retries: 0,
          rateLimitPerMinute: 0,
        },
        operations,
      },
    ],
    ...overrides,
  })
}

async function httpJson(url: string, token?: string, method = "GET") {
  const response = await fetch(url, {
    method,
    headers: token ? { authorization: `Bearer ${token}` } : undefined,
  })
  return { status: response.status, body: (await response.json()) as unknown }
}

function capture() {
  const seen: { auth: string | null; url: string }[] = []
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      const url = new URL(request.url)
      seen.push({ auth: request.headers.get("authorization"), url: request.url })
      if (url.pathname.startsWith("/orders/")) {
        return Response.json({
          id: decodeURIComponent(url.pathname.slice("/orders/".length)),
          status: "paid",
          token: request.headers.get("authorization"),
        })
      }
      return new Response("ok")
    },
  })
  cleanup.push(() => server.stop(true))
  return { url: `http://127.0.0.1:${server.port}`, seen }
}

test("every API route has an explicit access policy", () => {
  const routes = Policy.all()
  expect(routes.length).toBeGreaterThan(0)
  const keys = new Set<string>()
  for (const route of routes) {
    expect(Policy.MATRIX[route.key], route.key).toMatch(/^(public|authenticated|admin|recent|admin-recent|directory)$/)
    keys.add(route.key)
    const sample = route.path.replace(/:\w+/g, "sample")
    expect(Policy.match(route.method, sample)).toEqual({ key: route.key, policy: Policy.MATRIX[route.key] })
  }
  expect(new Set(Object.keys(Policy.MATRIX))).toEqual(keys)
  expect(
    Object.entries(Policy.MATRIX)
      .filter(([, policy]) => policy === "public")
      .map(([key]) => key)
      .toSorted(),
  ).toEqual([
    "artifact.download",
    "auth.acceptInvite",
    "auth.acceptReset",
    "auth.forgotPassword",
    "auth.login",
    "auth.mfaVerify",
    "auth.passkeyMfaOptions",
    "auth.passkeyMfaVerify",
    "auth.passkeySignIn",
    "auth.passkeySignInOptions",
    "auth.ssoCallback",
    "auth.ssoProviders",
    "auth.ssoStart",
    "channel.events",
    "connection.oauthCallback",
    "health.get",
    "oauth.revoke",
    "oauth.token",
    "oauthMetadata.resource",
    "oauthMetadata.resourceRoot",
    "oauthMetadata.server",
    "trigger.webhook",
  ])
  expect(Policy.match("GET", "/api/not-a-route")).toBeUndefined()
  expect(Policy.match("HEAD", "/api/toolboxes")).toEqual({ key: "toolbox.list", policy: "authenticated" })
  expect(Policy.match("head", "/api/audit/toolbox-calls")).toEqual({ key: "audit.toolboxCalls", policy: "admin" })
  expect(Policy.match("get", "/api/health")).toEqual({ key: "health.get", policy: "public" })
  expect(Policy.match("HEAD", "/api/not-a-route")).toBeUndefined()
  expect(Policy.MATRIX["audit.toolboxCalls"]).toBe("admin")
  expect(Policy.MATRIX["toolbox.publish"]).toBe("admin-recent")
  expect(Policy.MATRIX["toolbox.sync"]).toBe("authenticated")
  expect(Policy.MATRIX["toolbox.submit"]).toBe("authenticated")
  expect(Policy.MATRIX["connection.list"]).toBe("authenticated")
  expect(Policy.MATRIX["connection.oauthStart"]).toBe("authenticated")
  expect(Policy.MATRIX["oauthClient.list"]).toBe("admin")
  expect(Policy.MATRIX["oauthClient.create"]).toBe("admin-recent")
  expect(Policy.MATRIX["oauthClient.remove"]).toBe("admin-recent")
  expect(Policy.MATRIX["keyring.status"]).toBe("admin-recent")
  expect(Policy.MATRIX["keyring.rewrap"]).toBe("admin-recent")
  expect(Policy.MATRIX["connection.oauthCallback"]).toBe("public")
  expect(Policy.MATRIX["toolbox.importManifest"]).toBe("authenticated")
  expect(Policy.MATRIX["toolbox.export"]).toBe("authenticated")
  expect(Policy.MATRIX["toolbox.diff"]).toBe("authenticated")
  expect(Policy.MATRIX["toolbox.deprecate"]).toBe("authenticated")
  expect(Policy.MATRIX["toolbox.yank"]).toBe("authenticated")
  expect(Policy.MATRIX["toolbox.undeprecate"]).toBe("authenticated")
  expect(Policy.MATRIX["agent.scores"]).toBe("authenticated")
  expect(Policy.MATRIX["run.scores"]).toBe("authenticated")
  expect(Policy.MATRIX["agent.evaluations"]).toBe("authenticated")
  expect(Policy.MATRIX["run.evaluations"]).toBe("authenticated")
  expect(Policy.MATRIX["evaluationConsent.get"]).toBe("authenticated")
  expect(Policy.MATRIX["evaluationConsent.put"]).toBe("authenticated")
  expect(Policy.MATRIX["run.feedback"]).toBe("authenticated")
  expect(Policy.MATRIX["agentTest.list"]).toBe("authenticated")
  expect(Policy.MATRIX["agentTest.create"]).toBe("admin")
  expect(Policy.MATRIX["agentTest.generate"]).toBe("admin")
  expect(Policy.MATRIX["agent.suggest"]).toBe("admin")
  expect(Policy.MATRIX["agent.createDraft"]).toBe("admin-recent")
  expect(Policy.MATRIX["agent.scoreRuns"]).toBe("authenticated")
  expect(Policy.MATRIX["agentTest.update"]).toBe("admin")
  expect(Policy.MATRIX["agentTest.remove"]).toBe("admin")
  expect(Policy.MATRIX["agentTest.run"]).toBe("admin")
  expect(Policy.MATRIX["agentTest.runs"]).toBe("authenticated")
  expect(Policy.MATRIX["agentTest.getRun"]).toBe("authenticated")
})

const ADMIN_ONLY_AGENT_READS = ["agent.specs", "agent.records", "trigger.list", "agentKey.list"]

const MAINTAINER_AGENT_READS = [
  "agent.get",
  "agent.record",
  "agent.versions",
  "agent.version",
  "agent.diff",
  "agent.export",
]

test("full agent specs, history, triggers and key metadata are admin-only", async () => {
  for (const key of ADMIN_ONLY_AGENT_READS) expect(Policy.MATRIX[key], key).toBe("admin")
  for (const key of MAINTAINER_AGENT_READS) expect(Policy.MATRIX[key], key).toBe("authenticated")
  expect(Policy.MATRIX["agent.list"]).toBe("authenticated")

  const ctx = await setup()
  const contributor = await userSession(ctx.url, ctx.identity, { email: "ada@example.test", role: "contributor" })
  const agent = await ctx.admin.client.agent.create({ name: "assistant" })
  const routes = Policy.all().filter(
    (route) => ADMIN_ONLY_AGENT_READS.includes(route.key) || MAINTAINER_AGENT_READS.includes(route.key),
  )
  expect(routes.map((route) => route.key).toSorted()).toEqual(
    [...ADMIN_ONLY_AGENT_READS, ...MAINTAINER_AGENT_READS].toSorted(),
  )

  for (const route of routes) {
    const path = route.path
      .replace(":agentID", agent.id)
      .replace(":version", "1")
      .replace(":from", "1")
      .replace(":to", "2")
      .replace(/:\w+/g, "sample")
    const response = await fetch(`${ctx.url}${path}`, {
      method: route.method,
      headers: { authorization: `Bearer ${contributor.token}` },
    })
    expect(response.status, route.key).toBe(403)
  }
  expect((await contributor.client.agent.list()).map((summary) => summary.name)).toEqual(["assistant"])
  expect((await ctx.admin.client.agent.get(agent.id)).spec.name).toBe("assistant")
  expect((await ctx.admin.client.agent.specs()).map((detail) => detail.spec.name)).toEqual(["assistant"])
  expect(await ctx.admin.client.trigger.list(agent.id)).toEqual([])
  expect(await ctx.admin.client.agentKey.list(agent.id)).toEqual([])
})

test("HEAD requests take the GET route's policy", async () => {
  const ctx = await setup()
  expect((await fetch(`${ctx.url}/api/health`, { method: "HEAD" })).status).toBe(200)
  expect((await fetch(`${ctx.url}/api/toolboxes`, { method: "HEAD" })).status).toBe(401)
  expect((await fetch(`${ctx.url}/api/audit/toolbox-calls`, { method: "HEAD" })).status).toBe(401)
  const adminHead = await fetch(`${ctx.url}/api/toolboxes`, {
    method: "HEAD",
    headers: { authorization: `Bearer ${ctx.admin.token}` },
  })
  expect(adminHead.status).toBe(200)
  expect(await adminHead.text()).toBe("")
  const auditHead = await fetch(`${ctx.url}/api/audit/toolbox-calls`, {
    method: "HEAD",
    headers: { authorization: `Bearer ${ctx.admin.token}` },
  })
  expect(auditHead.status).toBe(200)
  const contributor = await userSession(ctx.url, ctx.identity, { email: "dev@example.test" })
  const contributorHead = await fetch(`${ctx.url}/api/audit/toolbox-calls`, {
    method: "HEAD",
    headers: { authorization: `Bearer ${contributor.token}` },
  })
  expect(contributorHead.status).toBe(403)
  expect((await fetch(`${ctx.url}/api/not-a-route`, { method: "HEAD" })).status).toBe(404)
})

// 30 s: production argon2id hashing, over 1 s per operation on a loaded machine.
test("auth: public health, protected routes, removed password grant, cookie login/origin/rotation, logout and password change", async () => {
  const ctx = await setup()
  expect((await fetch(`${ctx.url}/api/health`)).status).toBe(200)
  const unauth = await fetch(`${ctx.url}/api/auth/me`)
  expect(unauth.status).toBe(401)
  expect(await unauth.json()).toMatchObject({ error: { code: "unauthorized" } })

  const me = await ctx.admin.client.auth.me()
  expect(me).toMatchObject({ id: ctx.admin.account.id, email: ADMIN.email, name: ADMIN.name, role: "admin" })
  expect(JSON.stringify(me)).not.toContain("passwordHash")

  const removedGrant = await fetch(`${ctx.url}/api/auth/token`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: ADMIN.email.toUpperCase(), password: ADMIN.password }),
  })
  expect(removedGrant.status).toBe(404)

  const jar = cookieJar(ctx.url)
  expect(
    (await jar.request("/api/auth/login", { body: { email: ADMIN.email, password: ADMIN.password } })).status,
  ).toBe(403)
  expect(
    (
      await jar.request("/api/auth/login", {
        body: { email: ADMIN.email, password: ADMIN.password },
        origin: "http://evil.example",
      })
    ).status,
  ).toBe(403)
  const login = await jar.request("/api/auth/login", {
    body: { email: ADMIN.email.toUpperCase(), password: ADMIN.password },
    origin: ctx.url,
  })
  expect(login.status).toBe(200)
  const cookie = login.headers.get("set-cookie") ?? ""
  expect(cookie).toContain("xone_session=")
  expect(cookie).toContain("HttpOnly")
  expect(cookie).toContain("Path=/")
  expect(cookie).toContain("SameSite=Lax")
  expect(cookie).toContain("Max-Age=604800")
  expect(cookie).not.toContain("Secure")
  expect(cookie).not.toContain("Domain")
  const firstToken = jar.cookie("xone_session")!
  expect((await jar.request("/api/auth/me")).status).toBe(200)

  const relogin = await jar.request("/api/auth/login", {
    body: { email: ADMIN.email, password: ADMIN.password },
    origin: ctx.url,
  })
  expect(relogin.status).toBe(200)
  const secondToken = jar.cookie("xone_session")!
  expect(secondToken).not.toBe(firstToken)
  expect(
    (
      await fetch(`${ctx.url}/api/auth/me`, {
        headers: { cookie: `xone_session=${firstToken}` },
      })
    ).status,
  ).toBe(401)

  const wrong = await cookieJar(ctx.url).request("/api/auth/login", {
    body: { email: ADMIN.email, password: "wrong-password" },
    origin: ctx.url,
  })
  const unknown = await cookieJar(ctx.url).request("/api/auth/login", {
    body: { email: "nobody@example.test", password: "wrong-password" },
    origin: ctx.url,
  })
  expect(wrong.status).toBe(401)
  expect(unknown.status).toBe(401)
  expect(((await wrong.json()) as { error: { message: string } }).error.message).toBe(
    ((await unknown.json()) as { error: { message: string } }).error.message,
  )

  const logout = await jar.request("/api/auth/logout", { method: "POST", origin: ctx.url })
  expect(logout.status).toBe(204)
  expect(logout.headers.get("set-cookie")).toContain("Max-Age=0")
  expect(
    (
      await fetch(`${ctx.url}/api/auth/me`, {
        headers: { cookie: `xone_session=${secondToken}` },
      })
    ).status,
  ).toBe(401)

  const oldToken = await tokenFor(ctx.url, ADMIN.email, ADMIN.password)
  const oldClient = Client.create({ baseUrl: ctx.url, token: oldToken })
  const changed = await oldClient.auth.password({
    currentPassword: ADMIN.password,
    newPassword: "new-admin-password-456",
  })
  expect(changed).toMatchObject({ email: ADMIN.email })
  expect((await fetch(`${ctx.url}/api/auth/me`, { headers: { authorization: `Bearer ${oldToken}` } })).status).toBe(401)
  expect(
    (await fetch(`${ctx.url}/api/auth/me`, { headers: { authorization: `Bearer ${ctx.admin.token}` } })).status,
  ).toBe(401)
  await expect(tokenFor(ctx.url, ADMIN.email, ADMIN.password)).rejects.toThrow()
  const newToken = await tokenFor(ctx.url, ADMIN.email, "new-admin-password-456")
  expect((await fetch(`${ctx.url}/api/auth/me`, { headers: { authorization: `Bearer ${newToken}` } })).status).toBe(200)
}, 30_000)

test("personal access tokens: raw token shown once, digest stored, scopes enforced, last use tracked and revoked", async () => {
  const ctx = await setup()
  const DAY_MS = 24 * 60 * 60 * 1000
  const created = await ctx.admin.client.token.create({ name: "ci read", scopes: ["read"] })
  expect(created.token).toMatch(/^xone_pat_[A-Za-z0-9_-]{43}$/)
  expect(created).toMatchObject({ name: "ci read", scopes: ["read"], lastUsedAt: null })
  expect(Date.parse(created.expiresAt) - Date.parse(created.createdAt)).toBe(90 * DAY_MS)

  const hash = Session.hashToken(created.token)
  const stored = await ctx.identity.personalAccessToken(hash)
  expect(stored).toMatchObject({ id: created.id, userID: ctx.admin.account.id, tokenHash: hash, lastUsedAt: null })
  expect(JSON.stringify(stored)).not.toContain(created.token)
  const listed = await ctx.admin.client.token.list()
  expect(listed).toContainEqual({
    id: created.id,
    name: "ci read",
    scopes: ["read"],
    expiresAt: created.expiresAt,
    createdAt: created.createdAt,
    lastUsedAt: null,
  })
  const serialized = JSON.stringify(listed)
  expect(serialized).not.toContain(created.token)
  expect(serialized).not.toContain(hash)

  const readClient = Client.create({ baseUrl: ctx.url, token: created.token })
  expect((await readClient.auth.me()).email).toBe(ADMIN.email)
  expect(
    (
      await fetch(`${ctx.url}/api/auth/me`, {
        method: "HEAD",
        headers: { authorization: `Bearer ${created.token}` },
      })
    ).status,
  ).toBe(200)
  const used = await ctx.identity.personalAccessToken(hash)
  expect(used?.lastUsedAt).not.toBeNull()
  expect(Date.parse(used!.lastUsedAt!)).toBeGreaterThanOrEqual(Date.parse(created.createdAt))
  await expect(readClient.token.create({ name: "not allowed", scopes: ["read"] })).rejects.toMatchObject({
    status: 403,
  })
  expect((await fetch(`${ctx.url}/api/users`, { headers: { authorization: `Bearer ${created.token}` } })).status).toBe(
    403,
  )

  const writeRaw = await tokenFor(ctx.url, ADMIN.email, ADMIN.password, ["write"])
  const writeClient = Client.create({ baseUrl: ctx.url, token: writeRaw })
  expect((await writeClient.token.create({ name: "via write", scopes: ["read"] })).name).toBe("via write")
  expect((await fetch(`${ctx.url}/api/users`, { headers: { authorization: `Bearer ${writeRaw}` } })).status).toBe(403)
  await expect(writeClient.token.create({ name: "escalate", scopes: ["admin"] })).rejects.toMatchObject({
    status: 403,
  })

  const adminToken = await ctx.admin.client.token.create({ name: "admin", scopes: ["admin"], expiresInDays: 2 })
  expect(Date.parse(adminToken.expiresAt) - Date.parse(adminToken.createdAt)).toBe(2 * DAY_MS)
  const adminClient = Client.create({ baseUrl: ctx.url, token: adminToken.token })
  expect(await adminClient.user.list()).toHaveLength(1)

  const alice = await userSession(ctx.url, ctx.identity, { email: "alice@example.test", name: "Alice" })
  await expect(alice.client.token.create({ name: "elevated", scopes: ["admin"] })).rejects.toMatchObject({
    status: 403,
  })
  const aliceTokens = await alice.client.token.list()
  expect(aliceTokens).toHaveLength(1)
  await expect(ctx.admin.client.token.revoke(aliceTokens[0]!.id)).rejects.toMatchObject({ status: 404 })
  await expect(alice.client.token.revoke(created.id)).rejects.toMatchObject({ status: 404 })

  await ctx.admin.client.token.revoke(created.id)
  expect((await ctx.admin.client.token.list()).map((token) => token.id)).not.toContain(created.id)
  expect(
    (await fetch(`${ctx.url}/api/auth/me`, { headers: { authorization: `Bearer ${created.token}` } })).status,
  ).toBe(401)
  await expect(ctx.admin.client.token.revoke(created.id)).rejects.toMatchObject({ status: 404 })

  const expiredRaw = "xone_pat_expired"
  const expiredHash = Session.hashToken(expiredRaw)
  const expiredID = Id.create("pat")
  await ctx.identity.createPersonalAccessToken({
    id: expiredID,
    userID: ctx.admin.account.id,
    name: "expired",
    tokenHash: expiredHash,
    scopes: ["read"],
    expiresAt: new Date(Date.now() - 1000).toISOString(),
    createdAt: new Date(Date.now() - 60 * 1000).toISOString(),
    lastUsedAt: null,
  })
  expect((await ctx.admin.client.token.list()).map((token) => token.id)).not.toContain(expiredID)
  expect((await fetch(`${ctx.url}/api/auth/me`, { headers: { authorization: `Bearer ${expiredRaw}` } })).status).toBe(
    401,
  )
  expect(await ctx.identity.personalAccessToken(expiredHash)).toBeUndefined()
})

test("cookie writes require an allowed Origin; bearer is exempt; Secure flag follows configuration", async () => {
  const ctx = await setup({ cookieSecure: true })
  const jar = cookieJar(ctx.url)
  const login = await jar.request("/api/auth/login", {
    body: { email: ADMIN.email, password: ADMIN.password },
    origin: ctx.url,
  })
  expect(login.status).toBe(200)
  const secureCookie = login.headers.get("set-cookie") ?? ""
  expect(secureCookie).toContain("__Host-xone_session=")
  expect(secureCookie).toContain("HttpOnly")
  expect(secureCookie).toContain("Path=/")
  expect(secureCookie).toContain("SameSite=Lax")
  expect(secureCookie).toContain("Secure")
  expect(secureCookie).not.toContain("Domain")
  expect(jar.cookie("__Host-xone_session")).toBeTruthy()
  expect((await jar.request("/api/settings/preferences")).status).toBe(200)
  const token = jar.cookie("__Host-xone_session")!
  expect((await fetch(`${ctx.url}/api/auth/me`, { headers: { cookie: `xone_session=${token}` } })).status).toBe(200)
  expect(
    (
      await fetch(`${ctx.url}/api/auth/me`, {
        headers: { cookie: `xone_session=stale; __Host-xone_session=${token}` },
      })
    ).status,
  ).toBe(200)
  expect(
    (
      await jar.request("/api/settings/preferences", {
        method: "PATCH",
        body: { pinnedAgentIDs: [], revision: 0 },
      })
    ).status,
  ).toBe(403)
  expect(
    (
      await jar.request("/api/settings/preferences", {
        method: "PATCH",
        body: { pinnedAgentIDs: [], revision: 0 },
        origin: "http://evil.example",
      })
    ).status,
  ).toBe(403)
  expect(
    (
      await jar.request("/api/settings/preferences", {
        method: "PATCH",
        body: { pinnedAgentIDs: [], revision: 0 },
        origin: ctx.url,
      })
    ).status,
  ).toBe(200)
  expect(
    (await ctx.admin.client.settings.updatePreferences({ pinnedAgentIDs: [], revision: 1 })).pinnedAgentIDs,
  ).toEqual([])
  const logoutResponse = await fetch(`${ctx.url}/api/auth/logout`, {
    method: "POST",
    headers: { cookie: `__Host-xone_session=${token}`, origin: ctx.url },
  })
  expect(logoutResponse.status).toBe(204)
  const cleared = logoutResponse.headers.getSetCookie?.() ?? [logoutResponse.headers.get("set-cookie") ?? ""]
  expect(cleared.some((value) => value.startsWith("__Host-xone_session=;"))).toBe(true)
  expect(cleared.some((value) => value.startsWith("xone_session=;"))).toBe(true)
})

test("the server app removes expired sessions now and on a timer", async () => {
  const ctx = await setup({ sessionCleanupMs: 5 })
  const token = "hourly-cleanup-token"
  const hash = Session.hashToken(token)
  await ctx.identity.createSession({
    tokenHash: hash,
    userID: ctx.admin.account.id,
    expiresAt: new Date(Date.now() - 1000).toISOString(),
    createdAt: new Date().toISOString(),
  })
  await Bun.sleep(50)
  expect(await ctx.identity.session(hash)).toBeUndefined()
})

test("expired sessions are rejected and removed", async () => {
  const ctx = await setup()
  const token = "expired-session-token"
  const hash = Session.hashToken(token)
  await ctx.identity.createSession({
    tokenHash: hash,
    userID: ctx.admin.account.id,
    expiresAt: new Date(Date.now() - 1000).toISOString(),
    createdAt: new Date().toISOString(),
  })
  const response = await fetch(`${ctx.url}/api/auth/me`, { headers: { authorization: `Bearer ${token}` } })
  expect(response.status).toBe(401)
  expect(await ctx.identity.session(hash)).toBeUndefined()
})

// 30 s: production argon2id hashing, over 1 s per operation on a loaded machine.
test("disabling a user or resetting a password revokes sessions; sign-in is throttled", async () => {
  const ctx = await setup()
  const contributor = await userSession(ctx.url, ctx.identity, {
    email: "dev@example.test",
    name: "Dev",
    password: "dev-password-123",
  })
  expect((await contributor.client.auth.me()).email).toBe("dev@example.test")

  const disabled = await ctx.admin.client.user.update(contributor.account.id, { disabled: true })
  expect(disabled.disabled).toBe(true)
  expect(
    (await fetch(`${ctx.url}/api/auth/me`, { headers: { authorization: `Bearer ${contributor.token}` } })).status,
  ).toBe(401)
  await expect(tokenFor(ctx.url, "dev@example.test", "dev-password-123")).rejects.toThrow()

  await ctx.admin.client.user.update(contributor.account.id, { disabled: false })
  const enabledToken = await tokenFor(ctx.url, "dev@example.test", "dev-password-123")
  expect((await fetch(`${ctx.url}/api/auth/me`, { headers: { authorization: `Bearer ${enabledToken}` } })).status).toBe(
    200,
  )

  const issued = await ctx.admin.client.user.resetLink(contributor.account.id)
  expect(issued.link).toContain(ctx.url)
  const reset = await Client.create({ baseUrl: ctx.url }).auth.acceptReset({
    token: tokenFromLink(issued.link),
    password: "reset-password-456",
  })
  expect(reset.email).toBe("dev@example.test")
  expect((await fetch(`${ctx.url}/api/auth/me`, { headers: { authorization: `Bearer ${enabledToken}` } })).status).toBe(
    401,
  )
  await expect(tokenFor(ctx.url, "dev@example.test", "dev-password-123")).rejects.toThrow()
  const newToken = await tokenFor(ctx.url, "dev@example.test", "reset-password-456")
  expect(newToken).toBeTruthy()

  const jar = cookieJar(ctx.url)
  for (let index = 0; index < 5; index += 1) {
    const failed = await jar.request("/api/auth/login", {
      body: { email: "dev@example.test", password: "wrong-password" },
      origin: ctx.url,
    })
    expect(failed.status).toBe(401)
  }
  const limited = await jar.request("/api/auth/login", {
    body: { email: "dev@example.test", password: "reset-password-456" },
    origin: ctx.url,
  })
  expect(limited.status).toBe(429)
  expect(limited.headers.get("retry-after")).toMatch(/^\d+$/)
  expect(await limited.json()).toMatchObject({ error: { code: "rate_limited" } })
  const other = await cookieJar(ctx.url).request("/api/auth/login", {
    body: { email: "dev@example.test", password: "reset-password-456" },
    origin: ctx.url,
    headers: { "x-forwarded-for": "203.0.113.9", "x-real-ip": "203.0.113.10" },
  })
  expect(other.status).toBe(429)
}, 30_000)

test("admin users: create/list/update/reset, unique email, no hashes and self-lockout protection", async () => {
  const ctx = await setup()
  const list = await ctx.admin.client.user.list()
  expect(list).toHaveLength(1)
  expect(JSON.stringify(list)).not.toContain("passwordHash")
  const invited = await ctx.admin.client.user.invite({
    email: "New.User@Example.test",
    name: "New User",
    role: "contributor",
  })
  const created = invited.user
  expect(created).toMatchObject({ email: "new.user@example.test", role: "contributor", disabled: false })
  expect(JSON.stringify(invited)).not.toContain("passwordHash")
  expect(invited.link).toContain(ctx.url)
  await expect(
    ctx.admin.client.user.invite({
      email: "new.user@example.test",
      name: "Duplicate",
      role: "contributor",
    }),
  ).rejects.toMatchObject({ status: 409 })
  await expect(
    ctx.admin.client.user.invite({
      email: "short@example.test",
      name: "",
      role: "contributor",
    }),
  ).rejects.toMatchObject({ status: 400 })
  const renamed = await ctx.admin.client.user.update(created.id, { name: "Renamed", role: "admin" })
  expect(renamed).toMatchObject({ name: "Renamed", role: "admin" })
  await expect(ctx.admin.client.user.update(ctx.admin.account.id, { disabled: true })).rejects.toMatchObject({
    status: 400,
  })
  await expect(ctx.admin.client.user.update(ctx.admin.account.id, { role: "contributor" })).rejects.toMatchObject({
    status: 400,
  })
  const dev = await userSession(ctx.url, ctx.identity, { email: "dev@example.test" })
  await expect(dev.client.user.list()).rejects.toMatchObject({ status: 403 })
  await expect(
    dev.client.user.invite({
      email: "x@example.test",
      name: "X",
      role: "contributor",
    }),
  ).rejects.toMatchObject({ status: 403 })
  await expect(
    ctx.admin.client.user.update("usr_00000000-0000-7000-8000-000000000000", { name: "Missing" }),
  ).rejects.toMatchObject({ status: 404 })
})

// 30 s: production argon2id hashing, over 1 s per operation on a loaded machine.
test("demoting an admin disables environment secret fallback for toolboxes they own", async () => {
  const api = capture()
  const ctx = await setup({ keyring: KEYRING, env: { ENV_DEMOTION_TOKEN: "env-demotion-secret" } })
  const invitation = await ctx.admin.client.user.invite({
    email: "second.admin@example.test",
    name: "Second Admin",
    role: "admin",
  })
  const promoted = invitation.user
  await Client.create({ baseUrl: ctx.url }).auth.acceptInvite({
    token: tokenFromLink(invitation.link),
    password: "second-admin-password-123",
  })
  const token = await tokenFor(ctx.url, "second.admin@example.test", "second-admin-password-123")
  const second = Client.create({ baseUrl: ctx.url, token })
  const box = await second.toolbox.create(toolboxInput({}, "ENV_DEMOTION_TOKEN", api.url))
  const before = await second.toolbox.test(box.id, {
    operation: "get_order",
    arguments: { id: "1" },
    confirm: false,
  })
  expect(before).toMatchObject({ passed: true })
  expect(api.seen.at(-1)?.auth).toBe("Bearer env-demotion-secret")

  await ctx.admin.client.user.update(promoted.id, { role: "contributor" })
  expect((await second.auth.me()).role).toBe("contributor")
  const after = await second.toolbox.test(box.id, {
    operation: "get_order",
    arguments: { id: "2" },
    confirm: false,
  })
  expect(after).toMatchObject({
    passed: false,
    error: expect.stringContaining("not set for this toolbox owner"),
  })
}, 30_000)

test("contributors manage their own toolboxes and submit reviews; admins approve/reject and publish", async () => {
  const ctx = await setup()
  const alice = await userSession(ctx.url, ctx.identity, { email: "alice@example.test", name: "Alice" })
  const bob = await userSession(ctx.url, ctx.identity, { email: "bob@example.test", name: "Bob" })

  const adminBox = await ctx.admin.client.toolbox.create(openToolboxInput({ name: "admin-box", prefix: "adminbox" }))
  expect(adminBox.ownerID).toBe(ctx.admin.account.id)
  expect(adminBox.ownerName).toBe("Admin")
  const publishedAdmin = await ctx.admin.client.toolbox.publish(adminBox.id)
  expect(publishedAdmin.publishedVersion).toBe(2)

  const draft = await alice.client.toolbox.create(openToolboxInput())
  expect(draft).toMatchObject({ ownerID: alice.account.id, ownerName: "Alice" })
  await ctx.admin.client.user.update(alice.account.id, { name: "Alice Renamed" })
  expect((await alice.client.toolbox.get(draft.id)).ownerName).toBe("Alice Renamed")
  expect((await alice.client.toolbox.list()).find((box) => box.id === draft.id)?.ownerName).toBe("Alice Renamed")

  const edited = await alice.client.toolbox.update(draft.id, {
    ...openToolboxInput({ description: "Edited." }),
    expectedDraftVersion: 1,
  })
  expect(edited.draftVersion).toBe(2)
  expect((await alice.client.toolbox.validate(draft.id)).ok).toBe(true)

  await expect(bob.client.toolbox.update(draft.id, openToolboxInput())).rejects.toMatchObject({ status: 403 })
  await expect(bob.client.toolbox.remove(draft.id)).rejects.toMatchObject({ status: 403 })
  await expect(
    bob.client.toolbox.test(draft.id, { operation: "get_order", arguments: { id: "1" } }),
  ).rejects.toMatchObject({ status: 403 })
  await expect(alice.client.toolbox.publish(draft.id, {})).rejects.toMatchObject({ status: 403 })
  await expect(alice.client.toolbox.rollback(adminBox.id, { version: 2 })).rejects.toMatchObject({ status: 403 })
  await expect(alice.client.review.queue()).rejects.toMatchObject({ status: 403 })
  await expect(alice.client.audit.toolboxCalls()).rejects.toMatchObject({ status: 403 })

  const review1 = await alice.client.toolbox.submit(draft.id, {
    expectedDraftVersion: edited.draftVersion,
    note: "please",
  })
  expect(review1).toMatchObject({
    state: "pending",
    submitterID: alice.account.id,
    submitterName: "Alice Renamed",
    note: "please",
  })
  expect((await ctx.admin.client.review.queue({ state: "pending" })).map((record) => record.id)).toContain(review1.id)

  const third = await alice.client.toolbox.update(draft.id, {
    ...openToolboxInput({ description: "Changed." }),
    expectedDraftVersion: 2,
  })
  expect(third.draftVersion).toBe(3)
  expect((await alice.client.toolbox.reviews(draft.id)).find((record) => record.id === review1.id)?.state).toBe(
    "superseded",
  )
  const review2 = await alice.client.toolbox.submit(draft.id, { expectedDraftVersion: third.draftVersion })
  expect(review2.state).toBe("pending")
  await expect(
    ctx.admin.client.toolbox.approve(draft.id, review2.id, { expectedDraftVersion: 1 }),
  ).rejects.toMatchObject({ status: 409, fields: [{ path: ["expectedDraftVersion"] }] })
  await expect(
    ctx.admin.client.toolbox.approve(draft.id, review1.id, { expectedDraftVersion: third.draftVersion }),
  ).rejects.toMatchObject({ status: 400 })
  const approved = await ctx.admin.client.toolbox.approve(draft.id, review2.id, {
    expectedDraftVersion: third.draftVersion,
    note: "ok",
  })
  expect(approved.publishedVersion).toBe(4)
  expect(approved.review).toMatchObject({
    state: "approved",
    reviewerID: ctx.admin.account.id,
    reviewerName: "Admin",
    decisionNote: "ok",
  })

  // An admin cannot roll back a contributor-owned toolbox directly; versions and published version stay unchanged.
  const versionsBefore = await ctx.admin.client.toolbox.versions(draft.id)
  const refusedRollback = await ctx.admin.client.toolbox
    .rollback(draft.id, { version: 4 })
    .catch((cause: unknown) => cause)
  expect(refusedRollback).toMatchObject({ status: 400, message: expect.stringContaining("review") })
  expect(await ctx.admin.client.toolbox.versions(draft.id)).toEqual(versionsBefore)
  expect((await alice.client.toolbox.get(draft.id)).publishedVersion).toBe(approved.publishedVersion)

  const next = await alice.client.toolbox.update(draft.id, {
    ...openToolboxInput({ description: "Again." }),
    expectedDraftVersion: third.draftVersion,
  })
  const review3 = await alice.client.toolbox.submit(draft.id, { expectedDraftVersion: next.draftVersion })
  const rejected = await ctx.admin.client.toolbox.reject(draft.id, review3.id, {
    expectedDraftVersion: next.draftVersion,
    note: "no",
  })
  expect(rejected).toMatchObject({ state: "rejected", reviewerID: ctx.admin.account.id, decisionNote: "no" })
})

test("toolbox diff and lifecycle routes serve admins, owners and other contributors", async () => {
  const ctx = await setup()
  const alice = await userSession(ctx.url, ctx.identity, { email: "alice@example.test", name: "Alice" })
  const bob = await userSession(ctx.url, ctx.identity, { email: "bob@example.test", name: "Bob" })

  const draft = await alice.client.toolbox.create(openToolboxInput())
  const firstReview = await alice.client.toolbox.submit(draft.id, { expectedDraftVersion: draft.draftVersion })
  const first = await ctx.admin.client.toolbox.approve(draft.id, firstReview.id, {
    expectedDraftVersion: draft.draftVersion,
  })
  expect(first.publishedVersion).toBe(2)

  const listOrders = { ...orderOperation(), name: "list_orders", description: "List orders.", path: "/orders" }
  const changed = await alice.client.toolbox.update(draft.id, openToolboxInput({}, [orderOperation(), listOrders]))
  expect(changed.draftVersion).toBe(3)
  const secondReview = await alice.client.toolbox.submit(draft.id, { expectedDraftVersion: changed.draftVersion })
  const second = await ctx.admin.client.toolbox.approve(draft.id, secondReview.id, {
    expectedDraftVersion: changed.draftVersion,
  })
  expect(second.publishedVersion).toBe(4)
  expect((await alice.client.toolbox.version(draft.id, 4)).semver).toBe("0.2.0")

  await alice.client.toolbox.maintainers(draft.id, { maintainers: [alice.account.id], visibility: "org" })
  const diffPath = `/api/toolboxes/${draft.id}/versions/2/diff/4`
  const adminDiff = await httpJson(`${ctx.url}${diffPath}`, ctx.admin.token)
  const ownerDiff = await httpJson(`${ctx.url}${diffPath}`, alice.token)
  const contributorDiff = await httpJson(`${ctx.url}${diffPath}`, bob.token)
  for (const response of [adminDiff, ownerDiff, contributorDiff]) {
    expect(response.status).toBe(200)
    expect(Toolbox.Diff.parse(response.body)).toEqual({
      bump: "minor",
      tools: [{ toolName: "orders_list_orders", change: "added", reasons: ["New tool"], bump: "minor" }],
    })
  }
  expect((await httpJson(`${ctx.url}${diffPath}`)).status).toBe(401)
  expect((await httpJson(`${ctx.url}/api/toolboxes/${draft.id}/versions/0/diff/4`, alice.token)).status).toBe(400)
  expect((await httpJson(`${ctx.url}/api/toolboxes/${draft.id}/versions/2/diff/99`, alice.token)).status).toBe(404)

  for (const action of ["deprecate", "yank", "undeprecate"]) {
    const path = `${ctx.url}/api/toolboxes/${draft.id}/versions/2/${action}`
    expect((await httpJson(path, bob.token, "POST")).status).toBe(403)
    expect((await httpJson(path, undefined, "POST")).status).toBe(401)
  }

  const deprecated = await httpJson(`${ctx.url}/api/toolboxes/${draft.id}/versions/2/deprecate`, alice.token, "POST")
  expect(deprecated.status).toBe(200)
  expect(Toolbox.VersionDetail.parse(deprecated.body)).toMatchObject({
    version: 2,
    semver: "0.1.0",
    deprecatedAt: expect.any(String),
    yankedAt: null,
  })
  expect((await alice.client.toolbox.version(draft.id, 2)).deprecatedAt).toEqual(expect.any(String))

  const undeprecated = await httpJson(
    `${ctx.url}/api/toolboxes/${draft.id}/versions/2/undeprecate`,
    alice.token,
    "POST",
  )
  expect(undeprecated.status).toBe(200)
  expect(Toolbox.VersionDetail.parse(undeprecated.body).deprecatedAt).toBeNull()

  const yanked = await httpJson(`${ctx.url}/api/toolboxes/${draft.id}/versions/4/yank`, alice.token, "POST")
  expect(yanked.status).toBe(200)
  expect(Toolbox.VersionDetail.parse(yanked.body)).toMatchObject({
    version: 4,
    semver: "0.2.0",
    deprecatedAt: null,
    yankedAt: expect.any(String),
  })

  const adminDeprecated = await httpJson(
    `${ctx.url}/api/toolboxes/${draft.id}/versions/4/deprecate`,
    ctx.admin.token,
    "POST",
  )
  expect(adminDeprecated.status).toBe(200)
  expect(Toolbox.VersionDetail.parse(adminDeprecated.body).deprecatedAt).toEqual(expect.any(String))
  const adminUndeprecated = await httpJson(
    `${ctx.url}/api/toolboxes/${draft.id}/versions/4/undeprecate`,
    ctx.admin.token,
    "POST",
  )
  expect(adminUndeprecated.status).toBe(200)
  expect(Toolbox.VersionDetail.parse(adminUndeprecated.body).deprecatedAt).toBeNull()
  const adminYanked = await httpJson(`${ctx.url}/api/toolboxes/${draft.id}/versions/2/yank`, ctx.admin.token, "POST")
  expect(adminYanked.status).toBe(200)
  expect(Toolbox.VersionDetail.parse(adminYanked.body).yankedAt).toEqual(expect.any(String))

  const draftLifecycle = await httpJson(
    `${ctx.url}/api/toolboxes/${draft.id}/versions/1/deprecate`,
    alice.token,
    "POST",
  )
  expect(draftLifecycle.status).toBe(400)
  expect(draftLifecycle.body).toMatchObject({
    error: { code: "bad_request", message: expect.stringContaining("not a published version") },
  })
  expect((await httpJson(`${ctx.url}/api/toolboxes/${draft.id}/versions/99/yank`, alice.token, "POST")).status).toBe(
    404,
  )
  expect(
    (await httpJson(`${ctx.url}/api/toolboxes/${draft.id}/versions/nope/deprecate`, alice.token, "POST")).status,
  ).toBe(400)
  expect(
    (
      await httpJson(
        `${ctx.url}/api/toolboxes/tbx_00000000-0000-7000-8000-000000000099/versions/2/yank`,
        alice.token,
        "POST",
      )
    ).status,
  ).toBe(404)
})

test("per-user secrets are write-only, isolated, keyring-gated and redacted", async () => {
  const api = capture()
  const ctx = await setup({ keyring: KEYRING, env: { ENV_ONLY_TOKEN: "env-secret-value" } })
  const alice = await userSession(ctx.url, ctx.identity, { email: "alice@example.test", name: "Alice" })
  const bob = await userSession(ctx.url, ctx.identity, { email: "bob@example.test", name: "Bob" })

  const secretValue = "very-private-order-token"
  const put = await alice.client.secret.put("ORDERS_TOKEN", { value: secretValue })
  expect(put).toMatchObject({ name: "ORDERS_TOKEN", updatedAt: expect.any(String) })
  expect(JSON.stringify(put)).not.toContain(secretValue)
  const listed = await alice.client.secret.list()
  expect(listed).toEqual([{ name: "ORDERS_TOKEN", updatedAt: put.updatedAt, revision: 1 }])
  expect(JSON.stringify(listed)).not.toContain(secretValue)
  expect(await bob.client.secret.list()).toEqual([])
  await bob.client.secret.put("ORDERS_TOKEN", { value: "bob-private-token" })
  expect((await bob.client.secret.list()).map((metadata) => metadata.name)).toEqual(["ORDERS_TOKEN"])
  await expect(alice.client.secret.put("bad-name", { value: "x" })).rejects.toMatchObject({ status: 400 })

  const box = await alice.client.toolbox.create(toolboxInput({}, "ORDERS_TOKEN", api.url))
  const tested = await alice.client.toolbox.test(box.id, {
    operation: "get_order",
    arguments: { id: "42" },
    confirm: false,
  })
  expect(tested).toMatchObject({ passed: true })
  expect(JSON.stringify(tested)).not.toContain(secretValue)
  expect(api.seen.at(-1)?.auth).toBe(`Bearer ${secretValue}`)
  expect(JSON.stringify(await alice.client.toolbox.get(box.id))).not.toContain(secretValue)
  expect(JSON.stringify(await alice.client.toolbox.versions(box.id))).not.toContain(secretValue)
  expect(JSON.stringify(await alice.client.toolbox.version(box.id, 1))).not.toContain(secretValue)

  const envBox = await alice.client.toolbox.create(
    toolboxInput({ name: "envbox", prefix: "envbox" }, "ENV_ONLY_TOKEN", api.url),
  )
  const refused = await alice.client.toolbox.test(envBox.id, {
    operation: "get_order",
    arguments: { id: "1" },
    confirm: false,
  })
  expect(refused).toMatchObject({
    passed: false,
    error: expect.stringContaining("not set for this toolbox owner"),
  })

  await alice.client.secret.remove("ORDERS_TOKEN")
  expect(await alice.client.secret.list()).toEqual([])
  expect((await bob.client.secret.list()).map((metadata) => metadata.name)).toEqual(["ORDERS_TOKEN"])
  await expect(alice.client.secret.remove("ORDERS_TOKEN")).rejects.toMatchObject({ status: 404 })
})

test("secret writes are refused clearly without a keyring", async () => {
  const ctx = await setup()
  const alice = await userSession(ctx.url, ctx.identity, { email: "alice@example.test", name: "Alice" })
  const error = await alice.client.secret
    .put("ORDERS_TOKEN", { value: "a-valid-secret-value" })
    .catch((cause: unknown) => cause)
  expect(error).toMatchObject({ status: 400, message: expect.stringContaining("secret keyring") })
  expect(await alice.client.secret.list()).toEqual([])
})

test("admin manages model providers, agents can select them and API keys stay write-only", async () => {
  const apiKey = "sk-server-provider-secret"
  const ctx = await setup({ keyring: KEYRING })
  const alice = await userSession(ctx.url, ctx.identity, { email: "alice@example.test", name: "Alice" })

  const created = await ctx.admin.client.provider.create({
    name: "OpenAI",
    models: ["provider-model", "provider-model-2"],
    baseUrl: "http://127.0.0.1:1/v1",
    apiKey,
  })
  expect(created).toMatchObject({
    name: "OpenAI",
    models: ["provider-model", "provider-model-2"],
    baseUrl: "http://127.0.0.1:1/v1",
    createdAt: expect.any(String),
    updatedAt: expect.any(String),
  })
  expect(created).not.toHaveProperty("apiKey")
  expect(JSON.stringify(created)).not.toContain(apiKey)
  const listed = await ctx.admin.client.provider.list()
  expect(listed).toEqual([created])
  expect(JSON.stringify(listed)).not.toContain(apiKey)
  const got = await ctx.admin.client.provider.get(created.id)
  expect(got).toEqual(created)
  expect(JSON.stringify(got)).not.toContain(apiKey)

  const updated = await ctx.admin.client.provider.update(created.id, {
    name: "OpenAI updated",
    apiKey,
    models: ["provider-model-2"],
    revision: created.revision,
  })
  expect(updated).toMatchObject({ id: created.id, name: "OpenAI updated", models: ["provider-model-2"] })
  expect(updated).not.toHaveProperty("baseUrl")
  expect(JSON.stringify(updated)).not.toContain(apiKey)

  expect(await alice.client.provider.list()).toEqual([updated])
  expect(await alice.client.provider.get(created.id)).toEqual(updated)
  await expect(
    alice.client.provider.create({ name: "Other", models: ["m"], apiKey: "sk-contributor-secret" }),
  ).rejects.toMatchObject({ status: 403 })
  await expect(
    alice.client.provider.update(created.id, { name: "Other", models: ["m"], revision: updated.revision }),
  ).rejects.toMatchObject({
    status: 403,
  })
  await expect(alice.client.provider.remove(created.id)).rejects.toMatchObject({ status: 403 })

  await expect(
    ctx.admin.client.agent.create({
      name: "broken",
      provider: "prv_00000000-0000-7000-8000-000000000099",
    }),
  ).rejects.toMatchObject({ status: 400, message: expect.stringContaining("Unknown model provider") })

  const agent = await ctx.admin.client.agent.create({
    name: "runner",
    provider: updated.id,
    model: "provider-model-2",
  })
  expect(agent.provider).toBe(updated.id)
  expect(agent.model).toBe("provider-model-2")
  expect(await ctx.admin.client.agent.get(agent.id)).toMatchObject({
    errors: [],
    spec: { provider: updated.id, model: "provider-model-2" },
  })
  await expect(ctx.admin.client.provider.remove(updated.id)).rejects.toMatchObject({
    status: 400,
    message: expect.stringContaining("Used by agents: runner"),
  })
  await ctx.admin.client.agent.remove(agent.id)
  await ctx.admin.client.provider.remove(updated.id)
  await expect(ctx.admin.client.provider.get(updated.id)).rejects.toMatchObject({ status: 404 })
  await expect(ctx.admin.client.provider.remove(updated.id)).rejects.toMatchObject({ status: 404 })
})

test("audit export is admin-only, has document headers and never leaks secrets", async () => {
  const api = capture()
  const ctx = await setup({
    keyring: KEYRING,
    script: [{ calls: [{ name: "orders_get_order", arguments: { id: "42" } }] }, { text: "Done." }],
  })
  const alice = await userSession(ctx.url, ctx.identity, { email: "alice@example.test", name: "Alice" })
  const secretValue = "audit-private-secret"
  await ctx.admin.client.secret.put("ORDERS_TOKEN", { value: secretValue })
  const box = await ctx.admin.client.toolbox.create(toolboxInput({}, "ORDERS_TOKEN", api.url))
  await ctx.admin.client.toolbox.publish(box.id)
  const agent = await ctx.admin.client.agent.create({
    name: "runner",
    tools: [{ toolbox: box.id, version: 2, tools: ["get_order"] }],
  })
  const run = await ctx.admin.client.run.create({ task: "look up order 42", agentID: agent.id })
  await ctx.admin.client.run.events(run.id, { onEvent() {} })

  await expect(alice.client.audit.toolboxCalls()).rejects.toMatchObject({ status: 403 })
  expect((await fetch(`${ctx.url}/api/audit/toolbox-calls`)).status).toBe(401)
  const response = await fetch(`${ctx.url}/api/audit/toolbox-calls?toolboxID=${box.id}`, {
    headers: { authorization: `Bearer ${ctx.admin.token}` },
  })
  expect(response.status).toBe(200)
  expect(response.headers.get("content-disposition")).toMatch(/^attachment; filename="toolbox-audit-.*\.json"$/)
  expect(response.headers.get("cache-control")).toBe("no-store")
  const body = (await response.json()) as { generatedAt: string; items: Record<string, unknown>[]; truncated: boolean }
  expect(body.truncated).toBe(false)
  expect(body.items.length).toBeGreaterThan(0)
  expect(body.items[0]).toMatchObject({
    runID: run.id,
    tool: "orders_get_order",
    toolboxID: box.id,
    toolboxVersion: 2,
    targets: ["127.0.0.1"],
    approval: "allowed",
    outcome: "ok",
  })
  expect(JSON.stringify(body)).not.toContain(secretValue)
  expect((await ctx.admin.client.audit.toolboxCalls({ toolboxID: box.id })).items.length).toBe(body.items.length)
  const bad = await fetch(`${ctx.url}/api/audit/toolbox-calls?limit=0`, {
    headers: { authorization: `Bearer ${ctx.admin.token}` },
  })
  expect(bad.status).toBe(400)
})

test("sessions use Settings.Info lifetimes, slide idle expiry at most every five minutes, and reject expired sessions", async () => {
  const ctx = await setup()
  const defaults = await ctx.admin.client.settings.get()
  expect(defaults.session).toEqual({ idleTimeoutSeconds: 24 * 60 * 60, absoluteTimeoutSeconds: 7 * 24 * 60 * 60 })

  const loginJar = cookieJar(ctx.url)
  expect(
    (
      await loginJar.request("/api/auth/login", {
        body: { email: ADMIN.email, password: ADMIN.password },
        origin: ctx.url,
      })
    ).status,
  ).toBe(200)
  const stored = (await ctx.identity.session(Session.hashToken(loginJar.cookie("xone_session")!)))!
  expect(Date.parse(stored.expiresAt) - Date.parse(stored.createdAt)).toBe(7 * 24 * 60 * 60 * 1000)
  expect(Date.parse(stored.idleExpiresAt) - Date.parse(stored.createdAt)).toBe(24 * 60 * 60 * 1000)

  const now = Date.now()
  const slidingToken = "sliding-refresh-token"
  const slidingHash = Session.hashToken(slidingToken)
  await ctx.identity.createSession({
    tokenHash: slidingHash,
    userID: ctx.admin.account.id,
    createdAt: new Date(now - 10 * 60 * 1000).toISOString(),
    lastSeenAt: new Date(now - 6 * 60 * 1000).toISOString(),
    idleExpiresAt: new Date(now + 10 * 60 * 1000).toISOString(),
    expiresAt: new Date(now + 6 * 24 * 60 * 60 * 1000).toISOString(),
    ip: "127.0.0.1",
    userAgent: "TestAgent/1",
  })
  expect((await fetch(`${ctx.url}/api/auth/me`, { headers: { authorization: `Bearer ${slidingToken}` } })).status).toBe(
    200,
  )
  const touched = (await ctx.identity.session(slidingHash))!
  expect(touched.userAgent).toBe("TestAgent/1")
  expect(Date.parse(touched.lastSeenAt)).toBeGreaterThan(Date.parse(new Date(now - 6 * 60 * 1000).toISOString()))
  expect(Date.parse(touched.idleExpiresAt) - Date.parse(touched.lastSeenAt)).toBe(24 * 60 * 60 * 1000)

  // A second request inside the five-minute window must not write the session again.
  expect((await fetch(`${ctx.url}/api/auth/me`, { headers: { authorization: `Bearer ${slidingToken}` } })).status).toBe(
    200,
  )
  expect(await ctx.identity.session(slidingHash)).toEqual(touched)

  const recentToken = "recent-active-token"
  const recentHash = Session.hashToken(recentToken)
  await ctx.identity.createSession({
    tokenHash: recentHash,
    userID: ctx.admin.account.id,
    createdAt: new Date(now - 60 * 1000).toISOString(),
    lastSeenAt: new Date(now - 60 * 1000).toISOString(),
    idleExpiresAt: new Date(now + 60 * 1000).toISOString(),
    expiresAt: new Date(now + 24 * 60 * 60 * 1000).toISOString(),
  })
  const recentBefore = await ctx.identity.session(recentHash)
  expect((await fetch(`${ctx.url}/api/auth/me`, { headers: { authorization: `Bearer ${recentToken}` } })).status).toBe(
    200,
  )
  expect(await ctx.identity.session(recentHash)).toEqual(recentBefore)

  const idleExpiredToken = "idle-expired-token"
  const idleExpiredHash = Session.hashToken(idleExpiredToken)
  await ctx.identity.createSession({
    tokenHash: idleExpiredHash,
    userID: ctx.admin.account.id,
    createdAt: new Date(now - 60 * 60 * 1000).toISOString(),
    lastSeenAt: new Date(now - 60 * 60 * 1000).toISOString(),
    idleExpiresAt: new Date(now - 1000).toISOString(),
    expiresAt: new Date(now + 24 * 60 * 60 * 1000).toISOString(),
  })
  expect(
    (await fetch(`${ctx.url}/api/auth/me`, { headers: { authorization: `Bearer ${idleExpiredToken}` } })).status,
  ).toBe(401)
  expect(await ctx.identity.session(idleExpiredHash)).toBeUndefined()

  // Admin-editable settings apply to new sessions, sliding refresh and the absolute cap.
  const current = await ctx.admin.client.settings.get()
  const saved = await ctx.admin.client.settings.update({
    ...current,
    session: { idleTimeoutSeconds: 120, absoluteTimeoutSeconds: 3600 },
  })
  expect(saved.session).toEqual({ idleTimeoutSeconds: 120, absoluteTimeoutSeconds: 3600 })
  const customJar = cookieJar(ctx.url)
  expect(
    (
      await customJar.request("/api/auth/login", {
        body: { email: ADMIN.email, password: ADMIN.password },
        origin: ctx.url,
      })
    ).status,
  ).toBe(200)
  const customStored = (await ctx.identity.session(Session.hashToken(customJar.cookie("xone_session")!)))!
  expect(Date.parse(customStored.idleExpiresAt) - Date.parse(customStored.createdAt)).toBe(120 * 1000)
  expect(Date.parse(customStored.expiresAt) - Date.parse(customStored.createdAt)).toBe(3600 * 1000)

  const customSlidingToken = "custom-sliding-token"
  const customSlidingHash = Session.hashToken(customSlidingToken)
  const customNow = Date.now()
  await ctx.identity.createSession({
    tokenHash: customSlidingHash,
    userID: ctx.admin.account.id,
    createdAt: new Date(customNow - 10 * 60 * 1000).toISOString(),
    lastSeenAt: new Date(customNow - 6 * 60 * 1000).toISOString(),
    idleExpiresAt: new Date(customNow + 10 * 60 * 1000).toISOString(),
    expiresAt: new Date(customNow + 60 * 60 * 1000).toISOString(),
  })
  expect(
    (await fetch(`${ctx.url}/api/auth/me`, { headers: { authorization: `Bearer ${customSlidingToken}` } })).status,
  ).toBe(200)
  const customTouched = (await ctx.identity.session(customSlidingHash))!
  expect(Date.parse(customTouched.idleExpiresAt) - Date.parse(customTouched.lastSeenAt)).toBe(120 * 1000)

  const absoluteToken = "absolute-expired-token"
  const absoluteHash = Session.hashToken(absoluteToken)
  await ctx.identity.createSession({
    tokenHash: absoluteHash,
    userID: ctx.admin.account.id,
    createdAt: new Date(customNow - 3601 * 1000).toISOString(),
    lastSeenAt: new Date(customNow).toISOString(),
    idleExpiresAt: new Date(customNow + 60 * 1000).toISOString(),
    expiresAt: new Date(customNow + 60 * 60 * 1000).toISOString(),
  })
  expect(
    (await fetch(`${ctx.url}/api/auth/me`, { headers: { authorization: `Bearer ${absoluteToken}` } })).status,
  ).toBe(401)
  expect(await ctx.identity.session(absoluteHash)).toBeUndefined()
})

test("session management lists own sessions without tokens, revokes by opaque ID, and revokes other sessions", async () => {
  const ctx = await setup()
  expect((await fetch(`${ctx.url}/api/auth/sessions`)).status).toBe(401)
  expect((await fetch(`${ctx.url}/api/auth/sessions/sid_x`, { method: "DELETE" })).status).toBe(401)
  expect((await fetch(`${ctx.url}/api/auth/sessions/revoke-others`, { method: "POST" })).status).toBe(401)

  const secondToken = await tokenFor(ctx.url, ADMIN.email, ADMIN.password)
  const alice = await userSession(ctx.url, ctx.identity, { email: "alice@example.test", name: "Alice" })

  // Each helper sign-in created one cookie session and minted one PAT.
  const listed = await ctx.admin.client.auth.sessions()
  expect(listed).toHaveLength(2)
  for (const session of listed) {
    expect(Object.keys(session).toSorted()).toEqual([
      "createdAt",
      "current",
      "expiresAt",
      "id",
      "idleExpiresAt",
      "ip",
      "lastSeenAt",
      "userAgent",
    ])
  }
  const serialized = JSON.stringify(listed)
  for (const secret of [
    ctx.admin.token,
    secondToken,
    Session.hashToken(ctx.admin.token),
    Session.hashToken(secondToken),
  ]) {
    expect(serialized).not.toContain(secret)
  }
  expect(listed.some((session) => session.current)).toBe(false)
  const currentId = listed[0]!.id
  expect(currentId).not.toBe(Session.hashToken(ctx.admin.token))

  // A real cookie session marks itself current; a session bearer token does the same.
  const jar = cookieJar(ctx.url)
  expect(
    (
      await jar.request("/api/auth/login", {
        body: { email: ADMIN.email, password: ADMIN.password },
        origin: ctx.url,
      })
    ).status,
  ).toBe(200)
  const cookie = jar.cookie("xone_session")!
  const withCookie = (await (await jar.request("/api/auth/sessions")).json()) as Auth.Session[]
  expect(withCookie).toHaveLength(3)
  const current = withCookie.find((session) => session.current)!
  expect(current.id).not.toBe(Session.hashToken(cookie))
  const bySessionBearer = (await (
    await fetch(`${ctx.url}/api/auth/sessions`, { headers: { authorization: `Bearer ${cookie}` } })
  ).json()) as Auth.Session[]
  expect(bySessionBearer.filter((session) => session.current).map((session) => session.id)).toEqual([current.id])
  const other = withCookie.find((session) => !session.current)!

  const aliceList = await alice.client.auth.sessions()
  expect(aliceList).toHaveLength(1)
  expect(aliceList[0]!.current).toBe(false)
  expect(aliceList.map((session) => session.id)).not.toContain(current.id)
  expect(aliceList.map((session) => session.id)).not.toContain(other.id)

  const foreign = await fetch(`${ctx.url}/api/auth/sessions/${current.id}`, {
    method: "DELETE",
    headers: { authorization: `Bearer ${alice.token}` },
  })
  expect(foreign.status).toBe(404)
  expect((await fetch(`${ctx.url}/api/auth/me`, { headers: { authorization: `Bearer ${secondToken}` } })).status).toBe(
    200,
  )

  const byHash = await fetch(`${ctx.url}/api/auth/sessions/${Session.hashToken(secondToken)}`, {
    method: "DELETE",
    headers: { authorization: `Bearer ${ctx.admin.token}` },
  })
  expect(byHash.status).toBe(404)

  // Revoking a cookie session ends that cookie, while PATs stay usable on their own.
  const otherJar = cookieJar(ctx.url)
  await otherJar.request("/api/auth/login", {
    body: { email: ADMIN.email, password: ADMIN.password },
    origin: ctx.url,
  })
  const otherSession = ((await (await otherJar.request("/api/auth/sessions")).json()) as Auth.Session[]).find(
    (session) => session.current,
  )!
  const revoke = await fetch(`${ctx.url}/api/auth/sessions/${otherSession.id}`, {
    method: "DELETE",
    headers: { authorization: `Bearer ${ctx.admin.token}` },
  })
  expect(revoke.status).toBe(204)
  expect((await otherJar.request("/api/auth/me")).status).toBe(401)
  expect((await fetch(`${ctx.url}/api/auth/me`, { headers: { authorization: `Bearer ${secondToken}` } })).status).toBe(
    200,
  )
  expect(
    (await fetch(`${ctx.url}/api/auth/me`, { headers: { authorization: `Bearer ${ctx.admin.token}` } })).status,
  ).toBe(200)
  expect((await ctx.admin.client.auth.sessions()).some((session) => session.current)).toBe(false)

  const thirdJar = cookieJar(ctx.url)
  await thirdJar.request("/api/auth/login", {
    body: { email: ADMIN.email, password: ADMIN.password },
    origin: ctx.url,
  })
  const revokedOthers = await jar.request("/api/auth/sessions/revoke-others", {
    method: "POST",
    origin: ctx.url,
  })
  expect(revokedOthers.status).toBe(204)
  expect((await jar.request("/api/auth/me")).status).toBe(200)
  expect((await thirdJar.request("/api/auth/me")).status).toBe(401)
  expect((await fetch(`${ctx.url}/api/auth/me`, { headers: { authorization: `Bearer ${secondToken}` } })).status).toBe(
    200,
  )
  expect(
    (await fetch(`${ctx.url}/api/auth/me`, { headers: { authorization: `Bearer ${ctx.admin.token}` } })).status,
  ).toBe(200)
  expect((await alice.client.auth.me()).email).toBe("alice@example.test")
  expect((await alice.client.auth.sessions()).map((session) => session.current)).toEqual([false])
})
