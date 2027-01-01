export * as MemoryStore from "./memory-store"

import { Tool } from "@xone/agent/tool"
import { Id } from "@xone/contracts/id"
import { Memory } from "@xone/contracts/memory"

import { KnowledgeIndex } from "./knowledge-index"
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
  /**
   * For writes derived from earlier content, such as background extraction: when that content was current. The write
   * is refused if the user has since opted out, or deleted or corrected something in this namespace. For the agent's
   * own writes, `asOf` is when its run started, and only deletions and corrections outside that run count.
   */
  asOf?: string
  /**
   * The personal namespace this content came from, when it is written elsewhere (shared memory). Its owner's opt-out,
   * deletions and corrections apply to the write too.
   */
  subject?: string
}

export interface UpdateInput {
  text?: string
  kind?: Memory.Kind
  status?: Memory.Status
  source?: Memory.Source
  topic?: string | null
  expiresAt?: string | null
  pinned?: boolean
  shareable?: boolean
  /** As on `SaveOptions`. */
  asOf?: string
  subject?: string
  /** Apply only if the entry is still at this revision. */
  expectedRevision?: number
}

/** What currently limits writes into one namespace. */
export interface Revocation {
  optedOut: boolean
  /** When anyone last deleted or corrected something here, purged, or changed the memory preference. */
  revokedAt?: string
  /** As `revokedAt`, leaving out what an agent's own tools did. */
  personRevokedAt?: string
  /** The last time an agent's memory tool deleted or corrected something here, and in which run. */
  agentRevoked?: { at: string; runID?: string }
}

/** A write that consent, a later deletion or correction, or a newer revision does not allow. Nothing was stored. */
export class Refused extends Tool.Error {
  constructor(
    readonly reason: "opted_out" | "revoked" | "stale" | "forgotten" | "invalid_value" | "blocked" | "no_consent",
    message?: string,
  ) {
    super(message ?? REFUSALS[reason])
    this.name = "MemoryRefused"
  }
}

const REFUSALS = {
  opted_out: "Long-term memory is turned off for this user.",
  revoked: "Memory in this scope was deleted or corrected after this content was written.",
  stale: "This memory changed since it was read.",
  forgotten: "This memory was deleted and only a person can restore it.",
  invalid_value: "This is not an allowed preference.",
  blocked: "A guardrail blocked this memory.",
  no_consent: "The owner of this memory has not agreed to share it.",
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
  /**
   * With `query` on `list`: the query's vector, which makes the search hybrid. Only entries embedded by this model
   * are compared.
   */
  vector?: Embedding
}

/** A vector and the embedding model that made it. */
export interface Embedding {
  model: string
  vector: readonly number[]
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

/**
 * The long-term memory port: stored per namespace, readable only inside that namespace. `save` and `update` check
 * consent, `asOf` and the revision in the same step as the write, and throw `Refused`.
 */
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
  /**
   * Deletes every entry of this user in one step and returns how many were removed. The opt-out is reset, unless
   * `keepOptOut` is set for a user who is staying.
   */
  purgeUser(userID: string, options?: { keepOptOut?: boolean }): Promise<number>
  revocation(namespace: string, subject?: string): Promise<Revocation>
  /**
   * Active entries without a vector from this model, leaving out users who opted out: everywhere, or in one namespace.
   */
  pendingEmbeddings(model: string, namespace?: string): Promise<Record[]>
  /**
   * Stores the vector of one entry, checked in the same step: false, and nothing stored, unless the entry is still
   * active at this revision and its user has not opted out. A vector is dropped when the text changes, the entry stops
   * being active or is deleted, or its user opts out.
   */
  setEmbedding(id: string, revision: number, embedding: Embedding): Promise<boolean>
  all(): Promise<Record[]>
  close(): Promise<void>
}

const order = (a: Record, b: Record) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id)
const normalizeText = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase()
const agentSource: Memory.Source = { by: "agent" }

/**
 * Whether saving `text` under `topic` would repeat this entry. Two preference keys may hold the same value, so
 * entries under different topics stay apart.
 */
export const sameEntry = (record: Record, text: string, topic: string | undefined) =>
  normalizeText(record.text) === normalizeText(text) &&
  (record.topic === undefined || topic === undefined || record.topic === topic)

/** Consent to share covers the text the owner saw: changing the text withdraws it. */
export const sharedConsent = (current: Record, input: UpdateInput) =>
  input.shareable ??
  (input.text !== undefined && Memory.redact(input.text) !== current.text ? false : current.shareable)

type AgentRevocation = NonNullable<Revocation["agentRevoked"]>

/** Two agent revocations, the earlier first; a missing one counts as earliest. */
const byTime = (a?: AgentRevocation, b?: AgentRevocation) =>
  a !== undefined && (b === undefined || a.at > b.at) ? ([b, a] as const) : ([a, b] as const)

/**
 * Only one run's agent revocation is kept. When another run's is dropped, its time is returned so the caller can
 * keep it as a person's, which binds every run; otherwise the remaining run could save back what the other forgot.
 */
