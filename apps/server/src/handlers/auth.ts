import { AuditStore } from "@xone/builder/audit-store"
import type { IdentityStore } from "@xone/builder/identity-store"
import type { Mailer } from "@xone/builder/mailer"
import { RateLimit } from "@xone/builder/rate-limit"
import { Api } from "@xone/contracts/api"
import { Auth } from "@xone/contracts/auth"
import { Settings } from "@xone/contracts/settings"
import { Hono, type Context } from "hono"

import { Account } from "../auth/account"
import { Middleware } from "../auth/middleware"
import { Password } from "../auth/password"
import { Session } from "../auth/session"
import { Throttle } from "../auth/throttle"
import { Http } from "../http"
import { baseUrlFor, issueLink, mailLink } from "./user"

type SessionSettings = Settings.Info["session"]
const DEFAULT_SESSION = Settings.Info.parse({}).session
const DEFAULT_LIMITS = Settings.Info.parse({}).rateLimit

/** Stable opaque identifier for a stored session, derived so the token hash never leaves the server. */
function publicSessionID(tokenHash: string) {
  return `sid_${Session.hashToken(`xone-session:${tokenHash}`)}`
}

export function authHandlers(
  identity: IdentityStore.Store,
  options: {
    cookieSecure?: boolean
    session?: () => SessionSettings
    audit?: AuditStore.Store
    rateLimit?: RateLimit.Store
    limits?: () => Throttle.Limits
    mailer?: Mailer.Port
    publicUrl?: string
  } = {},
) {
  const cookieSecure = options.cookieSecure ?? false
  const sessionSettings = options.session ?? (() => DEFAULT_SESSION)
  const audit = options.audit ?? AuditStore.memory()
  const limits = options.limits ?? (() => DEFAULT_LIMITS)
  const rateLimit = options.rateLimit ?? RateLimit.memory()
  const throttle = Throttle.create(rateLimit, limits, "login")
  const inviteThrottle = Throttle.create(rateLimit, limits, "invite")
  const resetThrottle = Throttle.create(rateLimit, limits, "reset")
  const forgotThrottle = Throttle.create(rateLimit, limits, "forgot")

  const invalidCredentials = () => Http.error("unauthorized", "Invalid email or password")
  const tooMany = (retryAfterSeconds: number, message = "Too many sign-in attempts. Try again later.") =>
    Http.error("rate_limited", message, 429, {
      "Retry-After": String(Math.max(1, Math.ceil(retryAfterSeconds))),
    })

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
    if (!account || account.disabled || !valid) {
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
    if (!account || account.disabled) return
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
      // Rotate any session the browser already had, so a new login never keeps an older cookie valid.
      const previous = Session.fromCookie(c.req.header("cookie"))
      if (previous) await identity.deleteSession(Session.hashToken(previous))
      const policy = sessionSettings()
      const session = await createSession(signed.account.id, c.req.raw, policy)
      return Http.json(
        Account.publicUser(signed.account),
        200,
        Session.cookieHeaders(session.token, cookieSecure, policy.absoluteTimeoutSeconds),
      )
    })
    .post(Api.routes.auth.logout.path, async (c) => {
      const actor = Middleware.actorOf(c)
      const hash = Middleware.sessionHashOf(c)
      if (hash) await identity.deleteSession(hash)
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
      return deleted ? Http.empty() : Http.error("not_found", "No session with that ID")
    })
    .post(Api.routes.auth.revokeOtherSessions.path, async (c) => {
      const actor = Middleware.actorOf(c)
      const current = Middleware.sessionHashOf(c)
      const others = (await identity.listSessionsForUser(actor.id)).filter((session) => session.tokenHash !== current)
      await Promise.all(others.map((session) => identity.deleteSessionForUser(actor.id, session.tokenHash)))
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
}
