export * as MemoryStore from "./memory-store"

import { Id } from "@xone/contracts/id"
import { Memory } from "@xone/contracts/memory"

/** One stored memory. Namespaces isolate users and agents: `user:<id>`, `user:<id>/agent:<id>` or `agent:<id>`. */
export type Record = Memory.Info

export interface SaveOptions {
  kind?: Memory.Kind
  status?: Memory.Status
  source?: Memory.Source
  topic?: string
  expiresAt?: string
}

export interface UpdateInput {
  text?: string
  kind?: Memory.Kind
  status?: Memory.Status
  source?: Memory.Source
  topic?: string | null
  expiresAt?: string | null
}

export interface ListOptions {
  /** Case-insensitive substring match on the memory text. */
  query?: string
  /** At most this many entries, newest first. */
  limit?: number
  /** Only entries with this status; `"all"` includes invalid entries. By default invalid entries are left out. */
  status?: Memory.Status | "all"
  /** Include invalid entries with the default status filter. */
  includeInvalid?: boolean
  /** With `listOwned`, return every entry revision that this run produced, ignoring the status filter. */
  runID?: string
}

/** The long-term memory port: stored per namespace, readable only inside that namespace. */
export interface Store {
  /** One entry by ID when it exists, regardless of namespace; for maintainer review and promotion. */
  get(id: string): Promise<Record | undefined>
  save(namespace: string, text: string, options?: SaveOptions): Promise<Record>
  /** Applies changes to one entry in this namespace, incrementing its revision and keeping the previous version. */
  update(namespace: string, id: string, input: UpdateInput): Promise<Record | undefined>
  /** Every stored revision of one entry in this namespace, oldest first. */
  versions(namespace: string, id: string): Promise<Record[]>
  list(namespace: string, options?: ListOptions): Promise<Record[]>
  /** Deletes the entry only when it belongs to this namespace. */
  remove(namespace: string, id: string): Promise<boolean>
  /** Every entry owned by this user, for the own-memory API and panel. */
  listOwned(userID: string, options?: ListOptions): Promise<Record[]>
  /** Deletes the entry only when its namespace belongs to this user. */
  removeOwned(userID: string, id: string): Promise<boolean>
  all(): Promise<Record[]>
  close(): Promise<void>
}

const order = (a: Record, b: Record) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id)
const normalizeText = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase()
const agentSource: Memory.Source = { by: "agent" }

/** In-memory adapter: tests and when nothing should be kept. */
export function memory(): Store {
  const records = new Map<string, Record>()
  const versions = new Map<string, Record[]>()
  const clone = (record: Record): Record => structuredClone(record)
  const visible = (record: Record, options: ListOptions) => {
    if (options.status === "all") return true
    if (options.status !== undefined) return record.status === options.status
    return options.includeInvalid === true || record.status !== "invalid"
  }
  const matched = (record: Record, namespace: string, options: ListOptions) => {
    if (record.namespace !== namespace) return false
    if (!visible(record, options)) return false
    const text = options.query?.trim().toLowerCase()
    return !text || record.text.toLowerCase().includes(text)
  }
  const limit = (found: Record[], options: ListOptions) =>
    options.limit === undefined ? found : found.slice(0, Math.max(0, options.limit))
  const recordVersion = (record: Record) => {
    const history = versions.get(record.id) ?? []
    history.push(clone(record))
    versions.set(record.id, history)
  }
  return {
    async get(id) {
      const record = records.get(id)
      return record && clone(record)
    },
    async save(namespace, raw, options = {}) {
      const text = Memory.redact(raw)
      const duplicate = [...records.values()].find(
        (record) =>
          record.namespace === namespace &&
          record.status !== "invalid" &&
          normalizeText(record.text) === normalizeText(text),
      )
      if (duplicate) return clone(duplicate)
      const now = new Date().toISOString()
      const record: Record = {
        id: Id.create("memory"),
        namespace,
        text,
        kind: options.kind ?? "fact",
        status: options.status ?? "active",
        source: options.source ?? agentSource,
        revision: 1,
        ...(options.topic === undefined ? {} : { topic: options.topic }),
        ...(options.expiresAt === undefined ? {} : { expiresAt: options.expiresAt }),
        createdAt: now,
        updatedAt: now,
      }
      records.set(record.id, clone(record))
      recordVersion(record)
      return clone(record)
    },
    async update(namespace, id, input) {
      const current = records.get(id)
      if (!current || current.namespace !== namespace) return undefined
      const now = new Date().toISOString()
      const next: Record = {
        ...clone(current),
        ...(input.text === undefined ? {} : { text: Memory.redact(input.text) }),
        ...(input.kind === undefined ? {} : { kind: input.kind }),
        ...(input.status === undefined ? {} : { status: input.status }),
        ...(input.source === undefined ? {} : { source: input.source }),
        ...(input.topic === undefined ? {} : input.topic === null ? { topic: undefined } : { topic: input.topic }),
        ...(input.expiresAt === undefined
          ? {}
          : input.expiresAt === null
            ? { expiresAt: undefined }
            : { expiresAt: input.expiresAt }),
        revision: current.revision + 1,
        updatedAt: now,
      }
      if (next.topic === undefined) delete next.topic
      if (next.expiresAt === undefined) delete next.expiresAt
      records.set(id, clone(next))
      recordVersion(next)
      return clone(next)
    },
    async versions(namespace, id) {
      const current = records.get(id)
      if (!current || current.namespace !== namespace) return []
      return (versions.get(id) ?? []).toSorted((a, b) => a.revision - b.revision).map(clone)
    },
    async list(namespace, options = {}) {
      const found = [...records.values()]
        .filter((record) => matched(record, namespace, options))
        .toSorted(order)
        .map(clone)
      return limit(found, options)
    },
    async remove(namespace, id) {
      const record = records.get(id)
      if (!record || record.namespace !== namespace) return false
      versions.delete(id)
      return records.delete(id)
    },
    async listOwned(userID, options = {}) {
      if (options.runID !== undefined) {
        const produced = [...records.values()]
          .filter((record) => Memory.ownedNamespace(record.namespace, userID))
          .flatMap((record) =>
            (versions.get(record.id) ?? [record]).filter((entry) => entry.source.runID === options.runID),
          )
          .toSorted(order)
          .map(clone)
        return limit(produced, options)
      }
      const found = [...records.values()]
        .filter((record) => Memory.ownedNamespace(record.namespace, userID) && visible(record, options))
        .toSorted(order)
        .map(clone)
      return limit(found, options)
    },
    async removeOwned(userID, id) {
      const record = records.get(id)
      if (!record || !Memory.ownedNamespace(record.namespace, userID)) return false
      versions.delete(id)
      return records.delete(id)
    },
    all: async () => [...records.values()].toSorted(order).map(clone),
    close: async () => {},
  }
}
