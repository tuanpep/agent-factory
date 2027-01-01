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

import { Totp } from "../src/auth/totp"
import { Server } from "../src/server"
import { cookieJar, seedUser, tokenFor } from "./lib/client"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((stop) => stop()))
})

const KEY = Buffer.alloc(32, 11).toString("base64")
const KEYRING = { active: "k1", keys: { k1: KEY } }

async function setup(options: { keyring?: typeof KEYRING | null } = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-mfa-server-"))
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
    secretKeyring: options.keyring === null ? undefined : (options.keyring ?? KEYRING),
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

function post(
  ctx: { url: string },
  pathname: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<Response> {
  return fetch(`${ctx.url}${pathname}`, {
    method: "POST",
    headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

function bearer(token: string) {
  return { authorization: `Bearer ${token}` }
}

const PASSWORD = "mfa-password-123"

/** Seeds a user, enrolls TOTP with the code for `step`, and returns the secret and recovery codes. */
async function enrolled(ctx: { url: string; identity: IdentityStore.Store }, email = "mfa@example.test") {
  const seeded = await seedUser(ctx.identity, { email, name: "MFA User", password: PASSWORD })
  const token = await tokenFor(ctx.url, email, PASSWORD)
  const started = await post(ctx, "/api/auth/mfa/enroll", undefined, bearer(token))
  expect(started.status).toBe(200)
  const enrollment = (await started.json()) as Auth.MfaEnrollResult
  const step = Totp.stepAt()
  const confirmed = await post(
    ctx,
    "/api/auth/mfa/confirm",
    { code: Totp.code(enrollment.secret, step) },
    bearer(token),
  )
  expect(confirmed.status).toBe(200)
  const { recoveryCodes } = (await confirmed.json()) as Auth.MfaConfirmResult
  return { seeded, token, secret: enrollment.secret, enrollment, recoveryCodes, step }
}

test("totp: accepts ±1 step, rejects reused codes, and builds recovery codes that match only their hash", () => {
  const secret = Totp.generateSecret()
  expect(secret).toMatch(/^[A-Z2-7]{32}$/)
  const uri = Totp.otpauthUri(secret, "mfa@example.test")
  expect(uri).toStartWith("otpauth://totp/Yellow%20Duck:mfa%40example.test?")
  expect(uri).toContain(`secret=${secret}`)
  expect(uri).toContain("algorithm=SHA1")
  expect(uri).toContain("digits=6")
  expect(uri).toContain("period=30")

  const now = 1_800_000_000_000
  const step = Totp.stepAt(now)
  for (const offset of [-1, 0, 1]) {
    const result = Totp.verify(secret, Totp.code(secret, step + offset), { now })
    expect(result).toEqual({ ok: true, step: step + offset })
  }
  expect(Totp.verify(secret, Totp.code(secret, step + 2), { now })).toEqual({ ok: false, reason: "invalid" })
  expect(Totp.verify(secret, Totp.code(secret, step - 2), { now })).toEqual({ ok: false, reason: "invalid" })
  expect(Totp.verify(secret, Totp.code(secret, step), { now, lastUsedStep: step })).toEqual({
    ok: false,
    reason: "reused",
  })
  expect(Totp.verify(secret, "not-a-code", { now })).toEqual({ ok: false, reason: "format" })

  const codes = Totp.generateRecoveryCodes()
  expect(codes).toHaveLength(10)
  expect(new Set(codes).size).toBe(10)
  for (const code of codes) expect(code).toMatch(/^[A-Z2-9]{5}-[A-Z2-9]{5}$/)
  const hashes = codes.map((code) => Totp.hashRecoveryCode(code))
  expect(hashes).toHaveLength(10)
  for (const [index, code] of codes.entries()) {
    expect(hashes[index]).not.toContain(code)
    expect(hashes[index]).toMatch(/^[0-9a-f]{64}$/)
    expect(Totp.matchRecoveryCode(hashes, code)).toBe(hashes[index])
    expect(Totp.matchRecoveryCode(hashes, code.toLowerCase().replace("-", " "))).toBe(hashes[index])
  }
  expect(Totp.matchRecoveryCode(hashes, "AAAAA-AAAAA")).toBeUndefined()
})

test("enrollment seals the TOTP secret, returns 10 hashed recovery codes once, and audits enrollment", async () => {
  const ctx = await setup()
  const seeded = await seedUser(ctx.identity, { email: "enroll@example.test", password: PASSWORD })
  const token = await tokenFor(ctx.url, "enroll@example.test", PASSWORD)

  const started = await post(ctx, "/api/auth/mfa/enroll", undefined, bearer(token))
  expect(started.status).toBe(200)
  const enrollment = (await started.json()) as Auth.MfaEnrollResult
  expect(enrollment.secret).toMatch(/^[A-Z2-7]{32}$/)
  expect(enrollment.otpauthUri).toContain(`secret=${enrollment.secret}`)
  const pending = await ctx.identity.user(seeded.account.id)
  expect(pending?.mfa?.pendingSecret).toBeTruthy()
  expect(pending?.mfa?.pendingSecret).not.toContain(enrollment.secret)
  expect(pending?.mfa?.secret).toBeUndefined()

  const step = Totp.stepAt()
  const confirmed = await post(
    ctx,
    "/api/auth/mfa/confirm",
    { code: Totp.code(enrollment.secret, step) },
    bearer(token),
  )
  expect(confirmed.status).toBe(200)
  const result = (await confirmed.json()) as Auth.MfaConfirmResult
  expect(result.recoveryCodes).toHaveLength(10)
  expect(new Set(result.recoveryCodes).size).toBe(10)

  const active = await ctx.identity.user(seeded.account.id)
  expect(active?.mfa?.secret).toBeTruthy()
  expect(active?.mfa?.secret).not.toContain(enrollment.secret)
  expect(active?.mfa?.pendingSecret).toBeUndefined()
  expect(active?.mfa?.recoveryCodes).toHaveLength(10)
  expect(active?.mfa?.recoveryCodes).toEqual(result.recoveryCodes.map((code) => Totp.hashRecoveryCode(code)))
  expect(JSON.stringify(active?.mfa?.recoveryCodes)).not.toContain(result.recoveryCodes[0]!)
  expect(active?.mfa?.lastUsedStep).toBe(step)

  // The recovery codes are shown once: starting or confirming again is refused and returns no new codes.
  expect((await post(ctx, "/api/auth/mfa/enroll", undefined, bearer(token))).status).toBe(409)
  const again = await post(ctx, "/api/auth/mfa/confirm", { code: "000000" }, bearer(token))
  expect(again.status).toBe(409)

  expect(await ctx.identity.authEvents()).toEqual([
    expect.objectContaining({ userID: seeded.account.id, type: "mfa.enrolled" }),
  ])
})

test("enrollment without a secret keyring is refused", async () => {
  const ctx = await setup({ keyring: null })
  await seedUser(ctx.identity, { email: "nokey@example.test", password: PASSWORD })
  const token = await tokenFor(ctx.url, "nokey@example.test", PASSWORD)
  const started = await post(ctx, "/api/auth/mfa/enroll", undefined, bearer(token))
  expect(started.status).toBe(400)
})

async function pendingChallenge(ctx: { url: string }) {
  const jar = cookieJar(ctx.url)
  const login = await jar.request("/api/auth/login", {
    body: { email: "mfa@example.test", password: PASSWORD },
    origin: ctx.url,
  })
  expect(login.status).toBe(200)
  expect(login.headers.get("set-cookie")).toBeNull()
  const challenge = (await login.json()) as Auth.MfaChallenge
  expect(challenge.mfaRequired).toBe(true)
  return challenge
}

test("two-step sign-in: cookie login returns a challenge, mfaVerify accepts ±1 step, rejects reuse and audits failures", async () => {
  const ctx = await setup()
  const user = await enrolled(ctx)

  const challenge = await pendingChallenge(ctx)
  expect(challenge.challenge).toBeTruthy()
  const remaining = Date.parse(challenge.expiresAt) - Date.now()
  expect(remaining).toBeGreaterThan(4 * 60_000)
  expect(remaining).toBeLessThanOrEqual(5 * 60_000)

  const wrong = await post(
    ctx,
    "/api/auth/mfa/verify",
    { challenge: challenge.challenge, code: "000000" },
    { origin: ctx.url },
  )
  expect(wrong.status).toBe(401)

  const verified = await post(
    ctx,
    "/api/auth/mfa/verify",
    { challenge: challenge.challenge, code: Totp.code(user.secret, user.step + 1) },
    { origin: ctx.url },
  )
  expect(verified.status).toBe(200)
  const signed = (await verified.json()) as Auth.User
  expect(signed.email).toBe("mfa@example.test")
  const cookie = verified.headers.get("set-cookie") ?? ""
  expect(cookie).toContain("xone_session=")
  const sessionToken = cookie.split(";")[0]?.slice("xone_session=".length)
  const me = await fetch(`${ctx.url}/api/auth/me`, { headers: { cookie: `xone_session=${sessionToken}` } })
  expect(me.status).toBe(200)

  // The challenge was consumed.
  const replayChallenge = await post(
    ctx,
    "/api/auth/mfa/verify",
    { challenge: challenge.challenge, code: Totp.code(user.secret, user.step + 1) },
    { origin: ctx.url },
  )
  expect(replayChallenge.status).toBe(401)

  // The same TOTP step is rejected on a brand-new challenge.
  const nextChallenge = await pendingChallenge(ctx)
  const reused = await post(
    ctx,
    "/api/auth/mfa/verify",
    { challenge: nextChallenge.challenge, code: Totp.code(user.secret, user.step + 1) },
    { origin: ctx.url },
  )
  expect(reused.status).toBe(401)

  const account = await ctx.identity.user(user.seeded.account.id)
  expect(account?.mfa?.lastUsedStep).toBe(user.step + 1)
  const failed = (await ctx.identity.authEvents()).filter((event) => event.type === "mfa.verify_failed")
  expect(failed).toHaveLength(2)
  expect(failed.some((event) => event.detail?.endsWith("reused_code"))).toBe(true)
})

test("cookie login returns a pending challenge without a session cookie; mfaVerify requires an allowed Origin and sets the cookie", async () => {
  const ctx = await setup()
  const user = await enrolled(ctx)
  const jar = cookieJar(ctx.url)

  const login = await jar.request("/api/auth/login", {
    body: { email: "mfa@example.test", password: PASSWORD },
    origin: ctx.url,
  })
  expect(login.status).toBe(200)
  expect(login.headers.get("set-cookie")).toBeNull()
  expect(jar.cookie("xone_session")).toBeUndefined()
  const challenge = (await login.json()) as Auth.MfaChallenge
  expect(challenge.mfaRequired).toBe(true)

  const withoutOrigin = await post(ctx, "/api/auth/mfa/verify", {
    challenge: challenge.challenge,
    code: Totp.code(user.secret, user.step + 1),
  })
  expect(withoutOrigin.status).toBe(403)

  const verified = await post(
    ctx,
    "/api/auth/mfa/verify",
    { challenge: challenge.challenge, code: Totp.code(user.secret, user.step + 1) },
    { origin: ctx.url },
  )
  expect(verified.status).toBe(200)
  const cookie = verified.headers.get("set-cookie") ?? ""
  expect(cookie).toContain("xone_session=")
  expect(cookie).toContain("HttpOnly")
  const userBody = (await verified.json()) as Auth.User
  expect(userBody.email).toBe("mfa@example.test")
  expect(userBody).not.toHaveProperty("token")
  const token = cookie.split(";")[0]?.slice("xone_session=".length)
  const me = await fetch(`${ctx.url}/api/auth/me`, { headers: { cookie: `xone_session=${token}` } })
  expect(me.status).toBe(200)
})

test("recovery codes are single-use, audited, and remove only the used hash", async () => {
  const ctx = await setup()
  const user = await enrolled(ctx)
  const [firstCode, secondCode] = user.recoveryCodes

  const login = () => pendingChallenge(ctx)

  const firstChallenge = await login()
  const used = await post(
    ctx,
    "/api/auth/mfa/verify",
    { challenge: firstChallenge.challenge, code: firstCode! },
    { origin: ctx.url },
  )
  expect(used.status).toBe(200)
  expect(((await used.json()) as Auth.User).email).toBe("mfa@example.test")
  const afterOne = await ctx.identity.user(user.seeded.account.id)
  expect(afterOne?.mfa?.recoveryCodes).toHaveLength(9)
  expect(afterOne?.mfa?.recoveryCodes).not.toContain(Totp.hashRecoveryCode(firstCode!))

  const secondChallenge = await login()
  const reused = await post(
    ctx,
    "/api/auth/mfa/verify",
    { challenge: secondChallenge.challenge, code: firstCode! },
    { origin: ctx.url },
  )
  expect(reused.status).toBe(401)

  const thirdChallenge = await login()
  const next = await post(
    ctx,
    "/api/auth/mfa/verify",
    { challenge: thirdChallenge.challenge, code: secondCode! },
    { origin: ctx.url },
  )
  expect(next.status).toBe(200)
  const afterTwo = await ctx.identity.user(user.seeded.account.id)
  expect(afterTwo?.mfa?.recoveryCodes).toHaveLength(8)

  const events = await ctx.identity.authEvents()
  expect(events.filter((event) => event.type === "mfa.recovery_code_used")).toHaveLength(2)
  expect(events.filter((event) => event.type === "mfa.verify_failed")).toHaveLength(1)
})

test("disabling MFA requires a fresh TOTP code and returns to single-step sign-in", async () => {
  const ctx = await setup()
  const user = await enrolled(ctx)

  const wrong = await post(ctx, "/api/auth/mfa/disable", { code: "000000" }, bearer(user.token))
  expect(wrong.status).toBe(401)
  // The code used to confirm enrollment is not fresh.
  const reused = await post(
    ctx,
    "/api/auth/mfa/disable",
    { code: Totp.code(user.secret, user.step) },
    bearer(user.token),
  )
  expect(reused.status).toBe(401)
  const disabled = await post(
    ctx,
    "/api/auth/mfa/disable",
    { code: Totp.code(user.secret, user.step + 1) },
    bearer(user.token),
  )
  expect(disabled.status).toBe(204)

  const account = await ctx.identity.user(user.seeded.account.id)
  expect(account?.mfa).toBeUndefined()
  expect((await ctx.identity.authEvents()).filter((event) => event.type === "mfa.verify_failed").length).toBe(2)

  const login = await cookieJar(ctx.url).request("/api/auth/login", {
    body: { email: "mfa@example.test", password: PASSWORD },
    origin: ctx.url,
  })
  expect(login.status).toBe(200)
  expect(login.headers.get("set-cookie")).toContain("xone_session=")
  const signed = (await login.json()) as Auth.User
  expect(signed.email).toBe("mfa@example.test")
  expect(signed).not.toHaveProperty("mfaRequired")
})

test("disabling MFA accepts an unused recovery code and audits its use", async () => {
  const ctx = await setup()
  const user = await enrolled(ctx)
  const disabled = await post(ctx, "/api/auth/mfa/disable", { code: user.recoveryCodes[0]! }, bearer(user.token))
  expect(disabled.status).toBe(204)
  expect((await ctx.identity.user(user.seeded.account.id))?.mfa).toBeUndefined()
  expect(await ctx.identity.authEvents()).toContainEqual(
    expect.objectContaining({
      userID: user.seeded.account.id,
      type: "mfa.recovery_code_used",
      detail: "disable",
    }),
  )
})

test("MFA verification is throttled by the rate limiter after repeated failures", async () => {
  const ctx = await setup()
  const user = await enrolled(ctx)

  const challenge = await pendingChallenge(ctx)
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const failed = await post(
      ctx,
      "/api/auth/mfa/verify",
      { challenge: challenge.challenge, code: Totp.code(user.secret, user.step) },
      { origin: ctx.url },
    )
    expect(failed.status).toBe(401)
  }
  const blocked = await post(
    ctx,
    "/api/auth/mfa/verify",
    { challenge: challenge.challenge, code: Totp.code(user.secret, user.step + 1) },
    { origin: ctx.url },
  )
  expect(blocked.status).toBe(429)
  expect((await ctx.identity.authEvents()).filter((event) => event.type === "mfa.verify_failed")).toHaveLength(5)
})
