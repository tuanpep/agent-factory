export * as ConnectionStore from "./connection-store"

import type { Connection } from "@xone/contracts/connection"

import { Revision } from "./revision"
import type { SecretBox } from "./secret-box"

/** Write-only connection values, each sealed through the existing secret box. */
export interface Sealed {
  clientSecret: SecretBox.Sealed | null
  accessToken: SecretBox.Sealed | null
  refreshToken: SecretBox.Sealed | null
}

export type SealedField = keyof Sealed

/**
 * One connection for a toolbox auth scheme. Metadata is plain; secret references point at the per-user secret
 * store and OAuth client secrets/tokens are sealed ciphertext only.
 */
export interface Record {
  id: string
  toolboxID: string
  authSchemeID: string
  scope: Connection.Scope
  status: Connection.Status
  /** Owning user of a personal connection; null for a shared connection. */
  ownerID: string | null
  /** User whose per-user secret store holds `secret`; migrated legacy shared connections keep the version owner. */
  secretOwnerID: string | null
  /** Whether a migrated legacy credential may still fall back to environment secrets. */
  envFallback: boolean
  /** Secret name for apiKey, bearer and basic connections; null for OAuth token connections. */
  secret: string | null
  clientID: string | null
  sealed: Sealed
  scopes: string[]
  tokenExpiresAt: string | null
  fingerprint: Connection.Fingerprint
  disabled: boolean
  createdAt: string
  updatedAt: string
}

export interface Filter {
  toolboxID?: string
  authSchemeID?: string
  scope?: Connection.Scope
  /** Omit to match any owner; `null` matches shared connections. */
  ownerID?: string | null
}

export interface Store {
  list(filter?: Filter): Promise<Record[]>
  entries(): Promise<Revision.Entry<Record>[]>
  get(id: string): Promise<Record | undefined>
  /** The oldest connection matching every provided filter field, if any. */
  find(filter: Filter): Promise<Record | undefined>
  create(record: Record): Promise<Revision.Entry<Record>>
  /** Compare-and-swap on `expectedRevision`; throws `Revision.ConflictError` with the latest entry when stale. */
  update(record: Record, expectedRevision: number): Promise<Revision.Entry<Record>>
  /** False when no connection has that ID. */
  remove(id: string): Promise<boolean>
  close(): Promise<void>
}

/** Seal one write-only connection value with its location (connection, owner and field) bound as AAD. */
export function seal(
  box: SecretBox.Box,
  record: Pick<Record, "id" | "ownerID">,
  field: SealedField,
  plaintext: string,
): Promise<SecretBox.Sealed> {
  return box.seal(record.id, location(record, field), plaintext, "connection")
}

/** Open one sealed connection value; ciphertext moved to another connection, owner or field is refused. */
export function open(
  box: SecretBox.Box,
  record: Pick<Record, "id" | "ownerID">,
  field: SealedField,
  sealed: SecretBox.Sealed,
): Promise<string> {
  return box.open(record.id, location(record, field), sealed, "connection")
}

function location(record: Pick<Record, "ownerID">, field: SealedField) {
  return `${record.ownerID ?? "shared"}:${field}`
}

export function memory(): Store {
  const records = new Map<string, Revision.Entry<Record>>()
  const clone = <T>(value: T): T => structuredClone(value)
  const cloneEntry = (entry: Revision.Entry<Record>): Revision.Entry<Record> => ({
    value: clone(entry.value),
    revision: entry.revision,
  })
  const matches = (record: Record, filter: Filter) =>
    (filter.toolboxID === undefined || record.toolboxID === filter.toolboxID) &&
    (filter.authSchemeID === undefined || record.authSchemeID === filter.authSchemeID) &&
    (filter.scope === undefined || record.scope === filter.scope) &&
    (filter.ownerID === undefined || record.ownerID === filter.ownerID)
  const sorted = () => [...records.values()].toSorted((a, b) => a.value.id.localeCompare(b.value.id))
  return {
    list: async (filter = {}) =>
      sorted()
        .filter((entry) => matches(entry.value, filter))
        .map((entry) => clone(entry.value)),
    entries: async () => sorted().map(cloneEntry),
    get: async (id) => {
      const found = records.get(id)
      return found ? clone(found.value) : undefined
    },
    find: async (filter) => {
      const found = sorted().find((entry) => matches(entry.value, filter))
      return found ? clone(found.value) : undefined
    },
    async create(record) {
      const taken = sorted().find(
        ({ value }) =>
          value.toolboxID === record.toolboxID &&
          value.authSchemeID === record.authSchemeID &&
          value.scope === record.scope &&
          value.ownerID === record.ownerID,
      )
      if (taken) throw new Revision.ConflictError("A connection for this scheme already exists", cloneEntry(taken))
      const entry = { value: clone(record), revision: 1 }
      records.set(record.id, entry)
      return cloneEntry(entry)
    },
    async update(record, expectedRevision) {
      const current = records.get(record.id)
      if (!current || current.revision !== expectedRevision) {
        throw new Revision.ConflictError(
          `Connection ${record.id} changed while saving`,
          current ? cloneEntry(current) : undefined,
        )
      }
      const next = { value: clone(record), revision: current.revision + 1 }
      records.set(record.id, next)
      return cloneEntry(next)
    },
    remove: async (id) => records.delete(id),
    close: async () => {},
  }
}
