export * as ProviderStore from "./provider-store"

import type { Provider } from "@xone/contracts/provider"

import type { SecretBox } from "./secret-box"

/** One Studio-managed model provider: its public settings and its sealed API key. */
export interface Record {
  info: Provider.Info
  sealed: SecretBox.Sealed
}

export interface Store {
  list(): Promise<Record[]>
  get(id: string): Promise<Record | undefined>
  put(record: Record): Promise<void>
  /** False when no provider has that ID. */
  remove(id: string): Promise<boolean>
  close(): Promise<void>
}

/** In-memory adapter: tests, when nothing should be kept. */
export function memory(): Store {
  const records = new Map<string, Record>()
  const order = (a: Record, b: Record) =>
    a.info.name.toLowerCase().localeCompare(b.info.name.toLowerCase()) || a.info.id.localeCompare(b.info.id)
  return {
    list: async () => [...records.values()].toSorted(order).map((record) => structuredClone(record)),
    get: async (id) => {
      const found = records.get(id)
      return found ? structuredClone(found) : undefined
    },
    put: async (record) => void records.set(record.info.id, structuredClone(record)),
    remove: async (id) => records.delete(id),
    close: async () => {},
  }
}
