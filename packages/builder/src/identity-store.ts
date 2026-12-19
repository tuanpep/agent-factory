export * as IdentityStore from "./identity-store"

import type { Auth } from "@xone/contracts/auth"

/** User agents longer than this are truncated; a request header is untrusted and can be huge. */
export const USER_AGENT_MAX_LENGTH = 256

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

export interface Store {
  listUsers(): Promise<Account[]>
  user(id: string): Promise<Account | undefined>
  /** Case-insensitive email lookup. */
  userByEmail(email: string): Promise<Account | undefined>
  createUser(account: Account): Promise<void>
  updateUser(account: Account): Promise<void>
  /** Updates an account and revokes all its sessions and personal access tokens in one transaction. */
  updateUserAndRevokeSessions(account: Account): Promise<void>
  deleteSessionsForUser(userID: string): Promise<void>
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
  const tokens = new Map<string, PersonalAccessToken>()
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
    },
    deleteSessionsForUser: async (userID) => {
      for (const [tokenHash, session] of sessions) if (session.userID === userID) sessions.delete(tokenHash)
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
    close: async () => {},
  }
}
