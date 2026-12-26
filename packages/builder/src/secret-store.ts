export * as SecretStore from "./secret-store"

import { Revision } from "./revision"
import type { SecretBox } from "./secret-box"

/** One encrypted per-user secret. Only ciphertext and its metadata are stored. */
export interface Record {
  ownerID: string
  name: string
  sealed: SecretBox.Sealed
  createdAt: string
  updatedAt: string
  /** When the value was last read for use, to within an hour. */
  lastUsedAt?: string
}

export interface Store {
  list(ownerID: string): Promise<Record[]>
  get(ownerID: string, name: string): Promise<Record | undefined>
  create(record: Record): Promise<Revision.Entry<Record>>
  /** Compare-and-swap on `expectedRevision`; throws `Revision.ConflictError` with the latest entry when stale. */
  update(record: Record, expectedRevision: number): Promise<Revision.Entry<Record>>
  /** False when no secret has that owner and name. */
  remove(ownerID: string, name: string): Promise<boolean>
  /** Records a use without changing the revision; does nothing when the secret is gone. */
  touch(ownerID: string, name: string, at: string): Promise<void>
  all(): Promise<Record[]>
  entries(): Promise<Revision.Entry<Record>[]>
  close(): Promise<void>
}

export function memory(): Store {
  const records = new Map<string, Revision.Entry<Record>>()
  const key = (ownerID: string, name: string) => `${ownerID}:${name}`
  const clone = <T>(value: T): T => structuredClone(value)
  const cloneEntry = (entry: Revision.Entry<Record>): Revision.Entry<Record> => ({
    value: clone(entry.value),
    revision: entry.revision,
  })
  return {
    list: async (ownerID) =>
      [...records.values()]
        .filter((entry) => entry.value.ownerID === ownerID)
        .toSorted((a, b) => a.value.name.localeCompare(b.value.name))
        .map((entry) => clone(entry.value)),
    get: async (ownerID, name) => {
      const found = records.get(key(ownerID, name))
      return found ? clone(found.value) : undefined
    },
    async create(record) {
      const entry = { value: clone(record), revision: 1 }
      records.set(key(record.ownerID, record.name), entry)
      return cloneEntry(entry)
    },
    async touch(ownerID, name, at) {
      const found = records.get(key(ownerID, name))
      if (found) found.value.lastUsedAt = at
    },
    async update(record, expectedRevision) {
      const id = key(record.ownerID, record.name)
      const current = records.get(id)
      if (!current || current.revision !== expectedRevision) {
        throw new Revision.ConflictError(
          `Secret ${record.name} changed while saving`,
          current ? cloneEntry(current) : undefined,
        )
      }
      const { lastUsedAt } = current.value
      const value = { ...clone(record), ...(lastUsedAt === undefined ? {} : { lastUsedAt }) }
      const next = { value, revision: current.revision + 1 }
      records.set(id, next)
      return cloneEntry(next)
    },
    remove: async (ownerID, name) => records.delete(key(ownerID, name)),
    all: async () =>
      [...records.values()]
        .toSorted((a, b) => a.value.ownerID.localeCompare(b.value.ownerID) || a.value.name.localeCompare(b.value.name))
        .map((entry) => clone(entry.value)),
    entries: async () =>
      [...records.values()]
        .toSorted((a, b) => a.value.ownerID.localeCompare(b.value.ownerID) || a.value.name.localeCompare(b.value.name))
        .map(cloneEntry),
    close: async () => {},
  }
}
