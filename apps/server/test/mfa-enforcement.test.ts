import { afterEach, expect, setSystemTime, test } from "bun:test"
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
import { Settings } from "@xone/contracts/settings"

import { Middleware } from "../src/auth/middleware"
import { Policy } from "../src/auth/policy"
import { Totp } from "../src/auth/totp"
import { Server } from "../src/server"
import { adminSession, cookieJar, seedUser, tokenFor, userSession } from "./lib/client"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  setSystemTime()
  await Promise.all(cleanup.splice(0).map((stop) => stop()))
})

const KEY = Buffer.alloc(32, 17).toString("base64")
const KEYRING = { active: "k1", keys: { k1: KEY } }
const PASSWORD = "enforcement-password-123"

async function setup() {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-enforcement-server-"))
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
    secretKeyring: KEYRING,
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
  return { app, identity, url: server.url.origin }
}

function bearer(token: string) {
  return { authorization: `Bearer ${token}` }
}

function post(url: string, pathname: string, body?: unknown, headers: Record<string, string> = {}) {
  return fetch(`${url}${pathname}`, {
    method: "POST",
    headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

test("policy: recent and admin-recent cover the sensitive routes", () => {
  expect(Policy.MATRIX["secret.put"]).toBe("recent")
  expect(Policy.MATRIX["secret.remove"]).toBe("recent")
  expect(Policy.MATRIX["secret.list"]).toBe("authenticated")
  expect(Policy.MATRIX["user.list"]).toBe("admin-recent")
  expect(Policy.MATRIX["user.invite"]).toBe("admin-recent")
  expect(Policy.MATRIX["user.update"]).toBe("admin-recent")
  expect(Policy.MATRIX["user.resetLink"]).toBe("admin-recent")
  expect(Policy.MATRIX["settings.update"]).toBe("admin-recent")
  expect(Policy.MATRIX["auth.reauth"]).toBe("authenticated")
  expect(Policy.MATRIX["auth.mfaEnroll"]).toBe("recent")
  expect(Policy.MATRIX["auth.mfaConfirm"]).toBe("recent")
  expect(Policy.MATRIX["auth.mfaDisable"]).toBe("recent")
  expect(Policy.MATRIX["auth.passkeyRegisterOptions"]).toBe("recent")
  expect(Policy.MATRIX["auth.passkeyRegister"]).toBe("recent")
  expect(Policy.MATRIX["auth.passkeyRemove"]).toBe("recent")
  expect(Policy.MATRIX["auth.unlinkIdentity"]).toBe("recent")
  expect(Settings.Info.parse({}).mfa).toEqual({ requireForAdmins: false, requireForEveryone: false, graceDays: 7 })
  expect(Middleware.RECENT_WINDOW_MS).toBe(10 * 60_000)
})

const BUILDING_WRITES = [
  "provider.create",
  "provider.update",
  "provider.remove",
  "toolbox.publish",
  "toolbox.rollback",
  "toolbox.approve",
]

const WORKSPACE_WRITES = [
  "agent.create",
  "agent.import",
  "trigger.create",
  "trigger.update",
  "trigger.rotate",
  "agentKey.create",
  "registry.create",
  "registry.import",
  "workspace.setMembers",
  "workspace.invite",
]

test("policy: agent-building writes require recent admin authentication", async () => {
  for (const key of BUILDING_WRITES) expect(Policy.MATRIX[key], key).toBe("admin-recent")
  for (const key of WORKSPACE_WRITES) expect(Policy.MATRIX[key], key).toBe("recent")
  expect(Policy.MATRIX["agent.list"]).toBe("authenticated")
  expect(Policy.MATRIX["agent.get"]).toBe("authenticated")
  expect(Policy.MATRIX["agent.update"]).toBe("authenticated")
  expect(Policy.MATRIX["agent.remove"]).toBe("authenticated")
  expect(Policy.MATRIX["registry.update"]).toBe("authenticated")
  expect(Policy.MATRIX["trigger.list"]).toBe("authenticated")
  expect(Policy.MATRIX["provider.list"]).toBe("authenticated")
  expect(Policy.MATRIX["registry.list"]).toBe("authenticated")

  const ctx = await setup()
  const admin = await adminSession(ctx.url, ctx.identity)
  const routes = Policy.all().filter((route) => BUILDING_WRITES.includes(route.key))
  expect(routes.map((route) => route.key).toSorted()).toEqual(BUILDING_WRITES.toSorted())

  try {
    setSystemTime(Date.now() + 11 * 60_000)
    for (const route of routes) {
      const response = await fetch(`${ctx.url}${route.path.replace(/:\w+/g, "sample")}`, {
        method: route.method,
        headers: bearer(admin.token),
      })
      expect(response.status, route.key).toBe(401)
      expect(await response.json(), route.key).toMatchObject({ error: { code: "reauth_required" } })
    }
  } finally {
    setSystemTime()
  }
})

test("sensitive routes require a sign-in within 10 minutes and auth.reauth refreshes it", async () => {
  const ctx = await setup()
  const admin = await adminSession(ctx.url, ctx.identity)
  const contributor = await userSession(ctx.url, ctx.identity, {
    email: "recent@example.test",
    password: PASSWORD,
  })

  try {
    setSystemTime(Date.now() + 11 * 60_000)

    const staleSecret = await fetch(`${ctx.url}/api/secrets/TOKEN`, {
      method: "PUT",
      headers: { "content-type": "application/json", ...bearer(contributor.token) },
      body: JSON.stringify({ value: "secret-value" }),
    })
    expect(staleSecret.status).toBe(401)
    expect(await staleSecret.json()).toMatchObject({ error: { code: "reauth_required" } })

    const staleList = await fetch(`${ctx.url}/api/secrets`, { headers: bearer(contributor.token) })
    expect(staleList.status).toBe(200)

    const staleUsers = await fetch(`${ctx.url}/api/users`, { headers: bearer(admin.token) })
    expect(staleUsers.status).toBe(401)
    expect(await staleUsers.json()).toMatchObject({ error: { code: "reauth_required" } })

    const contributorUsers = await fetch(`${ctx.url}/api/users`, { headers: bearer(contributor.token) })
    expect(contributorUsers.status).toBe(403)

    const staleSettings = await fetch(`${ctx.url}/api/settings`, {
      method: "PUT",
      headers: { "content-type": "application/json", ...bearer(admin.token) },
      body: JSON.stringify(await (await fetch(`${ctx.url}/api/settings`, { headers: bearer(admin.token) })).json()),
    })
    expect(staleSettings.status).toBe(401)
    expect(await staleSettings.json()).toMatchObject({ error: { code: "reauth_required" } })

    const staleEnroll = await post(ctx.url, "/api/auth/mfa/enroll", undefined, bearer(admin.token))
    expect(staleEnroll.status).toBe(401)
    expect(await staleEnroll.json()).toMatchObject({ error: { code: "reauth_required" } })

    const wrong = await post(ctx.url, "/api/auth/reauth", { password: "wrong-password" }, bearer(admin.token))
    expect(wrong.status).toBe(401)

    const reauth = await post(ctx.url, "/api/auth/reauth", { password: admin.password }, bearer(admin.token))
    expect(reauth.status).toBe(200)
    const refreshed = (await reauth.json()) as Auth.ReauthResult
    expect(Date.parse(refreshed.authenticatedAt)).toBeGreaterThan(0)

    const users = await fetch(`${ctx.url}/api/users`, { headers: bearer(admin.token) })
    expect(users.status).toBe(200)

    const contributorReauth = await post(
      ctx.url,
      "/api/auth/reauth",
      { password: contributor.password },
      bearer(contributor.token),
    )
    expect(contributorReauth.status).toBe(200)
    const saved = await fetch(`${ctx.url}/api/secrets/TOKEN`, {
      method: "PUT",
      headers: { "content-type": "application/json", ...bearer(contributor.token) },
      body: JSON.stringify({ value: "secret-value" }),
    })
    expect(saved.status).toBe(200)
  } finally {
    setSystemTime()
  }
})

test("auth.reauth requires an MFA code when TOTP is enrolled", async () => {
  const ctx = await setup()
  const seeded = await seedUser(ctx.identity, { email: "mfa-recent@example.test", password: PASSWORD })
  const token = await tokenFor(ctx.url, seeded.account.email, PASSWORD)
  const started = await post(ctx.url, "/api/auth/mfa/enroll", undefined, bearer(token))
  expect(started.status).toBe(200)
  const enrollment = (await started.json()) as Auth.MfaEnrollResult
  const step = Totp.stepAt()
  const confirmed = await post(
    ctx.url,
    "/api/auth/mfa/confirm",
    { code: Totp.code(enrollment.secret, step) },
    bearer(token),
  )
  expect(confirmed.status).toBe(200)

  try {
    setSystemTime(Date.now() + 11 * 60_000)
    const missing = await post(ctx.url, "/api/auth/reauth", { password: PASSWORD }, bearer(token))
    expect(missing.status).toBe(401)
    const wrong = await post(ctx.url, "/api/auth/reauth", { password: PASSWORD, code: "000000" }, bearer(token))
    expect(wrong.status).toBe(401)
    const ok = await post(
      ctx.url,
      "/api/auth/reauth",
      { password: PASSWORD, code: Totp.code(enrollment.secret, Totp.stepAt()) },
      bearer(token),
    )
    expect(ok.status).toBe(200)
    const put = await fetch(`${ctx.url}/api/secrets/TOKEN`, {
      method: "PUT",
      headers: { "content-type": "application/json", ...bearer(token) },
      body: JSON.stringify({ value: "secret-value" }),
    })
    expect(put.status).toBe(200)
  } finally {
    setSystemTime()
  }
})

test("MFA enforcement blocks enrollment-scoped routes after the grace period until enrollment", async () => {
  const ctx = await setup()
  const admin = await adminSession(ctx.url, ctx.identity)
  const old = await seedUser(ctx.identity, { email: "old@example.test", password: PASSWORD })
  const oldCreatedAt = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString()
  await ctx.identity.updateUser({ ...old.account, createdAt: oldCreatedAt })

  const current = await admin.client.settings.get()
  const saved = await admin.client.settings.update({
    ...current,
    mfa: { requireForAdmins: true, requireForEveryone: false, graceDays: 7 },
  })
  expect(saved.mfa).toEqual({ requireForAdmins: true, requireForEveryone: false, graceDays: 7 })

  // Admin-only enforcement leaves contributors alone.
  const contributor = await tokenFor(ctx.url, old.account.email, PASSWORD)
  expect((await fetch(`${ctx.url}/api/agents`, { headers: bearer(contributor) })).status).toBe(200)

  await admin.client.settings.update({
    ...(await admin.client.settings.get()),
    mfa: { requireForAdmins: false, requireForEveryone: true, graceDays: 7 },
  })

  // Next sign-in gets a session, but only enrollment and sign-out routes work.
  const jar = cookieJar(ctx.url)
  const login = await jar.request("/api/auth/login", {
    body: { email: old.account.email, password: PASSWORD },
    origin: ctx.url,
  })
  expect(login.status).toBe(200)
  const token = jar.cookie("xone_session")!
  expect(token).toBeTruthy()
  expect((await fetch(`${ctx.url}/api/auth/me`, { headers: bearer(token) })).status).toBe(200)
  const blocked = await fetch(`${ctx.url}/api/agents`, { headers: bearer(token) })
  expect(blocked.status).toBe(403)
  expect(await blocked.json()).toMatchObject({ error: { code: "mfa_enrollment_required" } })

  const started = await post(ctx.url, "/api/auth/mfa/enroll", undefined, bearer(token))
  expect(started.status).toBe(200)
  const enrollment = (await started.json()) as Auth.MfaEnrollResult
  const confirmed = await post(
    ctx.url,
    "/api/auth/mfa/confirm",
    { code: Totp.code(enrollment.secret, Totp.stepAt()) },
    bearer(token),
  )
  expect(confirmed.status).toBe(200)

  expect((await fetch(`${ctx.url}/api/agents`, { headers: bearer(token) })).status).toBe(200)
})

test("accounts still inside the MFA grace period keep normal access", async () => {
  const ctx = await setup()
  const admin = await adminSession(ctx.url, ctx.identity)
  await admin.client.settings.update({
    ...(await admin.client.settings.get()),
    mfa: { requireForAdmins: true, requireForEveryone: true, graceDays: 7 },
  })
  expect((await admin.client.settings.get()).mfa).toEqual({
    requireForAdmins: true,
    requireForEveryone: true,
    graceDays: 7,
  })
  const fresh = await userSession(ctx.url, ctx.identity, { email: "fresh@example.test", password: PASSWORD })
  expect((await fetch(`${ctx.url}/api/agents`, { headers: bearer(fresh.token) })).status).toBe(200)
})
