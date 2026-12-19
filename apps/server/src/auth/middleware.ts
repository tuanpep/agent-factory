export * as Middleware from "./middleware"

import type { IdentityStore } from "@xone/builder/identity-store"
import type { Auth } from "@xone/contracts/auth"
import { Hosts } from "@xone/contracts/hosts"
import type { Settings } from "@xone/contracts/settings"
import type { Context, Next } from "hono"

import { Http } from "../http"
import { Policy } from "./policy"
import { Session } from "./session"

/** How long a sign-in (or step-up re-authentication) keeps `recent` routes available. */
export const RECENT_WINDOW_MS = 10 * 60_000

export type AuthEnv = {
  Variables: {
    actor: Auth.Actor
    authMethod: "bearer" | "cookie"
    sessionTokenHash: string
  }
}

const settingsBindings = new WeakMap<IdentityStore.Store, () => Settings.Info>()
const authenticatedAt = new WeakMap<IdentityStore.Store, Map<string, number>>()

/** Wires the live platform settings to the identity store so the middleware can enforce MFA enrollment. */
export function bindSettings(identity: IdentityStore.Store, settings: (() => Settings.Info) | undefined) {
  if (settings) settingsBindings.set(identity, settings)
  else settingsBindings.delete(identity)
}

/** Records a fresh authentication for the session, used by step-up re-authentication. */
export function noteAuthenticated(identity: IdentityStore.Store, tokenHash: string, at = Date.now()) {
  const times = authenticatedAt.get(identity) ?? new Map<string, number>()
  times.set(tokenHash, at)
  authenticatedAt.set(identity, times)
}

/** Drops the step-up timestamp for a session that was logged out or revoked. */
export function forgetAuthenticated(identity: IdentityStore.Store, tokenHash: string) {
  authenticatedAt.get(identity)?.delete(tokenHash)
}

/** The last time the session authenticated: its sign-in time, or the later step-up confirmation. */
export function sessionAuthenticatedAt(identity: IdentityStore.Store, session: IdentityStore.Session) {
  return authenticatedAt.get(identity)?.get(session.tokenHash) ?? Date.parse(session.createdAt)
}

/** True when the session authenticated within the last 10 minutes. */
export function isRecent(identity: IdentityStore.Store, session: IdentityStore.Session, now = Date.now()) {
  const at = sessionAuthenticatedAt(identity, session)
  return Number.isFinite(at) && now - at <= RECENT_WINDOW_MS
}

const ENROLLMENT_ROUTES = new Set([
  "auth.me",
  "auth.logout",
  "auth.mfaEnroll",
  "auth.mfaConfirm",
  "auth.passkeyRegisterOptions",
  "auth.passkeyRegister",
])

function hasMfa(account: IdentityStore.Account) {
  return Boolean(account.mfa?.secret) || (account.passkeys?.length ?? 0) > 0
}

/** True once an account in scope of the MFA requirement is past its grace period without an MFA factor. */
function enrollmentRequired(identity: IdentityStore.Store, account: IdentityStore.Account, now = Date.now()) {
  const settings = settingsBindings.get(identity)?.()
  if (!settings) return false
  const required = settings.mfa.requireForEveryone || (settings.mfa.requireForAdmins && account.role === "admin")
  if (!required || hasMfa(account)) return false
  const createdAt = Date.parse(account.createdAt)
  if (!Number.isFinite(createdAt)) return true
  return createdAt + settings.mfa.graceDays * 24 * 60 * 60 * 1000 <= now
}

/** The authenticated actor for a protected route. */
export function actorOf(c: Context): Auth.Actor {
  const actor = (c as unknown as Context<AuthEnv>).get("actor")
  if (!actor) throw new Error("The authenticated actor is missing")
  return actor
}

/** The digest of the current session token, for logout and password changes. */
export function sessionHashOf(c: Context): string {
  const hash = (c as unknown as Context<AuthEnv>).get("sessionTokenHash")
  if (!hash) throw new Error("The current session is missing")
  return hash
}

