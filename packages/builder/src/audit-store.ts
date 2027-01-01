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

/** One configuration change fact before the store assigns its sequence and time. */
export interface ConfigEntry {
  type: Audit.ConfigType
  actor: string | null
  target: string
  version: number | null
  hash: string | null
  contributors?: string[]
  change?: { before: unknown; after: unknown }
}

/** A stored append-only configuration audit fact. Records are never updated or deleted through this port. */
export interface ConfigRecord extends ConfigEntry {
  seq: number
  time: string
}

export interface Store {
  append(entry: Entry, time?: string): Promise<Record>
  appendConfig(entry: ConfigEntry, time?: string): Promise<ConfigRecord>
  /** Oldest first, by `seq`. */
  list(): Promise<Record[]>
  /** Oldest first, by `seq`. */
  listConfig(): Promise<ConfigRecord[]>
  /** Both kinds numbered above `seq`, oldest first, at most `limit`. */
  since(seq: number, limit: number): Promise<(Record | ConfigRecord)[]>
  close(): Promise<void>
}

export function memory(): Store {
  const records: (Record | ConfigRecord)[] = []
  let next = 1
  const clone = <T>(value: T): T => structuredClone(value)
  const isConfig = (record: Record | ConfigRecord): record is ConfigRecord => record.type.startsWith("config.")
  return {
    append: async (entry, time = new Date().toISOString()) => {
      const record: Record = { ...clone(entry), seq: next++, time }
      records.push(record)
      return clone(record)
    },
    appendConfig: async (entry, time = new Date().toISOString()) => {
      const record: ConfigRecord = { ...clone(entry), seq: next++, time }
      records.push(record)
      return clone(record)
    },
    list: async () => records.filter((record) => !isConfig(record)).map(clone),
    listConfig: async () => records.filter(isConfig).map(clone),
    since: async (seq, limit) =>
      records
        .filter((record) => record.seq > seq)
        .slice(0, limit)
        .map(clone),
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
