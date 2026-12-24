import { timingSafeEqual } from "node:crypto"

import { AuditStore } from "@xone/builder/audit-store"
import type { IdentityStore } from "@xone/builder/identity-store"
import type { Mailer } from "@xone/builder/mailer"
import { RateLimit } from "@xone/builder/rate-limit"
import type { SecretBox } from "@xone/builder/secret-box"
import { Api } from "@xone/contracts/api"
import { Auth } from "@xone/contracts/auth"
import { Hosts } from "@xone/contracts/hosts"
import { Id } from "@xone/contracts/id"
import { NextPath } from "@xone/contracts/next-path"
import { Settings } from "@xone/contracts/settings"
import { SsoResult } from "@xone/contracts/sso-result"
import { Hono } from "hono"
import type { Context } from "hono"

import { Account } from "../auth/account"
import { Middleware } from "../auth/middleware"
import { Github } from "../auth/github"
import { Oidc } from "../auth/oidc"
import { Password } from "../auth/password"
import { Session } from "../auth/session"
import { SsoFailure } from "../auth/sso-failure"
import { Throttle } from "../auth/throttle"
import { Totp } from "../auth/totp"
import { Webauthn } from "../auth/webauthn"
import { Http } from "../http"
import { baseUrlFor, issueLink, mailLink } from "./user"

type Intent = { intent: "signin" } | { intent: "link"; userID: string }

type Pending = Intent & {
  providerID: string
  state: string
  nonce?: string
  codeVerifier: string
  redirectUri: string
  origin: string
  next: string
  correlation: string
  expiresAt: number
}

type MfaSource = { method: "cookie" } | { method: "sso"; providerID: string }

type MfaPending = MfaSource & { userID: string; expiresAt: number }

type PasskeyPending =
  | { kind: "registration"; userID: string; expiresAt: number }
  | { kind: "signin"; method: "cookie" | "token"; expiresAt: number }
  | { kind: "mfa"; userID: string; mfaChallenge: string; expiresAt: number }

type FactorCheck = { ok: true; kind: "totp" | "recovery"; mfa: IdentityStore.Mfa } | { ok: false; reason: string }

const MAX_PENDING = 1000
const MAX_NEXT_LENGTH = 2048
const SSO_COOKIE = "xone_sso"
const SSO_COOKIE_PATH = "/api/auth/sso"
const MFA_CHALLENGE_TTL_MS = 5 * 60_000
const TOTP_SECRET_NAME = "MFA_TOTP"
const DEFAULT_SESSION = Settings.Info.parse({}).session
const DEFAULT_LIMITS = Settings.Info.parse({}).rateLimit
const MFA_LIMITS: Throttle.Limits = {
  email: { maxFailures: 5, windowSeconds: 10 * 60, blockSeconds: 10 * 60 },
  ip: { maxFailures: 5, windowSeconds: 10 * 60, blockSeconds: 10 * 60 },
}

type SessionSettings = Settings.Info["session"]

/** Stable opaque identifier for a stored session, derived so the token hash never leaves the server. */
function publicSessionID(tokenHash: string) {
  return `sid_${Session.hashToken(`xone-session:${tokenHash}`)}`
}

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
  /** Live session lifetimes from platform settings; defaults to the schema defaults. */
  session?: () => SessionSettings
  audit?: AuditStore.Store
  rateLimit?: RateLimit.Store
  limits?: () => Throttle.Limits
  mailer?: Mailer.Port
  publicUrl?: string
  /** Tests only: local stand-ins for a social provider's fixed addresses. Never read from settings. */
  ssoIssuers?: SsoIssuers
}

export interface SsoIssuers {
  google?: string
  github?: Github.Endpoints
}

