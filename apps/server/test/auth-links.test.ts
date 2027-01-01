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
import type { Mailer } from "@xone/builder/mailer"
import { RegistryStore } from "@xone/builder/registry-store"
import { SecretStore } from "@xone/builder/secret-store"
import { ToolboxStore } from "@xone/builder/toolbox-store"
import { Client } from "@xone/contracts/client"
import { Id } from "@xone/contracts/id"

import { Session } from "../src/auth/session"
import { Server } from "../src/server"
import { adminSession, seedUser, tokenFor, userSession } from "./lib/client"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((stop) => stop()))
})

function tokenFromLink(link: string) {
  const token = new URL(link).searchParams.get("token")
  if (!token) throw new Error("The link has no token")
  return token
}

async function waitFor(check: () => boolean, timeoutMs = 2000) {
  const started = Date.now()
  while (!check()) {
    if (Date.now() - started > timeoutMs) throw new Error("Timed out waiting for the condition")
    await Bun.sleep(5)
  }
}

function captureMailer() {
  const sent: Mailer.Message[] = []
  const mailer: Mailer.Port = {
    send: async (message) => void sent.push(message),
  }
  return { sent, mailer }
}

async function setup(options: { mailer?: Mailer.Port; publicUrl?: string } = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-auth-links-"))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const artifacts = Artifacts.create({ store: ArtifactStore.memory(), files, writes: true })
  const identity = IdentityStore.memory()
  const audit = AuditStore.memory()
  const application = await Server.compose(config, {
    newInstallMode: "observe",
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
    mailer: options.mailer,
    publicUrl: options.publicUrl,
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
  return { app, identity, audit, url, admin, public: Client.create({ baseUrl: url }) }
}

// 30 s: production argon2id hashing, over 1 s per operation on a loaded machine.
test("invite links create a passwordless account, store only a hashed 48h token, and accept once", async () => {
  const ctx = await setup({ publicUrl: "https://app.example.test" })
  const invited = await ctx.admin.client.user.invite({
    email: " New.User@Example.test ",
    name: "New User",
    role: "contributor",
  })
  expect(invited.user).toMatchObject({ email: "new.user@example.test", name: "New User", role: "contributor" })
  expect(JSON.stringify(invited)).not.toContain("passwordHash")
  expect(invited.link).toBe(`https://app.example.test/accept-invite?token=${tokenFromLink(invited.link)}`)
  const token = tokenFromLink(invited.link)
  expect(token).toMatch(/^xone_invite_/)
  expect(JSON.stringify(invited).split(token)).toHaveLength(2)

  const account = await ctx.identity.userByEmail("new.user@example.test")
  expect(account?.passwordHash).toBeNull()
  const hash = Session.hashToken(token)
  const stored = await ctx.identity.authToken(hash)
  expect(stored).toMatchObject({ userID: account!.id, kind: "invite", tokenHash: hash })
  expect(Id.AuthToken.safeParse(stored!.id).success).toBe(true)
  expect(Date.parse(stored!.expiresAt) - Date.parse(stored!.createdAt)).toBe(48 * 60 * 60 * 1000)
  expect(JSON.stringify(stored)).not.toContain(token)

  await expect(tokenFor(ctx.url, "new.user@example.test", "new-user-password-123")).rejects.toThrow()
  await expect(ctx.public.auth.acceptReset({ token, password: "new-user-password-123" })).rejects.toMatchObject({
    status: 400,
  })
  await expect(ctx.public.auth.acceptInvite({ token, password: "short" })).rejects.toMatchObject({ status: 400 })
  await expect(ctx.public.auth.acceptInvite({ token, password: "x".repeat(257) })).rejects.toMatchObject({
    status: 400,
  })
  const accepted = await ctx.public.auth.acceptInvite({ token, password: "new-user-password-123" })
  expect(accepted).toMatchObject({ email: "new.user@example.test", role: "contributor" })
  expect(await ctx.identity.authToken(hash)).toBeUndefined()
  await expect(ctx.public.auth.acceptInvite({ token, password: "another-password-123" })).rejects.toMatchObject({
    status: 400,
  })

  const loginToken = await tokenFor(ctx.url, "new.user@example.test", "new-user-password-123")
  expect((await ctx.admin.client.user.list()).map((user) => user.email)).toContain("new.user@example.test")
  expect(loginToken).toBeTruthy()
  const exported = await ctx.admin.client.audit.auth()
  expect(exported.items.map((item) => item.type)).toContain("auth.invite_created")
  expect(exported.items.map((item) => item.type)).toContain("auth.invite_accepted")
  expect(JSON.stringify(exported)).not.toContain(token)
  expect(JSON.stringify(exported)).not.toContain(hash)
}, 30_000)

// 30 s: production argon2id hashing, over 1 s per operation on a loaded machine.
test("admin reset links set the password and revoke sessions, personal access tokens and other links", async () => {
  const ctx = await setup()
  const contributor = await userSession(ctx.url, ctx.identity, {
    email: "dev@example.test",
    name: "Dev",
    password: "dev-password-123",
  })
  const first = await ctx.admin.client.user.resetLink(contributor.account.id)
  const second = await ctx.admin.client.user.resetLink(contributor.account.id)
  expect(second.user).toMatchObject({ id: contributor.account.id, email: "dev@example.test" })
  expect(second.link).toContain(`${ctx.url}/reset-password?token=`)
  await expect(
    ctx.public.auth.acceptReset({ token: tokenFromLink(first.link), password: "reset-password-456" }),
  ).rejects.toMatchObject({ status: 400 })
  expect((await ctx.identity.listSessionsForUser(contributor.account.id)).length).toBeGreaterThan(0)
  expect((await ctx.identity.listPersonalAccessTokensForUser(contributor.account.id)).length).toBeGreaterThan(0)

  const accepted = await ctx.public.auth.acceptReset({
    token: tokenFromLink(second.link),
    password: "reset-password-456",
  })
  expect(accepted).toMatchObject({ email: "dev@example.test" })
  expect(await ctx.identity.listSessionsForUser(contributor.account.id)).toEqual([])
  expect(await ctx.identity.listPersonalAccessTokensForUser(contributor.account.id)).toEqual([])
  expect(await ctx.identity.authToken(Session.hashToken(tokenFromLink(second.link)))).toBeUndefined()
  expect(
    (await fetch(`${ctx.url}/api/auth/me`, { headers: { authorization: `Bearer ${contributor.token}` } })).status,
  ).toBe(401)
  await expect(tokenFor(ctx.url, "dev@example.test", "dev-password-123")).rejects.toThrow()
  await expect(
    ctx.public.auth.acceptReset({ token: tokenFromLink(second.link), password: "reset-password-789" }),
  ).rejects.toMatchObject({ status: 400 })
  expect(await tokenFor(ctx.url, "dev@example.test", "reset-password-456")).toBeTruthy()

  await expect(ctx.admin.client.user.resetLink("usr_00000000-0000-7000-8000-000000000000")).rejects.toMatchObject({
    status: 404,
  })
  const dev = await userSession(ctx.url, ctx.identity, { email: "other@example.test" })
  await expect(dev.client.user.resetLink(contributor.account.id)).rejects.toMatchObject({ status: 403 })
}, 30_000)

test("expired link tokens are refused and removed", async () => {
  const ctx = await setup()
  const seeded = await seedUser(ctx.identity, { email: "expired@example.test" })
  const raw = "xone_reset_expired-token"
  const hash = Session.hashToken(raw)
  await ctx.identity.createAuthToken({
    id: Id.create("authToken"),
    userID: seeded.account.id,
    kind: "reset",
    tokenHash: hash,
    createdAt: new Date(Date.now() - 49 * 60 * 60 * 1000).toISOString(),
    expiresAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
  })
  await expect(ctx.public.auth.acceptReset({ token: raw, password: "reset-password-456" })).rejects.toMatchObject({
    status: 400,
  })
  expect(await ctx.identity.authToken(hash)).toBeUndefined()
  await expect(tokenFor(ctx.url, "expired@example.test", seeded.password)).resolves.toBeTruthy()
})

test("forgot password always answers 200, mails only existing active accounts when a mailer is configured", async () => {
  const quiet = await setup()
  await seedUser(quiet.identity, { email: "quiet@example.test" })
  expect(await quiet.public.auth.forgotPassword({ email: "quiet@example.test" })).toEqual({ ok: true })
  expect(await quiet.public.auth.forgotPassword({ email: "nobody@example.test" })).toEqual({ ok: true })

  const mail = captureMailer()
  const ctx = await setup({ mailer: mail.mailer })
  const active = await seedUser(ctx.identity, { email: "active@example.test" })
  await seedUser(ctx.identity, { email: "disabled@example.test", disabled: true })
  expect(await ctx.public.auth.forgotPassword({ email: " Active@Example.test " })).toEqual({ ok: true })
  await waitFor(() => mail.sent.length === 1)
  expect(mail.sent[0]).toMatchObject({ to: "active@example.test" })
  expect(mail.sent[0]!.text).toContain(`${ctx.url}/reset-password?token=`)
  const token = tokenFromLink(mail.sent[0]!.text.slice(mail.sent[0]!.text.indexOf("http")))
  const stored = await ctx.identity.authToken(Session.hashToken(token))
  expect(stored).toMatchObject({ userID: active.account.id, kind: "reset" })
  expect(JSON.stringify(stored)).not.toContain(token)

  expect(await ctx.public.auth.forgotPassword({ email: "nobody@example.test" })).toEqual({ ok: true })
  expect(await ctx.public.auth.forgotPassword({ email: "disabled@example.test" })).toEqual({ ok: true })
  await Bun.sleep(25)
  expect(mail.sent).toHaveLength(1)
  await expect(ctx.public.auth.acceptReset({ token, password: "forgot-password-123" })).resolves.toMatchObject({
    email: "active@example.test",
  })

  const failing = await setup({
    mailer: { send: async () => Promise.reject(new Error("smtp down")) },
  })
  await seedUser(failing.identity, { email: "failing@example.test" })
  expect(await failing.public.auth.forgotPassword({ email: "failing@example.test" })).toEqual({ ok: true })
  await Bun.sleep(25)
})

test("forgot password answers 200 before the reset mail finishes sending", async () => {
  let markStarted: (() => void) | undefined
  let release: (() => void) | undefined
  const started = new Promise<void>((resolve) => {
    markStarted = resolve
  })
  const mailer: Mailer.Port = {
    send: () => {
      markStarted?.()
      return new Promise<void>((resolve) => {
        release = resolve
      })
    },
  }
  const ctx = await setup({ mailer })
  await seedUser(ctx.identity, { email: "slow@example.test" })
  const timeout = new Promise<never>((_, reject) => {
    const timer = setTimeout(() => reject(new Error("forgot-password waited for the mailer")), 1000)
    timer.unref?.()
  })
  const answer = await Promise.race([ctx.public.auth.forgotPassword({ email: "slow@example.test" }), timeout])
  expect(answer).toEqual({ ok: true })
  await started
  release?.()
})

test("forgot password throttles repeated requests per email, always answering 200 without extra mail or token", async () => {
  const mail = captureMailer()
  const ctx = await setup({ mailer: mail.mailer })
  const current = ctx.app.settings.get()
  await ctx.app.settings.update({
    ...current,
    rateLimit: {
      ...current.rateLimit,
      email: { ...current.rateLimit.email, maxFailures: 2 },
      ip: { ...current.rateLimit.ip, maxFailures: 100 },
    },
  })
  await seedUser(ctx.identity, { email: "throttle@example.test" })
  expect(await ctx.public.auth.forgotPassword({ email: " throttle@example.test " })).toEqual({ ok: true })
  await waitFor(() => mail.sent.length === 1)
  expect(await ctx.public.auth.forgotPassword({ email: "throttle@example.test" })).toEqual({ ok: true })
  await waitFor(() => mail.sent.length === 2)
  const token = tokenFromLink(mail.sent[1]!.text.slice(mail.sent[1]!.text.indexOf("http")))

  expect(await ctx.public.auth.forgotPassword({ email: "throttle@example.test" })).toEqual({ ok: true })
  await Bun.sleep(50)
  expect(mail.sent).toHaveLength(2)
  await expect(ctx.public.auth.acceptReset({ token, password: "forgot-password-123" })).resolves.toMatchObject({
    email: "throttle@example.test",
  })

  await seedUser(ctx.identity, { email: "other@example.test" })
  expect(await ctx.public.auth.forgotPassword({ email: "other@example.test" })).toEqual({ ok: true })
  await waitFor(() => mail.sent.length === 3)
})

test("admin invite and reset-link send mail only when a mailer is configured while still returning the link", async () => {
  const mail = captureMailer()
  const ctx = await setup({ mailer: mail.mailer })
  const invited = await ctx.admin.client.user.invite({
    email: "mailed@example.test",
    name: "Mailed",
    role: "contributor",
  })
  expect(mail.sent).toHaveLength(1)
  expect(mail.sent[0]!.to).toBe("mailed@example.test")
  expect(mail.sent[0]!.text).toContain(invited.link)
  const reset = await ctx.admin.client.user.resetLink(invited.user.id)
  expect(mail.sent).toHaveLength(2)
  expect(mail.sent[1]!.to).toBe("mailed@example.test")
  expect(mail.sent[1]!.text).toContain(reset.link)
})
