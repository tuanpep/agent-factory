export * as Server from "./server"

import path from "node:path"

import type { Config } from "@xone/agent/config"
import type { Model } from "@xone/agent/model"
import { Access } from "@xone/builder/access"
import { MemoryStore } from "@xone/builder/memory-store"
import type { Artifacts } from "@xone/builder/artifacts"
import { AuditStore } from "@xone/builder/audit-store"
import { Builder } from "@xone/builder/builder"
import { HttpChannel } from "@xone/builder/channel/http"
import { ChannelStore } from "@xone/builder/channel-store"
import { Channels } from "@xone/builder/channels"
import { DirectoryStore } from "@xone/builder/directory-store"
import { IdentityStore } from "@xone/builder/identity-store"
import type { Mailer } from "@xone/builder/mailer"
import { Push } from "@xone/builder/push"
import { PushStore } from "@xone/builder/push-store"
import { RateLimit } from "@xone/builder/rate-limit"
import { ConnectionStore } from "@xone/builder/connection-store"
import { ProviderStore } from "@xone/builder/provider-store"
import type { Rewrap } from "@xone/builder/rewrap"
import { SecretBox } from "@xone/builder/secret-box"
import { SecretStore } from "@xone/builder/secret-store"
import { Artifact } from "@xone/contracts/artifact"
import { Hosts } from "@xone/contracts/hosts"
import { Id } from "@xone/contracts/id"
import { Knowledge } from "@xone/contracts/knowledge"
import { AgentPlugin } from "@xone/contracts/agent-plugin"
import { Registry } from "@xone/contracts/registry"
import { Trigger } from "@xone/contracts/trigger"
import { Hono } from "hono"
import { bodyLimit } from "hono/body-limit"
import { logger } from "hono/logger"
import { requestId } from "hono/request-id"
import { secureHeaders } from "hono/secure-headers"

import { PersonalGuard } from "./personal-guard"
import { ProjectGuard } from "./project-guard"
import { Middleware } from "./auth/middleware"
import { OAuth } from "./auth/oauth"
import { OAuthClient } from "./auth/oauth-client"
import { Policy } from "./auth/policy"
import { Session } from "./auth/session"
import { SecretUses } from "./auth/secret-uses"
import { Bootstrap } from "./bootstrap"
import { agentHandlers } from "./handlers/agent"
import { apiDocumentHandlers } from "./handlers/api-document"
import { artifactHandlers } from "./handlers/artifact"
import { auditHandlers } from "./handlers/audit"
import { retentionHandlers } from "./handlers/retention"
import { authHandlers } from "./handlers/auth"
import { channelHandlers } from "./handlers/channel"
import { healthHandlers } from "./handlers/health"
import { knowledgeHandlers } from "./handlers/knowledge"
import { memoryHandlers } from "./handlers/memory"
import { permissionHandlers } from "./handlers/permission"
import { pluginHandlers } from "./handlers/plugin"
import { oauthHandlers } from "./handlers/oauth"
import { oauthMetadataHandlers } from "./handlers/oauth-metadata"
import { oauthClientHandlers } from "./handlers/oauth-client"
import { providerHandlers } from "./handlers/provider"
import { registryHandlers } from "./handlers/registry"
import { agUiHandlers } from "./handlers/ag-ui"
import { runHandlers } from "./handlers/run"
import { scoreHandlers } from "./handlers/score"
import { searchHandlers } from "./handlers/search"
import { keyringHandlers } from "./handlers/keyring"
import { secretHandlers } from "./handlers/secret"
import { workspaceHandlers } from "./handlers/workspace"
import { sessionHandlers } from "./handlers/session"
import { settingsHandlers } from "./handlers/settings"
import { tokenHandlers } from "./handlers/token"
import { marketplaceHandlers } from "./handlers/marketplace"
import { toolboxHandlers } from "./handlers/toolbox"
import { approvalHandlers } from "./handlers/approval"
import { personalAgentHandlers } from "./handlers/personal-agent"
import { promotionHandlers } from "./handlers/promotion"
import { triggerHandlers } from "./handlers/trigger"
import { integrationHandlers } from "./handlers/integration"
import { spendHandlers } from "./handlers/spend"
import { autonomyHandlers } from "./handlers/autonomy"
import { projectHandlers } from "./handlers/project"
import { usageHandlers } from "./handlers/usage"
import { inboxHandlers } from "./handlers/inbox"
import { teamViewHandlers } from "./handlers/team-view"
import { externalAgentHandlers } from "./handlers/external-agent"
import { waitHandlers } from "./handlers/wait"
import { writeHandlers } from "./handlers/write"
import { directorySyncHandlers } from "./handlers/directory-sync"
import { ScimHandlers } from "./scim/handlers"
import { runAsHandlers, userHandlers } from "./handlers/user"
import { Http } from "./http"
import { AppsFrames } from "./apps-frames"
import { A2aPush } from "./a2a/push"
import { a2aHandlers } from "./a2a/server"
import { mcpHandlers } from "./mcp/server"
import { PublicApi } from "./public-api"
import { PublicOrigin } from "./public-origin"
import { Unique } from "./unique"

