export * as RegistryStore from "./registry-store"

import type { Preferences } from "@xone/contracts/preferences"
import type { Registry } from "@xone/contracts/registry"
import { Settings } from "@xone/contracts/settings"

import { Revision } from "./revision"

/** The three persisted platform configuration values kept in the `setting` table. */
export interface State {
  ceiling: Revision.Entry<string | null>
  preferences: Revision.Entry<Preferences.Info>
  settings: Revision.Entry<Settings.Info>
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
    remove: async (id) => void records.delete(id),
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
