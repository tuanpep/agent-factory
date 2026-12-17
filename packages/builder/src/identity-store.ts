export * as IdentityStore from "./identity-store"

import type { Auth } from "@xone/contracts/auth"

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
  close(): Promise<void>
}

export function memory(): Store {
  const accounts = new Map<string, Account>()
  const sessions = new Map<string, Session>()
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
    close: async () => {},
  }
}
