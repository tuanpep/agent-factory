export * as Middleware from "./middleware"

import type { IdentityStore } from "@xone/builder/identity-store"
import type { Auth } from "@xone/contracts/auth"
import { Api } from "@xone/contracts/api"
import { Hosts } from "@xone/contracts/hosts"
import { Scim } from "@xone/contracts/scim"
import { Settings } from "@xone/contracts/settings"
import type { Context, Next } from "hono"

import { Http } from "../http"
import { OAuth } from "./oauth"
import { Policy } from "./policy"
import { Session } from "./session"

export interface AgentKeyResolver {
  authenticate(token: string): Promise<{ keyID: string; agentID: string; userID: string } | undefined>
}

export type AgentKeyActor = { id: string; agentID: string }

/** How long a sign-in (or step-up re-authentication) keeps `recent` routes available. */
export const RECENT_WINDOW_MS = 10 * 60_000

/** Personal access tokens carry this prefix; sessions use an unprefixed opaque token. */
export const PAT_PREFIX = "xone_pat_"

const SCOPE_RANK: Record<Auth.Scope, number> = { audit: 0, read: 1, write: 2, admin: 3 }

/** Sliding idle expiry is written at most once per session in this window. */
export const SESSION_TOUCH_INTERVAL_MS = 5 * 60 * 1000

const DEFAULT_SESSION = Settings.Info.parse({}).session
type SessionSettings = Settings.Info["session"]

export type AuthEnv = {
  Variables: {
    actor: Auth.Actor
    authMethod: "bearer" | "cookie" | "pat" | "agentKey" | "grant"
    credentialHash: string
    /** Whether the credential authenticated within the step-up window. */
    recent: boolean
    sessionTokenHash?: string
    tokenScopes?: Auth.Scope[]
    agentKey?: AgentKeyActor
    /** The app sign-in behind an MCP access token. */
    grant?: IdentityStore.OAuthGrant
  }
}

const settingsBindings = new WeakMap<IdentityStore.Store, () => Settings.Info>()
const authenticatedAt = new WeakMap<IdentityStore.Store, Map<string, number>>()

/** Wires the live platform settings to the identity store so the middleware can enforce MFA enrollment. */
export function bindSettings(identity: IdentityStore.Store, settings: (() => Settings.Info) | undefined) {
  if (settings) settingsBindings.set(identity, settings)
  else settingsBindings.delete(identity)
}

/**
 * Records a fresh authentication for a credential that is not a session, such as a personal access token. A session
 * keeps its own in the identity store, so every replica sees it.
 */
export function noteAuthenticated(identity: IdentityStore.Store, credentialHash: string, at = Date.now()) {
  const times = authenticatedAt.get(identity) ?? new Map<string, number>()
  times.set(credentialHash, at)
  authenticatedAt.set(identity, times)
}

/** Drops the step-up timestamp for a credential that was logged out or revoked. */
export function forgetAuthenticated(identity: IdentityStore.Store, credentialHash: string | undefined) {
  if (!credentialHash) return
  authenticatedAt.get(identity)?.delete(credentialHash)
}

type Credential = { tokenHash: string; createdAt: string; authenticatedAt?: string }

/** The last time the credential authenticated: its creation time, or the later step-up confirmation. */
export function sessionAuthenticatedAt(identity: IdentityStore.Store, credential: Credential) {
  if (credential.authenticatedAt !== undefined) return Date.parse(credential.authenticatedAt)
  return authenticatedAt.get(identity)?.get(credential.tokenHash) ?? Date.parse(credential.createdAt)
}