/** Largest request body a JSON route accepts. Responses, including event streams, are not limited. */
const MAX_BODY_BYTES = 1024 * 1024
/** Expired sessions are swept from the server app once an hour. */
export const SESSION_CLEANUP_MS = 60 * 60 * 1000
/** File uploads and manifest imports, which may carry files as large as a skill upload. */
const UPLOAD =
  /^\/api\/(registry\/(?:[^/]+\/files|import)|agents\/import|sessions\/[^/]+\/files|knowledge\/[^/]+\/documents)$/
/** Agent Plugin packages arrive as base64 file lists. */
const PLUGIN = /^\/api\/plugins\/(preview|apply)$/
/** An AG-UI client sends its whole conversation with every run, though only the new message is read. */
const AG_UI = /^\/api\/agents\/[^/]+\/ag-ui$/
const AG_UI_MAX_BODY_BYTES = 8 * 1024 * 1024

/** Inbound webhook and channel calls get a much smaller JSON body cap than the rest of the API. */
const WEBHOOK = /^\/api\/(triggers\/webhook\/[^/]+|channels\/[^/]+\/events)$/

const limit = (maxSize: number) =>
  bodyLimit({ maxSize, onError: () => Http.error("bad_request", `Request body is larger than ${maxSize} bytes`, 413) })
const jsonLimit = limit(MAX_BODY_BYTES)
const uploadLimit = limit(Math.max(Registry.MAX_FILE_BYTES, Artifact.MAX_UPLOAD_BYTES, Knowledge.MAX_DOCUMENT_BYTES))
const webhookLimit = limit(Trigger.WEBHOOK_MAX_BODY_BYTES)
const pluginLimit = limit(AgentPlugin.MAX_UPLOAD_BODY_BYTES)
const agUiLimit = limit(AG_UI_MAX_BODY_BYTES)
const routeLimit = (method: string, path: string) =>
  method === "POST" && UPLOAD.test(path)
    ? uploadLimit
    : method === "POST" && AG_UI.test(path)
      ? agUiLimit
      : method === "POST" && PLUGIN.test(path)
        ? pluginLimit
        : method === "POST" && WEBHOOK.test(path)
          ? webhookLimit
          : jsonLimit

type Application = {
  builder: Builder.Info
  artifacts: Artifacts.Service
  identity: IdentityStore.Store
  directory: DirectoryStore.Store
  resolveSecret: (name: string, pinned?: string) => Promise<string | undefined>
  /** Active admins who have a secret of that name. */
  holders: (name: string) => Promise<string[]>
  /** Everything that keeps sealed values, for re-wrapping. */
  sealedStores: Rewrap.Stores
  secretBox?: SecretBox.Box
  audit: AuditStore.Store
  rateLimit: RateLimit.Store
  mailer?: Mailer.Port
  publicUrl?: string
  /** The second origin MCP apps are framed on. Unset means no app is ever shown. */
  appsFrames?: AppsFrames.Config
  /** The address of the MCP endpoint that app tokens are for. Undefined when no trustworthy public origin is set. */
  mcpResource?: string
  /** Which apps may sign a person in and keep using their tokens. */
  mcpClients: ReturnType<typeof OAuthClient.create>
  /** `XONE_PUBLIC_ORIGIN`, for links that clients open. Unset means the address each caller used. */
  publicOrigin?: string
  channels: Channels.Service
  /** A2A push notification settings and their delivery queue. */
  push: Push.Service
  /** What queues the notifications of A2A tasks, whether or not a caller is connected. */
  a2aPush: A2aPush.Service
}