const UNSAFE = new Set(["POST", "PUT", "PATCH", "DELETE"])

/** True when `Origin` is present and its host passes the same allowed-host rules as `Host`. */
export function originAllowed(req: Request, allowedHosts: readonly string[]): boolean {
  const origin = req.headers.get("origin")
  if (!origin || !URL.canParse(origin)) return false
  return Hosts.allowed(new URL(origin).host, allowedHosts)
}

/**
 * Enforces the centralized route policy and resolves the authenticated actor. Bearer tokens take precedence over
 * cookies. Unsafe cookie-authenticated calls need an allowed `Origin` (server-side CSRF); login is origin-checked too.
 * Recent routes need a sign-in within 10 minutes; accounts past the MFA grace period may only enroll or sign out.
 */
export function authenticate(options: { identity: IdentityStore.Store; allowedHosts?: readonly string[] }) {
  const allowedHosts = options.allowedHosts ?? Hosts.DEFAULT
  return async (c: Context, next: Next) => {
    const method = c.req.method.toUpperCase()
    const route = Policy.match(method, c.req.path)
    if (!route) return next()
    if (route.policy === undefined) return Http.error("forbidden", "This route has no access policy")
    if (route.policy === "public") {
      if (route.key === "auth.login" && UNSAFE.has(method) && !originAllowed(c.req.raw, allowedHosts))
        return Http.error("forbidden", "Origin is required and must be allowed")
      return next()
    }
    const resolved = await resolve(c.req.raw, options.identity)
    if (!resolved) return Http.error("unauthorized", "Sign in is required")
    if (resolved.method === "cookie" && UNSAFE.has(method) && !originAllowed(c.req.raw, allowedHosts))
      return Http.error("forbidden", "Origin is required and must be allowed")
    const needsAdmin = route.policy === "admin" || route.policy === "admin-recent"
    if (needsAdmin && resolved.account.role !== "admin") return Http.error("forbidden", "Admin role required")
    if (route.policy === "recent" || route.policy === "admin-recent") {
      if (!isRecent(options.identity, resolved.session))
        return Http.error("reauth_required", "Confirm your identity to continue")
    }
    if (enrollmentRequired(options.identity, resolved.account) && !ENROLLMENT_ROUTES.has(route.key))
      return Http.error("mfa_enrollment_required", "Enroll MFA to continue")
    const context = c as unknown as Context<AuthEnv>
    context.set("actor", {
      id: resolved.account.id as Auth.Actor["id"],
      email: resolved.account.email,
      name: resolved.account.name,
      role: resolved.account.role,
    })
    context.set("authMethod", resolved.method)
    context.set("sessionTokenHash", resolved.session.tokenHash)
    return next()
  }
}

async function resolve(req: Request, identity: IdentityStore.Store) {
  const authorization = req.headers.get("authorization")
  if (authorization !== null) {
    const token = /^Bearer\s+(\S+)$/i.exec(authorization.trim())?.[1]
    return token === undefined ? undefined : resolveToken(identity, token, "bearer")
  }
  const token = Session.fromCookie(req.headers.get("cookie"))
  return token === undefined ? undefined : resolveToken(identity, token, "cookie")
}

async function resolveToken(identity: IdentityStore.Store, token: string, method: "bearer" | "cookie") {
  const tokenHash = Session.hashToken(token)
  const session = await identity.session(tokenHash)
  if (!session) return undefined
  if (Date.parse(session.expiresAt) <= Date.now()) {
    await identity.deleteSession(tokenHash)
    forgetAuthenticated(identity, tokenHash)
    return undefined
  }
  const account = await identity.user(session.userID)
  if (!account || account.disabled) {
    if (account?.disabled) await identity.deleteSession(tokenHash)
    forgetAuthenticated(identity, tokenHash)
    return undefined
  }
  return { account, session, method }
}
