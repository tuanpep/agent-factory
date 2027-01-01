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

import { Webauthn } from "../src/auth/webauthn"
import { Server } from "../src/server"
import { cookieJar, seedUser, tokenFor } from "./lib/client"
import { createAuthenticator, type TestAuthenticator } from "./lib/webauthn-authenticator"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((stop) => stop()))
})

const KEY = Buffer.alloc(32, 13).toString("base64")
const KEYRING = { active: "k1", keys: { k1: KEY } }
const PASSWORD = "passkey-password-123"

async function freePort() {
  const probe = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() })
  const port = probe.port
  await probe.stop(true)
  if (port === undefined) throw new Error("The probe server did not bind a port")
  return port
}

async function setup(options: { allowedHosts?: string[] } = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-passkey-server-"))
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
    secretKeyring: KEYRING,
    files,
    artifacts,
    env: {},
    runs: Store.memory(),
    model: ScriptedModel.create([]).model,
  })
  const app = application.builder
  const port = await freePort()
  const server = Server.listen(application, {
    port,
    hostname: "127.0.0.1",
    allowedHosts: options.allowedHosts ?? ["localhost", "127.0.0.1", "[::1]"],
  })
  cleanup.push(
    () => server.stop(true),
    () => app.close(),
    () => rm(directory, { recursive: true, force: true }),
  )
  const url = `http://127.0.0.1:${port}`
  return { app, identity, url }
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

function remove(ctx: { url: string }, credentialID: string, token: string) {
  return fetch(`${ctx.url}/api/auth/passkeys`, {
    method: "DELETE",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ credentialID }),
  })
}

function bearer(token: string) {
  return { authorization: `Bearer ${token}` }
}

async function registrationOptions(ctx: { url: string }, token: string, origin = ctx.url) {
  const response = await post(ctx, "/api/auth/passkeys/register/options", undefined, {
    ...bearer(token),
    origin,
  })
  expect(response.status).toBe(200)
  return (await response.json()) as Auth.PasskeyRegistrationOptions
}

async function registerPasskey(
  ctx: { url: string },
  token: string,
  authenticator: TestAuthenticator,
  name: string,
  transports?: string[],
  origin = ctx.url,
) {
  const options = await registrationOptions(ctx, token, origin)
  const registrationResponse = authenticator.registrationResponse(options.challenge, transports ? { transports } : {})
  const response = await post(
    ctx,
    "/api/auth/passkeys/register",
    { name, response: registrationResponse },
    { ...bearer(token), origin },
  )
  expect(response.status).toBe(201)
  return {
    options,
    registrationResponse,
    passkey: (await response.json()) as Auth.Passkey,
  }
}

function authenticatorFor(ctx: { url: string }) {
  return createAuthenticator({ rpID: "127.0.0.1", origin: ctx.url })
}

test("webauthn relying parties derive RP ID and allowed origins from allowed hosts and ports", () => {
  expect(Webauthn.CHALLENGE_TTL_MS).toBe(5 * 60_000)
  const defaults = Webauthn.fromHosts(["localhost", "127.0.0.1", "[::1]"])
  expect(Webauthn.relyingParty(defaults, "http://localhost:3000")).toEqual({
    rpID: "localhost",
    origin: "http://localhost:3000",
  })
  expect(Webauthn.relyingParty(defaults, "http://localhost:3002")?.rpID).toBe("localhost")
  expect(Webauthn.relyingParty(defaults, "http://127.0.0.1:3000")).toEqual({
    rpID: "127.0.0.1",
    origin: "http://127.0.0.1:3000",
  })
  expect(Webauthn.relyingParty(defaults, "http://[::1]:3000")?.rpID).toBe("[::1]")
  expect(Webauthn.relyingParty(defaults, "http://localhost:3000/")).toBeUndefined()

  const docker = Webauthn.fromHosts(["server", "localhost", "127.0.0.1", "[::1]"])
  expect(Webauthn.relyingParty(docker, "http://localhost:3000")).toEqual({
    rpID: "localhost",
    origin: "http://localhost:3000",
  })
  expect(Webauthn.relyingParty(docker, "http://127.0.0.1:3000")?.rpID).toBe("127.0.0.1")
  expect(Webauthn.relyingParty(docker, "http://server:3000")).toBeUndefined()

  const explicit = Webauthn.fromHosts(["Example.Test", "localhost:3000", "127.0.0.1:4000"])
  expect(Webauthn.relyingParty(explicit, "https://example.test")).toEqual({
    rpID: "example.test",
    origin: "https://example.test",
  })
  expect(Webauthn.relyingParty(explicit, "https://example.test:8443")?.rpID).toBe("example.test")
  expect(Webauthn.relyingParty(explicit, "http://example.test")).toBeUndefined()
  expect(Webauthn.relyingParty(explicit, "http://localhost:3000")?.rpID).toBe("localhost")
  expect(Webauthn.relyingParty(explicit, "http://localhost:3001")).toBeUndefined()
  expect(Webauthn.relyingParty(explicit, "http://127.0.0.1:4000")?.rpID).toBe("127.0.0.1")
  expect(Webauthn.relyingParty(explicit, "http://127.0.0.1:4001")).toBeUndefined()
  expect(Webauthn.relyingParty(explicit, "https://evil.example")).toBeUndefined()
  expect(Webauthn.relyingParty(Webauthn.fromHosts([]), "http://localhost:3000")?.rpID).toBe("localhost")
})