type ComposeOptions = Omit<Builder.Options, "native" | "userName" | "isAdminOwner"> & {
  artifacts: Artifacts.Service
  identity?: IdentityStore.Store
  rateLimit?: RateLimit.Store
  mailer?: Mailer.Port
  publicUrl?: string
  appsFrames?: AppsFrames.Config
  /** Messaging channel bindings and their inbox and outbox. Defaults to memory. */
  channelStore?: ChannelStore.Store
  /** A2A push notification settings and deliveries. Defaults to memory. */
  pushStore?: PushStore.Store
  /** Changes how notifications are sent. Only tests set it, to reach a local receiver and to move the clock. */
  pushSend?: Pick<Push.Options, "policy" | "transport" | "now">
}

type BuilderOptions = Builder.Options & { isAdminOwner?: (userID: string) => boolean }

/** Use one artifact service for HTTP and the built-in files tools. */
export async function compose(
  config: Config.Resolved,
  {
    artifacts,
    identity = IdentityStore.memory(),
    secretStore: configuredSecretStore,
    directoryStore = DirectoryStore.memory(),
    secretKeyring,
    audit = AuditStore.memory(),
    rateLimit = RateLimit.memory(),
    mailer,
    publicUrl,
    appsFrames,
    channelStore = ChannelStore.memory(),
    pushStore = PushStore.memory(),
    pushSend,
    ...options
  }: ComposeOptions,
): Promise<Application> {
  const secretStore = configuredSecretStore ?? SecretStore.memory()
  const secretBox = secretKeyring ? await SecretBox.create(secretKeyring) : undefined
  const providers = options.providers ?? ProviderStore.memory()
  const connections = options.connections ?? options.connectionStore ?? ConnectionStore.memory()
  const activeAdmins = async () =>
    (await identity.listUsers()).filter((account) => account.role === "admin" && !account.disabled)
  const holders = async (name: string) => {
    const admins = await activeAdmins()
    const held = await Promise.all(admins.map((admin) => secretStore.get(admin.id, name)))
    return admins.filter((_, index) => held[index] !== undefined).map((admin) => admin.id)
  }
  // Server-level secret references (such as OIDC client secrets) resolve from the pinned admin's sealed secret, or
  // from the first active admin who has one when nobody is pinned.
  const resolveSecret = async (name: string, pinned?: string) => {
    const ownerID = (await holders(name)).find((id) => pinned === undefined || id === pinned)
    const record = ownerID === undefined ? undefined : await secretStore.get(ownerID, name)
    if (!record) return undefined
    if (!secretBox) throw new Error("Secret storage is not configured: the server needs a secret keyring")
    if (record.lastUsedAt === undefined || Date.now() - Date.parse(record.lastUsedAt) >= 3_600_000)
      await secretStore.touch(record.ownerID, name, new Date().toISOString())
    return secretBox.open(record.ownerID, name, record.sealed, "user-secret")
  }
  const initial = await options.registry.settings()
  const holder: { builder?: Builder.Info } = {}
  const settings = () => holder.builder?.settings.current() ?? initial
  const accounts = await identity.listUsers()
  const names = new Map(accounts.map((account) => [account.id, account.name]))
  const roles = new Map(accounts.map((account) => [account.id, account.role]))
  const remember = (account: IdentityStore.Account) => {
    names.set(account.id, account.name)
    roles.set(account.id, account.role)
  }
  const forget = (userID: string) => {
    names.delete(userID)
    roles.delete(userID)
  }
  // Keep the role and name caches current as users are created, renamed, promoted, demoted or deleted. Every signed-in
  // request reads its account here, so a change made by another server is picked up too.
  const liveIdentity: IdentityStore.Store = {
    replaceMfaSecret: (userID, field, expected, next) => identity.replaceMfaSecret(userID, field, expected, next),
    listUsers: () => identity.listUsers(),
    user: async (id) => {
      const account = await identity.user(id)
      if (account) remember(account)
      else forget(id)
      return account
    },
    userByEmail: (email) => identity.userByEmail(email),
    createUser: async (account) => {
      await identity.createUser(account)
      remember(account)
    },
    updateUser: async (account) => {
      await identity.updateUser(account)
      remember(account)
    },
    updateUserAndRevokeSessions: async (account) => {
      await identity.updateUserAndRevokeSessions(account)
      remember(account)
    },
    deleteUser: async (userID) => {
      const deleted = await identity.deleteUser(userID)
      forget(userID)
      return deleted
    },
    deleteSessionsForUser: (userID) => identity.deleteSessionsForUser(userID),
    createAuthToken: (token) => identity.createAuthToken(token),
    authToken: (tokenHash) => identity.authToken(tokenHash),
    deleteAuthToken: (tokenHash) => identity.deleteAuthToken(tokenHash),
    deleteAuthTokensForUser: (userID, kind) => identity.deleteAuthTokensForUser(userID, kind),
    consumeAuthToken: (input) => identity.consumeAuthToken(input),
    createSession: (session) => identity.createSession(session),
    session: (tokenHash) => identity.session(tokenHash),
    listSessionsForUser: (userID) => identity.listSessionsForUser(userID),
    touchSession: (tokenHash, now, idleExpiresAt) => identity.touchSession(tokenHash, now, idleExpiresAt),
    confirmSession: (tokenHash, at) => identity.confirmSession(tokenHash, at),
    deleteSession: (tokenHash) => identity.deleteSession(tokenHash),
    deleteSessionForUser: (userID, tokenHash) => identity.deleteSessionForUser(userID, tokenHash),
    deleteExpiredSessions: (now) => identity.deleteExpiredSessions(now),
    identity: (provider, subject) => identity.identity(provider, subject),
    identitiesForUser: (userID) => identity.identitiesForUser(userID),
    createIdentity: (link) => identity.createIdentity(link),
    deleteIdentity: (provider, subject, userID) => identity.deleteIdentity(provider, subject, userID),
    listRunAsGrants: (userID) => identity.listRunAsGrants(userID),
    hasRunAsGrant: (userID, granteeID) => identity.hasRunAsGrant(userID, granteeID),
    createRunAsGrant: (grant) => identity.createRunAsGrant(grant),
    deleteRunAsGrant: (userID, granteeID) => identity.deleteRunAsGrant(userID, granteeID),
    recordAuthEvent: (event) => identity.recordAuthEvent(event),
    authEvents: (after) => identity.authEvents(after),
    createPersonalAccessToken: (token) => identity.createPersonalAccessToken(token),
    personalAccessToken: (tokenHash) => identity.personalAccessToken(tokenHash),
    listPersonalAccessTokensForUser: (userID) => identity.listPersonalAccessTokensForUser(userID),
    touchPersonalAccessToken: (tokenHash, now) => identity.touchPersonalAccessToken(tokenHash, now),
    deletePersonalAccessTokenForUser: (userID, id) => identity.deletePersonalAccessTokenForUser(userID, id),
    createOAuthClient: (client) => identity.createOAuthClient(client),
    oauthClient: (id) => identity.oauthClient(id),
    listOAuthClients: () => identity.listOAuthClients(),
    deleteOAuthClient: (id) => identity.deleteOAuthClient(id),
    createOAuthRequest: (request) => identity.createOAuthRequest(request),
    takeOAuthRequest: (input) => identity.takeOAuthRequest(input),
    oauthTokenGrant: (tokenHash) => identity.oauthTokenGrant(tokenHash),
    createOAuthCode: (code) => identity.createOAuthCode(code),
    exchangeOAuthCode: (input) => identity.exchangeOAuthCode(input),
    rotateOAuthToken: (input) => identity.rotateOAuthToken(input),
    oauthAccess: (accessHash, now) => identity.oauthAccess(accessHash, now),
    oauthGrant: (id) => identity.oauthGrant(id),
    listOAuthGrantsForUser: (userID) => identity.listOAuthGrantsForUser(userID),
    touchOAuthGrant: (id, now) => identity.touchOAuthGrant(id, now),
    revokeOAuthGrant: (id, now, reason, actorID) => identity.revokeOAuthGrant(id, now, reason, actorID),
    deleteExpiredOAuth: (now) => identity.deleteExpiredOAuth(now),
    close: () => identity.close(),
  }
  // A deleted account is unknown, so it no longer lends its toolboxes the server's environment.
  const isAdminOwner = (userID: string) => roles.get(userID) === "admin"
  const authorizeRunAs = async (actorID: string, runAs: string) => {
    const target = await identity.user(runAs)
    if (!target || target.disabled) return "runAs must name an enabled user"
    if (runAs === actorID) return undefined
    const actor = await identity.user(actorID)
    if (!actor || actor.disabled) return "The user who chose runAs is not active"
    if (target.service) return undefined
    if (await identity.hasRunAsGrant(runAs, actorID)) return undefined
    return "runAs must be yourself, a user who granted you run-as, or a service account"
  }
  const runSession = async (runID: string) => (await holder.builder?.engine.store.get(runID))?.sessionID ?? null
  const attachments: Model.AttachmentSource = {
    info: async (runID, artifactID) => {
      const sessionID = await runSession(runID)
      return sessionID ? artifacts.sessionInfo(sessionID, artifactID) : artifacts.workspaceInfo(runID, artifactID)
    },
    read: async (runID, artifactID) => {
      const sessionID = await runSession(runID)
      return sessionID ? artifacts.sessionAttachment(sessionID, artifactID) : artifacts.attachment(runID, artifactID)
    },
  }
  const builderOptions: BuilderOptions = {
    ...options,
    ...(appsFrames ? { apps: { forbiddenHosts: appsFrames.forbiddenHosts } } : {}),
    audit,
    providers,
    connections,
    directoryStore,
    secretStore,
    secretKeyring,
    resolveSecret: (name) => resolveSecret(name),
    rateLimit,
    userName: (userID) => (userID === null ? null : (names.get(userID) ?? null)),
    identityEvents: (after) => identity.authEvents(after),
    listAccounts: async () =>
      (await identity.listUsers()).map((account) => ({
        id: account.id,
        name: account.name,
        email: account.email,
        role: account.role,
        approver: account.approver ?? account.role === "admin",
        disabled: account.disabled,
        ...(account.service ? { service: true } : {}),
        ...(account.agentID ? { agentID: account.agentID } : {}),
      })),
    createAgentPrincipal: async (agentID, name) => {
      const now = new Date().toISOString()
      const id = Id.create("user")
      await identity.createUser({
        id,
        email: `${id}@agent.invalid`,
        name,
        role: "contributor",
        passwordHash: null,
        disabled: false,
        service: true,
        agentID,
        createdAt: now,
        updatedAt: now,
      })
      await holder.builder?.workspaces.joinDefault(id, "viewer")
      return id
    },
    isAdminOwner,
    authorizeRunAs,
    activeUser: async (userID: string) => {
      const account = await identity.user(userID)
      return account && !account.disabled
        ? { role: account.role, ...(account.region ? { region: account.region } : {}) }
        : undefined
    },
    attachments,
    artifacts,
    native: {
      workspaceDir: () => path.resolve(config.directory, settings().workspace),
      artifacts,
      approvedInternalHosts: () => settings().egress.approvedInternalHosts,
    },
  }
  const builder = await Builder.create(config, builderOptions)
  holder.builder = builder
  const channels = Channels.create({
    store: channelStore,
    builder,
    port: HttpChannel.create({
      approvedInternalHosts: () => settings().egress.approvedInternalHosts,
      gate: builder.processing.gate("channel"),
    }),
    box: secretBox,
    audit,
    rateLimit,
    actor: async (userID) => {
      const account = await identity.user(userID)
      return account && !account.disabled && !account.service ? Access.actor(account) : undefined
    },
    chatURL: publicUrl?.trim(),
    approved: (url) => builder.processing.approved(url),
    mayManage: (agentID, actor) => builder.workspaces.mayManageAutomation(agentID, actor),
    mayAct: (agentID, actor) => builder.workspaces.mayRun(agentID, actor),
    placed: (bindingID, agentID) =>
      builder.workspaces.place("channel", bindingID, builder.workspaces.workspaceOf("agent", agentID)),
  })
  // No internal-host approvals: any caller of an agent chooses these addresses.
  const a2aPush: A2aPush.Service = A2aPush.create({
    app: builder,
    push: () => push,
    identity: liveIdentity,
    chatURL: publicUrl?.trim(),
  })
  const push: Push.Service = Push.create({
    store: pushStore,
    rateLimit,
    box: secretBox,
    allowed: (config) => a2aPush.allowed(config),
    ...pushSend,
    policy: () => ({ ...pushSend?.policy?.(), gate: builder.processing.gate("push") }),
  })
  return {
    builder,
    artifacts,
    identity: liveIdentity,
    directory: directoryStore,
    resolveSecret,
    holders,
    sealedStores: {
      secrets: secretStore,
      providers,
      connections,
      identity,
      channels: channelStore,
      push: pushStore,
      workspaces: builder.workspaces.store,
    },
    secretBox,
    audit,
    rateLimit,
    mailer,
    publicUrl,
    ...(appsFrames ? { appsFrames } : {}),
    mcpResource: OAuth.resourceOf(options.env?.XONE_PUBLIC_ORIGIN),
    // Settings are read from the store on each check, so a change another server made counts at once.
    mcpClients: OAuthClient.create({ identity: liveIdentity, settings: () => options.registry.settings() }),
    publicOrigin: PublicOrigin.configured(options.env?.XONE_PUBLIC_ORIGIN),
    channels,
    push,
    a2aPush,
  }
}

