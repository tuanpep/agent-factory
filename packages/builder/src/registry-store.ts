export * as RegistryStore from "./registry-store"

import type { Audit } from "@xone/contracts/audit"
import type { Change } from "@xone/contracts/change"
import type { Preferences } from "@xone/contracts/preferences"
import { Registry } from "@xone/contracts/registry"
import { Settings } from "@xone/contracts/settings"

import { Hash } from "./hash"
import { Revision } from "./revision"

/** The three persisted platform configuration values kept in the `setting` table. */
export interface State {
  ceiling: Revision.Entry<string | null>
  preferences: Revision.Entry<Preferences.Info>
  settings: Revision.Entry<Settings.Info>
}

/** One immutable published version of a versioned registry item. */
export interface VersionRecord {
  itemID: string
  version: number
  spec: Record<string, unknown>
  hash: string
  changelog: string | null
  author: string
  createdAt: string
  /** True once the version is deprecated; deprecated versions stay readable. */
  deprecated?: boolean
  /** When the version was deprecated. Omitted while the version is active. */
  deprecatedAt?: string | null
}

/** Who publishes a version and when it must still match the head revision the caller read. */
export interface PublishOptions {
  author: string
  changelog?: string | null
  expectedRevision?: number
}

/** One movable label pointer on an item head. */
export interface LabelRecord {
  itemID: string
  label: string
  version: number
  updatedAt: string
  updatedBy: string
}

/** Who moves a label, and the pointer version it must still find for compare-and-swap. */
export interface PromoteOptions {
  actor?: string
  expectedVersion?: number
  reason?: string
  override?: boolean
}

/** Who deprecates a version and why. */
export interface DeprecateOptions {
  actor?: string
  reason?: string
}

/** The snapshotted spec for a version: a skill keeps its description next to its body and files. */
export function versionSnapshot(item: Registry.Item): Record<string, unknown> {
  if (item.kind === "skill")
    return structuredClone({
      description: item.description,
      body: item.spec.body,
      files: item.spec.files,
      ...Registry.skillTerms(item.spec),
    })
  return structuredClone(item.spec)
}

/** One user who maintains a registry item, in the order the item lists them. */
export interface MaintainerRecord {
  itemID: string
  userID: string
}

/** A private draft proposed against a published registry item version; approval publishes it. */
export interface ChangeRequestRecord {
  id: string
  itemID: string
  baseVersion: number
  revision: number
  state: Change.State
  title: string
  description: string
  spec: Registry.Input
  hash: string
  authorID: string
  authorName: string
  review: Change.Review | null
  conflicts?: Change.FieldError[]
  createdAt: string
  updatedAt: string
}

/** The gate a label movement must pass, set per item and label. */
export interface LabelGateRecord {
  itemID: string
  label: string
  gate: Registry.LabelGate
}

/** The draft an Agent Plugin entry was imported into, so that importing it again updates the same one. */
export interface PluginLink {
  plugin: string
  kind: "skill" | "mcp"
  /** The entry's name in the package. */
  name: string
  targetID: string
  version?: string
  source: string
  /** Hash of what the import wrote, and the draft revision it left. */
  digest: string
  revision: number
}

/** Thrown by the store when a change request write loses a revision race. */
export class ConflictError extends Error {
  override name = "RegistryChangeConflict"
}

/** A registry item's content hash. */
export function versionHash(item: Registry.Item): string {
  if (item.kind === "skill")
    return Hash.sha256({
      description: item.description,
      body: item.spec.body,
      ...Registry.skillTerms(item.spec),
      files: item.spec.files
        .map((entry) => ({ name: entry.name, hash: Hash.sha256(entry) }))
        .toSorted((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)),
    })
  return Hash.sha256(item.spec)
}