test("passkey ceremonies use the browser origin's relying party under Docker-style allowed hosts", async () => {
  const ctx = await setup({ allowedHosts: ["server", "localhost", "127.0.0.1", "[::1]"] })
  await seedUser(ctx.identity, { email: "docker-passkey@example.test", password: PASSWORD })
  const token = await tokenFor(ctx.url, "docker-passkey@example.test", PASSWORD)
  const origin = "http://localhost:3000"
  const authenticator = createAuthenticator({ rpID: "localhost", origin })
  const options = await registrationOptions(ctx, token, origin)
  expect(options.rp.id).toBe("localhost")
  const registered = await post(
    ctx,
    "/api/auth/passkeys/register",
    { name: "Docker", response: authenticator.registrationResponse(options.challenge) },
    { ...bearer(token), origin },
  )
  expect(registered.status).toBe(201)

  const signInOptionsResponse = await post(ctx, "/api/auth/passkeys/signin/options", { method: "cookie" }, { origin })
  expect(signInOptionsResponse.status).toBe(200)
  const signInOptions = (await signInOptionsResponse.json()) as Auth.PasskeyAuthenticationOptions
  expect(signInOptions.rpId).toBe("localhost")
  const assertion = authenticator.authenticationResponse(signInOptions.challenge)
  const signedIn = await post(ctx, "/api/auth/passkeys/signin", { response: assertion }, { origin })
  expect(signedIn.status).toBe(200)
})

