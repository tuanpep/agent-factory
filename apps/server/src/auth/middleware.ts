export * as Middleware from "./middleware"

import type { IdentityStore } from "@xone/builder/identity-store"
import type { Auth } from "@xone/contracts/auth"
import { Hosts } from "@xone/contracts/hosts"
import { Settings } from "@xone/contracts/settings"
import type { Context, Next } from "hono"

import { Http } from "../http"
import { Policy } from "./policy"
import { Session } from "./session"

export type AuthEnv = {
  Variables: {
    actor: Auth.Actor
    authMethod: "bearer" | "cookie" | "pat"
    sessionTokenHash?: string
    tokenScopes?: Auth.Scope[]
  }
}

/** Personal access tokens carry this prefix; sessions use an unprefixed opaque token. */
export const PAT_PREFIX = "xone_pat_"

const SCOPE_RANK: Record<Auth.Scope, number> = { read: 1, write: 2, admin: 3 }

/** Sliding idle expiry is written at most once per session in this window. */
export const SESSION_TOUCH_INTERVAL_MS = 5 * 60 * 1000

const DEFAULT_SESSION = Settings.Info.parse({}).session
type SessionSettings = Settings.Info["session"]

/** The authenticated actor for a protected route. */
export function actorOf(c: Context): Auth.Actor {
  const actor = (c as unknown as Context<AuthEnv>).get("actor")
  if (!actor) throw new Error("The authenticated actor is missing")
  return actor
}

/** The digest of the current session token when the request used a session; undefined for a PAT. */
export function sessionHashOf(c: Context): string | undefined {
  return (c as unknown as Context<AuthEnv>).get("sessionTokenHash")
}

/** Scopes of the personal access token used for this request, or undefined when the caller used a session. */
export function tokenScopesOf(c: Context): Auth.Scope[] | undefined {
  return (c as unknown as Context<AuthEnv>).get("tokenScopes")
}

function hasScope(scopes: readonly Auth.Scope[], required: Auth.Scope) {
  return scopes.some((scope) => SCOPE_RANK[scope] >= SCOPE_RANK[required])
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
 * Sessions past idle or absolute expiry are rejected and removed; active sessions slide their idle expiry forward at
 * most once per five minutes.
 */
export function authenticate(options: {
  identity: IdentityStore.Store
  allowedHosts?: readonly string[]
  /** Live session lifetimes from platform settings; defaults to the schema defaults. */
  session?: () => SessionSettings
}) {
  const allowedHosts = options.allowedHosts ?? Hosts.DEFAULT
  const sessionSettings = options.session ?? (() => DEFAULT_SESSION)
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
    const resolved = await resolve(c.req.raw, options.identity, sessionSettings)
    if (!resolved) return Http.error("unauthorized", "Sign in is required")
    if (resolved.method === "cookie" && UNSAFE.has(method) && !originAllowed(c.req.raw, allowedHosts))
      return Http.error("forbidden", "Origin is required and must be allowed")
    if (route.policy === "admin" && resolved.account.role !== "admin")
      return Http.error("forbidden", "Admin role required")
    if (resolved.method === "pat") {
      const required: Auth.Scope = route.policy === "admin" ? "admin" : UNSAFE.has(method) ? "write" : "read"
      if (!hasScope(resolved.token.scopes, required))
        return Http.error("forbidden", `This token lacks the ${required} scope`)
    }
    const context = c as unknown as Context<AuthEnv>
    context.set("actor", {
      id: resolved.account.id as Auth.Actor["id"],
      email: resolved.account.email,
      name: resolved.account.name,
      role: resolved.account.role,
    })
    context.set("authMethod", resolved.method)
    if (resolved.method === "pat") context.set("tokenScopes", resolved.token.scopes)
    else context.set("sessionTokenHash", resolved.session.tokenHash)
    return next()
  }
}

async function resolve(req: Request, identity: IdentityStore.Store, sessionSettings: () => SessionSettings) {
  const authorization = req.headers.get("authorization")
  if (authorization !== null) {
    const token = /^Bearer\s+(\S+)$/i.exec(authorization.trim())?.[1]
    if (token === undefined) return undefined
    if (token.startsWith(PAT_PREFIX)) return resolvePersonalAccessToken(identity, token)
    return resolveToken(identity, token, "bearer", sessionSettings)
  }
  const token = Session.fromCookie(req.headers.get("cookie"))
  return token === undefined ? undefined : resolveToken(identity, token, "cookie", sessionSettings)
}

async function resolvePersonalAccessToken(identity: IdentityStore.Store, token: string) {
  const tokenHash = Session.hashToken(token)
  const record = await identity.personalAccessToken(tokenHash)
  if (!record) return undefined
  const now = Date.now()
  if (Date.parse(record.expiresAt) <= now) {
    await identity.deletePersonalAccessTokenForUser(record.userID, record.id)
    return undefined
  }
  const account = await identity.user(record.userID)
  if (!account || account.disabled) {
    if (account?.disabled) await identity.deletePersonalAccessTokenForUser(record.userID, record.id)
    return undefined
  }
  await identity.touchPersonalAccessToken(tokenHash, new Date(now).toISOString())
  return { account, method: "pat" as const, token: record }
}

async function resolveToken(
  identity: IdentityStore.Store,
  token: string,
  method: "bearer" | "cookie",
  sessionSettings: () => SessionSettings,
) {
  const tokenHash = Session.hashToken(token)
  const session = await identity.session(tokenHash)
  if (!session) return undefined
  const now = Date.now()
  const policy = sessionSettings()
  const absoluteExpiry = Date.parse(session.createdAt) + policy.absoluteTimeoutSeconds * 1000
  if (Date.parse(session.expiresAt) <= now || Date.parse(session.idleExpiresAt) <= now || absoluteExpiry <= now) {
    await identity.deleteSession(tokenHash)
    return undefined
  }
  const account = await identity.user(session.userID)
  if (!account || account.disabled) {
    if (account?.disabled) await identity.deleteSession(tokenHash)
    return undefined
  }
  if (now - Date.parse(session.lastSeenAt) >= SESSION_TOUCH_INTERVAL_MS) {
    await identity.touchSession(
      tokenHash,
      new Date(now).toISOString(),
      new Date(now + policy.idleTimeoutSeconds * 1000).toISOString(),
    )
  }
  return { account, method, session }
}
