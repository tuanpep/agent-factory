import { timingSafeEqual } from "node:crypto"

import type { IdentityStore } from "@xone/builder/identity-store"
import type { SecretBox } from "@xone/builder/secret-box"
import { Api } from "@xone/contracts/api"
import type { Auth } from "@xone/contracts/auth"
import { Hosts } from "@xone/contracts/hosts"
import { Id } from "@xone/contracts/id"
import type { Settings } from "@xone/contracts/settings"
import { Hono } from "hono"
import type { Context } from "hono"

import { Account } from "../auth/account"
import { Middleware } from "../auth/middleware"
import { Oidc } from "../auth/oidc"
import { Password } from "../auth/password"
import { Session } from "../auth/session"
import { Throttle } from "../auth/throttle"
import { Totp } from "../auth/totp"
import { Webauthn } from "../auth/webauthn"
import { Http } from "../http"

interface Pending {
  providerID: string
  state: string
  nonce: string
  codeVerifier: string
  redirectUri: string
  origin: string
  correlation: string
  expiresAt: number
}

interface MfaPending {
  userID: string
  method: "cookie" | "token" | "sso"
  expiresAt: number
}

type PasskeyPending =
  | { kind: "registration"; userID: string; expiresAt: number }
  | { kind: "signin"; method: "cookie" | "token"; expiresAt: number }
  | { kind: "mfa"; userID: string; mfaChallenge: string; expiresAt: number }

type FactorCheck = { ok: true; kind: "totp" | "recovery"; mfa: IdentityStore.Mfa } | { ok: false; reason: string }

const MAX_PENDING = 1000
const SSO_COOKIE = "xone_sso"
const SSO_COOKIE_PATH = "/api/auth/sso"
const MFA_CHALLENGE_TTL_MS = 5 * 60_000
const TOTP_SECRET_NAME = "MFA_TOTP"

function randomToken() {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url")
}

function cookieValue(header: string | null | undefined, name: string) {
  if (!header) return undefined
  for (const part of header.split(";")) {
    const index = part.indexOf("=")
    if (index < 0) continue
    if (part.slice(0, index).trim() !== name) continue
    const value = part.slice(index + 1).trim()
    if (value) return value
  }
  return undefined
}

function sameToken(left: string, right: string) {
  const a = Buffer.from(left)
  const b = Buffer.from(right)
  return a.length === b.length && timingSafeEqual(a, b)
}

function ssoCookieHeader(token: string, cookieSecure: boolean) {
  const attributes = `HttpOnly; Path=${SSO_COOKIE_PATH}; SameSite=Lax${cookieSecure ? "; Secure" : ""}`
  return `${SSO_COOKIE}=${token}; ${attributes}; Max-Age=${Math.floor(Oidc.TRANSACTION_TTL_MS / 1000)}`
}

function clearSsoCookieHeader(cookieSecure: boolean) {
  const attributes = `HttpOnly; Path=${SSO_COOKIE_PATH}; SameSite=Lax${cookieSecure ? "; Secure" : ""}`
  return `${SSO_COOKIE}=; ${attributes}; Max-Age=0`
}

export interface Options {
  cookieSecure?: boolean
  allowedHosts?: readonly string[]
  settings?: () => Settings.Info
  /** Resolves an admin-owned encrypted secret reference through the server keyring. */
  resolveSecret?: (name: string) => Promise<string | undefined>
  /** Seals and opens MFA TOTP secrets with the server keyring. */
  secretBox?: SecretBox.Box
}