/** Where registry items and the ceiling choice live. Names are unique per kind, ignoring case. */
export interface Store {
  /** Oldest first. */
  list(): Promise<Registry.Item[]>
  entries(): Promise<Revision.Entry<Registry.Item>[]>
  create(item: Registry.Item): Promise<Revision.Entry<Registry.Item>>
  /** Compare-and-swap on `expectedRevision`; throws `Revision.ConflictError` with the latest entry when stale. */
  update(item: Registry.Item, expectedRevision: number): Promise<Revision.Entry<Registry.Item>>
  remove(id: string): Promise<void>
  /** Oldest first. */
  versions(itemID: string): Promise<VersionRecord[]>
  version(itemID: string, version: number): Promise<VersionRecord | undefined>
  /** Appends an immutable snapshot, moves `latest` to it, and records the release. */
  publish(itemID: string, options: PublishOptions): Promise<VersionRecord>
  /**
   * Moves a custom label pointer to a published version and records the promotion or rollback. Throws
   * `Revision.ConflictError` with the latest item when `expectedVersion` does not match the pointer. `latest` is
   * reserved for publishing.
   */
  promote(itemID: string, label: string, version: number, options?: PromoteOptions): Promise<Registry.Item>
  /** Marks a published version deprecated and records a release audit row. */
  deprecate(itemID: string, version: number, options?: DeprecateOptions): Promise<VersionRecord>
  /** Release audit rows for one item, oldest first. */
  releases(itemID: string): Promise<Audit.RegistryRelease[]>
  /** Stored maintainers for one item, oldest first by list order. */
  maintainers(itemID: string): Promise<string[]>
  /** Replaces an item's maintainers. */
  saveMaintainers(itemID: string, maintainers: string[]): Promise<void>
  /** Every registry change request, regardless of item. */
  changeRequests(): Promise<ChangeRequestRecord[]>
  /** Saves a change request; with `expectedRevision`, the stored revision must still match. */
  saveChangeRequest(record: ChangeRequestRecord, expectedRevision?: number): Promise<void>
  /** Every label gate, regardless of item. */
  labelGates(): Promise<LabelGateRecord[]>
  saveLabelGate(record: LabelGateRecord): Promise<void>
  pluginLinks(plugin: string): Promise<PluginLink[]>
  /** Inserts, or replaces the link with the same plugin, kind and name. */
  savePluginLink(link: PluginLink): Promise<void>
  /** The policy item that caps every agent, or null for the platform settings `permission`. */
  ceiling(): Promise<string | null>
  setCeiling(policyID: string | null, expectedRevision: number): Promise<Revision.Entry<string | null>>
  preferences(): Promise<Preferences.Info>
  setPreferences(preferences: Preferences.Info, expectedRevision: number): Promise<Revision.Entry<Preferences.Info>>
  /** Persisted platform behavior settings. */
  settings(): Promise<Settings.Info>
  setSettings(settings: Settings.Info, expectedRevision: number): Promise<Revision.Entry<Settings.Info>>
  /** Reads the ceiling, preferences and settings together with their current revisions. */
  state(): Promise<State>
  close(): Promise<void>
}

