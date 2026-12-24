export * as IdentityStore from "./identity-store"

import type { Auth } from "@xone/contracts/auth"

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

/** Audit trail entry for identity security events. Never carries secrets or codes. */
export interface AuthEvent {
  userID: string | null
  type: AuthEventType
  time: string
  detail?: string
}

/** Stored account. The server hashes passwords before they reach the store; an invitee has no password yet. */
export interface Account {
  id: string
  email: string
  name: string
  role: Auth.Role
  /** Set by an admin only; routing rules read it. */
  region?: string
  passwordHash: string | null
  disabled: boolean
  /** Non-signing service accounts may be selected as a run-as identity without a grant. */
  service?: boolean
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
  /** Updates an account and revokes all its sessions, personal access tokens and link tokens in one transaction. */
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
   * personal access token and remaining link token for that user. False when no matching token exists.
   */
  consumeAuthToken(input: { tokenHash: string; kind: TokenKind; account: Account; now: string }): Promise<boolean>
  createSession(session: SessionInput): Promise<void>
  session(tokenHash: string): Promise<Session | undefined>
  /** Oldest first, ties broken by token hash. */
  listSessionsForUser(userID: string): Promise<Session[]>
  /** Updates the last-seen and idle-expiry times. False when no session has that token hash. */
  touchSession(tokenHash: string, now: string, idleExpiresAt: string): Promise<boolean>
  /** False when that user has no session with that token hash. */
  deleteSession(tokenHash: string): Promise<boolean>
  deleteSessionForUser(userID: string, tokenHash: string): Promise<boolean>
  deleteExpiredSessions(now?: string): Promise<void>
  /** The linked account for an external subject, if any. */
  identity(provider: string, subject: string): Promise<Identity | undefined>
  /** Every external identity linked to one account, ordered by provider then subject. */
  identitiesForUser(userID: string): Promise<Identity[]>
  createIdentity(identity: Identity): Promise<void>
  /** Creates an account with its first external identity, or neither when either one is taken. */
  createUserWithIdentity(account: Account, identity: Omit<Identity, "userID">): Promise<void>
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
  /** All identity audit events, oldest first. */
  authEvents(): Promise<AuthEvent[]>
  createPersonalAccessToken(token: PersonalAccessToken): Promise<void>
  /** Looks a token up by its stored SHA-256 digest. */
  personalAccessToken(tokenHash: string): Promise<PersonalAccessToken | undefined>
  /** Oldest first, ties broken by token ID. */
  listPersonalAccessTokensForUser(userID: string): Promise<PersonalAccessToken[]>
  /** Updates the last-used time. False when no token has that digest. */
  touchPersonalAccessToken(tokenHash: string, now: string): Promise<boolean>
  /** False when that user has no personal access token with that ID. */
  deletePersonalAccessTokenForUser(userID: string, id: string): Promise<boolean>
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
  const clone = <T>(value: T): T => structuredClone(value)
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
    updateUserAndRevokeSessions: async (account) => {
      accounts.set(account.id, clone(account))
      for (const [tokenHash, session] of sessions) if (session.userID === account.id) sessions.delete(tokenHash)
      for (const [id, token] of tokens) if (token.userID === account.id) tokens.delete(id)
      for (const [tokenHash, token] of authTokens) if (token.userID === account.id) authTokens.delete(tokenHash)
    },
    deleteUser: async (userID) => {
      if (!accounts.has(userID)) return false
      accounts.delete(userID)
      for (const [tokenHash, session] of sessions) if (session.userID === userID) sessions.delete(tokenHash)
      for (const [id, token] of tokens) if (token.userID === userID) tokens.delete(id)
      for (const [tokenHash, token] of authTokens) if (token.userID === userID) authTokens.delete(tokenHash)
      for (const [key, identity] of identities) if (identity.userID === userID) identities.delete(key)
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
    createUserWithIdentity: async (account, identity) => {
      const key = identityKey(identity.provider, identity.subject)
      if (identities.has(key)) throw new Error("That identity is already linked")
      const email = account.email.toLowerCase()
      if (accounts.has(account.id) || [...accounts.values()].some((other) => other.email.toLowerCase() === email))
        throw new Error("That account already exists")
      accounts.set(account.id, clone(account))
      identities.set(key, clone({ ...identity, userID: account.id }))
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
    authEvents: async () => events.map(clone),
    close: async () => {},
  }
}
