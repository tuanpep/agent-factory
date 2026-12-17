export * as SecretStore from "./secret-store"

import type { SecretBox } from "./secret-box"

/** One encrypted per-user secret. Only ciphertext and its metadata are stored. */
export interface Record {
  ownerID: string
  name: string
  sealed: SecretBox.Sealed
  createdAt: string
  updatedAt: string
}

export interface Store {
  list(ownerID: string): Promise<Record[]>
  get(ownerID: string, name: string): Promise<Record | undefined>
  put(record: Record): Promise<void>
  /** False when no secret has that owner and name. */
  remove(ownerID: string, name: string): Promise<boolean>
  all(): Promise<Record[]>
  close(): Promise<void>
}

export function memory(): Store {
  const records = new Map<string, Record>()
  const key = (ownerID: string, name: string) => `${ownerID}:${name}`
  const clone = <T>(value: T): T => structuredClone(value)
  return {
    list: async (ownerID) =>
      [...records.values()]
        .filter((record) => record.ownerID === ownerID)
        .toSorted((a, b) => a.name.localeCompare(b.name))
        .map(clone),
    get: async (ownerID, name) => {
      const found = records.get(key(ownerID, name))
      return found ? clone(found) : undefined
    },
    put: async (record) => void records.set(key(record.ownerID, record.name), clone(record)),
    remove: async (ownerID, name) => records.delete(key(ownerID, name)),
    all: async () =>
      [...records.values()]
        .toSorted((a, b) => a.ownerID.localeCompare(b.ownerID) || a.name.localeCompare(b.name))
        .map(clone),
    close: async () => {},
  }
}
