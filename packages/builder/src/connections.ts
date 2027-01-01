export * as Connections from "./connections"

import { AsyncLocalStorage } from "node:async_hooks"
import { Engine } from "@xone/agent/engine"
import { Input } from "@xone/agent/input"
import { Tool } from "@xone/agent/tool"
import { Api } from "@xone/contracts/api"
import type { Audit } from "@xone/contracts/audit"
import type { Auth } from "@xone/contracts/auth"
import type { AgentRecord } from "@xone/contracts/agent-record"
import type { Connection } from "@xone/contracts/connection"
import { Id } from "@xone/contracts/id"
import { Toolbox } from "@xone/contracts/toolbox"
import { Access } from "./access"
import { ConnectionStore } from "./connection-store"
import { Hash } from "./hash"
import { OAuth } from "./oauth"
import { Revision } from "./revision"
import { SecretBox } from "./secret-box"
import { Secrets } from "./secrets"
import { ToolboxStore } from "./toolbox-store"
import type { Builder } from "./builder"
import { conflictFields, message } from "./domains/shared"
import type { Toolboxes } from "./toolboxes"

/** One pending OAuth attempt: only the state digest, metadata and a sealed verifier; the opaque state is never stored. */
interface PendingOAuth {
  stateHash: string
  userID: string | null
  /** Who started the attempt, for audit. */
  actorID: string
  toolboxID: string
  authSchemeID: string
  scope: Connection.Scope
  approvedOnly: boolean
  connectionID: string | null
  fingerprint: Connection.Fingerprint
  redirectURI: string
  clientID: string
  clientConnectionID: string
  sealedVerifier: SecretBox.Sealed
  expiresAt: string
  createdAt: string
}

/** Everything connections need from the Builder. Toolbox lookups are read at call time. */
export interface Input {
  options: Pick<
    Builder.Options,
    "connections" | "connectionStore" | "env" | "oauthPendingTtlMs" | "oauthRefreshSkewMs" | "runs" | "userName"
  >
  secretBox: Awaited<ReturnType<typeof SecretBox.create>> | undefined
  secrets: Secrets.Scoped
  /** Loads a user's stored secret again when it changed, before its value is sent. */
  syncSecret: (ownerID: string | null, name: string) => Promise<void>
  recordConfig: (
    type: Audit.ConfigType,
    actorID: string | null,
    subject: string,
    revision: number | null,
    digest: string,
  ) => Promise<unknown>
  effectiveEnvFallback: (ownerID: string | null, envFallback: boolean) => boolean
  /** The run in progress, so a token refreshed during it is redacted from its records. */
  sessionScoped: AsyncLocalStorage<{ runID: string }>
  runSecrets: Map<string, string[]>
  approvedInternalHosts: () => readonly string[]
  activeHead: (id: string) => ToolboxStore.HeadRecord | undefined
  publishedOf: (head: ToolboxStore.HeadRecord) => ToolboxStore.VersionRecord | undefined
  draftOf: (head: ToolboxStore.HeadRecord) => ToolboxStore.VersionRecord | undefined
  versionsOf: (id: string) => ToolboxStore.VersionRecord[]
  /** The Builder's write queue. */
  serialize: <T>(task: () => Promise<T>) => Promise<T>
  /** Records that a stored connection changed. */
  changed: () => Promise<void>
  workspaceOf?: (toolboxID: string) => string | undefined
  mayManageShared?: (toolboxID: string, actor: Auth.Actor) => boolean
  placed?: (connectionID: string, toolboxID: string) => Promise<void>
  hidden?: (toolboxID: string, actor: Auth.Actor) => boolean
  /** The agent record, read when a call chooses an agent connection. */
  agentOf?: (agentID: string) => AgentRecord.Info | undefined
  /** The agent an account acts for. */
  agentOfPrincipal?: (principalID: string) => AgentRecord.Info | undefined
  /** A personal agent uses its owner's own connection and never a shared or an agent one. */
  personal?: (agentID: string) => boolean
}

type ConnectionListener = () => Promise<void>

const connectionWatchers = new WeakMap<ConnectionStore.Store, Set<ConnectionListener>>()

/** Refreshes a builder's connection cache after writes made directly through the shared injected store. */
function watchConnectionWrites(store: ConnectionStore.Store, listener: ConnectionListener): () => void {
  const existing = connectionWatchers.get(store)
  if (existing) {
    existing.add(listener)
    return () => existing.delete(listener)
  }
  const listeners = new Set<ConnectionListener>([listener])
  connectionWatchers.set(store, listeners)
  const notify = async <T>(result: T): Promise<T> => {
    await Promise.all([...listeners].map((entry) => entry()))
    return result
  }
  const create = store.create
  const update = store.update
  const remove = store.remove
  store.create = async (record) => notify(await create.call(store, record))
  store.update = async (record, expectedRevision) => notify(await update.call(store, record, expectedRevision))
  store.remove = async (id) => notify(await remove.call(store, id))
  return () => listeners.delete(listener)
}