/**
 * The HTTP app, without a socket. A request whose `Host` is not in `allowedHosts` is refused before anything else
 * runs, so a page whose DNS name was rebound to this machine cannot drive the API.
 */
export function create(
  {
    builder: app,
    artifacts,
    identity,
    directory,
    resolveSecret,
    holders,
    sealedStores,
    secretBox,
    audit,
    rateLimit,
    mailer,
    publicUrl,
    appsFrames,
    mcpResource,
    mcpClients,
    publicOrigin,
    channels,
    push,
    a2aPush,
  }: Application,
  options: {
    log?: boolean
    allowedHosts?: readonly string[]
    cookieSecure?: boolean
    grantCheckMs?: number
    cancelWaitMs?: number
  } = {},
) {
  const allowedHosts = options.allowedHosts ?? Hosts.DEFAULT
  const cookieSecure = options.cookieSecure ?? Bootstrap.defaultCookieSecure(allowedHosts)
  const sessionSettings = () => app.settings.current().session
  const secretUses = (userID: string, name?: string) => SecretUses.of(app, holders, userID, name)
  const server: Hono = new Hono()
  return (
    server
      .use(async (c, next) =>
        Hosts.allowed(c.req.header("host"), allowedHosts)
          ? next()
          : Http.error("forbidden", "Host is not allowed. Add it to XONE_ALLOWED_HOSTS."),
      )
      .use(requestId())
      // Handlers return bare Responses, which drop headers set before `next`, so the id is copied on the way out.
      .use(async (c, next) => {
        await next()
        c.res.headers.set("X-Request-Id", c.get("requestId"))
      })
      .use(secureHeaders())
      .use(options.log ? logger(logLine) : async (_, next) => next())
      .use((c, next) => routeLimit(c.req.method, c.req.path)(c, next))
      // Authenticated API responses default to no-store; SSE and attachment routes keep their own Cache-Control.
      .use(async (c, next) => {
        await next()
        const route = Policy.match(c.req.method.toUpperCase(), c.req.path)
        if (route?.policy && route.policy !== "public" && !c.res.headers.has("Cache-Control"))
          c.res.headers.set("Cache-Control", "no-store")
        const deprecation = route && PublicApi.deprecation(route.key)
        if (deprecation) c.res.headers.set("Deprecation", deprecation)
      })
      .use(
        Middleware.authenticate({
          identity,
          allowedHosts,
          session: sessionSettings,
          agentKeys: app.agentKeys,
          directory: async (token) => {
            const credential = await directory.credential()
            const hash = Session.hashToken(token)
            if (credential?.tokenHash !== hash) return false
            const now = new Date()
            if (!credential.lastUsedAt || now.getTime() - Date.parse(credential.lastUsedAt) >= 60_000)
              await directory.touchCredential(hash, now.toISOString())
            return true
          },
          mcpResource,
          mcpClients: mcpClients.accepted,
          signInResource: () => OAuth.signInResource(app.settings.current(), mcpResource),
          delegated: () => app.workspaces.enforced(),
        }),
      )
      // Someone else's personal agent, and its conversations, answer like ones that do not exist.
      .use(async (c, next) => {
        const other = await PersonalGuard.substitute(app, c.req.raw, () => Middleware.actorOf(c))
        if (!other) return next()
        return other.restore(await server.fetch(other.request, c.env))
      })
      // A project conversation answers its members only.
      .use(async (c, next) => {
        await app.projects.refresh()
        const other = await ProjectGuard.check(app, c.req.raw, () => Middleware.actorOf(c))
        if (!other) return next()
        return other instanceof Response ? other : other.restore(await server.fetch(other.request, c.env))
      })
      .use(async (c, next) => {
        await app.workspaces.refresh()
        const route = app.workspaces.enforced() ? Policy.match(c.req.method, c.req.path) : undefined
        const collection = route && route.policy !== "public" ? SCOPED_COLLECTIONS[route.key] : undefined
        if (collection) {
          const actor = Middleware.actorOf(c)
          const id = c.req.path.split("/")[3] ?? ""
          const target = collection === "session" ? (await app.engine.getSession(id))?.agentID : id
          if (
            target !== undefined &&
            // The guard above already decided what an admin may do with someone else's personal agent.
            !(route && PersonalGuard.ADMIN_ROUTES.has(route.key) && app.personalAgents.hidden(target, actor.id)) &&
            app.workspaces.hides(collection === "session" ? "agent" : collection, target, actor)
          )
            return Http.error("not_found", "Not found")
        }
        const workspaceID = new URL(c.req.url).searchParams.get("workspaceID") ?? undefined
        await app.workspaces.within(workspaceID, next)
      })
      .route("/", healthHandlers(app))
      .route("/", apiDocumentHandlers(publicOrigin))
      .route(
        "/",
        authHandlers(identity, {
          cookieSecure,
          allowedHosts,
          settings: () => app.settings.current(),
          resolveSecret,
          secretBox,
          session: sessionSettings,
          audit,
          rateLimit,
          limits: () => app.settings.current().rateLimit,
          mailer,
          publicUrl,
          me: (user) => app.workspaces.me(user),
          joined: async (userID, created) => {
            if (created) await app.workspaces.joinDefault(userID, "viewer")
          },
        }),
      )
      .route("/", tokenHandlers(identity, { audit }))
      .route("/", oauthClientHandlers(identity, { audit }))
      .route("/", oauthMetadataHandlers({ resource: mcpResource, settings: () => app.settings.current() }))
      .route(
        "/",
        oauthHandlers(identity, {
          resource: mcpResource,
          settings: () => app.settings.current(),
          clients: mcpClients,
          rateLimit,
        }),
      )
      .route(
        "/",
        userHandlers(identity, {
          audit,
          mailer,
          publicUrl,
          purgeMemory: (userID) => app.memory.purgeUser(userID),
          secretUses,
          ownedSecretUses: (userID) => app.secrets.ownerUses(userID),
          purgeSecrets: (userID, actor) => app.secrets.purgeOwner(userID, actor),
          joined: (userID, role) => app.workspaces.joinDefault(userID, role),
          left: async (userID) => {
            await app.projects.removeUser(userID)
            await directory.removeUser(userID)
            await app.workspaces.removeUser(userID)
          },
          switched: async (userID) => {
            const link = (await directory.users()).find((item) => item.userID === userID)
            if (link?.disabledByDirectory) await directory.putUser({ ...link, disabledByDirectory: false })
          },
          disabled: async (userID, actor) => {
            await app.agentRecords.handOver(userID, actor)
          },
        }),
      )
      .route("/", workspaceHandlers(app, identity, { audit, mailer, publicUrl }))
      .route("/", directorySyncHandlers({ store: directory, identity, app, audit }))
      .route("/", ScimHandlers.create({ store: directory, identity, app, audit, secretUses }))
      .route("/", runAsHandlers(identity))
      .route("/", secretHandlers(app, { secretUses }))
      .route("/", keyringHandlers(app, { stores: sealedStores, box: secretBox, audit }))
      .route("/", memoryHandlers(app))
      .route("/", knowledgeHandlers(app))
      .route("/", agentHandlers(app, identity, channels))
      .route("/", personalAgentHandlers(app))
      .route("/", triggerHandlers(app, identity))
      .route("/", integrationHandlers(app))
      .route("/", channelHandlers(channels, app))
      .route("/", providerHandlers(app))
      .route("/", artifactHandlers(app, artifacts, { publicUrl }))
      .route("/", runHandlers(app, artifacts, appsFrames))
      .route("/", agUiHandlers(app))
      .route("/", scoreHandlers(app))
      .route(
        "/",
        mcpHandlers(app, artifacts, allowedHosts, {
          publicOrigin,
          grantLive: async (id) => {
            const grant = await identity.oauthGrant(id)
            const live = grant !== undefined && grant.revokedAt === null && Date.parse(grant.expiresAt) > Date.now()
            return live && (await mcpClients.accepted(grant.clientID))
          },
          grantCheckMs: options.grantCheckMs,
        }),
      )
      .route(
        "/",
        a2aHandlers(app, artifacts, allowedHosts, {
          push,
          notifications: a2aPush,
          cancelWaitMs: options.cancelWaitMs,
          publicOrigin,
          chatURL: publicUrl?.trim(),
          signsIn: async (userID) => {
            const account = await identity.user(userID)
            return account !== undefined && !account.disabled && !account.service
          },
        }),
      )
      .route("/", searchHandlers(app, artifacts))
      .route("/", sessionHandlers(app, artifacts))
      .route("/", permissionHandlers(app))
      .route("/", waitHandlers(app))
      .route("/", inboxHandlers(app))
      .route("/", teamViewHandlers(app))
      .route("/", externalAgentHandlers(app))
      .route("/", writeHandlers(app))
      .route("/", registryHandlers(app, identity))
      .route("/", pluginHandlers(app))
      .route("/", settingsHandlers(app, { holders }))
      .route("/", usageHandlers(app))
      .route("/", spendHandlers(app))
      .route("/", autonomyHandlers(app))
      .route("/", projectHandlers(app, artifacts, identity))
      .route("/", marketplaceHandlers(app, identity))
      .route("/", toolboxHandlers(app, identity, appsFrames))
      .route("/", approvalHandlers(app))
      .route("/", promotionHandlers(app))
      .route("/", auditHandlers(app, identity))
      .route("/", retentionHandlers(app))
      .notFound(() => Http.error("not_found", "Not found"))
      .onError((cause) => {
        if (cause instanceof Access.ForbiddenError) return Http.error("forbidden", cause.message)
        if (cause instanceof MemoryStore.Refused) return refused(cause)
        const fields = Unique.fields(cause)
        if (fields) return Http.conflict(fields, undefined)
        console.error(cause)
        return Http.error("internal", "Internal error")
      })
  )
}

