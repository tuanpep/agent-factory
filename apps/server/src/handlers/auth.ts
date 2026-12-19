import { timingSafeEqual } from "node:crypto"

import type { IdentityStore } from "@xone/builder/identity-store"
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

const MAX_PENDING = 1000
const SSO_COOKIE = "xone_sso"
const SSO_COOKIE_PATH = "/api/auth/sso"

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
}

export function authHandlers(identity: IdentityStore.Store, options: Options = {}) {
  const cookieSecure = options.cookieSecure ?? false
  const allowedHosts = options.allowedHosts ?? Hosts.DEFAULT
  const resolveSecret = options.resolveSecret ?? (async () => undefined)
  const throttle = Throttle.create()
  const pending = new Map<string, Pending>()

  const invalidCredentials = () => Http.error("unauthorized", "Invalid email or password")
  const tooMany = () => Http.error("unauthorized", "Too many sign-in attempts. Try again later.", 429)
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
      const cookie = await browserSession(c, signed.account)
      return Http.json(Account.publicUser(signed.account), 200, { "Set-Cookie": cookie })
    })
    .post(Api.routes.auth.token.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.auth.token.body)
      if ("response" in input) return input.response
      const signed = await signIn(input.data.email, input.data.password)
      if ("response" in signed) return signed.response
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
      await identity.deleteSession(Middleware.sessionHashOf(c))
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
      return Http.json(Account.publicUser(updated), 200, {
        "Set-Cookie": Session.clearCookieHeader(cookieSecure),
      })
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