test("registers multiple passkeys, lists metadata without secrets, audits, and consumes server-side challenges once", async () => {
  const ctx = await setup()
  const seeded = await seedUser(ctx.identity, {
    email: "passkeys@example.test",
    name: "Passkey User",
    password: PASSWORD,
  })
  const token = await tokenFor(ctx.url, "passkeys@example.test", PASSWORD)
  expect((await fetch(`${ctx.url}/api/auth/passkeys`)).status).toBe(401)

  const laptop = authenticatorFor(ctx)
  const first = await registerPasskey(ctx, token, laptop, "Laptop", ["internal"])
  expect(first.options.rp.id).toBe("127.0.0.1")
  expect(first.options.rp.name).toBe("Yellow Duck")
  expect(first.options.user.name).toBe("passkeys@example.test")
  expect(first.passkey).toMatchObject({
    credentialID: laptop.credentialID,
    name: "Laptop",
    transports: ["internal"],
  })
  expect(first.passkey.createdAt).toBeTruthy()
  expect(first.passkey.lastUsedAt).toBeUndefined()
  expect(first.passkey).not.toHaveProperty("publicKey")
  expect(first.passkey).not.toHaveProperty("counter")

  const stored = await ctx.identity.user(seeded.account.id)
  expect(stored?.passkeys).toHaveLength(1)
  expect(stored?.passkeys?.[0]).toMatchObject({
    name: "Laptop",
    credentialID: laptop.credentialID,
    counter: 0,
    transports: ["internal"],
  })
  expect(stored?.passkeys?.[0]?.publicKey).toBeTruthy()

  const secondOptions = await registrationOptions(ctx, token)
  expect(secondOptions.excludeCredentials).toContainEqual(
    expect.objectContaining({ id: laptop.credentialID, transports: ["internal"] }),
  )
  const phone = authenticatorFor(ctx)
  const phoneRegistration = phone.registrationResponse(secondOptions.challenge, { transports: ["usb", "nfc"] })
  const phoneResponse = await post(
    ctx,
    "/api/auth/passkeys/register",
    { name: "Phone", response: phoneRegistration },
    { ...bearer(token), origin: ctx.url },
  )
  expect(phoneResponse.status).toBe(201)
  const secondPasskey = (await phoneResponse.json()) as Auth.Passkey
  expect(secondPasskey).toMatchObject({
    credentialID: phone.credentialID,
    name: "Phone",
    transports: ["usb", "nfc"],
  })

  const list = await fetch(`${ctx.url}/api/auth/passkeys`, { headers: bearer(token) })
  expect(list.status).toBe(200)
  const listed = (await list.json()) as Auth.Passkey[]
  expect(listed.map((passkey) => passkey.name)).toEqual(["Laptop", "Phone"])
  for (const passkey of listed) {
    expect(passkey).not.toHaveProperty("publicKey")
    expect(passkey).not.toHaveProperty("counter")
  }

  // A credential cannot be registered twice, even with a fresh challenge.
  const duplicateOptions = await registrationOptions(ctx, token)
  const duplicate = await post(
    ctx,
    "/api/auth/passkeys/register",
    { name: "Again", response: laptop.registrationResponse(duplicateOptions.challenge) },
    { ...bearer(token), origin: ctx.url },
  )
  expect(duplicate.status).toBe(409)

  // Replaying an already consumed registration challenge is refused.
  const replay = await post(
    ctx,
    "/api/auth/passkeys/register",
    { name: "Replay", response: first.registrationResponse },
    { ...bearer(token), origin: ctx.url },
  )
  expect(replay.status).toBe(401)

  // A response whose origin is not derived from XONE_ALLOWED_HOSTS is refused.
  const wrongOriginOptions = await registrationOptions(ctx, token)
  const wrongOrigin = await post(
    ctx,
    "/api/auth/passkeys/register",
    {
      name: "Evil",
      response: phone.registrationResponse(wrongOriginOptions.challenge, { origin: "https://evil.example" }),
    },
    { ...bearer(token), origin: ctx.url },
  )
  expect(wrongOrigin.status).toBe(401)

  const events = (await ctx.identity.authEvents()).filter((event) => event.type === "passkey.registered")
  expect(events.map((event) => event.detail)).toEqual(["Laptop", "Phone"])
  expect(events.every((event) => event.userID === seeded.account.id)).toBe(true)
})

test("passkey registration challenges expire after five minutes", async () => {
  const ctx = await setup()
  await seedUser(ctx.identity, { email: "expiry@example.test", password: PASSWORD })
  const token = await tokenFor(ctx.url, "expiry@example.test", PASSWORD)
  const authenticator = authenticatorFor(ctx)
  const options = await registrationOptions(ctx, token)
  const response = authenticator.registrationResponse(options.challenge)
  const now = Date.now()
  try {
    setSystemTime(now + Webauthn.CHALLENGE_TTL_MS + 1000)
    const expired = await post(
      ctx,
      "/api/auth/passkeys/register",
      { name: "Late", response },
      { ...bearer(token), origin: ctx.url },
    )
    expect(expired.status).toBe(401)
  } finally {
    setSystemTime()
  }
})

