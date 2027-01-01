export * as IdentityStore from "./identity-store"

import type { Auth } from "@xone/contracts/auth"
import type { OAuthClient } from "@xone/contracts/oauth-client"

/** User agents longer than this are truncated; a request header is untrusted and can be huge. */
export const USER_AGENT_MAX_LENGTH = 256

/** MFA state kept with an account. Secrets are sealed by the server keyring before they reach the store. */
export interface Mfa {
  /** Sealed active TOTP secret. */
  secret?: string
  /** Sealed TOTP secret waiting for its first confirming code. */
  pendingSecret?: string
  /** SHA-256 hashes of the unused single-use recovery codes. */
  recoveryCodes?: string[]
  /** Highest accepted TOTP time step, so a code cannot be replayed. */
  lastUsedStep?: number
}

/** One registered WebAuthn passkey. The public key and transports stay on the server. */
export interface Passkey {
  name: string
  credentialID: string
  publicKey: string
  counter: number
  transports?: string[]
  createdAt: string
  lastUsedAt?: string
}

export type AuthEventType =
  | "mfa.enrolled"
  | "mfa.verify_failed"
  | "mfa.recovery_code_used"
  | "passkey.registered"
  | "passkey.removed"
  | "passkey.used"
  | "oauth.granted"
  | "oauth.denied"
  | "oauth.revoked"
  | "oauth.code_reused"
  | "oauth.refresh_reused"

/** Audit trail entry for identity security events. Never carries secrets or codes. */
export interface AuthEvent {
  userID: string | null
  type: AuthEventType
  time: string
  detail?: string
}

/** A recorded event. The store numbers them from 1 in the order it recorded them. */
export interface StoredAuthEvent extends AuthEvent {
  seq: number
}

/** Stored account. The server hashes passwords before they reach the store; an invitee has no password yet. */
export interface Account {
  id: string
  email: string
  name: string
  role: Auth.Role
  /** Duty beside the role. Undefined is treated as true for admins and false otherwise. */
  approver?: boolean
  /** Set by an admin only; routing rules read it. */
  region?: string
  passwordHash: string | null
  disabled: boolean
  /** Non-signing service accounts may be selected as a run-as identity without a grant. */
  service?: boolean
  /** Set on the principal of one shared agent. */
  agentID?: string
  createdAt: string
  updatedAt: string
  mfa?: Mfa
  passkeys?: Passkey[]
}

export interface Session {
  tokenHash: string
  userID: string
  expiresAt: string
  createdAt: string
  lastSeenAt: string
  idleExpiresAt: string
  ip: string | null
  userAgent: string | null
  /** When the person last confirmed their identity again in this session. Absent until they do. */
  authenticatedAt?: string
}

/** Input to `createSession`; metadata omitted by older callers defaults to the creation and expiry times. */
export type SessionInput = Pick<Session, "tokenHash" | "userID" | "expiresAt" | "createdAt"> &
  Partial<Pick<Session, "lastSeenAt" | "idleExpiresAt" | "ip" | "userAgent">>

export type TokenKind = "invite" | "reset"

/** One single-use invite or password-reset token. Only the SHA-256 digest of the raw link token is persisted. */
export interface AuthToken {
  id: string
  userID: string
  kind: TokenKind
  tokenHash: string
  expiresAt: string
  createdAt: string
}

/** Stored personal access token. Only the SHA-256 digest of the raw token is persisted. */
export interface PersonalAccessToken {
  id: string
  userID: string
  name: string
  tokenHash: string
  scopes: Auth.Scope[]
  expiresAt: string
  createdAt: string
  lastUsedAt: string | null
}

/**
 * One app's access for one person, given on the consent page. Every token belongs to one grant, and ending the grant
 * ends them all.
 */
export interface OAuthGrant {
  id: string
  userID: string
  clientID: string
  /** The client's own name for itself, and the host it returned to, as the person saw them. */
  clientName: string
  redirectHost: string
  /** The one address these tokens are for. */
  resource: string
  scopes: string[]
  /** Whether the person lets the app answer approval requests for them. */
  approvals: boolean
  createdAt: string
  expiresAt: string
  lastUsedAt: string | null
  revokedAt: string | null
}

