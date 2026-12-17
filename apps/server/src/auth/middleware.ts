export * as Middleware from "./middleware"

import type { IdentityStore } from "@xone/builder/identity-store"
import type { Auth } from "@xone/contracts/auth"
import { Hosts } from "@xone/contracts/hosts"
import type { Context, Next } from "hono"

import { Http } from "../http"
import { Policy } from "./policy"
import { Session } from "./session"

export type AuthEnv = {
  Variables: {
    actor: Auth.Actor
    authMethod: "bearer" | "cookie"
    sessionTokenHash: string
  }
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
    if (route.policy === "admin" && resolved.account.role !== "admin")
      return Http.error("forbidden", "Admin role required")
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
    return undefined
  }
  const account = await identity.user(session.userID)
  if (!account || account.disabled) {
    if (account?.disabled) await identity.deleteSession(tokenHash)
    return undefined
  }
  return { account, session, method }
}