test("passwordless sign-in sets a cookie or returns a token, enforces origin, rejects stale counters, and audits use", async () => {
  const ctx = await setup()
  const seeded = await seedUser(ctx.identity, { email: "signin@example.test", password: PASSWORD })
  const token = await tokenFor(ctx.url, "signin@example.test", PASSWORD)
  const authenticator = authenticatorFor(ctx)
  await registerPasskey(ctx, token, authenticator, "Laptop")

  const missingOrigin = await post(ctx, "/api/auth/passkeys/signin/options", { method: "cookie" })
  expect(missingOrigin.status).toBe(403)

  const optionsResponse = await post(
    ctx,
    "/api/auth/passkeys/signin/options",
    { method: "cookie" },
    { origin: ctx.url },
  )
  expect(optionsResponse.status).toBe(200)
  const options = (await optionsResponse.json()) as Auth.PasskeyAuthenticationOptions
  expect(options.rpId).toBe("127.0.0.1")
  expect(options.allowCredentials).toBeUndefined()
  const assertion = authenticator.authenticationResponse(options.challenge)
  const signedIn = await post(ctx, "/api/auth/passkeys/signin", { response: assertion }, { origin: ctx.url })
  expect(signedIn.status).toBe(200)
  const cookie = signedIn.headers.get("set-cookie") ?? ""
  expect(cookie).toContain("xone_session=")
  expect(cookie).toContain("HttpOnly")
  const user = (await signedIn.json()) as Auth.User
  expect(user.email).toBe("signin@example.test")
  const sessionToken = cookie.split(";")[0]?.slice("xone_session=".length)
  const me = await fetch(`${ctx.url}/api/auth/me`, { headers: { cookie: `xone_session=${sessionToken}` } })
  expect(me.status).toBe(200)

  let stored = await ctx.identity.user(seeded.account.id)
  expect(stored?.passkeys?.[0]).toMatchObject({ counter: 1 })
  expect(stored?.passkeys?.[0]?.lastUsedAt).toBeTruthy()

  // The challenge was consumed by the first assertion.
  const replay = await post(ctx, "/api/auth/passkeys/signin", { response: assertion }, { origin: ctx.url })
  expect(replay.status).toBe(401)

  // A response from an origin outside the configured list fails even with a valid challenge.
  const evilOptionsResponse = await post(
    ctx,
    "/api/auth/passkeys/signin/options",
    { method: "cookie" },
    { origin: ctx.url },
  )
  const evilOptions = (await evilOptionsResponse.json()) as Auth.PasskeyAuthenticationOptions
  const evilAssertion = authenticator.authenticationResponse(evilOptions.challenge, { origin: "https://evil.example" })
  const evil = await post(ctx, "/api/auth/passkeys/signin", { response: evilAssertion }, { origin: ctx.url })
  expect(evil.status).toBe(401)
  stored = await ctx.identity.user(seeded.account.id)
  expect(stored?.passkeys?.[0]?.counter).toBe(1)

  const nextOptionsResponse = await post(
    ctx,
    "/api/auth/passkeys/signin/options",
    { method: "cookie" },
    { origin: ctx.url },
  )
  const nextOptions = (await nextOptionsResponse.json()) as Auth.PasskeyAuthenticationOptions
  const nextAssertion = authenticator.authenticationResponse(nextOptions.challenge)
  const next = await post(ctx, "/api/auth/passkeys/signin", { response: nextAssertion }, { origin: ctx.url })
  expect(next.status).toBe(200)
  stored = await ctx.identity.user(seeded.account.id)
  expect(stored?.passkeys?.[0]?.counter).toBe(3)

  // Token method sign-in requires an allowed Origin like every WebAuthn ceremony and returns a bearer token.
  const tokenOptionsResponse = await post(
    ctx,
    "/api/auth/passkeys/signin/options",
    { method: "token" },
    { origin: ctx.url },
  )
  expect(tokenOptionsResponse.status).toBe(200)
  const tokenOptions = (await tokenOptionsResponse.json()) as Auth.PasskeyAuthenticationOptions
  const tokenAssertion = authenticator.authenticationResponse(tokenOptions.challenge)
  const tokenResponse = await post(ctx, "/api/auth/passkeys/signin", { response: tokenAssertion }, { origin: ctx.url })
  expect(tokenResponse.status).toBe(200)
  expect(tokenResponse.headers.get("set-cookie")).toBeNull()
  const tokenResult = (await tokenResponse.json()) as Auth.TokenResult
  expect(tokenResult.token).toBeTruthy()
  expect(tokenResult.user.email).toBe("signin@example.test")
  const tokenMe = await fetch(`${ctx.url}/api/auth/me`, { headers: bearer(tokenResult.token) })
  expect(tokenMe.status).toBe(200)
  stored = await ctx.identity.user(seeded.account.id)
  expect(stored?.passkeys?.[0]?.counter).toBe(4)

  // An authenticator whose counter did not advance past the stored value is refused.
  authenticator.setCounter(0)
  const staleOptionsResponse = await post(
    ctx,
    "/api/auth/passkeys/signin/options",
    { method: "token" },
    { origin: ctx.url },
  )
  const staleOptions = (await staleOptionsResponse.json()) as Auth.PasskeyAuthenticationOptions
  const staleAssertion = authenticator.authenticationResponse(staleOptions.challenge)
  const stale = await post(ctx, "/api/auth/passkeys/signin", { response: staleAssertion }, { origin: ctx.url })
  expect(stale.status).toBe(401)

  const used = (await ctx.identity.authEvents()).filter((event) => event.type === "passkey.used")
  expect(used).toHaveLength(3)
  expect(used.every((event) => event.userID === seeded.account.id && event.detail === "Laptop")).toBe(true)
})