/** Routes under one resource's path. Every sub-route inherits the workspace boundary of that resource. */
const SCOPED_COLLECTIONS: Record<string, "agent" | "toolbox" | "registry" | "knowledge" | "run" | "session"> =
  Object.fromEntries(
    Policy.all().flatMap((route) => {
      const kind = (
        [
          ["/api/agents/:agentID", "agent"],
          ["/api/toolboxes/:toolboxID", "toolbox"],
          ["/api/registry/:itemID", "registry"],
          ["/api/knowledge/:knowledgeBaseID", "knowledge"],
          ["/api/runs/:runID", "run"],
          ["/api/sessions/:sessionID", "session"],
        ] as const
      ).find(([prefix]) => route.path === prefix || route.path.startsWith(`${prefix}/`))?.[1]
      return kind ? [[route.key, kind]] : []
    }),
  )

/** One request log line without its query, which can hold a sign-in code or a signed download token. */
export function logLine(line: string, ...rest: string[]) {
  console.log(line.replace(/\?\S*/, ""), ...rest)
}

/** A memory write that consent, the preference allowlist or a guardrail does not allow. */
function refused(cause: MemoryStore.Refused) {
  if (cause.reason === "no_consent") return Http.error("forbidden", cause.message)
  if (cause.reason === "invalid_value" || cause.reason === "blocked")
    return Http.invalid([{ path: ["text"], message: cause.message }])
  return Http.conflict([{ path: [], message: cause.message }], undefined)
}

