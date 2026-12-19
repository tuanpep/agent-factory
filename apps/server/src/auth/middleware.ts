export * as Middleware from "./middleware"

import type { IdentityStore } from "@xone/builder/identity-store"
import type { Auth } from "@xone/contracts/auth"
import { Hosts } from "@xone/contracts/hosts"
import type { Context, Next } from "hono"

import { Http } from "../http"
import { Policy } from "./policy"
import { Session } from "./session"

export interface AgentKeyResolver {
  authenticate(token: string): Promise<{ keyID: string; agentID: string; userID: string } | undefined>
}

export type AgentKeyActor = { id: string; agentID: string }

export type AuthEnv = {
  Variables: {
    actor: Auth.Actor
    authMethod: "bearer" | "cookie" | "agentKey"
    sessionTokenHash: string
    agentKey?: AgentKeyActor
  }
}

/** The authenticated actor for a protected route. */
export function actorOf(c: Context): Auth.Actor {
  const actor = (c as unknown as Context<AuthEnv>).get("actor")
  if (!actor) throw new Error("The authenticated actor is missing")
  return actor
}

/** The agent-scoped API key that authenticated this request, when there is one. */
export function agentKeyOf(c: Context): AgentKeyActor | undefined {
  return (c as unknown as Context<AuthEnv>).get("agentKey")
}

/** The digest of the current session token, for logout and password changes. */
export function sessionHashOf(c: Context): string {
  const hash = (c as unknown as Context<AuthEnv>).get("sessionTokenHash")
  if (!hash) throw new Error("The current session is missing")
  return hash
}

const UNSAFE = new Set(["POST", "PUT", "PATCH", "DELETE"])

/** True when `Origin` is present and its host passes the same allowed-host rules as `Host`. */
export function originAllowed(req: Request, allowedHosts: readonly string[]) {
  const origin = req.headers.get("origin")
  if (!origin || !URL.canParse(origin)) return false
  return Hosts.allowed(new URL(origin).host, allowedHosts)
}

/**
 * Enforces the centralized route policy and resolves the authenticated actor. Bearer tokens take precedence over
 * cookies. An agent-scoped API key is accepted only as a bearer token and only on `run.create`. Unsafe
 * cookie-authenticated calls need an allowed `Origin` (server-side CSRF); login is origin-checked too.
 */
export function authenticate(options: {
  identity: IdentityStore.Store
  allowedHosts?: readonly string[]
  agentKeys?: AgentKeyResolver
}) {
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
    const resolved = await resolve(c.req.raw, options.identity, options.agentKeys)
    if (!resolved) return Http.error("unauthorized", "Sign in is required")
    if (resolved.method === "cookie" && UNSAFE.has(method) && !originAllowed(c.req.raw, allowedHosts))
      return Http.error("forbidden", "Origin is required and must be allowed")
    if (resolved.method === "agentKey" && route.key !== "run.create")
      return Http.error("forbidden", "Agent API keys may only start runs")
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
    context.set("sessionTokenHash", "session" in resolved ? resolved.session.tokenHash : "")
    if (resolved.method === "agentKey") context.set("agentKey", resolved.agentKey)
    return next()
  }
}

type Resolved =
  | {
      account: IdentityStore.Account
      session: IdentityStore.Session
      method: "bearer" | "cookie"
    }
  | {
      account: IdentityStore.Account
      method: "agentKey"
      agentKey: AgentKeyActor
    }

async function resolve(
  req: Request,
  identity: IdentityStore.Store,
  agentKeys: AgentKeyResolver | undefined,
): Promise<Resolved | undefined> {
  const authorization = req.headers.get("authorization")
  if (authorization !== null) {
    const token = /^Bearer\s+(\S+)$/i.exec(authorization.trim())?.[1]
    if (token === undefined) return undefined
    const session = await resolveToken(identity, token, "bearer")
    if (session) return session
    if (!agentKeys) return undefined
    const key = await agentKeys.authenticate(token)
    if (!key) return undefined
    const account = await identity.user(key.userID)
    if (!account || account.disabled) return undefined
    return {
      account,
      method: "agentKey",
      agentKey: { id: key.keyID, agentID: key.agentID },
    }
  }
  const token = Session.fromCookie(req.headers.get("cookie"))
  if (token === undefined) return undefined
  return resolveToken(identity, token, "cookie")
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
