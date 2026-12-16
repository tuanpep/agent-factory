export * as RegistryStore from "./registry-store"

import type { Preferences } from "@xone/contracts/preferences"
import type { Registry } from "@xone/contracts/registry"
import { Settings } from "@xone/contracts/settings"

/** Where registry items and the ceiling choice live. Names are unique per kind, ignoring case. */
export interface Store {
  /** Oldest first. */
  list(): Promise<Registry.Item[]>
  create(item: Registry.Item): Promise<void>
  update(item: Registry.Item): Promise<void>
  remove(id: string): Promise<void>
  /** The policy item that caps every agent, or null for the platform settings `permission`. */
  ceiling(): Promise<string | null>
  setCeiling(policyID: string | null): Promise<void>
  preferences(): Promise<Preferences.Info>
  setPreferences(preferences: Preferences.Info): Promise<void>
  /** Persisted platform behavior settings. */
  settings(): Promise<Settings.Info>
  setSettings(settings: Settings.Info): Promise<void>
  close(): Promise<void>
}

/** In-memory adapter: tests, when nothing should be kept. */
export function memory(): Store {
  const items = new Map<string, Registry.Item>()
  const state = {
    ceiling: null as string | null,
    preferences: { pinnedAgentIDs: [] } as Preferences.Info,
    settings: Settings.Info.parse({}),
  }
  const write = async (item: Registry.Item) => {
    items.set(item.id, structuredClone(item))
  }
  return {
    list: async () => structuredClone([...items.values()]),
    create: write,
    update: write,
    remove: async (id) => void items.delete(id),
    ceiling: async () => state.ceiling,
    setCeiling: async (policyID) => {
      state.ceiling = policyID
    },
    preferences: async () => structuredClone(state.preferences),
    setPreferences: async (preferences) => {
      state.preferences = structuredClone(preferences)
    },
    settings: async () => structuredClone(state.settings),
    setSettings: async (settings) => {
      state.settings = structuredClone(Settings.Info.parse(settings))
    },
    close: async () => {},
  }
}