/** Deletes expired sessions and app sign-ins now and on an hourly timer; returns the function that stops the timer. */
export function cleanupExpiredSessions(
  identity: Pick<IdentityStore.Store, "deleteExpiredSessions" | "deleteExpiredOAuth">,
  intervalMs = SESSION_CLEANUP_MS,
) {
  const sweep = () => {
    void identity
      .deleteExpiredSessions()
      .catch((cause: unknown) => console.error("Could not delete expired sessions.", cause))
    void identity
      .deleteExpiredOAuth()
      .catch((cause: unknown) => console.error("Could not delete expired app sign-ins.", cause))
  }
  sweep()
  const timer = setInterval(sweep, intervalMs)
  timer.unref?.()
  return () => clearInterval(timer)
}

/** Serves the app. Port 0 picks a free port, which tests use. `hostname` defaults to all interfaces. */
export function listen(
  app: Application,
  options: {
    port: number
    hostname?: string
    log?: boolean
    allowedHosts?: readonly string[]
    cookieSecure?: boolean
    sessionCleanupMs?: number
    /** How often an open MCP stream checks that its app still has access. */
    grantCheckMs?: number
    /** How long an A2A cancel waits for the run to end. */
    cancelWaitMs?: number
  },
) {
  const server = Bun.serve({
    port: options.port,
    hostname: options.hostname,
    // Event streams stay open for as long as a run takes, including while a person decides.
    idleTimeout: 0,
    fetch: create(app, {
      log: options.log,
      allowedHosts: options.allowedHosts,
      cookieSecure: options.cookieSecure,
      grantCheckMs: options.grantCheckMs,
      cancelWaitMs: options.cancelWaitMs,
    }).fetch,
  })
  const stopCleanup = cleanupExpiredSessions(app.identity, options.sessionCleanupMs)
  const stopServer = server.stop.bind(server)
  return Object.assign(server, {
    stop: (closeActiveConnections?: boolean) => {
      stopCleanup()
      return stopServer(closeActiveConnections)
    },
  })
}