export const displaced = (dropped: AgentRevocation | undefined, kept: AgentRevocation | undefined) =>
  dropped !== undefined && dropped.runID !== kept?.runID ? dropped.at : undefined

/** The stricter of two scopes' limits, for a write that carries content from one into the other. */
export function mergeRevocations(left: Revocation, right: Revocation): Revocation {
  const latest = (a?: string, b?: string) =>
    [a, b]
      .filter((value) => value !== undefined)
      .toSorted()
      .at(-1)
  const revokedAt = latest(left.revokedAt, right.revokedAt)
  const [earlier, agentRevoked] = byTime(left.agentRevoked, right.agentRevoked)
  const personRevokedAt = latest(latest(left.personRevokedAt, right.personRevokedAt), displaced(earlier, agentRevoked))
  return {
    optedOut: left.optedOut || right.optedOut,
    ...(revokedAt === undefined ? {} : { revokedAt }),
    ...(personRevokedAt === undefined ? {} : { personRevokedAt }),
    ...(agentRevoked === undefined ? {} : { agentRevoked }),
  }
}

/** The user a namespace belongs to; undefined for shared agent memory. */
export const userOf = (namespace: string) => /^user:([^/]+)/.exec(namespace)?.[1]

/** Writes made without a person in front of them; they need the user's opt-in. */
const automated = (source: Memory.Source) => source.by === "agent" || source.by === "extractor"

/** Whether content that was current at `asOf` predates a deletion or correction. */
export const outdated = (state: Revocation, asOf: string) =>
  state.revokedAt !== undefined && Date.parse(state.revokedAt) >= Date.parse(asOf)

/** Whether what `writer` knew at `asOf` predates a deletion or correction that binds it. */
function superseded(state: Revocation, asOf: string, writer: Memory.Source) {
  const since = (at: string | undefined) => at !== undefined && Date.parse(at) >= Date.parse(asOf)
  if (writer.by !== "agent") return since(state.revokedAt)
  // A run may forget and then save again; what another run's tool did binds it like a person's change.
  const elsewhere = state.agentRevoked !== undefined && state.agentRevoked.runID !== writer.runID
  return since(state.personRevokedAt) || (elsewhere && since(state.agentRevoked?.at))
}

/** Commit check for a new entry; adapters call it in the same step as the insert. */
export function admitSave(state: Revocation, options: SaveOptions) {
  const writer = options.source ?? agentSource
  if (state.optedOut && automated(writer)) throw new Refused("opted_out")
  if (options.asOf === undefined) return
  if (state.optedOut) throw new Refused("opted_out")
  if (superseded(state, options.asOf, writer)) throw new Refused("revoked")
}

/** Commit check for a change; adapters call it in the same step as the write. Deleting needs no opt-in. */
export function admitUpdate(state: Revocation, current: Record, input: UpdateInput) {
  const writer = input.source
  const deletes = input.status === "invalid"
  if (state.optedOut && writer && automated(writer) && !deletes) throw new Refused("opted_out")
  if (input.asOf !== undefined && state.optedOut) throw new Refused("opted_out")
  if (input.asOf !== undefined && superseded(state, input.asOf, writer ?? agentSource)) throw new Refused("revoked")
  if (input.expectedRevision !== undefined && input.expectedRevision !== current.revision) throw new Refused("stale")
  if (writer && automated(writer) && current.status === "invalid" && (input.status ?? "invalid") !== "invalid")
    throw new Refused("forgotten")
}

/**
 * Whether a change deletes or corrects what was stored, so older content must not write here again. Extraction and
 * retention (a maintainer source without a person) do not count.
 */
export function revokes(current: Record, input: UpdateInput) {
  const writer = input.source
  if (writer?.by === "extractor" || (writer?.by === "maintainer" && writer.userID === undefined)) return false
  return (
    (input.status === "invalid" && current.status !== "invalid") ||
    (input.shareable === false && current.shareable) ||
    (input.text !== undefined && Memory.redact(input.text) !== current.text)
  )
}

