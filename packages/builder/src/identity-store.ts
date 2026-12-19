export * as IdentityStore from "./identity-store"

import type { Auth } from "@xone/contracts/auth"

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

/** Stored account. The server hashes passwords before they reach the store. */
export interface Account {
  id: string
  email: string
  name: string
  role: Auth.Role
  passwordHash: string
  disabled: boolean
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
  /** Updates an account and revokes all its sessions in one transaction. */
  updateUserAndRevokeSessions(account: Account): Promise<void>
  deleteSessionsForUser(userID: string): Promise<void>
  createSession(session: Session): Promise<void>
  session(tokenHash: string): Promise<Session | undefined>
  /** False when no session has that token hash. */
  deleteSession(tokenHash: string): Promise<boolean>
  deleteExpiredSessions(now?: string): Promise<void>
  /** The linked account for an external subject, if any. */
  identity(provider: string, subject: string): Promise<Identity | undefined>
  /** Every external identity linked to one account, ordered by provider then subject. */
  identitiesForUser(userID: string): Promise<Identity[]>
  createIdentity(identity: Identity): Promise<void>
  /** Removes one identity from one account; false when it was not linked there. */
  deleteIdentity(provider: string, subject: string, userID: string): Promise<boolean>
  /** Appends one identity audit event. */
  recordAuthEvent(event: AuthEvent): Promise<void>
  /** All identity audit events, oldest first. */
  authEvents(): Promise<AuthEvent[]>
  close(): Promise<void>
}

export function memory(): Store {
  const accounts = new Map<string, Account>()
  const sessions = new Map<string, Session>()
  const identities = new Map<string, Identity>()
  const events: AuthEvent[] = []
  const identityKey = (provider: string, subject: string) => `${provider}\u0000${subject}`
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
    },
    deleteSessionsForUser: async (userID) => {
      for (const [tokenHash, session] of sessions) if (session.userID === userID) sessions.delete(tokenHash)
    },
    createSession: async (session) => void sessions.set(session.tokenHash, clone(session)),
    session: async (tokenHash) => {
      const found = sessions.get(tokenHash)
      return found ? clone(found) : undefined
    },
    deleteSession: async (tokenHash) => sessions.delete(tokenHash),
    deleteExpiredSessions: async (now = new Date().toISOString()) => {
      const cutoff = Date.parse(now)
      for (const [tokenHash, session] of sessions)
        if (Date.parse(session.expiresAt) <= cutoff) sessions.delete(tokenHash)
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
    recordAuthEvent: async (event) => void events.push(clone(event)),
    authEvents: async () => events.map(clone),
    close: async () => {},
  }
}
