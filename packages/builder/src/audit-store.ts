export * as AuditStore from "./audit-store"

import type { Audit } from "@xone/contracts/audit"

import { IdentityStore } from "./identity-store"

/** One auth audit fact before the store assigns its sequence and time. */
export interface Entry {
  type: Audit.AuthType
  actor: string | null
  subject: string | null
  ip: string | null
  userAgent: string | null
  outcome: Audit.AuthOutcome
  reason: string | null
}

/** A stored append-only auth audit fact. Records are never updated or deleted through this port. */
export interface Record extends Entry {
  seq: number
  time: string
}

export interface Store {
  append(entry: Entry, time?: string): Promise<Record>
  /** Oldest first, by `seq`. */
  list(): Promise<Record[]>
  close(): Promise<void>
}

export function memory(): Store {
  const records: Record[] = []
  let next = 1
  const clone = <T>(value: T): T => structuredClone(value)
  return {
    append: async (entry, time = new Date().toISOString()) => {
      const record: Record = { ...clone(entry), seq: next++, time }
      records.push(record)
      return clone(record)
    },
    list: async () => records.map(clone),
    close: async () => {},
  }
}

export interface RequestMeta {
  ip: string | null
  userAgent: string | null
}

interface RequestServer {
  requestIP?: (request: Request) => { address: string } | null
}

/** Extracts request metadata for audit records without trusting spoofable forwarding headers. */
export function requestMeta(request: Request, server?: unknown): RequestMeta {
  const address =
    typeof (server as RequestServer | undefined)?.requestIP === "function"
      ? ((server as RequestServer).requestIP!(request)?.address ?? null)
      : null
  const header = request.headers.get("user-agent")
  return {
    ip: address,
    userAgent: header ? header.slice(0, IdentityStore.USER_AGENT_MAX_LENGTH) : null,
  }
}