/** In-memory adapter: tests and when nothing should be kept. */
export function memory(): Store {
  const records = new Map<string, Record>()
  const versions = new Map<string, Record[]>()
  const preferences = new Map<string, Memory.Preferences>()
  /** Revocation times only, never deleted text: by namespace, and by user for purges and preference changes. */
  const revokedNamespaces = new Map<string, string>()
  const revokedUsers = new Map<string, string>()
  const personRevoked = new Map<string, string>()
  const agentRevoked = new Map<string, { at: string; runID?: string }>()
  const embeddings = new Map<string, Embedding>()
  const optedOut = (namespace: string) => preferences.get(userOf(namespace) ?? "")?.optedOut ?? false
  // Nothing below awaits between reading this and writing, which makes each check and write one step.
  const scopeRevocation = (namespace: string): Revocation => {
    const userID = userOf(namespace)
    const userAt = userID === undefined ? undefined : revokedUsers.get(userID)
    const latest = (at: string | undefined) =>
      [at, userAt]
        .filter((value) => value !== undefined)
        .toSorted()
        .at(-1)
    const revokedAt = latest(revokedNamespaces.get(namespace))
    const personRevokedAt = latest(personRevoked.get(namespace))
    const byAgent = agentRevoked.get(namespace)
    return {
      optedOut: userID !== undefined && (preferences.get(userID)?.optedOut ?? false),
      ...(revokedAt === undefined ? {} : { revokedAt }),
      ...(personRevokedAt === undefined ? {} : { personRevokedAt }),
      ...(byAgent === undefined ? {} : { agentRevoked: byAgent }),
    }
  }
  const revocation = (namespace: string, subject?: string) =>
    subject === undefined || subject === namespace
      ? scopeRevocation(namespace)
      : mergeRevocations(scopeRevocation(namespace), scopeRevocation(subject))
  const revoke = (namespace: string, writer?: Memory.Source) => {
    const at = new Date().toISOString()
    revokedNamespaces.set(namespace, at)
    if (writer?.by !== "agent") return void personRevoked.set(namespace, at)
    const next = { at, ...(writer.runID === undefined ? {} : { runID: writer.runID }) }
    const lost = displaced(agentRevoked.get(namespace), next)
    if (lost !== undefined && lost > (personRevoked.get(namespace) ?? "")) personRevoked.set(namespace, lost)
    agentRevoked.set(namespace, next)
  }
  const drop = (record: Record) => {
    revoke(record.namespace)
    versions.delete(record.id)
    embeddings.delete(record.id)
    records.delete(record.id)
  }
  const setPreferences = (userID: string, optedOut: boolean) => {
    preferences.set(userID, { optedOut })
    if (optedOut)
      for (const record of records.values())
        if (Memory.ownedNamespace(record.namespace, userID)) embeddings.delete(record.id)
    revokedUsers.set(userID, new Date().toISOString())
  }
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
  const nearest = (found: readonly Record[], query: Embedding) =>
    found
      .flatMap((record) => {
        const stored = embeddings.get(record.id)
        if (stored?.model !== query.model) return []
        const similarity = KnowledgeIndex.cosine(stored.vector, query.vector)
        return similarity === undefined || similarity < KnowledgeIndex.MIN_SIMILARITY ? [] : [{ record, similarity }]
      })
      .toSorted((left, right) => right.similarity - left.similarity || order(left.record, right.record))
      .map(({ record }) => clone(record))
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
      admitSave(revocation(namespace, options.subject), options)
      const duplicate = [...records.values()].find(
        (record) =>
          record.namespace === namespace && record.status !== "invalid" && sameEntry(record, text, options.topic),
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
        shareable: false,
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
      admitUpdate(revocation(namespace, input.subject), current, input)
      if (revokes(current, input)) revoke(namespace, input.source)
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
        shareable: sharedConsent(current, input),
        revision: current.revision + 1,
        updatedAt: now,
      }
      if (next.topic === undefined) delete next.topic
      if (next.expiresAt === undefined) delete next.expiresAt
      if (next.status !== "active" || next.text !== current.text) embeddings.delete(id)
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
      const scoped = [...records.values()].filter((record) => matched(record, namespace, options))
      const found = search(scoped, options)
      const hybrid = options.query?.trim() && options.vector
      return limit(hybrid ? Search.fuse(found, nearest(scoped, hybrid)) : found, options)
    },
    async remove(namespace, id) {
      const record = records.get(id)
      if (!record || record.namespace !== namespace) return false
      drop(record)
      return true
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
      drop(record)
      return true
    },
    async preferences(userID) {
      return structuredClone(preferences.get(userID) ?? { optedOut: false })
    },
    async setPreferences(userID, input) {
      setPreferences(userID, input.optedOut)
      return { optedOut: input.optedOut }
    },
    async purgeUser(userID, options = {}) {
      const owned = [...records.values()].filter((record) => Memory.ownedNamespace(record.namespace, userID))
      owned.forEach(drop)
      setPreferences(userID, options.keepOptOut === true && (preferences.get(userID)?.optedOut ?? false))
      return owned.length
    },
    revocation: async (namespace, subject) => revocation(namespace, subject),
    async pendingEmbeddings(model, namespace) {
      return [...records.values()]
        .filter(
          (record) =>
            (namespace === undefined || record.namespace === namespace) &&
            record.status === "active" &&
            embeddings.get(record.id)?.model !== model &&
            !optedOut(record.namespace),
        )
        .toSorted(order)
        .map(clone)
    },
    async setEmbedding(id, revision, embedding) {
      const record = records.get(id)
      if (record?.revision !== revision || record.status !== "active" || optedOut(record.namespace)) return false
      if (!Search.usable(embedding.vector)) return false
      embeddings.set(id, structuredClone(embedding))
      return true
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
      if (seen.has(entry.id) || Memory.expired(entry)) continue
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