export function authHandlers(identity: IdentityStore.Store, options: Options = {}) {
  Middleware.bindSettings(identity, options.settings)
  const cookieSecure = options.cookieSecure ?? false
  const allowedHosts = options.allowedHosts ?? Hosts.DEFAULT
  const resolveSecret = options.resolveSecret ?? (async () => undefined)
  const secretBox = options.secretBox
  const throttle = Throttle.create()
  const mfaThrottle = Throttle.create()
  const pending = new Map<string, Pending>()
  const mfaChallenges = new Map<string, MfaPending>()
  const passkeyChallenges = new Map<string, PasskeyPending>()
  const webauthn = Webauthn.fromHosts(allowedHosts)

  const invalidCredentials = () => Http.error("unauthorized", "Invalid email or password")
  const tooMany = () => Http.error("unauthorized", "Too many sign-in attempts. Try again later.", 429)
  const tooManyVerify = () => Http.error("unauthorized", "Too many verification attempts. Try again later.", 429)
  const invalidCode = () => Http.error("unauthorized", "Invalid verification code")
  const ssoRefused = () => Http.error("forbidden", "Sign-in is not allowed for this account")
  const ssoFailed = () => Http.error("unauthorized", "SSO sign-in could not be completed")

  const providers = () => options.settings?.().sso.providers ?? []
  const providerByID = (id: string) => providers().find((provider) => provider.id === id)

  function prune(now = Date.now()) {
    for (const [state, entry] of pending) if (entry.expiresAt <= now) pending.delete(state)
  }

  function rememberPending(entry: Pending) {
    prune()
    while (pending.size >= MAX_PENDING) {
      const oldest = pending.keys().next().value
      if (oldest === undefined) break
      pending.delete(oldest)
    }
    pending.set(entry.state, entry)
  }

  /**
   * Consumes a state entry once its browser correlation cookie matches, so a state value can never be replayed or
   * redeemed from another browser. Expired entries are still removed.
   */
  function consumePending(state: string | null | undefined, cookieHeader: string | null | undefined, now = Date.now()) {
    if (!state) return undefined
    const entry = pending.get(state)
    if (!entry) return undefined
    if (entry.expiresAt <= now) {
      pending.delete(state)
      return undefined
    }
    const correlation = cookieValue(cookieHeader, SSO_COOKIE)
    if (!correlation || !sameToken(correlation, entry.correlation)) return undefined
    pending.delete(state)
    return entry
  }

  function pruneMfaChallenges(now = Date.now()) {
    for (const [token, entry] of mfaChallenges) if (entry.expiresAt <= now) mfaChallenges.delete(token)
  }

  function issueMfaChallenge(userID: string, method: MfaPending["method"], now = Date.now()): Auth.MfaChallenge {
    pruneMfaChallenges(now)
    while (mfaChallenges.size >= MAX_PENDING) {
      const oldest = mfaChallenges.keys().next().value
      if (oldest === undefined) break
      mfaChallenges.delete(oldest)
    }
    const challenge = randomToken()
    const expiresAt = now + MFA_CHALLENGE_TTL_MS
    mfaChallenges.set(challenge, { userID, method, expiresAt })
    return { mfaRequired: true, challenge, expiresAt: new Date(expiresAt).toISOString() }
  }

  function hasMfa(account: IdentityStore.Account) {
    return Boolean(account.mfa?.secret) || (account.passkeys?.length ?? 0) > 0
  }

  function prunePasskeyChallenges(now = Date.now()) {
    for (const [challenge, entry] of passkeyChallenges) if (entry.expiresAt <= now) passkeyChallenges.delete(challenge)
  }

  function rememberPasskeyChallenge(challenge: string, entry: PasskeyPending) {
    prunePasskeyChallenges()
    while (passkeyChallenges.size >= MAX_PENDING) {
      const oldest = passkeyChallenges.keys().next().value
      if (oldest === undefined) break
      passkeyChallenges.delete(oldest)
    }
    passkeyChallenges.set(challenge, entry)
  }

  /** Consumes a passkey challenge once, whether verification succeeds or fails. */
  function consumePasskeyChallenge(challenge: string, now = Date.now()) {
    const entry = passkeyChallenges.get(challenge)
    if (!entry) return undefined
    passkeyChallenges.delete(challenge)
    return entry.expiresAt <= now ? undefined : entry
  }

  const publicPasskey = (passkey: IdentityStore.Passkey): Auth.Passkey => ({
    credentialID: passkey.credentialID,
    name: passkey.name,
    ...(passkey.transports ? { transports: passkey.transports } : {}),
    createdAt: passkey.createdAt,
    ...(passkey.lastUsedAt ? { lastUsedAt: passkey.lastUsedAt } : {}),
  })

  async function accountByPasskey(credentialID: string) {
    for (const account of await identity.listUsers()) {
      const passkey = account.passkeys?.find((candidate) => candidate.credentialID === credentialID)
      if (passkey) return { account, passkey }
    }
    return undefined
  }

  async function failMfaPasskey(userID: string, reason: string) {
    mfaThrottle.fail(userID)
    await recordAuthEvent("mfa.verify_failed", userID, `verify:${reason}`)
    return Http.error("unauthorized", "Passkey verification failed")
  }

  function decodeSealed(value: string | undefined): SecretBox.Sealed | undefined {
    if (!value) return undefined
    try {
      const parsed = JSON.parse(value) as Partial<SecretBox.Sealed>
      if (
        typeof parsed.keyID !== "string" ||
        typeof parsed.alg !== "string" ||
        typeof parsed.nonce !== "string" ||
        typeof parsed.ciphertext !== "string"
      )
        return undefined
      return parsed as SecretBox.Sealed
    } catch {
      return undefined
    }
  }

  async function openTotpSecret(account: IdentityStore.Account, sealedValue = account.mfa?.secret) {
    if (!secretBox) return undefined
    const sealed = decodeSealed(sealedValue)
    if (!sealed) return undefined
    return secretBox.open(account.id, TOTP_SECRET_NAME, sealed).catch(() => undefined)
  }

  async function recordAuthEvent(type: IdentityStore.AuthEventType, userID: string | null, detail?: string) {
    await identity.recordAuthEvent({
      userID,
      type,
      time: new Date().toISOString(),
      ...(detail === undefined ? {} : { detail }),
    })
  }

  async function checkFactor(account: IdentityStore.Account, input: string): Promise<FactorCheck> {
    const mfa = account.mfa
    if (!mfa?.secret) return { ok: false, reason: "no_secret" }
    const code = input.trim()
    if (/^\d{6}$/.test(code)) {
      const secret = await openTotpSecret(account)
      if (!secret) return { ok: false, reason: "unreadable_secret" }
      const checked = Totp.verify(secret, code, { lastUsedStep: mfa.lastUsedStep })
      if (!checked.ok) return { ok: false, reason: checked.reason === "reused" ? "reused_code" : "invalid_code" }
      return { ok: true, kind: "totp", mfa: { ...mfa, lastUsedStep: checked.step } }
    }
    const hashes = mfa.recoveryCodes ?? []
    const matched = Totp.matchRecoveryCode(hashes, code)
    if (!matched) return { ok: false, reason: "invalid_recovery_code" }
    return { ok: true, kind: "recovery", mfa: { ...mfa, recoveryCodes: hashes.filter((hash) => hash !== matched) } }
  }

  async function saveMfa(account: IdentityStore.Account, mfa: IdentityStore.Mfa) {
    const updated: IdentityStore.Account = { ...account, mfa, updatedAt: new Date().toISOString() }
    await identity.updateUser(updated)
    return updated
  }

  async function signIn(emailInput: string, password: string) {
    const email = Account.normalizeEmail(emailInput)
    if (throttle.blocked(email)) return { response: tooMany() }
    const account = await identity.userByEmail(email)
    const valid = await Password.verify(password, account?.passwordHash)
    if (!account || account.disabled || !valid) {
      throttle.fail(email)
      return { response: invalidCredentials() }
    }
    throttle.reset(email)
    return { account }
  }

  /**
   * Every browser sign-in creates its session here, so password login and SSO share rotation, cookie handling,
   * audit hooks and the future MFA gate.
   */
  async function browserSession(c: Context, account: IdentityStore.Account) {
    // Rotate any session the browser already had, so a new login never keeps an older cookie valid.
    const previous = Session.fromCookie(c.req.header("cookie"))
    if (previous) await identity.deleteSession(Session.hashToken(previous))
    const session = await Session.create(identity, account.id)
    return Session.cookieHeader(session.token, cookieSecure)
  }

  async function finishSso(c: Context): Promise<Response> {
    const parameters = new URL(c.req.url).searchParams
    const transaction = consumePending(parameters.get("state"), c.req.header("cookie"))
    if (!transaction) return Http.error("unauthorized", "SSO sign-in request is invalid or expired")
    const provider = providerByID(transaction.providerID)
    if (!provider) return Http.error("unauthorized", "SSO sign-in request is invalid or expired")
    const clientSecret = await resolveSecret(provider.clientSecretRef).catch(() => undefined)
    if (!clientSecret) return Http.error("internal", "SSO provider client secret is not available")
    const claims = await Oidc.complete(provider, clientSecret, transaction.redirectUri, parameters, transaction).catch(
      () => undefined,
    )
    if (!claims) return ssoFailed()
    const account = await linkAccount(identity, provider, claims)
    if (!account) return ssoRefused()
    if (hasMfa(account)) {
      const challenge = issueMfaChallenge(account.id, "sso")
      return new Response(null, {
        status: 302,
        headers: {
          Location: `${transaction.origin}/login?mfaChallenge=${encodeURIComponent(challenge.challenge)}`,
          "Cache-Control": "no-store",
        },
      })
    }
    const cookie = await browserSession(c, account)
    return new Response(null, {
      status: 302,
      headers: {
        Location: `${transaction.origin}/`,
        "Set-Cookie": cookie,
        "Cache-Control": "no-store",
      },
    })
  }

  return new Hono()
    .get(Api.routes.auth.me.path, async (c) => {
      const account = await identity.user(Middleware.actorOf(c).id)
      return account ? Http.json(Account.publicUser(account)) : Http.error("unauthorized", "Sign in is required")
    })
    .post(Api.routes.auth.login.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.auth.login.body)
      if ("response" in input) return input.response
      const signed = await signIn(input.data.email, input.data.password)
      if ("response" in signed) return signed.response
      if (hasMfa(signed.account)) return Http.json(issueMfaChallenge(signed.account.id, "cookie"))
      const cookie = await browserSession(c, signed.account)
      return Http.json(Account.publicUser(signed.account), 200, { "Set-Cookie": cookie })
    })
    .post(Api.routes.auth.token.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.auth.token.body)
      if ("response" in input) return input.response
      const signed = await signIn(input.data.email, input.data.password)
      if ("response" in signed) return signed.response
      if (hasMfa(signed.account)) return Http.json(issueMfaChallenge(signed.account.id, "token"))
      const session = await Session.create(identity, signed.account.id)
      const result: Auth.TokenResult = {
        token: session.token,
        expiresAt: session.expiresAt,
        user: Account.publicUser(signed.account),
      }
      return Http.json(result)
    })
    .get(Api.routes.auth.ssoProviders.path, () =>
      Http.json(providers().map((provider) => ({ id: provider.id, name: provider.name }))),
    )
    .post(Api.routes.auth.ssoStart.path, async (c) => {
      if (!Middleware.originAllowed(c.req.raw, allowedHosts))
        return Http.error("forbidden", "Origin is required and must be allowed")
      const originHeader = c.req.header("origin")
      const originURL = originHeader ? new URL(originHeader) : undefined
      const parsedOrigin =
        originURL && (originURL.protocol === "http:" || originURL.protocol === "https:") ? originURL.origin : undefined
      if (!parsedOrigin) return Http.error("forbidden", "Origin is required and must be allowed")
      const input = await Http.body(c.req.raw, Api.routes.auth.ssoStart.body)
      if ("response" in input) return input.response
      const provider = providerByID(input.data.provider)
      if (!provider) return Http.error("not_found", "No SSO provider with that ID")
      const redirectUri = `${parsedOrigin}/api/auth/sso/callback`
      const started = await Oidc.start(provider, redirectUri).catch(() => undefined)
      if (!started) return Http.error("upstream", "The identity provider could not be reached")
      const correlation = randomToken()
      rememberPending({
        providerID: provider.id,
        state: started.state,
        nonce: started.nonce,
        codeVerifier: started.codeVerifier,
        redirectUri,
        origin: parsedOrigin,
        correlation,
        expiresAt: started.expiresAt,
      })
      const result: Auth.SsoStartResult = { authorizationUrl: started.authorizationUrl }
      return Http.json(result, 200, { "Set-Cookie": ssoCookieHeader(correlation, cookieSecure) })
    })
    .get(Api.routes.auth.ssoCallback.path, async (c) => {
      const response = await finishSso(c)
      response.headers.append("Set-Cookie", clearSsoCookieHeader(cookieSecure))
      return response
    })
    .get(Api.routes.auth.identities.path, async (c) => {
      const links = await identity.identitiesForUser(Middleware.actorOf(c).id)
      const names = new Map(providers().map((provider) => [provider.id, provider.name]))
      return Http.json(
        links.map((link) => ({
          provider: link.provider,
          name: names.get(link.provider) ?? link.provider,
          subject: link.subject,
        })),
      )
    })
    .delete(Api.routes.auth.unlinkIdentity.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.auth.unlinkIdentity.body)
      if ("response" in input) return input.response
      const actor = Middleware.actorOf(c)
      const account = await identity.user(actor.id)
      if (!account) return Http.error("unauthorized", "Sign in is required")
      const { provider, subject } = input.data
      const links = await identity.identitiesForUser(actor.id)
      if (!links.some((link) => link.provider === provider && link.subject === subject))
        return Http.error("not_found", "No linked identity with that provider")
      if (!account.passwordHash && links.length <= 1)
        return Http.error("conflict", "Cannot unlink the last sign-in method")
      await identity.deleteIdentity(provider, subject, actor.id)
      return Http.empty()
    })
    .post(Api.routes.auth.logout.path, async (c) => {
      const sessionHash = Middleware.sessionHashOf(c)
      await identity.deleteSession(sessionHash)
      Middleware.forgetAuthenticated(identity, sessionHash)
      return Http.empty({ "Set-Cookie": Session.clearCookieHeader(cookieSecure) })
    })
    .post(Api.routes.auth.password.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.auth.password.body)
      if ("response" in input) return input.response
      const account = await identity.user(Middleware.actorOf(c).id)
      if (!account) return Http.error("unauthorized", "Sign in is required")
      const valid = await Password.verify(input.data.currentPassword, account.passwordHash)
      if (!valid) return Http.error("unauthorized", "Current password is incorrect")
      const updated = {
        ...account,
        passwordHash: await Password.hash(input.data.newPassword),
        updatedAt: new Date().toISOString(),
      }
      // Change revokes every session, including the current one, and clears the cookie: sign in again with the new password.
      await identity.updateUserAndRevokeSessions(updated)
      Middleware.forgetAuthenticated(identity, Middleware.sessionHashOf(c))
      return Http.json(Account.publicUser(updated), 200, {
        "Set-Cookie": Session.clearCookieHeader(cookieSecure),
      })
    })
    .post(Api.routes.auth.reauth.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.auth.reauth.body)
      if ("response" in input) return input.response
      const account = await identity.user(Middleware.actorOf(c).id)
      if (!account) return Http.error("unauthorized", "Sign in is required")
      if (!account.passwordHash)
        return Http.error("bad_request", "Sign in with your passkey or SSO to confirm your identity")
      if (throttle.blocked(account.email)) return tooMany()
      const valid = await Password.verify(input.data.password, account.passwordHash)
      if (!valid) {
        throttle.fail(account.email)
        return Http.error("unauthorized", "Current password is incorrect")
      }
      throttle.reset(account.email)
      if (hasMfa(account)) {
        if (!account.mfa?.secret) return Http.error("bad_request", "Sign in with your passkey to confirm your identity")
        if (mfaThrottle.blocked(account.id)) return tooManyVerify()
        const checked = input.data.code ? await checkFactor(account, input.data.code) : undefined
        if (!checked?.ok) {
          mfaThrottle.fail(account.id)
          await recordAuthEvent("mfa.verify_failed", account.id, `reauth:${checked?.reason ?? "missing_code"}`)
          return invalidCode()
        }
        mfaThrottle.reset(account.id)
        await saveMfa(account, checked.mfa)
        if (checked.kind === "recovery") await recordAuthEvent("mfa.recovery_code_used", account.id, "reauth")
      }
      const now = Date.now()
      Middleware.noteAuthenticated(identity, Middleware.sessionHashOf(c), now)
      const result: Auth.ReauthResult = { authenticatedAt: new Date(now).toISOString() }
      return Http.json(result)
    })
    .post(Api.routes.auth.mfaEnroll.path, async (c) => {
      const account = await identity.user(Middleware.actorOf(c).id)
      if (!account) return Http.error("unauthorized", "Sign in is required")
      if (hasMfa(account)) return Http.error("conflict", "MFA is already enrolled")
      if (!secretBox)
        return Http.error(
          "bad_request",
          "MFA enrollment needs a secret keyring; set XONE_SECRET_KEYS and XONE_SECRET_KEY_ACTIVE",
        )
      const secret = Totp.generateSecret()
      const sealed = await secretBox.seal(account.id, TOTP_SECRET_NAME, secret)
      await identity.updateUser({
        ...account,
        mfa: { pendingSecret: JSON.stringify(sealed) },
        updatedAt: new Date().toISOString(),
      })
      const result: Auth.MfaEnrollResult = { secret, otpauthUri: Totp.otpauthUri(secret, account.email) }
      return Http.json(result)
    })
    .post(Api.routes.auth.mfaConfirm.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.auth.mfaConfirm.body)
      if ("response" in input) return input.response
      const account = await identity.user(Middleware.actorOf(c).id)
      if (!account) return Http.error("unauthorized", "Sign in is required")
      if (hasMfa(account)) return Http.error("conflict", "MFA is already enrolled")
      const pendingSealed = account.mfa?.pendingSecret
      if (!pendingSealed) return Http.error("bad_request", "Start MFA enrollment first")
      if (mfaThrottle.blocked(account.id)) return tooManyVerify()
      const secret = await openTotpSecret(account, pendingSealed)
      if (!secret) return Http.error("internal", "The pending MFA secret could not be read")
      const checked = Totp.verify(secret, input.data.code)
      if (!checked.ok) {
        mfaThrottle.fail(account.id)
        await recordAuthEvent("mfa.verify_failed", account.id, `confirm:${checked.reason}`)
        return invalidCode()
      }
      mfaThrottle.reset(account.id)
      const recoveryCodes = Totp.generateRecoveryCodes()
      const updated: IdentityStore.Account = {
        ...account,
        mfa: {
          secret: pendingSealed,
          recoveryCodes: recoveryCodes.map((code) => Totp.hashRecoveryCode(code)),
          lastUsedStep: checked.step,
        },
        updatedAt: new Date().toISOString(),
      }
      await identity.updateUser(updated)
      await recordAuthEvent("mfa.enrolled", account.id)
      const result: Auth.MfaConfirmResult = { recoveryCodes }
      return Http.json(result)
    })
    .post(Api.routes.auth.mfaDisable.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.auth.mfaDisable.body)
      if ("response" in input) return input.response
      const account = await identity.user(Middleware.actorOf(c).id)
      if (!account) return Http.error("unauthorized", "Sign in is required")
      if (!hasMfa(account)) return Http.error("bad_request", "MFA is not enabled")
      if (mfaThrottle.blocked(account.id)) return tooManyVerify()
      const checked = await checkFactor(account, input.data.code)
      if (!checked.ok) {
        mfaThrottle.fail(account.id)
        await recordAuthEvent("mfa.verify_failed", account.id, `disable:${checked.reason}`)
        return invalidCode()
      }
      mfaThrottle.reset(account.id)
      const cleared: IdentityStore.Account = { ...account, updatedAt: new Date().toISOString() }
      delete cleared.mfa
      await identity.updateUser(cleared)
      if (checked.kind === "recovery") await recordAuthEvent("mfa.recovery_code_used", account.id, "disable")
      return Http.empty()
    })
    .post(Api.routes.auth.mfaVerify.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.auth.mfaVerify.body)
      if ("response" in input) return input.response
      const now = Date.now()
      pruneMfaChallenges(now)
      const challenge = mfaChallenges.get(input.data.challenge)
      if (!challenge || challenge.expiresAt <= now) {
        if (challenge) mfaChallenges.delete(input.data.challenge)
        return Http.error("unauthorized", "MFA challenge is invalid or expired")
      }
      if (
        (challenge.method === "cookie" || challenge.method === "sso") &&
        !Middleware.originAllowed(c.req.raw, allowedHosts)
      )
        return Http.error("forbidden", "Origin is required and must be allowed")
      const account = await identity.user(challenge.userID)
      if (!account || account.disabled) return Http.error("unauthorized", "MFA challenge is invalid or expired")
      if (mfaThrottle.blocked(account.id)) return tooManyVerify()
      const checked = await checkFactor(account, input.data.code)
      if (!checked.ok) {
        mfaThrottle.fail(account.id)
        await recordAuthEvent("mfa.verify_failed", account.id, `verify:${checked.reason}`)
        return invalidCode()
      }
      mfaThrottle.reset(account.id)
      const updated = await saveMfa(account, checked.mfa)
      if (checked.kind === "recovery") await recordAuthEvent("mfa.recovery_code_used", account.id, "verify")
      mfaChallenges.delete(input.data.challenge)
      if (challenge.method === "token") {
        const session = await Session.create(identity, account.id)
        const result: Auth.TokenResult = {
          token: session.token,
          expiresAt: session.expiresAt,
          user: Account.publicUser(updated),
        }
        return Http.json(result)
      }
      const cookie = await browserSession(c, updated)
      return Http.json(Account.publicUser(updated), 200, { "Set-Cookie": cookie })
    })
    .get(Api.routes.auth.passkeys.path, async (c) => {
      const account = await identity.user(Middleware.actorOf(c).id)
      if (!account) return Http.error("unauthorized", "Sign in is required")
      return Http.json((account.passkeys ?? []).map(publicPasskey))
    })
    .post(Api.routes.auth.passkeyRegisterOptions.path, async (c) => {
      const account = await identity.user(Middleware.actorOf(c).id)
      if (!account) return Http.error("unauthorized", "Sign in is required")
      const relying = Webauthn.relyingParty(webauthn, c.req.header("origin"))
      if (!relying) return Http.error("forbidden", "Origin is required and must be allowed")
      const options = await Webauthn.registrationOptions({
        config: webauthn,
        rpID: relying.rpID,
        userID: account.id,
        userName: account.email,
        displayName: account.name,
        excludeCredentials: (account.passkeys ?? []).map((passkey) => ({
          id: passkey.credentialID,
          ...(passkey.transports ? { transports: passkey.transports } : {}),
        })),
      })
      rememberPasskeyChallenge(options.challenge, {
        kind: "registration",
        userID: account.id,
        expiresAt: Date.now() + Webauthn.CHALLENGE_TTL_MS,
      })
      return Http.json(options)
    })
    .post(Api.routes.auth.passkeyRegister.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.auth.passkeyRegister.body)
      if ("response" in input) return input.response
      if (!Webauthn.relyingParty(webauthn, c.req.header("origin")))
        return Http.error("forbidden", "Origin is required and must be allowed")
      const account = await identity.user(Middleware.actorOf(c).id)
      if (!account) return Http.error("unauthorized", "Sign in is required")
      const challenge = Webauthn.challengeOf(input.data.response)
      if (!challenge) return Http.error("bad_request", "Passkey response is missing its challenge")
      const pending = consumePasskeyChallenge(challenge)
      if (!pending || pending.kind !== "registration" || pending.userID !== account.id)
        return Http.error("unauthorized", "Passkey registration challenge is invalid or expired")
      const verified = await Webauthn.verifyRegistration({
        config: webauthn,
        response: input.data.response,
        expectedChallenge: challenge,
      })
      if (!verified) return Http.error("unauthorized", "Passkey registration could not be verified")
      const duplicate = (await identity.listUsers()).some((user) =>
        user.passkeys?.some((passkey) => passkey.credentialID === verified.credentialID),
      )
      if (duplicate) return Http.error("conflict", "That passkey is already registered")
      const now = new Date().toISOString()
      const passkey: IdentityStore.Passkey = {
        name: input.data.name,
        credentialID: verified.credentialID,
        publicKey: verified.publicKey,
        counter: verified.counter,
        ...(verified.transports ? { transports: verified.transports } : {}),
        createdAt: now,
      }
      await identity.updateUser({
        ...account,
        passkeys: [...(account.passkeys ?? []), passkey],
        updatedAt: now,
      })
      await recordAuthEvent("passkey.registered", account.id, passkey.name)
      return Http.json(publicPasskey(passkey), 201)
    })
    .delete(Api.routes.auth.passkeyRemove.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.auth.passkeyRemove.body)
      if ("response" in input) return input.response
      const account = await identity.user(Middleware.actorOf(c).id)
      if (!account) return Http.error("unauthorized", "Sign in is required")
      const passkeys = account.passkeys ?? []
      const found = passkeys.find((passkey) => passkey.credentialID === input.data.credentialID)
      if (!found) return Http.error("not_found", "No passkey with that credential ID")
      const remaining = passkeys.filter((passkey) => passkey.credentialID !== found.credentialID)
      const updated: IdentityStore.Account = { ...account, updatedAt: new Date().toISOString() }
      if (remaining.length > 0) updated.passkeys = remaining
      else delete updated.passkeys
      await identity.updateUser(updated)
      await recordAuthEvent("passkey.removed", account.id, found.name)
      return Http.empty()
    })
    .post(Api.routes.auth.passkeySignInOptions.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.auth.passkeySignInOptions.body)
      if ("response" in input) return input.response
      const relying = Webauthn.relyingParty(webauthn, c.req.header("origin"))
      if (!relying) return Http.error("forbidden", "Origin is required and must be allowed")
      const options = await Webauthn.authenticationOptions({ rpID: relying.rpID })
      rememberPasskeyChallenge(options.challenge, {
        kind: "signin",
        method: input.data.method,
        expiresAt: Date.now() + Webauthn.CHALLENGE_TTL_MS,
      })
      return Http.json(options)
    })
    .post(Api.routes.auth.passkeySignIn.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.auth.passkeySignIn.body)
      if ("response" in input) return input.response
      const challenge = Webauthn.challengeOf(input.data.response)
      if (!challenge) return Http.error("bad_request", "Passkey response is missing its challenge")
      const pending = consumePasskeyChallenge(challenge)
      if (!pending || pending.kind !== "signin")
        return Http.error("unauthorized", "Passkey sign-in challenge is invalid or expired")
      if (!Webauthn.relyingParty(webauthn, c.req.header("origin")))
        return Http.error("forbidden", "Origin is required and must be allowed")
      const match = await accountByPasskey(input.data.response.id)
      if (!match || match.account.disabled) return Http.error("unauthorized", "Passkey sign-in failed")
      const { account, passkey } = match
      const verified = await Webauthn.verifyAuthentication({
        config: webauthn,
        response: input.data.response,
        expectedChallenge: challenge,
        credential: passkey,
      })
      if (!verified) return Http.error("unauthorized", "Passkey sign-in failed")
      const now = new Date().toISOString()
      const updated: IdentityStore.Account = {
        ...account,
        passkeys: (account.passkeys ?? []).map((candidate) =>
          candidate.credentialID === passkey.credentialID
            ? { ...candidate, counter: verified.newCounter, lastUsedAt: now }
            : candidate,
        ),
        updatedAt: now,
      }
      await identity.updateUser(updated)
      await recordAuthEvent("passkey.used", updated.id, passkey.name)
      if (pending.method === "token") {
        const session = await Session.create(identity, updated.id)
        const result: Auth.TokenResult = {
          token: session.token,
          expiresAt: session.expiresAt,
          user: Account.publicUser(updated),
        }
        return Http.json(result)
      }
      const cookie = await browserSession(c, updated)
      return Http.json(Account.publicUser(updated), 200, { "Set-Cookie": cookie })
    })
    .post(Api.routes.auth.passkeyMfaOptions.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.auth.passkeyMfaOptions.body)
      if ("response" in input) return input.response
      const now = Date.now()
      pruneMfaChallenges(now)
      const challenge = mfaChallenges.get(input.data.challenge)
      if (!challenge || challenge.expiresAt <= now) {
        if (challenge) mfaChallenges.delete(input.data.challenge)
        return Http.error("unauthorized", "MFA challenge is invalid or expired")
      }
      const relying = Webauthn.relyingParty(webauthn, c.req.header("origin"))
      if (!relying) return Http.error("forbidden", "Origin is required and must be allowed")
      const account = await identity.user(challenge.userID)
      if (!account || account.disabled) return Http.error("unauthorized", "MFA challenge is invalid or expired")
      const passkeys = account.passkeys ?? []
      if (passkeys.length === 0) return Http.error("bad_request", "No passkeys are registered for this account")
      const options = await Webauthn.authenticationOptions({
        rpID: relying.rpID,
        allowCredentials: passkeys.map((passkey) => ({
          id: passkey.credentialID,
          ...(passkey.transports ? { transports: passkey.transports } : {}),
        })),
      })
      rememberPasskeyChallenge(options.challenge, {
        kind: "mfa",
        userID: account.id,
        mfaChallenge: input.data.challenge,
        expiresAt: now + Webauthn.CHALLENGE_TTL_MS,
      })
      return Http.json(options)
    })
    .post(Api.routes.auth.passkeyMfaVerify.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.auth.passkeyMfaVerify.body)
      if ("response" in input) return input.response
      const now = Date.now()
      pruneMfaChallenges(now)
      const challenge = mfaChallenges.get(input.data.challenge)
      if (!challenge || challenge.expiresAt <= now) {
        if (challenge) mfaChallenges.delete(input.data.challenge)
        return Http.error("unauthorized", "MFA challenge is invalid or expired")
      }
      if (!Webauthn.relyingParty(webauthn, c.req.header("origin")))
        return Http.error("forbidden", "Origin is required and must be allowed")
      const account = await identity.user(challenge.userID)
      if (!account || account.disabled) return Http.error("unauthorized", "MFA challenge is invalid or expired")
      const webauthnChallenge = Webauthn.challengeOf(input.data.response)
      if (!webauthnChallenge) {
        if (mfaThrottle.blocked(account.id)) return tooManyVerify()
        return failMfaPasskey(account.id, "passkey_challenge")
      }
      const pending = consumePasskeyChallenge(webauthnChallenge)
      if (
        !pending ||
        pending.kind !== "mfa" ||
        pending.userID !== account.id ||
        pending.mfaChallenge !== input.data.challenge
      ) {
        if (mfaThrottle.blocked(account.id)) return tooManyVerify()
        return failMfaPasskey(account.id, "passkey_challenge")
      }
      if (mfaThrottle.blocked(account.id)) return tooManyVerify()
      const passkey = (account.passkeys ?? []).find((candidate) => candidate.credentialID === input.data.response.id)
      if (!passkey) return failMfaPasskey(account.id, "passkey_unknown")
      const verified = await Webauthn.verifyAuthentication({
        config: webauthn,
        response: input.data.response,
        expectedChallenge: webauthnChallenge,
        credential: passkey,
      })
      if (!verified) return failMfaPasskey(account.id, "passkey_invalid")
      mfaThrottle.reset(account.id)
      const usedAt = new Date().toISOString()
      const updated: IdentityStore.Account = {
        ...account,
        passkeys: (account.passkeys ?? []).map((candidate) =>
          candidate.credentialID === passkey.credentialID
            ? { ...candidate, counter: verified.newCounter, lastUsedAt: usedAt }
            : candidate,
        ),
        updatedAt: usedAt,
      }
      await identity.updateUser(updated)
      await recordAuthEvent("passkey.used", account.id, passkey.name)
      mfaChallenges.delete(input.data.challenge)
      if (challenge.method === "token") {
        const session = await Session.create(identity, updated.id)
        const result: Auth.TokenResult = {
          token: session.token,
          expiresAt: session.expiresAt,
          user: Account.publicUser(updated),
        }
        return Http.json(result)
      }
      const cookie = await browserSession(c, updated)
      return Http.json(Account.publicUser(updated), 200, { "Set-Cookie": cookie })
    })
}