test("a passkey counts as an MFA factor: password login returns a challenge that a passkey assertion satisfies", async () => {
  const ctx = await setup()
  const seeded = await seedUser(ctx.identity, { email: "second@example.test", password: PASSWORD })
  const token = await tokenFor(ctx.url, "second@example.test", PASSWORD)
  const authenticator = authenticatorFor(ctx)
  await registerPasskey(ctx, token, authenticator, "Laptop")

  const passwordLogin = await cookieJar(ctx.url).request("/api/auth/login", {
    body: { email: "second@example.test", password: PASSWORD },
    origin: ctx.url,
  })
  expect(passwordLogin.status).toBe(200)
  expect(passwordLogin.headers.get("set-cookie")).toBeNull()
  const challenge = (await passwordLogin.json()) as Auth.MfaChallenge
  expect(challenge.mfaRequired).toBe(true)
  expect(challenge.challenge).toBeTruthy()
  expect(challenge).not.toHaveProperty("token")
  const remaining = Date.parse(challenge.expiresAt) - Date.now()
  expect(remaining).toBeGreaterThan(4 * 60_000)
  expect(remaining).toBeLessThanOrEqual(5 * 60_000)

  const optionsResponse = await post(
    ctx,
    "/api/auth/passkeys/mfa/options",
    { challenge: challenge.challenge },
    { origin: ctx.url },
  )
  expect(optionsResponse.status).toBe(200)
  const options = (await optionsResponse.json()) as Auth.PasskeyAuthenticationOptions
  expect(options.rpId).toBe("127.0.0.1")
  expect(options.allowCredentials).toContainEqual(
    expect.objectContaining({ id: authenticator.credentialID, transports: ["internal"] }),
  )

  // A failed assertion is audited, consumes only the WebAuthn challenge, and leaves the MFA challenge usable.
  const evilAssertion = authenticator.authenticationResponse(options.challenge, { origin: "https://evil.example" })
  const failed = await post(
    ctx,
    "/api/auth/passkeys/mfa/verify",
    {
      challenge: challenge.challenge,
      response: evilAssertion,
    },
    { origin: ctx.url },
  )
  expect(failed.status).toBe(401)
  expect(await ctx.identity.authEvents()).toContainEqual(
    expect.objectContaining({
      userID: seeded.account.id,
      type: "mfa.verify_failed",
      detail: "verify:passkey_invalid",
    }),
  )

  const retryOptionsResponse = await post(
    ctx,
    "/api/auth/passkeys/mfa/options",
    { challenge: challenge.challenge },
    { origin: ctx.url },
  )
  expect(retryOptionsResponse.status).toBe(200)
  const retryOptions = (await retryOptionsResponse.json()) as Auth.PasskeyAuthenticationOptions
  const assertion = authenticator.authenticationResponse(retryOptions.challenge)
  const verified = await post(
    ctx,
    "/api/auth/passkeys/mfa/verify",
    {
      challenge: challenge.challenge,
      response: assertion,
    },
    { origin: ctx.url },
  )
  expect(verified.status).toBe(200)
  const verifiedCookie = verified.headers.get("set-cookie") ?? ""
  expect(verifiedCookie).toContain("xone_session=")
  const verifiedUser = (await verified.json()) as Auth.User
  expect(verifiedUser.email).toBe("second@example.test")
  const sessionToken = verifiedCookie.split(";")[0]?.slice("xone_session=".length)
  const me = await fetch(`${ctx.url}/api/auth/me`, { headers: { cookie: `xone_session=${sessionToken}` } })
  expect(me.status).toBe(200)

  // The MFA challenge was consumed.
  const replay = await post(
    ctx,
    "/api/auth/passkeys/mfa/verify",
    {
      challenge: challenge.challenge,
      response: assertion,
    },
    { origin: ctx.url },
  )
  expect(replay.status).toBe(401)

  // Cookie login challenges require an Origin for the passkey assertion and return a cookie.
  const jar = cookieJar(ctx.url)
  const cookieLogin = await jar.request("/api/auth/login", {
    body: { email: "second@example.test", password: PASSWORD },
    origin: ctx.url,
  })
  expect(cookieLogin.status).toBe(200)
  expect(cookieLogin.headers.get("set-cookie")).toBeNull()
  const cookieChallenge = (await cookieLogin.json()) as Auth.MfaChallenge
  expect(cookieChallenge.mfaRequired).toBe(true)
  const noOriginOptions = await post(ctx, "/api/auth/passkeys/mfa/options", { challenge: cookieChallenge.challenge })
  expect(noOriginOptions.status).toBe(403)
  const withOriginOptionsResponse = await post(
    ctx,
    "/api/auth/passkeys/mfa/options",
    { challenge: cookieChallenge.challenge },
    { origin: ctx.url },
  )
  expect(withOriginOptionsResponse.status).toBe(200)
  const withOriginOptions = (await withOriginOptionsResponse.json()) as Auth.PasskeyAuthenticationOptions
  const cookieAssertion = authenticator.authenticationResponse(withOriginOptions.challenge)
  const noOriginVerify = await post(ctx, "/api/auth/passkeys/mfa/verify", {
    challenge: cookieChallenge.challenge,
    response: cookieAssertion,
  })
  expect(noOriginVerify.status).toBe(403)
  const cookieVerified = await post(
    ctx,
    "/api/auth/passkeys/mfa/verify",
    { challenge: cookieChallenge.challenge, response: cookieAssertion },
    { origin: ctx.url },
  )
  expect(cookieVerified.status).toBe(200)
  expect(cookieVerified.headers.get("set-cookie")).toContain("xone_session=")
  expect(((await cookieVerified.json()) as Auth.User).email).toBe("second@example.test")

  const stored = await ctx.identity.user(seeded.account.id)
  expect(stored?.passkeys?.[0]?.counter).toBe(3)
  expect(stored?.passkeys?.[0]?.lastUsedAt).toBeTruthy()
  const used = (await ctx.identity.authEvents()).filter((event) => event.type === "passkey.used")
  expect(used).toHaveLength(2)
})