/** An app's request waiting for the person to approve or deny it, in the browser session that made it. */
export interface OAuthRequest extends Pick<OAuthGrant, "userID" | "clientID" | "clientName" | "resource"> {
  id: string
  /** The digest of the session token. Only that session may answer. */
  sessionHash: string
  redirectURI: string
  /** The PKCE `S256` challenge. */
  codeChallenge: string
  /** The client's own value, returned to it with the answer. */
  state: string | null
  createdAt: string
  expiresAt: string
}

/** An approved sign-in waiting for its client. Only the digest of the code is stored. */
export interface OAuthCode extends Pick<
  OAuthGrant,
  "userID" | "clientID" | "clientName" | "resource" | "scopes" | "approvals" | "createdAt" | "expiresAt"
> {
  codeHash: string
  redirectURI: string
  /** The PKCE `S256` challenge. */
  codeChallenge: string
}

/** Digests of a new access and refresh token. */
export interface OAuthTokens {
  accessHash: string
  accessExpiresAt: string
  refreshHash: string
  refreshExpiresAt: string
}

/**
 * What presenting a code or refresh token did. `reused` means it had been used before, which ended its grant.
 * `unknown` covers a value that does not exist, has expired or belongs to an ended grant.
 */
export type OAuthExchange = { result: "issued"; grant: OAuthGrant } | { result: "reused" | "refused" | "unknown" }

/** Why a grant ended, for the audit trail. */
export type OAuthRevocation = "account_changed" | "account_inactive" | "client" | "person" | "admin" | "host_removed"

/** The audit fact for a grant. The store writes it in the transaction that changed the grant. */
export function oauthEvent(
  type: Extract<AuthEventType, `oauth.${string}`>,
  grant: Pick<OAuthGrant, "id" | "userID" | "clientID" | "redirectHost">,
  time: string,
  reason?: OAuthRevocation,
  /** The admin who ended someone else's connection. The person acting on their own is already the `userID`. */
  actorID?: string,
): AuthEvent {
  const { id: grantID, clientID, redirectHost: host } = grant
  return { userID: grant.userID, type, time, detail: JSON.stringify({ grantID, clientID, host, reason, actorID }) }
}

export function normalizeSession(session: SessionInput): Session {
  const userAgent = session.userAgent ? session.userAgent.slice(0, USER_AGENT_MAX_LENGTH) : null
  return {
    tokenHash: session.tokenHash,
    userID: session.userID,
    expiresAt: session.expiresAt,
    createdAt: session.createdAt,
    lastSeenAt: session.lastSeenAt ?? session.createdAt,
    idleExpiresAt: session.idleExpiresAt ?? session.expiresAt,
    ip: session.ip ?? null,
    userAgent,
  }
}

/** A linked external identity: the provider's subject mapped to one local account. Unique on provider + subject. */
export interface Identity {
  provider: string
  subject: string
  userID: string
}