/** In-memory adapter: tests, when nothing should be kept. */
export function memory(): Store {
  const records = new Map<string, Revision.Entry<Registry.Item>>()
  const history = new Map<string, VersionRecord[]>()
  const pointers = new Map<string, Map<string, LabelRecord>>()
  const audit: Audit.RegistryRelease[] = []
  const maintainerRecords = new Map<string, string[]>()
  const changeRecords = new Map<string, ChangeRequestRecord>()
  const gates = new Map<string, LabelGateRecord>()
  const pluginLinks = new Map<string, PluginLink>()
  const config = {
    ceiling: { value: null as string | null, revision: 0 },
    preferences: { value: { pinnedAgentIDs: [] } as Preferences.Info, revision: 0 },
    settings: { value: Settings.Info.parse({}), revision: 0 },
  }
  const clone = <T>(value: T): T => structuredClone(value)
  const labelVersions = (itemID: string): Registry.Labels =>
    Object.fromEntries([...(pointers.get(itemID)?.values() ?? [])].map((row) => [row.label, row.version]))
  const withLabels = (item: Registry.Item): Registry.Item => ({ ...clone(item), labels: labelVersions(item.id) })
  const cloneItem = (entry: Revision.Entry<Registry.Item>) => ({
    value: withLabels(entry.value),
    revision: entry.revision,
  })
  const setPointer = (itemID: string, label: string, version: number, updatedAt: string, updatedBy: string) => {
    const map = pointers.get(itemID) ?? new Map<string, LabelRecord>()
    map.set(label, { itemID, label, version, updatedAt, updatedBy })
    pointers.set(itemID, map)
  }
  const writeSetting = <T>(
    entry: Revision.Entry<T>,
    next: T,
    expectedRevision: number,
    label: string,
  ): Revision.Entry<T> => {
    if (entry.revision !== expectedRevision) {
      throw new Revision.ConflictError(
        `${label} changed while saving`,
        entry.revision > 0 ? { value: clone(entry.value), revision: entry.revision } : undefined,
      )
    }
    entry.value = clone(next)
    entry.revision = expectedRevision + 1
    return { value: clone(entry.value), revision: entry.revision }
  }
  const state = (): State => ({
    ceiling: { value: config.ceiling.value, revision: config.ceiling.revision },
    preferences: { value: clone(config.preferences.value), revision: config.preferences.revision },
    settings: { value: clone(config.settings.value), revision: config.settings.revision },
  })
  return {
    pluginLinks: async (plugin) => clone([...pluginLinks.values()].filter((link) => link.plugin === plugin)),
    async savePluginLink(link) {
      pluginLinks.set(JSON.stringify([link.plugin, link.kind, link.name]), clone(link))
    },
    list: async () => [...records.values()].map((entry) => withLabels(entry.value)),
    entries: async () => [...records.values()].map(cloneItem),
    async create(item) {
      const entry = { value: clone(item), revision: 1 }
      records.set(item.id, entry)
      return cloneItem(entry)
    },
    async update(item, expectedRevision) {
      const current = records.get(item.id)
      if (!current || current.revision !== expectedRevision) {
        throw new Revision.ConflictError(
          `Registry item ${item.id} changed while saving`,
          current ? cloneItem(current) : undefined,
        )
      }
      const next = { value: clone(item), revision: current.revision + 1 }
      records.set(item.id, next)
      return cloneItem(next)
    },
    async remove(id) {
      records.delete(id)
      history.delete(id)
      pointers.delete(id)
      maintainerRecords.delete(id)
      for (const [key, record] of gates) if (record.itemID === id) gates.delete(key)
      for (const [changeID, change] of changeRecords) if (change.itemID === id) changeRecords.delete(changeID)
    },
    versions: async (itemID) => (history.get(itemID) ?? []).map(clone).toSorted((a, b) => a.version - b.version),
    async version(itemID, version) {
      const found = history.get(itemID)?.find((record) => record.version === version)
      return found && clone(found)
    },
    async publish(itemID, options) {
      const current = records.get(itemID)
      if (!current) throw new Revision.ConflictError(`Registry item ${itemID} does not exist`)
      if (options.expectedRevision !== undefined && current.revision !== options.expectedRevision) {
        throw new Revision.ConflictError(`Registry item ${itemID} changed while saving`, cloneItem(current))
      }
      const item = current.value
      const list = history.get(itemID) ?? []
      const previous = pointers.get(itemID)?.get("latest")?.version
      const record: VersionRecord = {
        itemID,
        version: Math.max(0, ...list.map((entry) => entry.version)) + 1,
        spec: versionSnapshot(item),
        hash: versionHash(item),
        changelog: options.changelog ?? null,
        author: options.author,
        createdAt: new Date().toISOString(),
      }
      list.push(record)
      history.set(itemID, list)
      setPointer(itemID, "latest", record.version, record.createdAt, options.author)
      audit.push({
        time: record.createdAt,
        actor: options.author,
        itemID,
        action: "published",
        ...(previous === undefined ? {} : { from: previous }),
        to: record.version,
      })
      return clone(record)
    },
    async promote(itemID, label, version, options = {}) {
      const current = records.get(itemID)
      if (!current) throw new Revision.ConflictError(`Registry item ${itemID} does not exist`)
      const name = Registry.Label.parse(label)
      if (!(history.get(itemID) ?? []).some((record) => record.version === version)) {
        throw new Error(`Registry item ${itemID} has no version ${version}`)
      }
      const existing = pointers.get(itemID)?.get(name)
      if (options.expectedVersion !== undefined && existing?.version !== options.expectedVersion) {
        throw new Revision.ConflictError(`Label '${name}' on registry item ${itemID} changed while moving`, {
          value: cloneItem(current).value,
          revision: current.revision,
        })
      }
      if (existing?.version === version) {
        if (options.override) {
          const now = new Date().toISOString()
          audit.push({
            time: now,
            actor: options.actor ?? "system",
            itemID,
            action: "promoted",
            label: name,
            ...(existing === undefined ? {} : { from: existing.version }),
            to: version,
            ...(options.reason ? { reason: options.reason } : {}),
            override: true,
          })
        }
        return withLabels(current.value)
      }
      const now = new Date().toISOString()
      const actor = options.actor ?? "system"
      setPointer(itemID, name, version, now, actor)
      audit.push({
        time: now,
        actor,
        itemID,
        action: existing !== undefined && version < existing.version ? "rolled_back" : "promoted",
        label: name,
        ...(existing === undefined ? {} : { from: existing.version }),
        to: version,
        ...(options.reason ? { reason: options.reason } : {}),
        ...(options.override ? { override: true } : {}),
      })
      return withLabels(current.value)
    },
    async deprecate(itemID, version, options = {}) {
      const current = records.get(itemID)
      if (!current) throw new Revision.ConflictError(`Registry item ${itemID} does not exist`)
      const list = history.get(itemID) ?? []
      const index = list.findIndex((record) => record.version === version)
      if (index < 0) throw new Error(`Registry item ${itemID} has no version ${version}`)
      const existing = list[index]!
      if (existing.deprecated || existing.deprecatedAt) return clone(existing)
      const now = new Date().toISOString()
      const actor = options.actor ?? "system"
      const updated: VersionRecord = { ...existing, deprecated: true, deprecatedAt: now }
      list[index] = updated
      history.set(itemID, list)
      audit.push({
        time: now,
        actor,
        itemID,
        action: "deprecated",
        to: version,
        ...(options.reason ? { reason: options.reason } : {}),
      })
      return clone(updated)
    },
    releases: async (itemID) => audit.filter((row) => row.itemID === itemID).map(clone),
    maintainers: async (itemID) => [...(maintainerRecords.get(itemID) ?? [])],
    async saveMaintainers(itemID, maintainers) {
      maintainerRecords.set(itemID, [...new Set(maintainers)])
    },
    changeRequests: async () => [...changeRecords.values()].map(clone),
    async saveChangeRequest(record, expectedRevision) {
      if (expectedRevision !== undefined) {
        const existing = changeRecords.get(record.id)
        if (!existing || existing.revision !== expectedRevision)
          throw new ConflictError(`Change request ${record.id} changed while saving`)
      }
      changeRecords.set(record.id, clone(record))
    },
    labelGates: async () => [...gates.values()].map(clone),
    async saveLabelGate(record) {
      gates.set(`${record.itemID}\0${record.label}`, clone(record))
    },
    ceiling: async () => config.ceiling.value,
    setCeiling: async (policyID, expectedRevision) =>
      writeSetting(config.ceiling, policyID, expectedRevision, "The policy ceiling"),
    preferences: async () => clone(config.preferences.value),
    setPreferences: async (preferences, expectedRevision) =>
      writeSetting(config.preferences, preferences, expectedRevision, "Chat preferences"),
    settings: async () => clone(config.settings.value),
    setSettings: async (settings, expectedRevision) =>
      writeSetting(config.settings, Settings.Info.parse(settings), expectedRevision, "Platform settings"),
    state: async () => state(),
    close: async () => {},
  }
}