export function authHandlers(identity: IdentityStore.Store, options: Options = {}) {
  Middleware.bindSettings(identity, options.settings)
  const cookieSecure = options.cookieSecure ?? false
  const allowedHosts = options.allowedHosts ?? Hosts.DEFAULT
  const resolveSecret = options.resolveSecret ?? (async () => undefined)
  const secretBox = options.secretBox
  const sessionSettings = options.session ?? (() => DEFAULT_SESSION)
  const audit = options.audit ?? AuditStore.memory()
  const limits = options.limits ?? (() => DEFAULT_LIMITS)
  const rateLimit = options.rateLimit ?? RateLimit.memory()
  const throttle = Throttle.create(rateLimit, limits, "login")
  const inviteThrottle = Throttle.create(rateLimit, limits, "invite")
  const resetThrottle = Throttle.create(rateLimit, limits, "reset")
  const forgotThrottle = Throttle.create(rateLimit, limits, "forgot")
  const mfaThrottle = Throttle.create(RateLimit.memory(), () => MFA_LIMITS, "login")
  const pending = new Map<string, Pending>()
  const mfaChallenges = new Map<string, MfaPending>()
  const passkeyChallenges = new Map<string, PasskeyPending>()
  const webauthn = Webauthn.fromHosts(allowedHosts)

  const invalidCredentials = () => Http.error("unauthorized", "Invalid email or password")
  const tooMany = (retryAfterSeconds: number, message = "Too many sign-in attempts. Try again later.") =>
    Http.error("rate_limited", message, 429, {
      "Retry-After": String(Math.max(1, Math.ceil(retryAfterSeconds))),
    })
  const tooManyVerify = (retryAfterSeconds: number) =>
    tooMany(retryAfterSeconds, "Too many verification attempts. Try again later.")
  const invalidCode = () => Http.error("unauthorized", "Invalid verification code")

  const mfaSubject = (userID: string) => ({ email: userID, ip: null })
  async function mfaBlocked(userID: string) {
    const limited = await mfaThrottle.blocked(mfaSubject(userID))
    return limited.blocked ? tooManyVerify(limited.retryAfterSeconds) : undefined
  }

  const providers = () => options.settings?.().sso.providers ?? []
  const providerByID = (id: string) => providers().find((provider) => provider.id === id)
  const nextPath = (value: string | undefined) =>
    NextPath.safe(value && value.length <= MAX_NEXT_LENGTH ? value : undefined)
  /** The one place a provider's type chooses the protocol; everything after it is shared. */
  function adapter(provider: Settings.SsoProvider) {
    const type = providerType(provider)
    const { clientID } = provider
    if (type === "github") {
      const github: Github.Provider = { clientID, endpoints: options.ssoIssuers?.github }
      return {
        start: (redirectUri: string) => Github.start(github, redirectUri),
        complete: (secret: string, redirectUri: string, parameters: URLSearchParams, transaction: Oidc.Transaction) =>
          Github.complete(github, secret, redirectUri, parameters, transaction),
      }
    }
    const issuer = (type === "google" ? options.ssoIssuers?.google : undefined) ?? provider.issuer
    const oidc: Oidc.Provider = { type, issuer, clientID }
    return {
      start: (redirectUri: string) => Oidc.start(oidc, redirectUri),
      complete: (secret: string, redirectUri: string, parameters: URLSearchParams, transaction: Oidc.Transaction) =>
        Oidc.complete(oidc, secret, redirectUri, parameters, transaction),
    }
  }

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

  function issueMfaChallenge(userID: string, source: MfaSource, now = Date.now()): Auth.MfaChallenge {
    pruneMfaChallenges(now)
    while (mfaChallenges.size >= MAX_PENDING) {
      const oldest = mfaChallenges.keys().next().value
      if (oldest === undefined) break
      mfaChallenges.delete(oldest)
    }
    const challenge = randomToken()
    const expiresAt = now + MFA_CHALLENGE_TTL_MS
    mfaChallenges.set(challenge, { ...source, userID, expiresAt })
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
    await mfaThrottle.fail(mfaSubject(userID))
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

  async function signIn(emailInput: string, password: string, meta: AuditStore.RequestMeta) {
    const email = Account.normalizeEmail(emailInput)
    const subject = { email, ip: meta.ip }
    const limited = await throttle.blocked(subject)
    if (limited.blocked) {
      const account = await identity.userByEmail(email)
      await audit.append({
        type: "auth.rate_limited",
        actor: null,
        subject: account?.id ?? null,
        ip: meta.ip,
        userAgent: meta.userAgent,
        outcome: "error",
        reason: "rate_limited",
      })
      return { response: tooMany(limited.retryAfterSeconds) }
    }
    const account = await identity.userByEmail(email)
    const valid = await Password.verify(password, account?.passwordHash)
    if (!account || account.disabled || account.service || !valid) {
      await throttle.fail(subject)
      await audit.append({
        type: "auth.sign_in_failed",
        actor: null,
        subject: account?.id ?? null,
        ip: meta.ip,
        userAgent: meta.userAgent,
        outcome: "error",
        reason: "invalid_credentials",
      })
      return { response: invalidCredentials() }
    }
    await throttle.reset(subject)
    await audit.append({
      type: "auth.signed_in",
      actor: account.id,
      subject: account.id,
      ip: meta.ip,
      userAgent: meta.userAgent,
      outcome: "ok",
      reason: "password",
    })
    return { account }
  }

  /**
   * Every browser sign-in creates its session here, so password login and SSO share rotation, cookie handling,
   * audit hooks and the MFA gate.
   */
  async function browserSession(c: Context, account: IdentityStore.Account) {
    // Rotate any session the browser already had, so a new login never keeps an older cookie valid.
    const previous = Session.fromCookie(c.req.header("cookie"))
    if (previous) {
      const previousHash = Session.hashToken(previous)
      await identity.deleteSession(previousHash)
      Middleware.forgetAuthenticated(identity, previousHash)
    }
    const policy = sessionSettings()
    const session = await createSession(account.id, c.req.raw, policy)
    return Session.cookieHeaders(session.token, cookieSecure, policy.absoluteTimeoutSeconds)
  }

  function redirectWithHeaders(location: string, cookies: [string, string][] = []): Response {
    const headers = new Headers({ Location: location, "Cache-Control": "no-store" })
    for (const [name, value] of cookies) headers.append(name, value)
    return new Response(null, { status: 302, headers })
  }

  async function recordSsoSignIn(userID: string, providerID: string, meta: AuditStore.RequestMeta) {
    await audit.append({
      type: "auth.signed_in",
      actor: userID,
      subject: userID,
      ip: meta.ip,
      userAgent: meta.userAgent,
      outcome: "ok",
      reason: `sso:${providerID}`,
    })
  }

  /** The callback is a page navigation, so every outcome is a redirect to a page a person can read. */
  async function finishSso(c: Context): Promise<Response> {
    const parameters = new URL(c.req.url).searchParams
    const transaction = consumePending(parameters.get("state"), c.req.header("cookie"))
    // Anyone can call this without a transaction, unthrottled, so nothing is recorded: the audit is append-only.
    // Its origin is unknown too, so the redirect stays on the site that received the callback.
    if (!transaction) return redirectWithHeaders("/login?ssoError=expired")
    const meta = AuditStore.requestMeta(c.req.raw, c.env)
    return transaction.intent === "link"
      ? finishLink(c, transaction, parameters, meta)
      : finishSignIn(c, transaction, parameters, meta)
  }

  // Error causes can carry provider or account data, so only their kind is logged.
  const report = (message: string) => (cause: unknown) =>
    console.error(message, cause instanceof Error ? cause.name : "unknown error")

  async function finishSignIn(
    c: Context,
    transaction: Pending,
    parameters: URLSearchParams,
    meta: AuditStore.RequestMeta,
  ) {
    const result = await completeSso(c, transaction, parameters, meta).catch((cause: unknown) => {
      report("Could not complete SSO sign-in.")(cause)
      return { error: "failed" as const, userID: undefined }
    })
    if (result instanceof Response) return result
    await audit
      .append({
        type: "auth.sign_in_failed",
        actor: null,
        subject: result.userID ?? null,
        ip: meta.ip,
        userAgent: meta.userAgent,
        outcome: "error",
        reason: result.error,
      })
      .catch(report("Could not record a failed SSO sign-in."))
    // Keeps where the person was going, so trying again still gets them there.
    const next = transaction.next === "/" ? "" : `&next=${encodeURIComponent(transaction.next)}`
    return redirectWithHeaders(`${transaction.origin}/login?ssoError=${result.error}${next}`)
  }

  /**
   * Connects a provider to the account that started it. Only that account's own live browser session may finish, and
   * nothing here creates a session, an account or an MFA challenge.
   */
  async function finishLink(
    c: Context,
    transaction: Pending & { intent: "link" },
    parameters: URLSearchParams,
    meta: AuditStore.RequestMeta,
  ) {
    let actor: IdentityStore.Account | undefined
    const result = await (async (): Promise<SsoResult.Info | { linked: true; created: true }> => {
      actor = await Middleware.browserActor(c.req.raw, identity, sessionSettings)
      return actor?.id === transaction.userID ? connect(transaction, parameters) : { linked: false, error: "expired" }
    })().catch((cause: unknown): SsoResult.Info => {
      report("Could not connect an SSO identity.")(cause)
      return { linked: false, error: "failed" }
    })
    if (!result.linked || "created" in result)
      await audit
        .append({
          type: "auth.identity_linked",
          actor: actor?.id ?? null,
          subject: transaction.userID,
          ip: meta.ip,
          userAgent: meta.userAgent,
          outcome: result.linked ? "ok" : "error",
          reason: `sso:${transaction.providerID}${result.linked ? "" : `:${result.error}`}`,
        })
        .catch(report("Could not record a connected SSO identity."))
    // Without a session the app would only bounce to the login page and drop the result.
    const path = actor ? transaction.next : "/login"
    const outcome: SsoResult.Info = result.linked ? { linked: true } : result
    return redirectWithHeaders(`${transaction.origin}${SsoResult.append(path, outcome)}`)
  }

  /** Exchanges the code and adds the identity. Email and domain do not matter: both accounts are proved. */
  async function connect(
    transaction: Pending & { intent: "link" },
    parameters: URLSearchParams,
  ): Promise<SsoResult.Info | { linked: true; created: true }> {
    const exchanged = await exchange(transaction, parameters)
    if ("error" in exchanged) return { linked: false, error: exchanged.error }
    const { provider, profile } = exchanged
    const owned = async () => (await identity.identity(provider.id, profile.subject))?.userID
    const taken = (owner: string): SsoResult.Info =>
      owner === transaction.userID ? { linked: true } : { linked: false, error: "already_linked" }
    const owner = await owned()
    if (owner) return taken(owner)
    return identity
      .createIdentity({ provider: provider.id, subject: profile.subject, userID: transaction.userID })
      .then(
        () => ({ linked: true as const, created: true as const }),
        // Another callback may have taken the identity since it was read.
        async (cause: unknown) => {
          const winner = await owned()
          if (winner) return taken(winner)
          throw cause
        },
      )
  }

  /** Everything between a matched transaction and a verified profile. */
  async function exchange(
    transaction: Pending,
    parameters: URLSearchParams,
  ): Promise<{ provider: Settings.SsoProvider; profile: Oidc.Profile } | { error: Auth.SsoError }> {
    if (parameters.get("error") === "access_denied") return { error: "cancelled" }
    const provider = providerByID(transaction.providerID)
    const failed = (error: Auth.SsoError, why: string) => {
      SsoFailure.log("callback", transaction.providerID, why)
      return { error }
    }
    if (!provider) return failed("unavailable", "the provider is no longer configured")
    const clientSecret = await resolveSecret(provider.clientSecretRef).catch(() => undefined)
    if (!clientSecret) return failed("unavailable", "the client secret is missing or cannot be decrypted")
    return adapter(provider)
      .complete(clientSecret, transaction.redirectUri, parameters, transaction)
      .then(
        (profile) => ({ provider, profile }),
        (cause: unknown) => failed("failed", SsoFailure.reason(cause)),
      )
  }

  async function completeSso(
    c: Context,
    transaction: Pending,
    parameters: URLSearchParams,
    meta: AuditStore.RequestMeta,
  ): Promise<Response | { error: Auth.SsoError; userID?: string }> {
    const exchanged = await exchange(transaction, parameters)
    if ("error" in exchanged) return exchanged
    const { provider, profile } = exchanged
    const linked = await linkAccount(identity, provider, profile)
    if ("error" in linked) return linked
    const { account } = linked
    if (hasMfa(account)) {
      const { challenge } = issueMfaChallenge(account.id, { method: "sso", providerID: provider.id })
      const query = new URLSearchParams({
        mfaChallenge: challenge,
        ...(transaction.next === "/" ? {} : { next: transaction.next }),
      })
      return redirectWithHeaders(`${transaction.origin}/login?${query}`)
    }
    const cookies = await browserSession(c, account)
    await recordSsoSignIn(account.id, provider.id, meta)
    return redirectWithHeaders(`${transaction.origin}${transaction.next}`, cookies)
  }

  /** Both ways in share the Origin check, the provider redirect, the transaction and the correlation cookie. */
  async function startSso(c: Context, intent: Intent) {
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
    const started = await adapter(provider)
      .start(redirectUri)
      .catch((cause: unknown) => SsoFailure.log("start", provider.id, SsoFailure.reason(cause)))
    if (!started) return Http.error("upstream", "The identity provider could not be reached")
    const correlation = randomToken()
    rememberPending({
      ...intent,
      providerID: provider.id,
      state: started.state,
      nonce: started.nonce,
      codeVerifier: started.codeVerifier,
      redirectUri,
      origin: parsedOrigin,
      next: nextPath(input.data.next),
      correlation,
      expiresAt: started.expiresAt,
    })
    const result: Auth.SsoStartResult = { authorizationUrl: started.authorizationUrl }
    return Http.json(result, 200, { "Set-Cookie": ssoCookieHeader(correlation, cookieSecure) })
  }

  function createSession(userID: string, request: Request, policy: SessionSettings) {
    return Session.create(identity, userID, new Date(), request, {
      idleTimeoutSeconds: policy.idleTimeoutSeconds,
      absoluteTimeoutSeconds: policy.absoluteTimeoutSeconds,
    })
  }

  async function acceptLink(c: Context, kind: IdentityStore.TokenKind, input: { token: string; password: string }) {
    const invalid = () => Http.error("bad_request", "Invalid or expired link")
    const tokenHash = Session.hashToken(input.token)
    const record = await identity.authToken(tokenHash)
    const account = record && record.kind === kind ? await identity.user(record.userID) : undefined
    const meta = AuditStore.requestMeta(c.req.raw, c.env)
    const subject = { email: account?.email ?? `token:${tokenHash}`, ip: meta.ip }
    const limiter = kind === "invite" ? inviteThrottle : resetThrottle
    const limited = await limiter.blocked(subject)
    if (limited.blocked) return tooMany(limited.retryAfterSeconds, "Too many attempts. Try again later.")
    if (!record || !account || record.kind !== kind) {
      await limiter.fail(subject)
      return invalid()
    }
    if (Date.parse(record.expiresAt) <= Date.now()) {
      await identity.deleteAuthToken(tokenHash)
      await limiter.fail(subject)
      return invalid()
    }
    const now = new Date().toISOString()
    const updated: IdentityStore.Account = {
      ...account,
      passwordHash: await Password.hash(input.password),
      updatedAt: now,
    }
    const consumed = await identity.consumeAuthToken({ tokenHash, kind, account: updated, now })
    if (!consumed) {
      await limiter.fail(subject)
      return invalid()
    }
    await limiter.reset(subject)
    await audit.append({
      type: kind === "invite" ? "auth.invite_accepted" : "auth.password_changed",
      actor: account.id,
      subject: account.id,
      ip: meta.ip,
      userAgent: meta.userAgent,
      outcome: "ok",
      reason: kind === "invite" ? "invite" : "password_reset",
    })
    return Http.json(Account.publicUser(updated), 200, Session.clearCookieHeaders(cookieSecure))
  }

  /** Runs off the forgot-password request path: lookup, token issuance and mail latency never reveal whether email exists. */
  async function deliverResetLink(email: string, baseUrl: string, meta: AuditStore.RequestMeta) {
    const account = await identity.userByEmail(email)
    if (!account || account.disabled || account.service) return
    if (options.mailer) {
      const issued = await issueLink(identity, {
        userID: account.id,
        kind: "reset",
        baseUrl,
      })
      await mailLink(options.mailer, { to: account.email, kind: "reset", link: issued.link })
    }
    await audit.append({
      type: "auth.password_reset_requested",
      actor: null,
      subject: account.id,
      ip: meta.ip,
      userAgent: meta.userAgent,
      outcome: "ok",
      reason: "forgot_password",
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
      const signed = await signIn(input.data.email, input.data.password, AuditStore.requestMeta(c.req.raw, c.env))
      if ("response" in signed) return signed.response
      if (hasMfa(signed.account)) return Http.json(issueMfaChallenge(signed.account.id, { method: "cookie" }))
      const cookies = await browserSession(c, signed.account)
      return Http.json(Account.publicUser(signed.account), 200, cookies)
    })
    .get(Api.routes.auth.ssoProviders.path, () =>
      Http.json(
        providers().map((provider): Auth.SsoProvider => ({
          id: provider.id,
          name: provider.name,
          type: providerType(provider),
        })),
      ),
    )
    .post(Api.routes.auth.ssoStart.path, (c) => startSso(c, { intent: "signin" }))
    .post(Api.routes.auth.linkIdentityStart.path, async (c) => {
      // A token must not be able to add a way to sign in to its owner's account.
      if (Middleware.authMethodOf(c) !== "cookie")
        return Http.error("forbidden", "Connecting a sign-in method needs a browser session")
      const account = await identity.user(Middleware.actorOf(c).id)
      if (!account || account.disabled || account.service)
        return Http.error("forbidden", "This account cannot connect a sign-in method")
      return startSso(c, { intent: "link", userID: account.id })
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
      const meta = AuditStore.requestMeta(c.req.raw, c.env)
      await audit.append({
        type: "auth.identity_unlinked",
        actor: actor.id,
        subject: actor.id,
        ip: meta.ip,
        userAgent: meta.userAgent,
        outcome: "ok",
        reason: `sso:${provider}`,
      })
      return Http.empty()
    })
    .post(Api.routes.auth.logout.path, async (c) => {
      const actor = Middleware.actorOf(c)
      const hash = Middleware.sessionHashOf(c)
      if (hash) {
        await identity.deleteSession(hash)
        Middleware.forgetAuthenticated(identity, hash)
      }
      const meta = AuditStore.requestMeta(c.req.raw, c.env)
      await audit.append({
        type: "auth.signed_out",
        actor: actor.id,
        subject: actor.id,
        ip: meta.ip,
        userAgent: meta.userAgent,
        outcome: "ok",
        reason: "logout",
      })
      return Http.empty(Session.clearCookieHeaders(cookieSecure))
    })
    .get(Api.routes.auth.sessions.path, async (c) => {
      const actor = Middleware.actorOf(c)
      const current = Middleware.sessionHashOf(c)
      const policy = sessionSettings()
      const now = Date.now()
      const sessions = (await identity.listSessionsForUser(actor.id)).filter(
        (session) =>
          Date.parse(session.expiresAt) > now &&
          Date.parse(session.idleExpiresAt) > now &&
          Date.parse(session.createdAt) + policy.absoluteTimeoutSeconds * 1000 > now,
      )
      return Http.json(
        sessions.map((session): Auth.Session => ({
          id: publicSessionID(session.tokenHash),
          createdAt: session.createdAt,
          lastSeenAt: session.lastSeenAt,
          expiresAt: session.expiresAt,
          idleExpiresAt: session.idleExpiresAt,
          ip: session.ip,
          userAgent: session.userAgent,
          current: session.tokenHash === current,
        })),
      )
    })
    .delete(Api.routes.auth.revokeSession.path, async (c) => {
      const actor = Middleware.actorOf(c)
      const sessionID = c.req.param("sessionID")
      const target = (await identity.listSessionsForUser(actor.id)).find(
        (session) => publicSessionID(session.tokenHash) === sessionID,
      )
      if (!target) return Http.error("not_found", "No session with that ID")
      const deleted = await identity.deleteSessionForUser(actor.id, target.tokenHash)
      if (deleted) Middleware.forgetAuthenticated(identity, target.tokenHash)
      return deleted ? Http.empty() : Http.error("not_found", "No session with that ID")
    })
    .post(Api.routes.auth.revokeOtherSessions.path, async (c) => {
      const actor = Middleware.actorOf(c)
      const current = Middleware.sessionHashOf(c)
      const others = (await identity.listSessionsForUser(actor.id)).filter((session) => session.tokenHash !== current)
      await Promise.all(
        others.map(async (session) => {
          await identity.deleteSessionForUser(actor.id, session.tokenHash)
          Middleware.forgetAuthenticated(identity, session.tokenHash)
        }),
      )
      return Http.empty()
    })
    .post(Api.routes.auth.password.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.auth.password.body)
      if ("response" in input) return input.response
      const actor = Middleware.actorOf(c)
      const account = await identity.user(actor.id)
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
      Middleware.forgetAuthenticated(identity, Middleware.credentialHashOf(c))
      const meta = AuditStore.requestMeta(c.req.raw, c.env)
      await audit.append({
        type: "auth.password_changed",
        actor: actor.id,
        subject: account.id,
        ip: meta.ip,
        userAgent: meta.userAgent,
        outcome: "ok",
        reason: "password_changed",
      })
      return Http.json(Account.publicUser(updated), 200, Session.clearCookieHeaders(cookieSecure))
    })
    .post(Api.routes.auth.forgotPassword.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.auth.forgotPassword.body)
      if ("response" in input) return input.response
      const email = Account.normalizeEmail(input.data.email)
      const meta = AuditStore.requestMeta(c.req.raw, c.env)
      const subject = { email, ip: meta.ip }
      const limited = await forgotThrottle.blocked(subject)
      if (!limited.blocked) {
        await forgotThrottle.fail(subject)
        const baseUrl = baseUrlFor(c.req.raw, options.publicUrl)
        void deliverResetLink(email, baseUrl, meta).catch((cause: unknown) =>
          console.error(
            "Could not process password reset request.",
            cause instanceof Error ? cause.message : "unknown error",
          ),
        )
      }
      return Http.json({ ok: true } satisfies Auth.ForgotPasswordResult)
    })
    .post(Api.routes.auth.acceptInvite.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.auth.acceptInvite.body)
      if ("response" in input) return input.response
      return acceptLink(c, "invite", input.data)
    })
    .post(Api.routes.auth.acceptReset.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.auth.acceptReset.body)
      if ("response" in input) return input.response
      return acceptLink(c, "reset", input.data)
    })
    .post(Api.routes.auth.reauth.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.auth.reauth.body)
      if ("response" in input) return input.response
      const account = await identity.user(Middleware.actorOf(c).id)
      if (!account) return Http.error("unauthorized", "Sign in is required")
      if (!account.passwordHash)
        return Http.error("bad_request", "Sign in with your passkey or SSO to confirm your identity")
      const meta = AuditStore.requestMeta(c.req.raw, c.env)
      const subject = { email: Account.normalizeEmail(account.email), ip: meta.ip }
      const limited = await throttle.blocked(subject)
      if (limited.blocked) return tooMany(limited.retryAfterSeconds)
      const valid = await Password.verify(input.data.password, account.passwordHash)
      if (!valid) {
        await throttle.fail(subject)
        return Http.error("unauthorized", "Current password is incorrect")
      }
      await throttle.reset(subject)
      if (hasMfa(account)) {
        if (!account.mfa?.secret) return Http.error("bad_request", "Sign in with your passkey to confirm your identity")
        const blocked = await mfaBlocked(account.id)
        if (blocked) return blocked
        const checked = input.data.code ? await checkFactor(account, input.data.code) : undefined
        if (!checked?.ok) {
          await mfaThrottle.fail(mfaSubject(account.id))
          await recordAuthEvent("mfa.verify_failed", account.id, `reauth:${checked?.reason ?? "missing_code"}`)
          return invalidCode()
        }
        await mfaThrottle.reset(mfaSubject(account.id))
        await saveMfa(account, checked.mfa)
        if (checked.kind === "recovery") await recordAuthEvent("mfa.recovery_code_used", account.id, "reauth")
      }
      const now = Date.now()
      Middleware.noteAuthenticated(identity, Middleware.credentialHashOf(c), now)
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
      const blocked = await mfaBlocked(account.id)
      if (blocked) return blocked
      const secret = await openTotpSecret(account, pendingSealed)
      if (!secret) return Http.error("internal", "The pending MFA secret could not be read")
      const checked = Totp.verify(secret, input.data.code)
      if (!checked.ok) {
        await mfaThrottle.fail(mfaSubject(account.id))
        await recordAuthEvent("mfa.verify_failed", account.id, `confirm:${checked.reason}`)
        return invalidCode()
      }
      await mfaThrottle.reset(mfaSubject(account.id))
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
      const blocked = await mfaBlocked(account.id)
      if (blocked) return blocked
      const checked = await checkFactor(account, input.data.code)
      if (!checked.ok) {
        await mfaThrottle.fail(mfaSubject(account.id))
        await recordAuthEvent("mfa.verify_failed", account.id, `disable:${checked.reason}`)
        return invalidCode()
      }
      await mfaThrottle.reset(mfaSubject(account.id))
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
      const blocked = await mfaBlocked(account.id)
      if (blocked) return blocked
      const checked = await checkFactor(account, input.data.code)
      if (!checked.ok) {
        await mfaThrottle.fail(mfaSubject(account.id))
        await recordAuthEvent("mfa.verify_failed", account.id, `verify:${checked.reason}`)
        return invalidCode()
      }
      await mfaThrottle.reset(mfaSubject(account.id))
      const updated = await saveMfa(account, checked.mfa)
      if (checked.kind === "recovery") await recordAuthEvent("mfa.recovery_code_used", account.id, "verify")
      mfaChallenges.delete(input.data.challenge)
      const cookies = await browserSession(c, updated)
      // A password sign-in was recorded when the password was accepted; SSO waits for the second factor.
      if (challenge.method === "sso")
        await recordSsoSignIn(updated.id, challenge.providerID, AuditStore.requestMeta(c.req.raw, c.env))
      return Http.json(Account.publicUser(updated), 200, cookies)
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
        const policy = sessionSettings()
        const session = await createSession(updated.id, c.req.raw, policy)
        const result: Auth.TokenResult = {
          token: session.token,
          expiresAt: session.expiresAt,
          user: Account.publicUser(updated),
        }
        return Http.json(result)
      }
      const cookies = await browserSession(c, updated)
      return Http.json(Account.publicUser(updated), 200, cookies)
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
        const blocked = await mfaBlocked(account.id)
        if (blocked) return blocked
        return failMfaPasskey(account.id, "passkey_challenge")
      }
      const pending = consumePasskeyChallenge(webauthnChallenge)
      if (
        !pending ||
        pending.kind !== "mfa" ||
        pending.userID !== account.id ||
        pending.mfaChallenge !== input.data.challenge
      ) {
        const blocked = await mfaBlocked(account.id)
        if (blocked) return blocked
        return failMfaPasskey(account.id, "passkey_challenge")
      }
      const blocked = await mfaBlocked(account.id)
      if (blocked) return blocked
      const passkey = (account.passkeys ?? []).find((candidate) => candidate.credentialID === input.data.response.id)
      if (!passkey) return failMfaPasskey(account.id, "passkey_unknown")
      const verified = await Webauthn.verifyAuthentication({
        config: webauthn,
        response: input.data.response,
        expectedChallenge: webauthnChallenge,
        credential: passkey,
      })
      if (!verified) return failMfaPasskey(account.id, "passkey_invalid")
      await mfaThrottle.reset(mfaSubject(account.id))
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
      const cookies = await browserSession(c, updated)
      if (challenge.method === "sso")
        await recordSsoSignIn(updated.id, challenge.providerID, AuditStore.requestMeta(c.req.raw, c.env))
      return Http.json(Account.publicUser(updated), 200, cookies)
    })
}