export interface Store {
  listUsers(): Promise<Account[]>
  user(id: string): Promise<Account | undefined>
  /** Case-insensitive email lookup. */
  userByEmail(email: string): Promise<Account | undefined>
  createUser(account: Account): Promise<void>
  updateUser(account: Account): Promise<void>
  /** Compare-and-swap of one sealed MFA secret. False when the stored text is not `expected` any more. */
  replaceMfaSecret(userID: string, field: "secret" | "pendingSecret", expected: string, next: string): Promise<boolean>
  /** Updates an account and revokes all its sessions, personal access tokens, grants and link tokens in one transaction. */
  updateUserAndRevokeSessions(account: Account): Promise<void>
  /** Deletes one account and its sessions, personal access tokens, link tokens and identities. */
  deleteUser(userID: string): Promise<boolean>
  deleteSessionsForUser(userID: string): Promise<void>
  createAuthToken(token: AuthToken): Promise<void>
  /** Looks a link token up by its stored SHA-256 digest. */
  authToken(tokenHash: string): Promise<AuthToken | undefined>
  deleteAuthToken(tokenHash: string): Promise<boolean>
  /** Removes a user's link tokens, all kinds when `kind` is omitted. */
  deleteAuthTokensForUser(userID: string, kind?: TokenKind): Promise<void>
  /**
   * Atomically consumes one unexpired token of `kind`: deletes it, updates the account, and revokes every session,
   * personal access token, grant and remaining link token for that user. False when no matching token exists.
   */
  consumeAuthToken(input: { tokenHash: string; kind: TokenKind; account: Account; now: string }): Promise<boolean>
  createSession(session: SessionInput): Promise<void>
  session(tokenHash: string): Promise<Session | undefined>
  /** Oldest first, ties broken by token hash. */
  listSessionsForUser(userID: string): Promise<Session[]>
  /** Updates the last-seen and idle-expiry times. False when no session has that token hash. */
  touchSession(tokenHash: string, now: string, idleExpiresAt: string): Promise<boolean>
  /** Records that the person confirmed their identity again. False when no session has that token hash. */
  confirmSession(tokenHash: string, at: string): Promise<boolean>
  /** False when that user has no session with that token hash. */
  deleteSession(tokenHash: string): Promise<boolean>
  deleteSessionForUser(userID: string, tokenHash: string): Promise<boolean>
  deleteExpiredSessions(now?: string): Promise<void>
  /** The linked account for an external subject, if any. */
  identity(provider: string, subject: string): Promise<Identity | undefined>
  /** Every external identity linked to one account, ordered by provider then subject. */
  identitiesForUser(userID: string): Promise<Identity[]>
  createIdentity(identity: Identity): Promise<void>
  /** Removes one identity from one account; false when it was not linked there. */
  deleteIdentity(provider: string, subject: string, userID: string): Promise<boolean>
  /**
   * Run-as grants, oldest first. With `userID`, grants that user gave or received; without, every grant.
   */
  listRunAsGrants(userID?: string): Promise<Auth.RunAsGrant[]>
  /** Whether `userID` explicitly allows `granteeID` to start triggers and agent-key runs as them. */
  hasRunAsGrant(userID: string, granteeID: string): Promise<boolean>
  /** Records consent; granting the same pair again keeps the original record. */
  createRunAsGrant(grant: Auth.RunAsGrant): Promise<void>
  /** False when no such grant existed. */
  deleteRunAsGrant(userID: string, granteeID: string): Promise<boolean>
  /** Appends one identity audit event. */
  recordAuthEvent(event: AuthEvent): Promise<void>
  /** All identity audit events, oldest first, by `seq`. */
  /** The account log, oldest first; with `after`, only what is numbered above it. */
  authEvents(after?: number): Promise<StoredAuthEvent[]>
  createPersonalAccessToken(token: PersonalAccessToken): Promise<void>
  /** Looks a token up by its stored SHA-256 digest. */
  personalAccessToken(tokenHash: string): Promise<PersonalAccessToken | undefined>
  /** Oldest first, ties broken by token ID. */
  listPersonalAccessTokensForUser(userID: string): Promise<PersonalAccessToken[]>
  /** Updates the last-used time. False when no token has that digest. */
  touchPersonalAccessToken(tokenHash: string, now: string): Promise<boolean>
  /** False when that user has no personal access token with that ID. */
  deletePersonalAccessTokenForUser(userID: string, id: string): Promise<boolean>
  /** Clients an admin added for MCP sign-in. */
  createOAuthClient(client: OAuthClient.Info): Promise<void>
  oauthClient(id: string): Promise<OAuthClient.Info | undefined>
  /** Oldest first. */
  listOAuthClients(): Promise<OAuthClient.Info[]>
  /** False when there is no such client. */
  deleteOAuthClient(id: string): Promise<boolean>
  createOAuthRequest(request: OAuthRequest): Promise<void>
  /**
   * Removes and returns one unexpired request, only for the person and session that made it. Nothing changes for
   * anyone else.
   */
  takeOAuthRequest(input: {
    id: string
    userID: string
    sessionHash: string
    now: string
  }): Promise<OAuthRequest | undefined>
  /** Every method below that creates or ends a grant also appends its audit event, in the same transaction. */
  createOAuthCode(code: OAuthCode): Promise<void>
  /**
   * Uses up a code and stores what `accept` returns, in one transaction. The code is used up even when `accept` refuses
   * by returning nothing. A second use ends the grant the first one created. `accept` must not wait or have effects.
   */
  exchangeOAuthCode(input: {
    codeHash: string
    now: string
    accept: (code: OAuthCode) => { grant: OAuthGrant; tokens: OAuthTokens } | undefined
  }): Promise<OAuthExchange>
  /**
   * Replaces a refresh token with what `accept` returns, in one transaction. A second use ends the grant. When
   * `accept` refuses by returning nothing, the token stays usable. `accept` must not wait or have effects.
   */
  rotateOAuthToken(input: {
    refreshHash: string
    now: string
    accept: (grant: OAuthGrant) => OAuthTokens | undefined
  }): Promise<OAuthExchange>
  /** The live grant behind an access token digest: neither has expired and the grant was not revoked. */
  oauthAccess(accessHash: string, now: string): Promise<OAuthGrant | undefined>
  oauthGrant(id: string): Promise<OAuthGrant | undefined>
  /** The grant an access or refresh token belongs to, whether or not either still works. For revocation. */
  oauthTokenGrant(tokenHash: string): Promise<OAuthGrant | undefined>
  /** Oldest first, revoked ones included until they are cleaned up. */
  listOAuthGrantsForUser(userID: string): Promise<OAuthGrant[]>
  touchOAuthGrant(id: string, now: string): Promise<boolean>
  /**
   * False when there is no such grant or it was already revoked. `actorID` is recorded as the admin who ended
   * someone else's.
   */
  revokeOAuthGrant(id: string, now: string, reason: OAuthRevocation, actorID?: string): Promise<boolean>
  /** Deletes expired codes, tokens and grants. */
  deleteExpiredOAuth(now?: string): Promise<void>
  close(): Promise<void>
}