function emailDomainAllowed(provider: Settings.SsoProvider, email: string) {
  const at = email.lastIndexOf("@")
  if (at <= 0 || at === email.length - 1) return false
  const domain = email
    .slice(at + 1)
    .trim()
    .toLowerCase()
  return provider.allowedEmailDomains.some((allowed) => allowed.trim().toLowerCase().replace(/^@/, "") === domain)
}

/**
 * Linking rules: an existing provider + subject wins first; otherwise only a verified email on an allowed domain
 * may link to an existing account (or provision one when enabled). Everything else is refused.
 */
async function linkAccount(
  identity: IdentityStore.Store,
  provider: Settings.SsoProvider,
  claims: Oidc.Claims,
): Promise<IdentityStore.Account | undefined> {
  const linked = await identity.identity(provider.id, claims.subject)
  if (linked) {
    const account = await identity.user(linked.userID)
    return account && !account.disabled ? account : undefined
  }
  if (!claims.emailVerified || !claims.email || !emailDomainAllowed(provider, claims.email)) return undefined
  const email = Account.normalizeEmail(claims.email)
  const existing = await identity.userByEmail(email)
  if (existing) {
    if (existing.disabled) return undefined
    await identity.createIdentity({ provider: provider.id, subject: claims.subject, userID: existing.id })
    return existing
  }
  if (!provider.autoProvision) return undefined
  const now = new Date().toISOString()
  const account: IdentityStore.Account = {
    id: Id.create("user"),
    email,
    name: claims.name ?? email.split("@")[0] ?? email,
    role: provider.defaultRole,
    passwordHash: "",
    disabled: false,
    createdAt: now,
    updatedAt: now,
  }
  await identity.createUser(account)
  await identity.createIdentity({ provider: provider.id, subject: claims.subject, userID: account.id })
  return account
}