/** A stored `oidc` provider pointed at Google gets Google's stricter rules too. */
function providerType(provider: Settings.SsoProvider): Settings.SsoProviderType {
  return provider.type === "oidc" && new URL(provider.issuer).href === new URL(Settings.SSO_ISSUERS.google).href
    ? "google"
    : provider.type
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
 * Linking rules, for every provider. A linked provider + subject wins. Otherwise a verified email on an allowed
 * domain may link to an existing account only when the provider is authoritative for it, and may provision a new one
 * when enabled: from an authoritative address, or for GitHub from any verified one. Everything else is refused.
 */
async function linkAccount(
  identity: IdentityStore.Store,
  provider: Settings.SsoProvider,
  profile: Oidc.Profile,
): Promise<{ account: IdentityStore.Account } | { error: "refused" | "link_required"; userID?: string }> {
  const type = providerType(provider)
  const linked = await identity.identity(provider.id, profile.subject)
  if (linked) {
    const account = await identity.user(linked.userID)
    return account && !account.disabled && !account.service ? { account } : { error: "refused", userID: linked.userID }
  }
  const candidates = profile.emails
    .filter((email) => email.verified && emailDomainAllowed(provider, email.address))
    .map((email) => ({ ...email, address: Account.normalizeEmail(email.address) }))
    .toSorted((a, b) => Number(b.primary) - Number(a.primary) || a.address.localeCompare(b.address))
  const matches = await Promise.all(
    candidates.map(async (email) => ({ email, account: await identity.userByEmail(email.address) })),
  )
  const match = matches.find((candidate) => candidate.account)
  if (match?.account) {
    const { account, email } = match
    if (account.disabled || account.service) return { error: "refused", userID: account.id }
    if (!email.authoritative) return { error: type === "github" ? "link_required" : "refused", userID: account.id }
    await identity.createIdentity({ provider: provider.id, subject: profile.subject, userID: account.id })
    return { account }
  }
  const email = candidates.find((candidate) => candidate.authoritative || type === "github")?.address
  if (!email || !provider.autoProvision) return { error: "refused" }
  const now = new Date().toISOString()
  const account: IdentityStore.Account = {
    id: Id.create("user"),
    email,
    name: profile.name ?? email.split("@")[0] ?? email,
    // Social accounts are never admins, including a stored `oidc` Google provider that predates that rule.
    role: type === "oidc" ? provider.defaultRole : "contributor",
    passwordHash: "",
    disabled: false,
    createdAt: now,
    updatedAt: now,
  }
  await identity.createUserWithIdentity(account, { provider: provider.id, subject: profile.subject })
  return { account }
}
