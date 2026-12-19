export * as RegistryStore from "./registry-store"

import type { Preferences } from "@xone/contracts/preferences"
import type { Registry } from "@xone/contracts/registry"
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
}

/** Who publishes a version and when it must still match the head revision the caller read. */
export interface PublishOptions {
  author: string
  changelog?: string | null
  expectedRevision?: number
}

/** The snapshotted spec for a version: a skill keeps its description next to its body and files. */
export function versionSnapshot(item: Registry.Item): Record<string, unknown> {
  if (item.kind === "mcp") throw new Error("MCP items are not versioned or hashed")
  if (item.kind === "skill")
    return structuredClone({ description: item.description, body: item.spec.body, files: item.spec.files })
  return structuredClone(item.spec)
}

/** A registry item's content hash; MCP items are never hashed. */
export function versionHash(item: Registry.Item): string {
  if (item.kind === "mcp") throw new Error("MCP items are not versioned or hashed")
  if (item.kind === "skill")
    return Hash.sha256({
      description: item.description,
      body: item.spec.body,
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
  /** Oldest first. Empty for MCP servers, which are never versioned. */
  versions(itemID: string): Promise<VersionRecord[]>
  version(itemID: string, version: number): Promise<VersionRecord | undefined>
  /** Appends an immutable snapshot of the item's current content. MCP servers are refused. */
  publish(itemID: string, options: PublishOptions): Promise<VersionRecord>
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
  const config = {
    ceiling: { value: null as string | null, revision: 0 },
    preferences: { value: { pinnedAgentIDs: [] } as Preferences.Info, revision: 0 },
    settings: { value: Settings.Info.parse({}), revision: 0 },
  }
  const clone = <T>(value: T): T => structuredClone(value)
  const cloneItem = (entry: Revision.Entry<Registry.Item>) => ({
    value: clone(entry.value),
    revision: entry.revision,
  })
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
    list: async () => [...records.values()].map((entry) => clone(entry.value)),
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
      if (item.kind === "mcp") throw new Error("MCP items are not versioned or hashed")
      const list = history.get(itemID) ?? []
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
      return clone(record)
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
