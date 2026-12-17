export * as ProviderStore from "./provider-store"

import type { Provider } from "@xone/contracts/provider"

import { Revision } from "./revision"
import type { SecretBox } from "./secret-box"

/** One Studio-managed model provider: its public settings and its sealed API key. */
export interface Record {
  info: Provider.Info
  sealed: SecretBox.Sealed
}

export interface Store {
  list(): Promise<Record[]>
  entries(): Promise<Revision.Entry<Record>[]>
  get(id: string): Promise<Record | undefined>
  create(record: Record): Promise<Revision.Entry<Record>>
  /** Compare-and-swap on `expectedRevision`; throws `Revision.ConflictError` with the latest entry when stale. */
  update(record: Record, expectedRevision: number): Promise<Revision.Entry<Record>>
  /** False when no provider has that ID. */
  remove(id: string): Promise<boolean>
  close(): Promise<void>
}

/** In-memory adapter: tests, when nothing should be kept. */
export function memory(): Store {
  const records = new Map<string, Revision.Entry<Record>>()
  const order = (a: Revision.Entry<Record>, b: Revision.Entry<Record>) =>
    a.value.info.name.toLowerCase().localeCompare(b.value.info.name.toLowerCase()) ||
    a.value.info.id.localeCompare(b.value.info.id)
  const clone = (entry: Revision.Entry<Record>): Revision.Entry<Record> => ({
    value: structuredClone(entry.value),
    revision: entry.revision,
  })
  return {
    list: async () => [...records.values()].toSorted(order).map((entry) => structuredClone(entry.value)),
    entries: async () => [...records.values()].toSorted(order).map(clone),
    get: async (id) => {
      const found = records.get(id)
      return found ? structuredClone(found.value) : undefined
    },
    async create(record) {
      const entry = { value: structuredClone(record), revision: 1 }
      records.set(record.info.id, entry)
      return clone(entry)
    },
    async update(record, expectedRevision) {
      const current = records.get(record.info.id)
      if (!current || current.revision !== expectedRevision) {
        throw new Revision.ConflictError(
          `Model provider ${record.info.id} changed while saving`,
          current ? clone(current) : undefined,
        )
      }
      const next = { value: structuredClone(record), revision: current.revision + 1 }
      records.set(record.info.id, next)
      return clone(next)
    },
    remove: async (id) => records.delete(id),
    close: async () => {},
  }
}
