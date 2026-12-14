export * as RegistryStore from "./registry-store"

import type { Registry } from "@xone/contracts/registry"

/** Where registry items and the ceiling choice live. Names are unique per kind, ignoring case. */
export interface Store {
  /** Oldest first. */
  list(): Promise<Registry.Item[]>
  create(item: Registry.Item): Promise<void>
  update(item: Registry.Item): Promise<void>
  remove(id: string): Promise<void>
  /** The policy item that caps every agent, or null for xone.json's `permission`. */
  ceiling(): Promise<string | null>
  setCeiling(policyID: string | null): Promise<void>
  close(): Promise<void>
}

/** In-memory adapter: tests, when nothing should be kept. */
export function memory(): Store {
  const items = new Map<string, Registry.Item>()
  const state = { ceiling: null as string | null }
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
    close: async () => {},
  }
}
