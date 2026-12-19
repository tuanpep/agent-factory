export * as MemoryStore from "./memory-store"

import { Id } from "@xone/contracts/id"
import { Memory } from "@xone/contracts/memory"

/** One stored memory. Namespaces isolate users and agents: `user:<id>`, `user:<id>/agent:<id>` or `agent:<id>`. */
export type Record = Memory.Info

export interface ListOptions {
  /** Case-insensitive substring match on the memory text. */
  query?: string
  /** At most this many entries, newest first. */
  limit?: number
}

/** The long-term memory port: stored per namespace, readable only inside that namespace. */
export interface Store {
  save(namespace: string, text: string): Promise<Record>
  list(namespace: string, options?: ListOptions): Promise<Record[]>
  /** Deletes the entry only when it belongs to this namespace. */
  remove(namespace: string, id: string): Promise<boolean>
  /** Every entry owned by this user, for the own-memory API and panel. */
  listOwned(userID: string): Promise<Record[]>
  /** Deletes the entry only when its namespace belongs to this user. */
  removeOwned(userID: string, id: string): Promise<boolean>
  all(): Promise<Record[]>
  close(): Promise<void>
}

const order = (a: Record, b: Record) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id)

/** In-memory adapter: tests and when nothing should be kept. */
export function memory(): Store {
  const records = new Map<string, Record>()
  const matched = (record: Record, namespace: string, query: string | undefined) => {
    if (record.namespace !== namespace) return false
    const text = query?.trim().toLowerCase()
    return !text || record.text.toLowerCase().includes(text)
  }
  return {
    async save(namespace, text) {
      const now = new Date().toISOString()
      const record: Record = { id: Id.create("memory"), namespace, text, createdAt: now, updatedAt: now }
      records.set(record.id, structuredClone(record))
      return structuredClone(record)
    },
    async list(namespace, options = {}) {
      const found = [...records.values()]
        .filter((record) => matched(record, namespace, options.query))
        .toSorted(order)
        .map((record) => structuredClone(record))
      return options.limit === undefined ? found : found.slice(0, Math.max(0, options.limit))
    },
    async remove(namespace, id) {
      const record = records.get(id)
      if (!record || record.namespace !== namespace) return false
      return records.delete(id)
    },
    async listOwned(userID) {
      return [...records.values()]
        .filter((record) => Memory.ownedNamespace(record.namespace, userID))
        .toSorted(order)
        .map((record) => structuredClone(record))
    },
    async removeOwned(userID, id) {
      const record = records.get(id)
      if (!record || !Memory.ownedNamespace(record.namespace, userID)) return false
      return records.delete(id)
    },
    all: async () => [...records.values()].toSorted(order).map((record) => structuredClone(record)),
    close: async () => {},
  }
}
