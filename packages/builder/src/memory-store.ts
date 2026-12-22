export * as MemoryStore from "./memory-store"

import { Id } from "@xone/contracts/id"
import { Memory } from "@xone/contracts/memory"

import { Search } from "./memory-store/search"

/** One stored memory. Namespaces isolate users and agents: `user:<id>`, `user:<id>/agent:<id>` or `agent:<id>`. */
export type Record = Memory.Info

export interface SaveOptions {
  kind?: Memory.Kind
  status?: Memory.Status
  source?: Memory.Source
  topic?: string
  expiresAt?: string
  pinned?: boolean
}

export interface UpdateInput {
  text?: string
  kind?: Memory.Kind
  status?: Memory.Status
  source?: Memory.Source
  topic?: string | null
  expiresAt?: string | null
  pinned?: boolean
}

export interface ListOptions {
  /** Full-text keyword search on the memory text; matches any query word, most relevant first. */
  query?: string
  /** At most this many entries; with `query`, the most relevant, otherwise newest first. */
  limit?: number
  /** Only entries of this kind. */
  kind?: Memory.Kind
  /** Only entries with this status; `"all"` includes invalid entries. By default invalid entries are left out. */
  status?: Memory.Status | "all"
  /** Include invalid entries with the default status filter. */
  includeInvalid?: boolean
  /** With `listOwned`, return every entry revision that this run produced, ignoring the status filter. */
  runID?: string
}

/** How many relevant facts and recent episodes a recall adds after preferences and instructions. */
export const RECALL_FACTS = 5
export const RECALL_EPISODES = 2

export interface RecallOptions {
  /** The run's task, used to search facts for relevance. */
  task?: string
  /** Maximum total characters of returned entry text; defaults to `Memory.DEFAULT_BUDGET_CHARS`. */
  budgetChars?: number
  /** `relevant` uses priority tiers and task search; `recent` simply returns the newest active entries. */
  mode?: Memory.RecallMode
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
  /** Per-user memory preference: opting out stops recall and memory tools for that account. */
  preferences(userID: string): Promise<Memory.Preferences>
  setPreferences(userID: string, input: Memory.PreferencesInput): Promise<Memory.Preferences>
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
  const preferences = new Map<string, Memory.Preferences>()
  const clone = (record: Record): Record => structuredClone(record)
  const visible = (record: Record, options: ListOptions) => {
    if (options.status === "all") return true
    if (options.status !== undefined) return record.status === options.status
    return options.includeInvalid === true || record.status !== "invalid"
  }
  const matched = (record: Record, namespace: string, options: ListOptions) =>
    record.namespace === namespace &&
    visible(record, options) &&
    (options.kind === undefined || record.kind === options.kind)
  const search = (found: readonly Record[], options: ListOptions) => {
    const query = options.query?.trim() ?? ""
    if (!query) return found.toSorted(order).map(clone)
    const wanted = Search.terms(query)
    if (!wanted.length) return []
    return found
      .flatMap((record) => {
        const score = Search.score(record.text, wanted)
        return score === undefined ? [] : [{ record, score }]
      })
      .toSorted((left, right) => right.score - left.score || order(left.record, right.record))
      .map(({ record }) => clone(record))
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
        pinned: options.pinned ?? false,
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
        ...(input.pinned === undefined ? {} : { pinned: input.pinned }),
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
      const found = search(
        [...records.values()].filter((record) => matched(record, namespace, options)),
        options,
      )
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
      const found = search(
        [...records.values()].filter(
          (record) =>
            Memory.ownedNamespace(record.namespace, userID) &&
            visible(record, options) &&
            (options.kind === undefined || record.kind === options.kind),
        ),
        options,
      )
      return limit(found, options)
    },
    async removeOwned(userID, id) {
      const record = records.get(id)
      if (!record || !Memory.ownedNamespace(record.namespace, userID)) return false
      versions.delete(id)
      return records.delete(id)
    },
    async preferences(userID) {
      return structuredClone(preferences.get(userID) ?? { optedOut: false })
    },
    async setPreferences(userID, input) {
      const next: Memory.Preferences = { optedOut: input.optedOut }
      preferences.set(userID, next)
      return structuredClone(next)
    },
    all: async () => [...records.values()].toSorted(order).map(clone),
    close: async () => {},
  }
}

/**
 * Selects active memory for prompt injection within a character budget. Relevant recall puts preferences and
 * instructions first, then task-matched facts, then the latest episodes in a user_agent namespace; recent recall
 * simply returns the newest active entries.
 */
export async function recall(store: Store, namespace: string, options: RecallOptions = {}): Promise<Record[]> {
  const budget = options.budgetChars ?? Memory.DEFAULT_BUDGET_CHARS
  const mode = options.mode ?? "relevant"
  const selected: Record[] = []
  const seen = new Set<string>()
  let used = 0
  const add = (entries: readonly Record[], always = false) => {
    for (const entry of entries) {
      if (seen.has(entry.id)) continue
      if (!always && used + entry.text.length > budget) continue
      seen.add(entry.id)
      selected.push(entry)
      used += entry.text.length
    }
  }
  // Pinned active entries are always injected first, regardless of task match, recall mode or budget.
  const pinned = (await store.list(namespace, { status: "active" })).filter((entry) => entry.pinned)
  add(pinned, true)
  if (mode === "recent") {
    add(await store.list(namespace, { status: "active" }))
    return selected
  }
  // A task with no keyword-matched facts falls back to the newest facts so memories are still injected.
  const facts = (async () => {
    const task = options.task?.trim()
    if (!task) return store.list(namespace, { status: "active", kind: "fact", limit: RECALL_FACTS })
    const matched = await store.list(namespace, { status: "active", kind: "fact", query: task, limit: RECALL_FACTS })
    if (matched.length) return matched
    return store.list(namespace, { status: "active", kind: "fact", limit: RECALL_FACTS })
  })()
  const [preferences, instructions, recalledFacts, episodes] = await Promise.all([
    store.list(namespace, { status: "active", kind: "preference" }),
    store.list(namespace, { status: "active", kind: "instruction" }),
    facts,
    isUserAgent(namespace)
      ? store.list(namespace, { status: "active", kind: "episode", limit: RECALL_EPISODES })
      : Promise.resolve([]),
  ])
  add([...preferences, ...instructions].toSorted(order))
  add(recalledFacts)
  add(episodes)
  return selected
}

const isUserAgent = (namespace: string) => namespace.startsWith("agent:") || namespace.includes("/agent:")