test("removing a passkey requires ownership, audits removal, and removing the last one restores password-only sign-in", async () => {
  const ctx = await setup()
  const owner = await seedUser(ctx.identity, { email: "owner@example.test", password: PASSWORD })
  const other = await seedUser(ctx.identity, { email: "other@example.test", password: PASSWORD })
  const ownerToken = await tokenFor(ctx.url, "owner@example.test", PASSWORD)
  const otherToken = await tokenFor(ctx.url, "other@example.test", PASSWORD)
  const laptop = authenticatorFor(ctx)
  const phone = authenticatorFor(ctx)
  const first = await registerPasskey(ctx, ownerToken, laptop, "Laptop")
  await registerPasskey(ctx, ownerToken, phone, "Phone")

  expect((await remove(ctx, first.passkey.credentialID, otherToken)).status).toBe(404)
  expect((await ctx.identity.user(owner.account.id))?.passkeys).toHaveLength(2)
  expect((await remove(ctx, "no-such-credential", ownerToken)).status).toBe(404)

  expect((await remove(ctx, first.passkey.credentialID, ownerToken)).status).toBe(204)
  const afterOne = await ctx.identity.user(owner.account.id)
  expect(afterOne?.passkeys?.map((passkey) => passkey.name)).toEqual(["Phone"])
  expect((await ctx.identity.authEvents()).at(-1)).toMatchObject({
    userID: owner.account.id,
    type: "passkey.removed",
    detail: "Laptop",
  })

  const loginWithPasskeyLeft = await cookieJar(ctx.url).request("/api/auth/login", {
    body: { email: "owner@example.test", password: PASSWORD },
    origin: ctx.url,
  })
  const challenge = (await loginWithPasskeyLeft.json()) as Auth.MfaChallenge
  expect(challenge.mfaRequired).toBe(true)

  expect((await remove(ctx, phone.credentialID, ownerToken)).status).toBe(204)
  expect((await ctx.identity.user(owner.account.id))?.passkeys).toBeUndefined()
  const list = await fetch(`${ctx.url}/api/auth/passkeys`, { headers: bearer(ownerToken) })
  expect(await list.json()).toEqual([])
  expect((await remove(ctx, phone.credentialID, ownerToken)).status).toBe(404)

  const singleStep = await cookieJar(ctx.url).request("/api/auth/login", {
    body: { email: "owner@example.test", password: PASSWORD },
    origin: ctx.url,
  })
  expect(singleStep.status).toBe(200)
  expect(singleStep.headers.get("set-cookie")).toContain("xone_session=")
  const signed = (await singleStep.json()) as Auth.User
  expect(signed.email).toBe("owner@example.test")
  expect(signed).not.toHaveProperty("mfaRequired")
  expect(owner.account.email).toBe("owner@example.test")
  expect(other.account.email).toBe("other@example.test")
})