export async function create(deps: Input) {
  const { options, secretBox, effectiveEnvFallback, secrets, sessionScoped, runSecrets, approvedInternalHosts } = deps
  const { activeHead, publishedOf, draftOf, versionsOf, serialize, changed, syncSecret, recordConfig } = deps
  const { workspaceOf, mayManageShared, placed, hidden, agentOf, agentOfPrincipal } = deps
  /** Only shared connections resolve workspace secrets; a personal one uses its owner's own. */
  const vaultOf = (record: Pick<ConnectionStore.Record, "scope" | "toolboxID">) =>
    record.scope === "shared" ? workspaceOf?.(record.toolboxID) : undefined

  const connectionStore = options.connections ?? options.connectionStore ?? ConnectionStore.memory()
  const connectionRecords = new Map<string, ConnectionStore.Record>()
  const connectionRevisions = new Map<string, number>()
  const connectionTokens = new Map<string, string>()
  const oauthPending = new Map<string, PendingOAuth>()
  const refreshInFlight = new Map<string, Promise<string>>()
  const oauthPendingTtlMs = options.oauthPendingTtlMs ?? 10 * 60_000
  const oauthRefreshSkewMs = options.oauthRefreshSkewMs ?? 60_000
  async function refreshConnections() {
    const entries = await connectionStore.entries()
    const records = new Map<string, ConnectionStore.Record>()
    const revisions = new Map<string, number>()
    const tokens = new Map<string, string>()
    for (const entry of entries) {
      const record = entry.value
      records.set(record.id, record)
      revisions.set(record.id, entry.revision)
      if (!record.sealed.accessToken || !secretBox) continue
      try {
        tokens.set(record.id, await ConnectionStore.open(secretBox, record, "accessToken", record.sealed.accessToken))
      } catch {
        // An undecryptable token cannot be resolved or redacted; resolution reports the error when it is used.
      }
    }
    connectionRecords.clear()
    connectionRevisions.clear()
    connectionTokens.clear()
    for (const [id, record] of records) connectionRecords.set(id, record)
    for (const [id, revision] of revisions) connectionRevisions.set(id, revision)
    for (const [id, token] of tokens) connectionTokens.set(id, token)
  }
  const unwatchConnections = watchConnectionWrites(connectionStore, async () => {
    await refreshConnections()
    await changed()
  })
  await refreshConnections()

  function connectionValue(
    record: ConnectionStore.Record,
    ownerID: string | null,
    envFallback: boolean,
  ): string | undefined {
    if (record.scope === "personal" && record.ownerID === null) return undefined
    if (record.fingerprint.type === "oauth2") return connectionTokens.get(record.id)
    if (!record.secret) return undefined
    if (record.scope === "personal" && record.secretOwnerID !== record.ownerID) return undefined
    const fallback = effectiveEnvFallback(ownerID, envFallback) && record.envFallback
    const workspaceID = vaultOf(record)
    if (!secrets.has(record.secretOwnerID, record.secret, fallback, workspaceID)) return undefined
    try {
      return secrets.resolve(record.secretOwnerID, record.secret, fallback, workspaceID)
    } catch {
      return undefined
    }
  }

  function matchesFingerprint(
    record: ConnectionStore.Record,
    toolboxID: string,
    scheme: Toolbox.AuthScheme,
    clientRegistrationID: string | null,
  ) {
    return matchesSchemeFingerprint(record.fingerprint, toolboxID, scheme, clientRegistrationID)
  }

  function matchesSchemeFingerprint(
    fingerprint: Connection.Fingerprint,
    toolboxID: string,
    scheme: Toolbox.AuthScheme,
    clientRegistrationID: string | null,
  ) {
    const expected = {
      flow: scheme.type === "oauth2" ? scheme.flow : null,
      authorizationUrl: scheme.type === "oauth2" ? (scheme.authorizationUrl ?? null) : null,
      tokenUrl: scheme.type === "oauth2" ? scheme.tokenUrl : null,
      scopes: scheme.type === "oauth2" ? scheme.scopes : [],
      clientRegistrationID: scheme.type === "oauth2" ? clientRegistrationID : null,
    }
    const sameList = (left: readonly string[], right: readonly string[]) =>
      left.length === right.length && left.every((value, index) => value === right[index])
    return (
      fingerprint.toolboxID === toolboxID &&
      fingerprint.authSchemeID === scheme.id &&
      fingerprint.type === scheme.type &&
      fingerprint.scheme === scheme.scheme &&
      sameList(fingerprint.hosts, scheme.hosts) &&
      fingerprint.flow === expected.flow &&
      fingerprint.authorizationUrl === expected.authorizationUrl &&
      fingerprint.tokenUrl === expected.tokenUrl &&
      sameList(fingerprint.scopes, expected.scopes) &&
      fingerprint.clientRegistrationID === expected.clientRegistrationID
    )
  }

  function fingerprintFor(
    toolboxID: string,
    scheme: Toolbox.AuthScheme,
    clientRegistrationID: string | null,
  ): Connection.Fingerprint {
    return {
      toolboxID,
      authSchemeID: scheme.id,
      type: scheme.type,
      hosts: [...scheme.hosts],
      scheme: scheme.scheme,
      flow: scheme.type === "oauth2" ? scheme.flow : null,
      authorizationUrl: scheme.type === "oauth2" ? (scheme.authorizationUrl ?? null) : null,
      tokenUrl: scheme.type === "oauth2" ? scheme.tokenUrl : null,
      scopes: scheme.type === "oauth2" ? [...scheme.scopes] : [],
      clientRegistrationID: scheme.type === "oauth2" ? clientRegistrationID : null,
    }
  }

  async function connectionEntry(id: string): Promise<Revision.Entry<ConnectionStore.Record> | undefined> {
    return (await connectionStore.entries()).find((entry) => entry.value.id === id)
  }

  function needsRefresh(record: ConnectionStore.Record) {
    if (!record.sealed.accessToken) return true
    if (record.tokenExpiresAt === null) return false
    const expiresAt = Date.parse(record.tokenExpiresAt)
    return !Number.isFinite(expiresAt) || expiresAt <= Date.now() + oauthRefreshSkewMs
  }

  async function openAccessToken(record: ConnectionStore.Record, scheme: Toolbox.AuthScheme): Promise<string> {
    if (!secretBox)
      throw new Tool.Error(
        `Connection '${record.id}' for auth scheme '${scheme.id}' cannot be decrypted: no secret keyring is configured`,
      )
    if (!record.sealed.accessToken)
      throw new Tool.Error(`Connection '${record.id}' for auth scheme '${scheme.id}' has no access token`)
    try {
      return await ConnectionStore.open(secretBox, record, "accessToken", record.sealed.accessToken)
    } catch (cause) {
      throw new Tool.Error(
        `Connection '${record.id}' for auth scheme '${scheme.id}' could not be decrypted: ${message(cause)}`,
      )
    }
  }

  /** Adds freshly resolved token values to the active run's redaction set before they can reach any output. */
  function rememberRunTokens(values: readonly string[]) {
    const runID = sessionScoped.getStore()?.runID
    if (!runID) return
    const cached = runSecrets.get(runID)
    if (!cached) return
    const next = [...new Set([...cached, ...values])]
      .filter((value) => value.length > 0)
      .toSorted((a, b) => b.length - a.length)
    runSecrets.set(runID, next)
  }

  async function markNeedsAuthorization(id: string) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const entry = await connectionEntry(id)
      if (!entry) break
      if (
        entry.value.status === "needs_authorization" &&
        !entry.value.sealed.accessToken &&
        !entry.value.sealed.refreshToken
      )
        break
      const next: ConnectionStore.Record = {
        ...entry.value,
        status: "needs_authorization",
        sealed: { ...entry.value.sealed, accessToken: null, refreshToken: null },
        tokenExpiresAt: null,
        updatedAt: new Date().toISOString(),
      }
      try {
        await connectionStore.update(next, entry.revision)
        break
      } catch (cause) {
        if (!(cause instanceof Revision.ConflictError)) throw cause
      }
    }
    await refreshConnections()
  }

  async function refreshOAuthToken(record: ConnectionStore.Record, scheme: Toolbox.AuthScheme): Promise<string> {
    const running = refreshInFlight.get(record.id)
    if (running) return running
    const work = performTokenRefresh(record, scheme)
    refreshInFlight.set(record.id, work)
    try {
      return await work
    } finally {
      if (refreshInFlight.get(record.id) === work) refreshInFlight.delete(record.id)
    }
  }

  async function performTokenRefresh(record: ConnectionStore.Record, scheme: Toolbox.AuthScheme): Promise<string> {
    if (!secretBox)
      throw new Tool.Error(
        `Connection '${record.id}' for auth scheme '${scheme.id}' cannot be refreshed: no secret keyring is configured`,
      )
    const entries = await connectionStore.entries()
    const entry = entries.find((candidate) => candidate.value.id === record.id)
    if (!entry) throw new Tool.Error(`Connection '${record.id}' for auth scheme '${scheme.id}' no longer exists`)
    const fresh = entry.value
    if (fresh.disabled) throw new Tool.Error(`Connection '${record.id}' for auth scheme '${scheme.id}' is disabled`)
    if (fresh.status !== "authorized")
      throw new Tool.Error(`Connection '${record.id}' for auth scheme '${scheme.id}' needs authorization`)
    if (!needsRefresh(fresh)) return openAccessToken(fresh, scheme)
    const personal = fresh.scope === "personal"
    const registration =
      scheme.type === "oauth2" && personal
        ? entries.find(
            (candidate) =>
              candidate.value.toolboxID === fresh.toolboxID &&
              candidate.value.authSchemeID === scheme.id &&
              candidate.value.scope === "shared",
          )?.value
        : fresh
    const clientID = scheme.type === "oauth2" && personal ? (registration?.clientID ?? null) : (fresh.clientID ?? null)
    if (!registration || !clientID)
      throw new Tool.Error(
        `Connection '${record.id}' for auth scheme '${scheme.id}' has no OAuth client registration to refresh with`,
      )
    if (registration.disabled)
      throw new Tool.Error(`The OAuth client registration for auth scheme '${scheme.id}' is disabled`)
    if (fresh.fingerprint.clientRegistrationID !== clientID)
      throw new Tool.Error(`Connection '${record.id}' no longer matches auth scheme '${scheme.id}'; authorize it again`)
    if (!registration.sealed.clientSecret)
      throw new Tool.Error(`The OAuth client registration for auth scheme '${scheme.id}' has no client secret`)
    let clientSecret: string
    try {
      clientSecret = await ConnectionStore.open(
        secretBox,
        registration,
        "clientSecret",
        registration.sealed.clientSecret,
      )
    } catch (cause) {
      throw new Tool.Error(
        `The OAuth client registration for auth scheme '${scheme.id}' could not be decrypted: ${message(cause)}`,
      )
    }
    const params: Record<string, string> =
      scheme.type === "oauth2" && scheme.flow === "authorizationCode"
        ? await (async () => {
            if (!fresh.sealed.refreshToken) {
              await markNeedsAuthorization(record.id)
              throw new Tool.Error(
                `Connection '${record.id}' for auth scheme '${scheme.id}' needs authorization: no refresh token is stored`,
              )
            }
            let refreshToken: string
            try {
              refreshToken = await ConnectionStore.open(secretBox, fresh, "refreshToken", fresh.sealed.refreshToken)
            } catch (cause) {
              throw new Tool.Error(
                `Connection '${record.id}' for auth scheme '${scheme.id}' could not be decrypted: ${message(cause)}`,
              )
            }
            return {
              grant_type: "refresh_token",
              refresh_token: refreshToken,
              client_id: clientID,
              client_secret: clientSecret,
            }
          })()
        : {
            grant_type: "client_credentials",
            client_id: clientID,
            client_secret: clientSecret,
            ...(scheme.type === "oauth2" && scheme.scopes.length ? { scope: scheme.scopes.join(" ") } : {}),
          }
    let token: OAuth.TokenResponse
    try {
      token = await OAuth.requestToken({
        tokenUrl: scheme.type === "oauth2" ? scheme.tokenUrl : "",
        params,
        approvedInternalHosts: approvedInternalHosts(),
      })
    } catch (cause) {
      if (cause instanceof OAuth.TokenError && cause.rejected) {
        // A second process may have rotated the refresh token first: use its newer access token if still valid.
        const latest = await connectionEntry(record.id)
        if (
          latest &&
          JSON.stringify(latest.value.sealed.accessToken) !== JSON.stringify(fresh.sealed.accessToken) &&
          latest.value.status === "authorized" &&
          latest.value.sealed.accessToken &&
          !needsRefresh(latest.value)
        ) {
          await refreshConnections()
          return openAccessToken(latest.value, scheme)
        }
        await markNeedsAuthorization(record.id)
        throw new Tool.Error(
          `Connection '${record.id}' for auth scheme '${scheme.id}' needs authorization: token refresh was rejected`,
        )
      }
      const detail = cause instanceof Error ? cause.message : "token endpoint request failed"
      throw new Tool.Error(`Connection '${record.id}' for auth scheme '${scheme.id}' token refresh failed: ${detail}`)
    }
    const sealedAccess = await ConnectionStore.seal(secretBox, fresh, "accessToken", token.accessToken)
    const sealedRefresh =
      token.refreshToken === undefined
        ? fresh.sealed.refreshToken
        : await ConnectionStore.seal(secretBox, fresh, "refreshToken", token.refreshToken)
    /** The refreshed record on top of `base`, which holds the tokens the refresh started from. */
    const refreshed = (base: ConnectionStore.Record): ConnectionStore.Record => ({
      ...base,
      status: "authorized",
      sealed: {
        clientSecret: base.sealed.clientSecret,
        accessToken: sealedAccess,
        refreshToken: token.refreshToken === undefined ? base.sealed.refreshToken : sealedRefresh,
      },
      scopes: token.scopes ?? base.scopes,
      tokenExpiresAt:
        token.expiresInSeconds === undefined
          ? null
          : new Date(Date.now() + token.expiresInSeconds * 1000).toISOString(),
      updatedAt: new Date().toISOString(),
    })
    // A re-wrap or another edit may save the record meanwhile. While it still holds the same tokens, the new ones go on
    // top of it: the provider may already have retired the old refresh token.
    let target = entry
    for (let attempt = 0; ; attempt++) {
      try {
        await connectionStore.update(refreshed(target.value), target.revision)
        break
      } catch (cause) {
        if (!(cause instanceof Revision.ConflictError)) throw cause
        const latest = await connectionEntry(record.id)
        if (latest && attempt < 3 && (await sameTokens(latest.value, fresh))) {
          target = latest
          continue
        }
        if (
          latest &&
          latest.value.status === "authorized" &&
          latest.value.sealed.accessToken &&
          !needsRefresh(latest.value)
        ) {
          await refreshConnections()
          return openAccessToken(latest.value, scheme)
        }
        throw new Tool.Error(
          `Connection '${record.id}' for auth scheme '${scheme.id}' changed while refreshing its token; try again`,
        )
      }
    }
    await refreshConnections()
    rememberRunTokens([token.accessToken, ...(token.refreshToken === undefined ? [] : [token.refreshToken])])
    return token.accessToken
  }

  /** Whether two versions of a connection are still authorized with the same tokens, however they are sealed. */
  async function sameTokens(latest: ConnectionStore.Record, used: ConnectionStore.Record): Promise<boolean> {
    if (!secretBox || latest.disabled || latest.status !== "authorized" || latest.clientID !== used.clientID)
      return false
    const field = used.sealed.refreshToken ? "refreshToken" : "accessToken"
    const [before, after] = [used.sealed[field], latest.sealed[field]]
    if (!before || !after) return false
    return Promise.all([
      ConnectionStore.open(secretBox, used, field, before),
      ConnectionStore.open(secretBox, latest, field, after),
    ]).then(
      ([first, second]) => first === second,
      () => false,
    )
  }

  async function resolveOAuthValue(record: ConnectionStore.Record, scheme: Toolbox.AuthScheme): Promise<string> {
    if (!secretBox)
      throw new Tool.Error(
        `Connection '${record.id}' for auth scheme '${scheme.id}' cannot be decrypted: no secret keyring is configured`,
      )
    if (needsRefresh(record)) return refreshOAuthToken(record, scheme)
    return openAccessToken(record, scheme)
  }

  async function resolveConnectionValue(
    record: ConnectionStore.Record,
    scheme: Toolbox.AuthScheme,
    context: Toolboxes.CompileContext,
  ): Promise<string> {
    if (record.scope === "personal") {
      if (record.ownerID === null || (context.userID != null && context.userID !== record.ownerID))
        throw new Tool.Error(`Connection '${record.id}' for auth scheme '${scheme.id}' does not belong to its user`)
    }
    if (record.scope === "agent") {
      const principal = await principalOfCurrentRun(context)
      if (record.ownerID === null || principal !== record.ownerID)
        throw new Tool.Error(`Connection '${record.id}' for auth scheme '${scheme.id}' does not belong to this agent`)
    }
    if (scheme.type === "oauth2") return resolveOAuthValue(record, scheme)
    if (!record.secret)
      throw new Tool.Error(`Connection '${record.id}' for auth scheme '${scheme.id}' has no secret reference`)
    if (record.scope === "personal" && record.secretOwnerID !== record.ownerID)
      throw new Tool.Error(`Connection '${record.id}' for auth scheme '${scheme.id}' does not belong to its user`)
    const fallback = effectiveEnvFallback(context.ownerID ?? null, context.envFallback ?? true) && record.envFallback
    await syncSecret(record.secretOwnerID, record.secret)
    try {
      return secrets.resolve(record.secretOwnerID, record.secret, fallback, vaultOf(record))
    } catch (cause) {
      throw new Tool.Error(message(cause))
    }
  }

  type ConnectionState = "missing" | "disabled" | "unauthorized" | "outdated"
  /** The connection a call would use, or why it has none. Reads stored records only: nothing is decrypted or sent. */
  type PickedConnection = { record: ConnectionStore.Record } | { state: ConnectionState; error: string }

  function usableConnection(
    record: ConnectionStore.Record | undefined,
    scheme: Toolbox.AuthScheme,
    toolboxID: string,
    shared: boolean,
  ): PickedConnection {
    if (!record)
      return {
        state: "missing",
        error: shared
          ? `No shared connection is configured for auth scheme '${scheme.id}'`
          : `No connection is configured for auth scheme '${scheme.id}'`,
      }
    if (record.disabled)
      return { state: "disabled", error: `Connection '${record.id}' for auth scheme '${scheme.id}' is disabled` }
    const clientRegistrationID = scheme.type === "oauth2" ? (record.clientID ?? null) : null
    if (!matchesFingerprint(record, toolboxID, scheme, clientRegistrationID))
      return {
        state: "outdated",
        error: `Connection '${record.id}' no longer matches auth scheme '${scheme.id}'; authorize it again`,
      }
    if (record.status !== "authorized")
      return {
        state: "unauthorized",
        error: `Connection '${record.id}' for auth scheme '${scheme.id}' needs authorization`,
      }
    return { record }
  }

  async function pickSharedConnection(scheme: Toolbox.AuthScheme, toolboxID: string): Promise<PickedConnection> {
    const shared = await connectionStore.find({ toolboxID, authSchemeID: scheme.id, scope: "shared" })
    return usableConnection(shared, scheme, toolboxID, true)
  }

  async function currentRun(context?: Toolboxes.CompileContext) {
    const runID = context?.runID ?? sessionScoped.getStore()?.runID
    return runID ? await options.runs.get(runID) : undefined
  }

  async function principalOfCurrentRun(context?: Toolboxes.CompileContext) {
    const run = await currentRun(context)
    return run?.principalID ?? null
  }

  async function pickAgentConnection(
    scheme: Toolbox.AuthScheme,
    toolboxID: string,
    context: Toolboxes.CompileContext,
  ): Promise<PickedConnection> {
    const run = await currentRun(context)
    const agentID = run?.agentID ?? context.agentID
    const record = agentID ? agentOf?.(agentID) : undefined
    if (!record || record.actsAs !== "agent" || !record.principalID)
      return { state: "missing", error: `Auth scheme '${scheme.id}' needs this agent's own connection` }
    if (stopsConnections(record))
      return { state: "disabled", error: `Connection for auth scheme '${scheme.id}' is stopped with its agent` }
    const owned = await connectionStore.find({
      toolboxID,
      authSchemeID: scheme.id,
      scope: "agent",
      ownerID: record.principalID,
    })
    return usableConnection(owned, scheme, toolboxID, false)
  }

  async function pickConnection(
    scheme: Toolbox.AuthScheme,
    context: Toolboxes.CompileContext,
  ): Promise<PickedConnection> {
    const toolboxID = context.toolboxID
    if (!toolboxID) throw new Tool.Error(`Auth scheme '${scheme.id}' is not bound to a toolbox`)
    const run = await currentRun(context)
    const agentID = run?.agentID ?? context.agentID
    const own = agentID !== undefined && !!deps.personal?.(agentID)
    const mode = own ? "per-user" : (context.authModes?.[scheme.id] ?? "shared")
    if (mode === "agent") return pickAgentConnection(scheme, toolboxID, context)
    const acting = run ? agentOf?.(run.agentID) : undefined
    // Background work of an agent that acts as itself never borrows the creator's personal connection.
    // A delegated run of such work is still that work, whatever the target agent acts as.
    if ((acting?.actsAs === "agent" || run?.principalID) && Engine.startedUnattended(run?.origin) && mode !== "shared")
      return pickAgentConnection(scheme, toolboxID, context)
    const perUser = mode !== "shared"
    const allowShared = typeof mode === "object" && mode.allowShared
    if (!perUser) return pickSharedConnection(scheme, toolboxID)
    if (scheme.type === "oauth2" && scheme.flow === "clientCredentials")
      return {
        state: "missing",
        error: `Auth scheme '${scheme.id}' uses client credentials and cannot resolve a per-user connection`,
      }
    let userID = context.userID
    if (userID === undefined) {
      const runID = sessionScoped.getStore()?.runID
      const run = runID ? await options.runs.get(runID) : undefined
      userID = run?.userID ?? null
    }
    if (userID !== null) {
      const personal = await connectionStore.find({
        toolboxID,
        authSchemeID: scheme.id,
        scope: "personal",
        ownerID: userID,
      })
      if (personal) {
        if (personal.disabled)
          return { state: "disabled", error: `Connection '${personal.id}' for auth scheme '${scheme.id}' is disabled` }
        let registrationClientID: string | null = null
        if (scheme.type === "oauth2") {
          const registration = await connectionStore.find({
            toolboxID,
            authSchemeID: scheme.id,
            scope: "shared",
          })
          if (!registration?.clientID)
            return {
              state: "missing",
              error: `No OAuth client registration is configured for auth scheme '${scheme.id}'`,
            }
          if (registration.disabled)
            return {
              state: "disabled",
              error: `The OAuth client registration for auth scheme '${scheme.id}' is disabled`,
            }
          registrationClientID = registration.clientID
        }
        if (!matchesFingerprint(personal, toolboxID, scheme, registrationClientID))
          return {
            state: "outdated",
            error: `Connection '${personal.id}' no longer matches auth scheme '${scheme.id}'; authorize it again`,
          }
        if (personal.status === "authorized") return { record: personal }
        return {
          state: "unauthorized",
          error: `Connection '${personal.id}' for auth scheme '${scheme.id}' needs authorization`,
        }
      }
    }
    if (userID === null) {
      if (allowShared) return pickSharedConnection(scheme, toolboxID)
      return {
        state: "missing",
        error: `Auth scheme '${scheme.id}' requires a per-user connection, but the run has no signed-in user`,
      }
    }
    return {
      state: "missing",
      error: allowShared
        ? `Auth scheme '${scheme.id}' requires the signed-in user's personal connection; shared fallback is only for runs without a signed-in user`
        : `No connection is configured for auth scheme '${scheme.id}' and user '${userID}'`,
    }
  }

  async function resolveAuthValue(scheme: Toolbox.AuthScheme, context: Toolboxes.CompileContext): Promise<string> {
    const picked = await pickConnection(scheme, context)
    if ("error" in picked) throw new Tool.Error(picked.error)
    // A personal connection resolves for its user even when the call itself named none.
    return resolveConnectionValue(
      picked.record,
      scheme,
      picked.record.scope === "personal" ? { ...context, userID: picked.record.ownerID } : context,
    )
  }

  /** Whether the picked connection holds what a call would need, judged without reading any credential. */
  function connectionState(
    record: ConnectionStore.Record,
    scheme: Toolbox.AuthScheme,
    context: Toolboxes.CompileContext,
  ): ConnectionState | "connected" {
    if (scheme.type === "oauth2") {
      if (!secretBox) return "unauthorized"
      // Client credentials fetch a token when a call needs one; a consented token can only be refreshed.
      if (scheme.flow === "authorizationCode" && needsRefresh(record) && !record.sealed.refreshToken)
        return "unauthorized"
      return "connected"
    }
    if (!record.secret) return "missing"
    if (record.scope === "personal" && record.secretOwnerID !== record.ownerID) return "unauthorized"
    const fallback = effectiveEnvFallback(context.ownerID ?? null, context.envFallback ?? true) && record.envFallback
    return secrets.has(record.secretOwnerID, record.secret, fallback, vaultOf(record)) ? "connected" : "missing"
  }

  /** The `connect` mark of a target the run's user can fix by saving their own connection. */
  async function connectable(
    scheme: Toolbox.AuthScheme,
    context: Toolboxes.CompileContext,
    state: ConnectionState | "connected",
    toolbox: string,
  ): Promise<Pick<Tool.Target, "connect">> {
    const mode = context.authModes?.[scheme.id] ?? "shared"
    // An agent connection is approved by an admin. The person in the run cannot supply it.
    if (mode === "shared" || mode === "agent" || context.userID == null) return {}
    if (state === "connected" || state === "disabled") return {}
    // Saving a key again does not move a key connection to a changed scheme; signing in again does for OAuth.
    if (scheme.type !== "oauth2") return state === "outdated" ? {} : { connect: { toolbox } }
    if (scheme.flow !== "authorizationCode") return {}
    const registration = await connectionStore.find({
      toolboxID: context.toolboxID!,
      authSchemeID: scheme.id,
      scope: "shared",
    })
    return registration?.clientID && !registration.disabled ? { connect: { toolbox } } : {}
  }

  function stopsConnections(agent: AgentRecord.Info | undefined) {
    return agent?.state === "suspended" || agent?.state === "offboarding" || agent?.state === "offboarded"
  }

  function connectionMetadata(record: ConnectionStore.Record): Connection.Metadata {
    return {
      id: record.id,
      toolboxID: record.toolboxID,
      authSchemeID: record.authSchemeID,
      scope: record.scope,
      status: record.status,
      ownerID: record.ownerID,
      ...(record.scope === "shared" && workspaceOf?.(record.toolboxID)
        ? { workspaceID: workspaceOf(record.toolboxID) as Connection.Metadata["workspaceID"] }
        : {}),
      ownerName: record.ownerID === null ? null : (options.userName?.(record.ownerID) ?? null),
      scopes: record.scopes,
      tokenExpiresAt: record.tokenExpiresAt,
      fingerprint: record.fingerprint,
      // A stopped agent's connections are off without being written so, and lifting it undoes nothing an admin did.
      disabled:
        record.disabled ||
        (record.scope === "agent" && !!record.ownerID && stopsConnections(agentOfPrincipal?.(record.ownerID))),
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    }
  }

  function schemeOf(
    toolboxID: string,
    authSchemeID: string,
    source: "draft" | "published" = "draft",
  ): { scheme: Toolbox.AuthScheme } | { error: string } {
    const head = activeHead(toolboxID)
    if (!head) return { error: `Unknown toolbox '${toolboxID}'` }
    const spec =
      source === "published" ? publishedOf(head)?.spec : (draftOf(head)?.spec ?? versionsOf(toolboxID).at(-1)?.spec)
    if (!spec)
      return {
        error:
          source === "published"
            ? `Toolbox '${head.name}' has no published version`
            : `Toolbox '${head.name}' has no auth scheme '${authSchemeID}'`,
      }
    const scheme = spec.auth?.find((entry) => entry.id === authSchemeID)
    if (!scheme) return { error: `Toolbox '${head.name}' has no auth scheme '${authSchemeID}'` }
    return { scheme }
  }

  function visibleSchemeOf(
    actor: Auth.Actor,
    toolboxID: string,
    authSchemeID: string,
    source: "draft" | "published" = "draft",
  ): { scheme: Toolbox.AuthScheme } | { error: string } {
    if (hidden?.(toolboxID, actor)) return { error: `Unknown toolbox '${toolboxID}'` }
    return schemeOf(toolboxID, authSchemeID, source)
  }

  function expiresAtFrom(seconds: number | undefined): string | null {
    return seconds === undefined ? null : new Date(Date.now() + seconds * 1000).toISOString()
  }

  async function requestClientCredentials(
    scheme: Toolbox.OAuth2Scheme,
    clientID: string,
    clientSecret: string,
  ): Promise<OAuth.TokenResponse> {
    return OAuth.requestToken({
      tokenUrl: scheme.tokenUrl,
      params: {
        grant_type: "client_credentials",
        client_id: clientID,
        client_secret: clientSecret,
        ...(scheme.scopes.length ? { scope: scheme.scopes.join(" ") } : {}),
      },
      approvedInternalHosts: approvedInternalHosts(),
    })
  }

  async function listConnections(actor: Auth.Actor): Promise<Connection.Metadata[]> {
    await refreshConnections()
    return [...connectionRecords.values()]
      .filter((record) => {
        if (hidden?.(record.toolboxID, actor)) return false
        if (record.scope === "personal") return record.ownerID === actor.id || Access.isAdmin(actor)
        if (record.scope === "agent")
          return mayManageShared ? mayManageShared(record.toolboxID, actor) : Access.isAdmin(actor)
        return mayManageShared ? mayManageShared(record.toolboxID, actor) : Access.isAdmin(actor)
      })
      .map(connectionMetadata)
      .toSorted((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id))
  }

  async function getConnection(id: string, actor: Auth.Actor): Promise<Connection.Metadata | undefined> {
    const record = await connectionStore.get(id)
    if (!record || hidden?.(record.toolboxID, actor)) return undefined
    if (record.scope === "shared" || record.scope === "agent") {
      if (!(mayManageShared ? mayManageShared(record.toolboxID, actor) : Access.isAdmin(actor))) return undefined
    } else if (!Access.canManage(record.ownerID, actor)) return undefined
    return connectionMetadata(record)
  }

  async function createConnection(input: Connection.CreateInput, actor: Auth.Actor): Promise<Builder.SavedConnection> {
    await refreshConnections()
    if (!secretBox)
      return { errors: [{ path: ["scope"], message: "No secret keyring is configured for connection writes" }] }
    const found = visibleSchemeOf(actor, input.toolboxID, input.authSchemeID)
    if ("error" in found) return { errors: [{ path: ["toolboxID"], message: found.error }] }
    const scheme = found.scheme
    if (input.scope === "shared" || input.scope === "agent") {
      if (mayManageShared) {
        if (!mayManageShared(input.toolboxID, actor)) throw new Access.ForbiddenError("Workspace admin role required")
      } else Access.requireAdmin(actor)
    }
    if (input.scope === "agent" && scheme.type === "oauth2")
      return { errors: [{ path: ["scope"], message: "An agent connection uses a stored secret" }] }
    const agentPrincipal = input.scope === "agent" ? (input.agentID ? agentOf?.(input.agentID) : undefined) : undefined
    if (
      input.scope === "agent" &&
      (!agentPrincipal || agentPrincipal.actsAs !== "agent" || !agentPrincipal.principalID)
    )
      return { errors: [{ path: ["agentID"], message: "Switch the agent to its own access before connecting it" }] }
    const ownerID = input.scope === "personal" ? actor.id : input.scope === "agent" ? agentPrincipal!.principalID : null
    const existing = await connectionStore.find({
      toolboxID: input.toolboxID,
      authSchemeID: input.authSchemeID,
      scope: input.scope,
      ownerID,
    })
    if (existing)
      return {
        errors: [{ path: ["authSchemeID"], message: `A ${input.scope} connection for this scheme already exists` }],
      }
    const id = Id.create("connection")
    const now = new Date().toISOString()
    const base = { id, ownerID }
    let status: Connection.Status = "authorized"
    let clientID: string | null = null
    let fingerprintClientID: string | null = null
    let clientSecretSealed: SecretBox.Sealed | null = null
    let accessSealed: SecretBox.Sealed | null = null
    let refreshSealed: SecretBox.Sealed | null = null
    let scopes: string[] = []
    let tokenExpiresAt: string | null = null
    let secretName: string | null = null
    let secretOwnerID: string | null = ownerID
    if (scheme.type === "oauth2") {
      if (input.secret !== undefined)
        return { errors: [{ path: ["secret"], message: "OAuth connections do not use a stored secret name" }] }
      if (input.scope === "personal") {
        if (input.clientID !== undefined || input.clientSecret !== undefined)
          return {
            errors: [
              { path: ["clientID"], message: "Only shared OAuth connections manage the org client registration" },
            ],
          }
        if (scheme.flow === "clientCredentials")
          return { errors: [{ path: ["scope"], message: "Client-credentials connections must be shared" }] }
        const registration = await connectionStore.find({
          toolboxID: input.toolboxID,
          authSchemeID: input.authSchemeID,
          scope: "shared",
        })
        if (!registration?.clientID)
          return {
            errors: [
              {
                path: ["authSchemeID"],
                message: "An admin must configure the shared OAuth client registration first",
              },
            ],
          }
        if (registration.disabled)
          return {
            errors: [{ path: ["authSchemeID"], message: "The shared OAuth client registration is disabled" }],
          }
        if (!registration.sealed.clientSecret)
          return {
            errors: [{ path: ["authSchemeID"], message: "The shared OAuth client registration has no client secret" }],
          }
        try {
          await ConnectionStore.open(secretBox, registration, "clientSecret", registration.sealed.clientSecret)
        } catch (cause) {
          return {
            errors: [
              {
                path: ["authSchemeID"],
                message: `The shared OAuth client registration could not be decrypted: ${message(cause)}`,
              },
            ],
          }
        }
        fingerprintClientID = registration.clientID
        status = "needs_authorization"
      } else {
        if (!input.clientID)
          return { errors: [{ path: ["clientID"], message: "Shared OAuth connections need a client ID" }] }
        if (!input.clientSecret)
          return { errors: [{ path: ["clientSecret"], message: "Shared OAuth connections need a client secret" }] }
        clientID = input.clientID
        fingerprintClientID = input.clientID
        clientSecretSealed = await ConnectionStore.seal(secretBox, base, "clientSecret", input.clientSecret)
        if (scheme.flow === "clientCredentials") {
          try {
            const token = await requestClientCredentials(scheme, clientID, input.clientSecret)
            accessSealed = await ConnectionStore.seal(secretBox, base, "accessToken", token.accessToken)
            refreshSealed =
              token.refreshToken === undefined
                ? null
                : await ConnectionStore.seal(secretBox, base, "refreshToken", token.refreshToken)
            scopes = token.scopes ?? scheme.scopes
            tokenExpiresAt = expiresAtFrom(token.expiresInSeconds)
            status = "authorized"
          } catch (cause) {
            const detail = cause instanceof Error ? cause.message : "token request failed"
            return { errors: [{ path: ["clientSecret"], message: `Token request failed: ${detail}` }] }
          }
        } else {
          status = "needs_authorization"
        }
      }
      secretOwnerID = ownerID
    } else {
      if (input.clientID !== undefined || input.clientSecret !== undefined)
        return {
          errors: [{ path: ["clientID"], message: "Client registration applies only to OAuth connections" }],
        }
      if (!input.secret)
        return { errors: [{ path: ["secret"], message: "Choose a stored secret for this connection" }] }
      secretName = input.secret
      secretOwnerID = input.scope === "personal" ? ownerID : actor.id
      if (secretOwnerID === null || !secrets.has(secretOwnerID, input.secret, false, vaultOf(input)))
        return { errors: [{ path: ["secret"], message: `Secret '${input.secret}' is not set` }] }
    }
    const record: ConnectionStore.Record = {
      id,
      toolboxID: input.toolboxID,
      authSchemeID: input.authSchemeID,
      scope: input.scope,
      status,
      ownerID,
      secretOwnerID,
      envFallback: false,
      secret: secretName,
      clientID,
      sealed: { clientSecret: clientSecretSealed, accessToken: accessSealed, refreshToken: refreshSealed },
      scopes,
      tokenExpiresAt,
      fingerprint: fingerprintFor(input.toolboxID, scheme, fingerprintClientID),
      disabled: false,
      createdAt: now,
      updatedAt: now,
    }
    try {
      await connectionStore.create(record)
    } catch (cause) {
      // Another server stored one between the check above and this write.
      if (!(cause instanceof Revision.ConflictError)) throw cause
      return {
        errors: [{ path: ["authSchemeID"], message: `A ${input.scope} connection for this scheme already exists` }],
      }
    }
    await placed?.(record.id, record.toolboxID)
    await refreshConnections()
    await recordConnection("config.connection.created", record, actor.id)
    return { connection: connectionMetadata(record) }
  }

  async function updateConnection(
    id: string,
    input: Connection.UpdateInput,
    actor: Auth.Actor,
  ): Promise<Builder.SavedConnection | undefined> {
    await refreshConnections()
    if (!secretBox)
      return { errors: [{ path: ["disabled"], message: "No secret keyring is configured for connection writes" }] }
    const entry = await connectionEntry(id)
    if (!entry) return undefined
    const record = entry.value
    if (hidden?.(record.toolboxID, actor)) return undefined
    if (record.scope === "shared" || record.scope === "agent") {
      if (!(mayManageShared ? mayManageShared(record.toolboxID, actor) : Access.isAdmin(actor))) return undefined
    } else if (!Access.canManage(record.ownerID, actor)) return undefined
    if (record.disabled && input.disabled === false && !Access.isAdmin(actor))
      throw new Access.ForbiddenError("Only an admin may re-enable a disabled connection")
    const found = schemeOf(record.toolboxID, record.authSchemeID)
    if ("error" in found) return { errors: [{ path: ["authSchemeID"], message: found.error }] }
    const scheme = found.scheme
    let next: ConnectionStore.Record = { ...record, updatedAt: new Date().toISOString() }
    if (input.disabled !== undefined) next.disabled = input.disabled
    if (scheme.type === "oauth2") {
      if (input.secret !== undefined)
        return { errors: [{ path: ["secret"], message: "OAuth connections do not use a stored secret name" }] }
      if (record.scope === "personal") {
        if (input.clientID !== undefined || input.clientSecret !== undefined)
          return {
            errors: [
              { path: ["clientID"], message: "Only shared OAuth connections manage the org client registration" },
            ],
          }
      } else {
        const clientID = input.clientID ?? record.clientID
        if (!clientID) return { errors: [{ path: ["clientID"], message: "Shared OAuth connections need a client ID" }] }
        const clientIDChanged = input.clientID !== undefined && input.clientID !== record.clientID
        const sealedClientSecret =
          input.clientSecret === undefined
            ? record.sealed.clientSecret
            : await ConnectionStore.seal(
                secretBox,
                { id: record.id, ownerID: null },
                "clientSecret",
                input.clientSecret,
              )
        const clientSecretPlain = input.clientSecret
        // The stored secret belongs to the previous client and token endpoint; the draft may name another one now.
        if (clientIDChanged && clientSecretPlain === undefined)
          return {
            errors: [{ path: ["clientSecret"], message: "Enter the client secret again when the client ID changes" }],
          }
        next.clientID = clientID
        next.sealed = { ...next.sealed, clientSecret: sealedClientSecret }
        if (clientIDChanged) {
          next.fingerprint = fingerprintFor(record.toolboxID, scheme, clientID)
          if (scheme.flow === "authorizationCode") {
            next.status = "needs_authorization"
            next.sealed = { ...next.sealed, accessToken: null, refreshToken: null }
            next.tokenExpiresAt = null
          }
        }
        if (scheme.flow === "clientCredentials" && (clientIDChanged || input.clientSecret !== undefined)) {
          if (!clientSecretPlain)
            return { errors: [{ path: ["clientSecret"], message: "Shared OAuth connections need a client secret" }] }
          try {
            const token = await requestClientCredentials(scheme, clientID, clientSecretPlain)
            next.sealed = {
              ...next.sealed,
              accessToken: await ConnectionStore.seal(secretBox, next, "accessToken", token.accessToken),
              refreshToken:
                token.refreshToken === undefined
                  ? null
                  : await ConnectionStore.seal(secretBox, next, "refreshToken", token.refreshToken),
            }
            next.status = "authorized"
            next.scopes = token.scopes ?? scheme.scopes
            next.tokenExpiresAt = expiresAtFrom(token.expiresInSeconds)
          } catch (cause) {
            const detail = cause instanceof Error ? cause.message : "token request failed"
            return { errors: [{ path: ["clientSecret"], message: `Token request failed: ${detail}` }] }
          }
        }
      }
    } else {
      if (input.clientID !== undefined || input.clientSecret !== undefined)
        return {
          errors: [{ path: ["clientID"], message: "Client registration applies only to OAuth connections" }],
        }
      if (input.secret !== undefined) {
        const secretOwnerID = record.scope === "personal" ? record.ownerID : actor.id
        if (secretOwnerID === null || !secrets.has(secretOwnerID, input.secret, false, vaultOf(record)))
          return { errors: [{ path: ["secret"], message: `Secret '${input.secret}' is not set` }] }
        next.secret = input.secret
        next.secretOwnerID = secretOwnerID
      }
    }
    try {
      await connectionStore.update(next, entry.revision)
    } catch (cause) {
      if (!(cause instanceof Revision.ConflictError)) throw cause
      const current = cause.current as Revision.Entry<ConnectionStore.Record> | undefined
      return {
        conflict: {
          fields: conflictFields("The connection changed in storage; reload and retry."),
          current: current ? connectionMetadata(current.value) : undefined,
        },
      }
    }
    await refreshConnections()
    await recordConnection("config.connection.updated", next, actor.id)
    return { connection: connectionMetadata(next) }
  }

  /** Which connection changed and how it is set up, never a token, client secret or digest of one. */
  function recordConnection(
    type: Extract<Audit.ConfigType, `config.connection.${string}`>,
    record: ConnectionStore.Record,
    actorID: string | null,
  ) {
    const { id, toolboxID, authSchemeID, scope, ownerID, clientID, secret, disabled } = record
    const state = { id, toolboxID, authSchemeID, scope, ownerID, clientID, secret, disabled }
    return recordConfig(type, actorID, id, null, Hash.sha256(state))
  }

  async function deleteConnection(record: ConnectionStore.Record, actorID: string | null) {
    const removed = await connectionStore.remove(record.id)
    if (removed) await recordConnection("config.connection.removed", record, actorID)
    return removed
  }

  async function removeConnection(id: string, actor: Auth.Actor): Promise<boolean> {
    const record = await connectionStore.get(id)
    if (!record || hidden?.(record.toolboxID, actor)) return false
    if (record.scope === "shared" || record.scope === "agent") {
      if (!(mayManageShared ? mayManageShared(record.toolboxID, actor) : Access.isAdmin(actor))) return false
    } else if (!Access.canManage(record.ownerID, actor)) return false
    const removed = await deleteConnection(record, actor.id)
    if (removed) await refreshConnections()
    return removed
  }

  async function startOAuth(input: Connection.OAuthStartInput, actor: Auth.Actor): Promise<Builder.OAuthStartResult> {
    await refreshConnections()
    if (!secretBox)
      return { errors: [{ path: ["authSchemeID"], message: "No secret keyring is configured for OAuth attempts" }] }
    const approvedOnly = !Access.isAdmin(actor) && input.scope === "personal"
    const found = visibleSchemeOf(actor, input.toolboxID, input.authSchemeID, approvedOnly ? "published" : "draft")
    if ("error" in found) return { errors: [{ path: ["toolboxID"], message: found.error }] }
    const scheme = found.scheme
    if (scheme.type !== "oauth2" || scheme.flow !== "authorizationCode")
      return {
        errors: [{ path: ["authSchemeID"], message: "OAuth start needs an authorization-code auth scheme" }],
      }
    if (input.scope === "agent")
      return { errors: [{ path: ["scope"], message: "An agent connection uses a stored secret" }] }
    if (input.scope === "shared") {
      if (mayManageShared) {
        if (!mayManageShared(input.toolboxID, actor)) throw new Access.ForbiddenError("Workspace admin role required")
      } else Access.requireAdmin(actor)
    }
    const configuredOrigin = options.env?.XONE_PUBLIC_ORIGIN?.trim()
    if (!configuredOrigin)
      return {
        errors: [
          {
            path: ["toolboxID"],
            message: "Set XONE_PUBLIC_ORIGIN to the configured server origin to build the OAuth redirect URI",
          },
        ],
      }
    let origin: URL
    try {
      origin = new URL(configuredOrigin)
    } catch {
      return { errors: [{ path: ["toolboxID"], message: "XONE_PUBLIC_ORIGIN is not a valid URL" }] }
    }
    if (
      (origin.protocol !== "http:" && origin.protocol !== "https:") ||
      !origin.host ||
      origin.username !== "" ||
      origin.password !== "" ||
      origin.search !== "" ||
      origin.hash !== ""
    )
      return {
        errors: [
          { path: ["toolboxID"], message: "XONE_PUBLIC_ORIGIN must be an absolute http or https server origin" },
        ],
      }
    const redirectURI = `${origin.origin}${Api.routes.connection.oauthCallback.path}`
    const ownerID = input.scope === "personal" ? actor.id : null
    let target: ConnectionStore.Record | undefined
    let registration: ConnectionStore.Record | undefined
    let targetOwnerID: string | null = null
    if (input.scope === "personal") {
      if (input.connectionID) {
        target = await connectionStore.get(input.connectionID)
        if (
          !target ||
          target.scope !== "personal" ||
          target.toolboxID !== input.toolboxID ||
          target.authSchemeID !== input.authSchemeID ||
          target.ownerID === null ||
          !Access.canManage(target.ownerID, actor)
        )
          return { errors: [{ path: ["connectionID"], message: "No matching personal connection to authorize" }] }
        targetOwnerID = target.ownerID
      } else {
        target = await connectionStore.find({
          toolboxID: input.toolboxID,
          authSchemeID: input.authSchemeID,
          scope: "personal",
          ownerID: ownerID!,
        })
        targetOwnerID = ownerID
      }
      registration = await connectionStore.find({
        toolboxID: input.toolboxID,
        authSchemeID: input.authSchemeID,
        scope: "shared",
      })
    } else {
      const shared = input.connectionID
        ? await connectionStore.get(input.connectionID)
        : await connectionStore.find({
            toolboxID: input.toolboxID,
            authSchemeID: input.authSchemeID,
            scope: "shared",
          })
      if (
        !shared ||
        shared.scope !== "shared" ||
        shared.toolboxID !== input.toolboxID ||
        shared.authSchemeID !== input.authSchemeID
      )
        return {
          errors: [
            {
              path: ["connectionID"],
              message: "Create the shared OAuth connection with its client registration first",
            },
          ],
        }
      target = shared
      registration = shared
      targetOwnerID = null
    }
    if (target?.disabled) return { errors: [{ path: ["connectionID"], message: "This connection is disabled" }] }
    if (!registration?.clientID || !registration.sealed.clientSecret)
      return {
        errors: [
          {
            path: ["authSchemeID"],
            message: "An admin must configure the shared OAuth client registration first",
          },
        ],
      }
    if (registration.disabled)
      return {
        errors: [{ path: ["authSchemeID"], message: "The OAuth client registration is disabled" }],
      }
    if (!matchesSchemeFingerprint(registration.fingerprint, input.toolboxID, scheme, registration.clientID))
      return {
        errors: [
          {
            path: ["authSchemeID"],
            message: `The OAuth client registration no longer matches auth scheme '${input.authSchemeID}'`,
          },
        ],
      }
    try {
      await ConnectionStore.open(secretBox, registration, "clientSecret", registration.sealed.clientSecret)
    } catch (cause) {
      return {
        errors: [
          {
            path: ["authSchemeID"],
            message: `The OAuth client registration could not be decrypted: ${message(cause)}`,
          },
        ],
      }
    }
    const fresh = OAuth.attempt()
    const stateHash = OAuth.hashState(fresh.state)
    const sealedVerifier = await secretBox.seal(stateHash, "oauth:verifier", fresh.verifier, "oauth-attempt")
    const now = Date.now()
    const pending: PendingOAuth = {
      stateHash,
      userID: targetOwnerID,
      actorID: actor.id,
      toolboxID: input.toolboxID,
      authSchemeID: input.authSchemeID,
      scope: input.scope,
      approvedOnly,
      connectionID: target?.id ?? null,
      fingerprint: fingerprintFor(input.toolboxID, scheme, registration.clientID),
      redirectURI,
      clientID: registration.clientID,
      clientConnectionID: registration.id,
      sealedVerifier,
      expiresAt: new Date(now + oauthPendingTtlMs).toISOString(),
      createdAt: new Date(now).toISOString(),
    }
    oauthPending.set(stateHash, pending)
    for (const [key, entry] of oauthPending) if (Date.parse(entry.expiresAt) <= now) oauthPending.delete(key)
    return {
      authorizationUrl: OAuth.authorizationUrl(scheme, {
        clientID: registration.clientID,
        redirectURI,
        state: fresh.state,
        codeChallenge: fresh.challenge,
      }),
    }
  }

  async function finishOAuth(
    query: Connection.OAuthCallbackQuery,
  ): Promise<{ ok: boolean; connection?: Connection.Metadata }> {
    const stateHash = OAuth.hashState(query.state)
    const pending = oauthPending.get(stateHash)
    if (!pending) return { ok: false }
    oauthPending.delete(stateHash)
    if (Date.parse(pending.expiresAt) <= Date.now()) return { ok: false }
    if (query.error || !query.code) return { ok: false }
    await refreshConnections()
    if (!secretBox) return { ok: false }
    const found = schemeOf(pending.toolboxID, pending.authSchemeID, pending.approvedOnly ? "published" : "draft")
    if ("error" in found) return { ok: false }
    const scheme = found.scheme
    if (scheme.type !== "oauth2" || scheme.flow !== "authorizationCode") return { ok: false }
    if (
      !matchesSchemeFingerprint(
        pending.fingerprint,
        pending.toolboxID,
        scheme,
        pending.fingerprint.clientRegistrationID,
      )
    )
      return { ok: false }
    const registration = await connectionStore.get(pending.clientConnectionID)
    if (
      !registration ||
      registration.clientID !== pending.clientID ||
      !registration.sealed.clientSecret ||
      registration.disabled ||
      !matchesSchemeFingerprint(registration.fingerprint, pending.toolboxID, scheme, registration.clientID)
    )
      return { ok: false }
    let clientSecret: string
    try {
      clientSecret = await ConnectionStore.open(
        secretBox,
        registration,
        "clientSecret",
        registration.sealed.clientSecret,
      )
    } catch {
      return { ok: false }
    }
    let verifier: string
    try {
      verifier = await secretBox.open(stateHash, "oauth:verifier", pending.sealedVerifier, "oauth-attempt")
    } catch {
      return { ok: false }
    }
    let token: OAuth.TokenResponse
    try {
      token = await OAuth.requestToken({
        tokenUrl: scheme.tokenUrl,
        params: {
          grant_type: "authorization_code",
          code: query.code,
          redirect_uri: pending.redirectURI,
          client_id: pending.clientID,
          client_secret: clientSecret,
          code_verifier: verifier,
        },
        approvedInternalHosts: approvedInternalHosts(),
      })
    } catch {
      return { ok: false }
    }
    const ownerID = pending.scope === "personal" ? pending.userID : null
    if (pending.scope === "personal" && ownerID === null) return { ok: false }
    let entry = pending.connectionID ? await connectionEntry(pending.connectionID) : undefined
    if (!entry && pending.scope === "personal" && ownerID) {
      const existing = await connectionStore.find({
        toolboxID: pending.toolboxID,
        authSchemeID: pending.authSchemeID,
        scope: "personal",
        ownerID,
      })
      if (existing) entry = await connectionEntry(existing.id)
    }
    if (
      entry &&
      (entry.value.disabled ||
        entry.value.scope !== pending.scope ||
        entry.value.ownerID !== ownerID ||
        entry.value.toolboxID !== pending.toolboxID ||
        entry.value.authSchemeID !== pending.authSchemeID)
    )
      return { ok: false }
    const now = new Date().toISOString()
    const base: ConnectionStore.Record = entry?.value ?? {
      id: Id.create("connection"),
      toolboxID: pending.toolboxID,
      authSchemeID: pending.authSchemeID,
      scope: pending.scope,
      status: "needs_authorization",
      ownerID,
      secretOwnerID: ownerID,
      envFallback: false,
      secret: null,
      clientID: null,
      sealed: { clientSecret: null, accessToken: null, refreshToken: null },
      scopes: [],
      tokenExpiresAt: null,
      fingerprint: pending.fingerprint,
      disabled: false,
      createdAt: now,
      updatedAt: now,
    }
    const sealedAccess = await ConnectionStore.seal(secretBox, base, "accessToken", token.accessToken)
    const sealedRefresh =
      token.refreshToken === undefined
        ? null
        : await ConnectionStore.seal(secretBox, base, "refreshToken", token.refreshToken)
    const next: ConnectionStore.Record = {
      ...base,
      status: "authorized",
      sealed: { clientSecret: base.sealed.clientSecret, accessToken: sealedAccess, refreshToken: sealedRefresh },
      scopes: token.scopes ?? scheme.scopes,
      tokenExpiresAt: expiresAtFrom(token.expiresInSeconds),
      fingerprint: pending.fingerprint,
      updatedAt: now,
    }
    try {
      if (entry) await connectionStore.update(next, entry.revision)
      else await connectionStore.create(next)
    } catch {
      return { ok: false }
    }
    await refreshConnections()
    await recordConnection("config.connection.authorized", next, pending.actorID)
    return { ok: true, connection: connectionMetadata(next) }
  }

  const connections: Builder.Info["connections"] = {
    list: (actor) => listConnections(actor),
    get: (id, actor) => getConnection(id, actor),
    create: (input, actor) => serialize(() => createConnection(input, actor)),
    update: (id, input, actor) => serialize(() => updateConnection(id, input, actor)),
    remove: (id, actor) => serialize(() => removeConnection(id, actor)),
    oauthStart: (input, actor) => serialize(() => startOAuth(input, actor)),
    oauthCallback: (query) => serialize(() => finishOAuth(query)),
    disablePrincipal: (principalID) => disablePrincipalConnections(principalID),
  }

  async function removeToolboxConnections(toolboxID: string, actorID: string) {
    for (const record of await connectionStore.list({ toolboxID })) await deleteConnection(record, actorID)
    await refreshConnections()
  }

  /** Disable every connection owned by one agent principal, for good: only an admin can enable one again. */
  async function disablePrincipalConnections(principalID: string) {
    await refreshConnections()
    for (const entry of await connectionStore.entries()) {
      const record = entry.value
      if (record.scope !== "agent" || record.ownerID !== principalID || record.disabled) continue
      await connectionStore.update({ ...record, disabled: true, updatedAt: new Date().toISOString() }, entry.revision)
    }
    await refreshConnections()
  }

  /** Drops the OAuth attempts a removed user still had open. */
  const forgetAttempts = (userID: string) => {
    for (const [state, pending] of oauthPending) if (pending.userID === userID) oauthPending.delete(state)
  }

  return {
    connections,
    deleteConnection,
    forgetAttempts,
    removeToolboxConnections,
    connectionRecords,
    refreshConnections,
    unwatchConnections,
    connectionValue,
    resolveAuthValue,
    pickConnection,
    connectable,
    connectionState,
    disablePrincipalConnections,
  }
}