export function memory(): Store {
  const accounts = new Map<string, Account>()
  const sessions = new Map<string, Session>()
  const identities = new Map<string, Identity>()
  const runAsGrants = new Map<string, Auth.RunAsGrant>()
  const events: AuthEvent[] = []
  const identityKey = (provider: string, subject: string) => `${provider}\u0000${subject}`
  const grantKey = (userID: string, granteeID: string) => `${userID}\u0000${granteeID}`
  const tokens = new Map<string, PersonalAccessToken>()
  const authTokens = new Map<string, AuthToken>()
  const oauthClients = new Map<string, OAuthClient.Info>()
  const oauthGrants = new Map<string, OAuthGrant>()
  const oauthRequests = new Map<string, OAuthRequest>()
  const oauthCodes = new Map<string, OAuthCode & { used: boolean; grantID: string | null }>()
  const oauthTokens = new Map<
    string,
    { grantID: string; kind: "access" | "refresh"; expiresAt: string; used: boolean }
  >()
  const clone = <T>(value: T): T => structuredClone(value)
  const past = (time: string, now: string) => Date.parse(time) <= Date.parse(now)
  const revokeGrant = (id: string | null, now: string, reason?: OAuthRevocation, actorID?: string) => {
    const grant = id === null ? undefined : oauthGrants.get(id)
    if (!grant || grant.revokedAt !== null) return false
    oauthGrants.set(grant.id, { ...grant, revokedAt: now })
    if (reason) events.push(oauthEvent("oauth.revoked", grant, now, reason, actorID))
    return true
  }
  const deleteRequests = (userID: string) => {
    for (const [id, request] of oauthRequests) if (request.userID === userID) oauthRequests.delete(id)
  }
  const revokeOAuthForUser = (userID: string, now: string) => {
    deleteRequests(userID)
    for (const [hash, code] of oauthCodes) if (code.userID === userID) oauthCodes.delete(hash)
    for (const grant of oauthGrants.values()) if (grant.userID === userID) revokeGrant(grant.id, now, "account_changed")
  }
  const liveGrant = (id: string, now: string) => {
    const grant = oauthGrants.get(id)
    return grant && grant.revokedAt === null && !past(grant.expiresAt, now) ? grant : undefined
  }
  const addOAuthTokens = (grantID: string, tokens: OAuthTokens) => {
    oauthTokens.set(tokens.accessHash, { grantID, kind: "access", expiresAt: tokens.accessExpiresAt, used: false })
    oauthTokens.set(tokens.refreshHash, { grantID, kind: "refresh", expiresAt: tokens.refreshExpiresAt, used: false })
  }
  return {
    listUsers: async () => [...accounts.values()].toSorted((a, b) => a.id.localeCompare(b.id)).map(clone),
    user: async (id) => {
      const found = accounts.get(id)
      return found ? clone(found) : undefined
    },
    userByEmail: async (email) => {
      const lowered = email.toLowerCase()
      const found = [...accounts.values()].find((account) => account.email.toLowerCase() === lowered)
      return found ? clone(found) : undefined
    },
    createUser: async (account) => void accounts.set(account.id, clone(account)),
    updateUser: async (account) => void accounts.set(account.id, clone(account)),
    replaceMfaSecret: async (userID, field, expected, next) => {
      const account = accounts.get(userID)
      if (!account || account.mfa?.[field] !== expected) return false
      accounts.set(userID, { ...account, mfa: { ...account.mfa, [field]: next } })
      return true
    },
    updateUserAndRevokeSessions: async (account) => {
      accounts.set(account.id, clone(account))
      for (const [tokenHash, session] of sessions) if (session.userID === account.id) sessions.delete(tokenHash)
      for (const [id, token] of tokens) if (token.userID === account.id) tokens.delete(id)
      for (const [tokenHash, token] of authTokens) if (token.userID === account.id) authTokens.delete(tokenHash)
      revokeOAuthForUser(account.id, account.updatedAt)
    },
    deleteUser: async (userID) => {
      if (!accounts.has(userID)) return false
      accounts.delete(userID)
      for (const [tokenHash, session] of sessions) if (session.userID === userID) sessions.delete(tokenHash)
      for (const [id, token] of tokens) if (token.userID === userID) tokens.delete(id)
      for (const [tokenHash, token] of authTokens) if (token.userID === userID) authTokens.delete(tokenHash)
      for (const [key, identity] of identities) if (identity.userID === userID) identities.delete(key)
      for (const [hash, code] of oauthCodes) if (code.userID === userID) oauthCodes.delete(hash)
      deleteRequests(userID)
      for (const [hash, token] of oauthTokens)
        if (oauthGrants.get(token.grantID)?.userID === userID) oauthTokens.delete(hash)
      for (const [id, grant] of oauthGrants) if (grant.userID === userID) oauthGrants.delete(id)
      return true
    },
    deleteSessionsForUser: async (userID) => {
      for (const [tokenHash, session] of sessions) if (session.userID === userID) sessions.delete(tokenHash)
    },
    createAuthToken: async (token) => void authTokens.set(token.tokenHash, clone(token)),
    authToken: async (tokenHash) => {
      const found = authTokens.get(tokenHash)
      return found ? clone(found) : undefined
    },
    deleteAuthToken: async (tokenHash) => authTokens.delete(tokenHash),
    deleteAuthTokensForUser: async (userID, kind) => {
      for (const [tokenHash, token] of authTokens)
        if (token.userID === userID && (kind === undefined || token.kind === kind)) authTokens.delete(tokenHash)
    },
    consumeAuthToken: async ({ tokenHash, kind, account, now }) => {
      const found = authTokens.get(tokenHash)
      if (!found || found.kind !== kind || Date.parse(found.expiresAt) <= Date.parse(now)) return false
      authTokens.delete(tokenHash)
      accounts.set(account.id, clone(account))
      for (const [hash, session] of sessions) if (session.userID === account.id) sessions.delete(hash)
      for (const [id, token] of tokens) if (token.userID === account.id) tokens.delete(id)
      for (const [hash, token] of authTokens) if (token.userID === account.id) authTokens.delete(hash)
      revokeOAuthForUser(account.id, now)
      return true
    },
    createSession: async (session) => void sessions.set(session.tokenHash, clone(normalizeSession(session))),
    session: async (tokenHash) => {
      const found = sessions.get(tokenHash)
      return found ? clone(found) : undefined
    },
    listSessionsForUser: async (userID) =>
      [...sessions.values()]
        .filter((session) => session.userID === userID)
        .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt) || a.tokenHash.localeCompare(b.tokenHash))
        .map(clone),
    touchSession: async (tokenHash, now, idleExpiresAt) => {
      const found = sessions.get(tokenHash)
      if (!found) return false
      sessions.set(tokenHash, clone({ ...found, lastSeenAt: now, idleExpiresAt }))
      return true
    },
    confirmSession: async (tokenHash, at) => {
      const found = sessions.get(tokenHash)
      if (!found) return false
      sessions.set(tokenHash, { ...found, authenticatedAt: at })
      return true
    },
    deleteSession: async (tokenHash) => sessions.delete(tokenHash),
    deleteSessionForUser: async (userID, tokenHash) => {
      const found = sessions.get(tokenHash)
      if (!found || found.userID !== userID) return false
      return sessions.delete(tokenHash)
    },
    deleteExpiredSessions: async (now = new Date().toISOString()) => {
      const cutoff = Date.parse(now)
      for (const [tokenHash, session] of sessions)
        if (Date.parse(session.expiresAt) <= cutoff || Date.parse(session.idleExpiresAt) <= cutoff)
          sessions.delete(tokenHash)
    },
    createPersonalAccessToken: async (token) => void tokens.set(token.id, clone(token)),
    personalAccessToken: async (tokenHash) => {
      const found = [...tokens.values()].find((token) => token.tokenHash === tokenHash)
      return found ? clone(found) : undefined
    },
    listPersonalAccessTokensForUser: async (userID) =>
      [...tokens.values()]
        .filter((token) => token.userID === userID)
        .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
        .map(clone),
    touchPersonalAccessToken: async (tokenHash, now) => {
      const found = [...tokens.values()].find((token) => token.tokenHash === tokenHash)
      if (!found) return false
      tokens.set(found.id, clone({ ...found, lastUsedAt: now }))
      return true
    },
    deletePersonalAccessTokenForUser: async (userID, id) => {
      const found = tokens.get(id)
      if (!found || found.userID !== userID) return false
      return tokens.delete(id)
    },
    createOAuthClient: async (client) => void oauthClients.set(client.id, clone(client)),
    oauthClient: async (id) => {
      const found = oauthClients.get(id)
      return found ? clone(found) : undefined
    },
    listOAuthClients: async () => [...oauthClients.values()].sort((a, b) => a.id.localeCompare(b.id)).map(clone),
    deleteOAuthClient: async (id) => oauthClients.delete(id),
    createOAuthRequest: async (request) => void oauthRequests.set(request.id, clone(request)),
    takeOAuthRequest: async ({ id, userID, sessionHash, now }) => {
      const found = oauthRequests.get(id)
      if (!found || found.userID !== userID || found.sessionHash !== sessionHash || past(found.expiresAt, now))
        return undefined
      oauthRequests.delete(id)
      return clone(found)
    },
    createOAuthCode: async (code) => void oauthCodes.set(code.codeHash, { ...clone(code), used: false, grantID: null }),
    exchangeOAuthCode: async ({ codeHash, now, accept }) => {
      const stored = oauthCodes.get(codeHash)
      if (!stored) return { result: "unknown" }
      if (stored.used) {
        const grant = stored.grantID === null ? undefined : oauthGrants.get(stored.grantID)
        if (grant && revokeGrant(grant.id, now)) events.push(oauthEvent("oauth.code_reused", grant, now))
        return { result: "reused" }
      }
      if (past(stored.expiresAt, now)) return { result: "unknown" }
      const { used: _used, grantID: _grantID, ...code } = stored
      const accepted = accept(clone(code))
      oauthCodes.set(codeHash, { ...stored, used: true, grantID: accepted?.grant.id ?? null })
      if (!accepted) return { result: "refused" }
      oauthGrants.set(accepted.grant.id, clone(accepted.grant))
      addOAuthTokens(accepted.grant.id, accepted.tokens)
      events.push(oauthEvent("oauth.granted", accepted.grant, now))
      return { result: "issued", grant: clone(accepted.grant) }
    },
    rotateOAuthToken: async ({ refreshHash, now, accept }) => {
      const token = oauthTokens.get(refreshHash)
      const grant = token?.kind === "refresh" ? liveGrant(token.grantID, now) : undefined
      if (!token || !grant) return { result: "unknown" }
      if (token.used) {
        revokeGrant(grant.id, now)
        events.push(oauthEvent("oauth.refresh_reused", grant, now))
        return { result: "reused" }
      }
      if (past(token.expiresAt, now)) return { result: "unknown" }
      const tokens = accept(clone(grant))
      if (!tokens) return { result: "refused" }
      oauthTokens.set(refreshHash, { ...token, used: true })
      addOAuthTokens(grant.id, tokens)
      return { result: "issued", grant: clone(grant) }
    },
    oauthAccess: async (accessHash, now) => {
      const token = oauthTokens.get(accessHash)
      if (token?.kind !== "access" || past(token.expiresAt, now)) return undefined
      const grant = liveGrant(token.grantID, now)
      return grant ? clone(grant) : undefined
    },
    oauthGrant: async (id) => {
      const found = oauthGrants.get(id)
      return found ? clone(found) : undefined
    },
    oauthTokenGrant: async (tokenHash) => {
      const grant = oauthGrants.get(oauthTokens.get(tokenHash)?.grantID ?? "")
      return grant ? clone(grant) : undefined
    },
    listOAuthGrantsForUser: async (userID) =>
      [...oauthGrants.values()]
        .filter((grant) => grant.userID === userID)
        .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
        .map(clone),
    touchOAuthGrant: async (id, now) => {
      const found = oauthGrants.get(id)
      if (!found) return false
      oauthGrants.set(id, { ...found, lastUsedAt: now })
      return true
    },
    revokeOAuthGrant: async (id, now, reason, actorID) => revokeGrant(id, now, reason, actorID),
    deleteExpiredOAuth: async (now = new Date().toISOString()) => {
      for (const [id, grant] of oauthGrants) if (past(grant.expiresAt, now)) oauthGrants.delete(id)
      for (const [hash, code] of oauthCodes) if (past(code.expiresAt, now)) oauthCodes.delete(hash)
      for (const [id, request] of oauthRequests) if (past(request.expiresAt, now)) oauthRequests.delete(id)
      for (const [hash, token] of oauthTokens)
        if (past(token.expiresAt, now) || !oauthGrants.has(token.grantID)) oauthTokens.delete(hash)
    },
    identity: async (provider, subject) => {
      const found = identities.get(identityKey(provider, subject))
      return found ? clone(found) : undefined
    },
    identitiesForUser: async (userID) =>
      [...identities.values()]
        .filter((identity) => identity.userID === userID)
        .toSorted((a, b) => a.provider.localeCompare(b.provider) || a.subject.localeCompare(b.subject))
        .map(clone),
    createIdentity: async (identity) => {
      const key = identityKey(identity.provider, identity.subject)
      if (identities.has(key)) throw new Error("That identity is already linked")
      identities.set(key, clone(identity))
    },
    deleteIdentity: async (provider, subject, userID) => {
      const key = identityKey(provider, subject)
      const found = identities.get(key)
      if (!found || found.userID !== userID) return false
      identities.delete(key)
      return true
    },
    listRunAsGrants: async (userID) =>
      [...runAsGrants.values()]
        .filter((grant) => userID === undefined || grant.userID === userID || grant.granteeID === userID)
        .toSorted(
          (a, b) =>
            a.createdAt.localeCompare(b.createdAt) ||
            a.userID.localeCompare(b.userID) ||
            a.granteeID.localeCompare(b.granteeID),
        )
        .map(clone),
    hasRunAsGrant: async (userID, granteeID) => runAsGrants.has(grantKey(userID, granteeID)),
    createRunAsGrant: async (grant) => {
      const key = grantKey(grant.userID, grant.granteeID)
      if (!runAsGrants.has(key)) runAsGrants.set(key, clone(grant))
    },
    deleteRunAsGrant: async (userID, granteeID) => runAsGrants.delete(grantKey(userID, granteeID)),
    recordAuthEvent: async (event) => void events.push(clone(event)),
    authEvents: async (after = 0) =>
      events.slice(after).map((event, index) => ({ ...clone(event), seq: after + index + 1 })),
    close: async () => {},
  }
}
