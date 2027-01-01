export * as AuditStreamStore from "./audit-stream-store"

import type { AuditStream } from "@xone/contracts/audit-stream"

/** A record before it is numbered. `key` names the source fact, so reading a source twice adds nothing. */
export type Entry = Omit<AuditStream.Record, "seq"> & { key: string }

export interface Store {
  /** Numbers and keeps the entries whose keys are new. Numbers become visible in order. */
  append(entries: readonly Entry[]): Promise<void>
  /** With `after`, oldest first by number; otherwise newest first by time, then number. */
  search(query: AuditStream.Query, limit: number): Promise<AuditStream.Record[]>
  /** How far a source was read, or a receiver was sent to. 0 before the first. */
  position(name: string): Promise<number>
  /** Never moves a position back. */
  advance(name: string, position: number): Promise<void>
  close(): Promise<void>
}

export function memory(): Store {
  const records: AuditStream.Record[] = []
  const keys = new Set<string>()
  const positions = new Map<string, number>()
  return {
    append: async (entries) => {
      for (const { key, ...entry } of entries) {
        if (keys.has(key)) continue
        keys.add(key)
        records.push({ ...structuredClone(entry), seq: records.length + 1 })
      }
    },
    search: async (query, limit) => {
      const [time, seq] = query.before?.split("|") ?? []
      const found = records.filter(
        (record) =>
          (query.after === undefined || record.seq > query.after) &&
          (time === undefined || record.time < time || (record.time === time && record.seq < Number(seq))) &&
          (query.from === undefined || record.time >= query.from) &&
          (query.to === undefined || record.time <= query.to) &&
          (["category", "action", "actor", "account", "target", "result", "runID"] as const).every(
            (field) => query[field] === undefined || record[field] === query[field],
          ),
      )
      const ordered =
        query.after === undefined ? found.toSorted((a, b) => b.time.localeCompare(a.time) || b.seq - a.seq) : found
      return structuredClone(ordered.slice(0, limit))
    },
    position: async (name) => positions.get(name) ?? 0,
    advance: async (name, position) => {
      positions.set(name, Math.max(position, positions.get(name) ?? 0))
    },
    close: async () => {},
  }
}