/** True when the credential authenticated within the last 10 minutes. */
export function isRecent(identity: IdentityStore.Store, credential: Credential, now = Date.now()) {
  const at = sessionAuthenticatedAt(identity, credential)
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

/** Endpoints for protocol clients: a browser cookie session would make them reachable from any page. */
const BEARER_ONLY_ROUTES = new Set(["mcp.post", "mcp.stream", "mcp.remove", "a2a.card", "a2a.rpc"])

function hasMfa(account: IdentityStore.Account) {
  return Boolean(account.mfa?.secret) || (account.passkeys?.length ?? 0) > 0
}

/** True once an account in scope of the MFA requirement is past its grace period without an MFA factor. */
function enrollmentRequired(identity: IdentityStore.Store, account: IdentityStore.Account, now = Date.now()) {
  if (account.service) return false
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

/** Refuses when the credential is not recent, for a route that needs step-up only for some inputs. */
export function stepUp(c: Context): Response | undefined {
  return (c as unknown as Context<AuthEnv>).get("recent")
    ? undefined
    : Http.error("reauth_required", "Confirm your identity to continue")
}

/** The agent-scoped API key that authenticated this request, when there is one. */
export function agentKeyOf(c: Context): AgentKeyActor | undefined {
  return (c as unknown as Context<AuthEnv>).get("agentKey")
}

/** The app sign-in that authenticated this request, when there is one. */
export function grantOf(c: Context): IdentityStore.OAuthGrant | undefined {
  return (c as unknown as Context<AuthEnv>).get("grant")
}

/** How this request authenticated: browser cookie, bearer session, personal token, agent API key or app sign-in. */
export function authMethodOf(c: Context): AuthEnv["Variables"]["authMethod"] {
  const method = (c as unknown as Context<AuthEnv>).get("authMethod")
  if (!method) throw new Error("The authentication method is missing")
  return method
}

/** The digest of the current session token when the request used a session; undefined for a PAT. */
export function sessionHashOf(c: Context): string | undefined {
  return (c as unknown as Context<AuthEnv>).get("sessionTokenHash")
}

/** The digest of the credential used for this request (session token or PAT). */
export function credentialHashOf(c: Context): string {
  const hash = (c as unknown as Context<AuthEnv>).get("credentialHash")
  if (!hash) throw new Error("The authenticated credential is missing")
  return hash
}

/** Scopes of the personal access token used for this request, or undefined when the caller used a session. */
export function tokenScopesOf(c: Context): Auth.Scope[] | undefined {
  return (c as unknown as Context<AuthEnv>).get("tokenScopes")
}

function hasScope(scopes: readonly Auth.Scope[], required: Auth.Scope) {
  return scopes.some((scope) => SCOPE_RANK[scope] >= SCOPE_RANK[required])
}

const UNSAFE = new Set(["POST", "PUT", "PATCH", "DELETE"])

/** Routes an agent API key may call: start or read runs of its agent, and use the MCP or A2A endpoint serving it. */
export const AGENT_KEY_ROUTES = new Set([
  "run.create",
  "run.list",
  "run.get",
  "run.artifacts",
  "run.download",
  "run.events",
  "run.agUi",
  "run.agUiRun",
  "integration.status",
  "mcp.post",
  "mcp.stream",
  "mcp.remove",
  "a2a.card",
  "a2a.rpc",
])

/** The only routes an app's access token may call, whatever the policy of another route is. */
const MCP_TOKEN_ROUTES = new Set(["mcp.post", "mcp.stream", "mcp.remove"])

/** True when `Origin` is present and its host passes the same allowed-host rules as `Host`. */
export function originAllowed(req: Request, allowedHosts: readonly string[]) {
  const origin = req.headers.get("origin")
  if (!origin || !URL.canParse(origin)) return false
  return Hosts.allowed(new URL(origin).host, allowedHosts)
}

/**
 * Enforces the centralized route policy and resolves the authenticated actor. Bearer tokens take precedence over
 * cookies. An agent-scoped API key is accepted only as a bearer token and only to start or read runs of its agent
 * or use the MCP endpoint, which itself accepts bearer tokens only (never a cookie session). Unsafe
 * cookie-authenticated calls need an allowed `Origin` (server-side CSRF); login is origin-checked too.
 * An app's access token (`xone_oat_`) is recognized first, works on the MCP endpoint only and never counts as recent.
 * It also stops counting while signing in is off or its client is no longer accepted; the grant is left as it is.
 * While signing in apps is available, refusals on the MCP endpoint say in `WWW-Authenticate` where its metadata is.
 * Recent routes need a sign-in within 10 minutes; accounts past the MFA grace period may only enroll or sign out.
 * Sessions past idle or absolute expiry are rejected and removed; active sessions slide their idle expiry forward at
 * most once per five minutes.
 */
export function authenticate(options: {
  identity: IdentityStore.Store
  allowedHosts?: readonly string[]
  agentKeys?: AgentKeyResolver
  /** Whether a bearer token is the current directory credential. Without it none is. */
  directory?: (token: string) => Promise<boolean>
  /** The address app access tokens must have been issued for. Without it none is accepted. */
  mcpResource?: string
  /** Whether the app behind an access token is still accepted, asked on every request. Without it none is. */
  mcpClients?: OAuth.Accepts
  /** The same address while apps can sign in, so refusals on the MCP endpoint can say where to start. */
  signInResource?: () => string | undefined
  /** Live session lifetimes from platform settings; defaults to the schema defaults. */
  session?: () => SessionSettings
  /** Whether workspace roles decide the delegated install-admin routes. */
  delegated?: () => boolean
}) {
  const allowedHosts = options.allowedHosts ?? Hosts.DEFAULT
  const sessionSettings = options.session ?? (() => DEFAULT_SESSION)
  return async (c: Context, next: Next) => {
    const method = c.req.method.toUpperCase()
    const route = Policy.match(method, c.req.path)
    if (!route) return next()
    if (route.policy === undefined) return Http.error("forbidden", "This route has no access policy")
    const bearer = /^Bearer\s+(\S+)$/i.exec(c.req.header("authorization")?.trim() ?? "")?.[1]
    const directoryToken = bearer?.startsWith(Scim.TOKEN_PREFIX) ? bearer : undefined
    if (route.policy === "directory") {
      if (!directoryToken || !(await options.directory?.(directoryToken)))
        return Http.error("unauthorized", "The directory credential is required")
      return next()
    }
    if (directoryToken !== undefined)
      return Http.error("forbidden", "The directory credential works only on the SCIM endpoints")
    const accessToken = accessTokenOf(c.req.raw)
    if (accessToken !== undefined && !MCP_TOKEN_ROUTES.has(route.key))
      return Http.error("forbidden", "App access tokens may only use the MCP endpoint")
    if (route.policy === "public") {
      if (route.key === "auth.login" && UNSAFE.has(method) && !originAllowed(c.req.raw, allowedHosts))
        return Http.error("forbidden", "Origin is required and must be allowed")
      return next()
    }
    const resolved =
      accessToken === undefined
        ? await resolve(c.req.raw, options.identity, options.agentKeys, sessionSettings)
        : await resolveAccessToken(options.identity, accessToken, options.mcpResource, options.mcpClients)
    // Undefined on every other route, and while signing in is off: those answer as if there were no sign-in.
    const signIn = MCP_TOKEN_ROUTES.has(route.key) ? options.signInResource?.() : undefined
    if (!resolved && accessToken !== undefined)
      return Http.error("unauthorized", "The access token is not valid", undefined, challenge(signIn, "invalid_token"))
    if (!resolved)
      return Http.error("unauthorized", "Sign in is required", undefined, signIn ? challenge(signIn) : undefined)
    if (resolved.method === "cookie" && UNSAFE.has(method) && !originAllowed(c.req.raw, allowedHosts))
      return Http.error("forbidden", "Origin is required and must be allowed")
    if (resolved.method === "grant" && !resolved.grant.scopes.includes(OAuth.SCOPE))
      return Http.error(
        "forbidden",
        `This token lacks the ${OAuth.SCOPE} scope`,
        undefined,
        challenge(signIn, "insufficient_scope"),
      )
    if (resolved.method === "agentKey" && !AGENT_KEY_ROUTES.has(route.key))
      return Http.error(
        "forbidden",
        "Agent API keys may only start and read their own runs and use the MCP and A2A endpoints",
      )
    if (resolved.method === "cookie" && BEARER_ONLY_ROUTES.has(route.key))
      return Http.error("forbidden", "The MCP and A2A endpoints accept bearer tokens only")
    const needsAdmin = route.policy === "admin" || route.policy === "admin-recent"
    const delegated = needsAdmin && Policy.delegated(route.key) && (options.delegated?.() ?? false)
    const admin = resolved.account.role === "admin"
    if (needsAdmin && !admin && !delegated) return Http.error("forbidden", "Admin role required")
    if (resolved.method === "pat") {
      // An install admin's token still acts with install-wide power there, so it keeps needing the admin scope.
      const required: Auth.Scope = needsAdmin && (admin || !delegated) ? "admin" : UNSAFE.has(method) ? "write" : "read"
      const auditRead = route.key === "audit.stream" && resolved.token.scopes.includes("audit")
      if (!auditRead && !hasScope(resolved.token.scopes, required))
        return Http.error(
          "forbidden",
          `This token lacks the ${required} scope`,
          undefined,
          signIn ? challenge(signIn, "insufficient_scope") : undefined,
        )
    }
    const credential = resolved.method === "pat" ? resolved.token : "session" in resolved ? resolved.session : undefined
    const recent = !!credential && isRecent(options.identity, credential)
    if (route.policy === "recent" || route.policy === "admin-recent") {
      if (!recent) return Http.error("reauth_required", "Confirm your identity to continue")
    }
    if (enrollmentRequired(options.identity, resolved.account) && !ENROLLMENT_ROUTES.has(route.key))
      return Http.error("mfa_enrollment_required", "Enroll MFA to continue")
    const context = c as unknown as Context<AuthEnv>
    context.set("actor", {
      id: resolved.account.id as Auth.Actor["id"],
      email: resolved.account.email,
      name: resolved.account.name,
      role: resolved.account.role,
      ...(resolved.account.approver === true ||
      (resolved.account.approver === undefined && resolved.account.role === "admin")
        ? { approver: true }
        : {}),
    })
    context.set("authMethod", resolved.method)
    context.set("recent", recent)
    if (credential) context.set("credentialHash", credential.tokenHash)
    if (resolved.method === "pat") context.set("tokenScopes", resolved.token.scopes)
    else if (resolved.method === "agentKey") context.set("agentKey", resolved.agentKey)
    else if (resolved.method === "grant") context.set("grant", resolved.grant)
    else context.set("sessionTokenHash", resolved.session.tokenHash)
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
      token: IdentityStore.PersonalAccessToken
      method: "pat"
    }
  | {
      account: IdentityStore.Account
      method: "agentKey"
      agentKey: AgentKeyActor
    }
  | {
      account: IdentityStore.Account
      method: "grant"
      grant: IdentityStore.OAuthGrant
    }

/** The `Bearer` challenge (RFC 6750), pointing to the resource metadata (RFC 9728) while signing in is available. */
function challenge(signIn: string | undefined, error?: "invalid_token" | "insufficient_scope") {
  const metadata = signIn && `${new URL(signIn).origin}${Api.routes.oauthMetadata.resource.path}`
  const scope = metadata || error === "insufficient_scope" ? OAuth.SCOPE : undefined
  const params = Object.entries({ error, resource_metadata: metadata, scope })
    .flatMap(([name, value]) => (value ? [`${name}="${value}"`] : []))
    .join(", ")
  return { "WWW-Authenticate": `Bearer ${params}` }
}

/** The app access token a request carries. Its prefix decides, so it is never tried as another credential. */
function accessTokenOf(req: Request) {
  const token = /^Bearer\s+(\S+)$/i.exec(req.headers.get("authorization")?.trim() ?? "")?.[1]
  return token?.startsWith(OAuth.ACCESS_PREFIX) ? token : undefined
}

async function resolveAccessToken(
  identity: IdentityStore.Store,
  token: string,
  resource: string | undefined,
  accepts: OAuth.Accepts | undefined,
): Promise<Resolved | undefined> {
  if (resource === undefined || accepts === undefined) return undefined
  const now = new Date()
  const grant = await identity.oauthAccess(Session.hashToken(token), now.toISOString())
  if (!grant || grant.resource !== resource || !(await accepts(grant.clientID))) return undefined
  const account = await identity.user(grant.userID)
  if (!account || account.disabled || account.service) return undefined
  if (grant.lastUsedAt === null || now.getTime() - Date.parse(grant.lastUsedAt) >= SESSION_TOUCH_INTERVAL_MS)
    await identity.touchOAuthGrant(grant.id, now.toISOString())
  return { account, method: "grant", grant }
}

async function resolve(
  req: Request,
  identity: IdentityStore.Store,
  agentKeys: AgentKeyResolver | undefined,
  sessionSettings: () => SessionSettings,
): Promise<Resolved | undefined> {
  const authorization = req.headers.get("authorization")
  if (authorization !== null) {
    const token = /^Bearer\s+(\S+)$/i.exec(authorization.trim())?.[1]
    if (token === undefined) return undefined
    if (token.startsWith(PAT_PREFIX)) return resolvePersonalAccessToken(identity, token)
    const session = await resolveToken(identity, token, "bearer", sessionSettings)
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
  return token === undefined ? undefined : resolveToken(identity, token, "cookie", sessionSettings)
}

async function resolvePersonalAccessToken(identity: IdentityStore.Store, token: string) {
  const tokenHash = Session.hashToken(token)
  const record = await identity.personalAccessToken(tokenHash)
  if (!record) return undefined
  const now = Date.now()
  if (Date.parse(record.expiresAt) <= now) {
    await identity.deletePersonalAccessTokenForUser(record.userID, record.id)
    forgetAuthenticated(identity, tokenHash)
    return undefined
  }
  const account = await identity.user(record.userID)
  if (!account || account.disabled || account.service) {
    if (account?.disabled) await identity.deletePersonalAccessTokenForUser(record.userID, record.id)
    forgetAuthenticated(identity, tokenHash)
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
    forgetAuthenticated(identity, tokenHash)
    return undefined
  }
  const account = await identity.user(session.userID)
  if (!account || account.disabled || account.service) {
    if (account?.disabled) await identity.deleteSession(tokenHash)
    forgetAuthenticated(identity, tokenHash)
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
