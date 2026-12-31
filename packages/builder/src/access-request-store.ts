export * as AccessRequestStore from "./access-request-store"

import type { AccessRequest } from "@xone/contracts/access-request"

/** One stored access request. `itemID` is the agent, toolbox or knowledge base that was asked for. */
export type Record = {
  id: string
  agentID: string
  requesterID: string
  reason: string
  need: AccessRequest.Need
  itemID: string
  state: AccessRequest.State
  decisionNote: string | null
  reviewerID: string | null
  createdAt: string
  decidedAt: string | null
}

/** A person allowed to open a private toolbox or knowledge base after an approved request. */
export type Reader = {
  kind: "toolbox" | "knowledge"
  itemID: string
  userID: string
}

export interface Store {
  get(id: string): Promise<Record | undefined>
  list(): Promise<Record[]>
  insert(record: Record): Promise<Record>
  save(record: Record): Promise<Record>
  readers(): Promise<Reader[]>
  addReader(reader: Reader): Promise<void>
  close(): Promise<void>
}

export function memory(): Store {
  const records = new Map<string, Record>()
  const readers = new Map<string, Reader>()
  const clone = <T>(value: T): T => structuredClone(value)
  const key = (reader: Reader) => `${reader.kind}:${reader.itemID}:${reader.userID}`
  return {
    get: async (id) => {
      const record = records.get(id)
      return record ? clone(record) : undefined
    },
    list: async () => [...records.values()].map(clone).toSorted((a, b) => a.id.localeCompare(b.id)),
    insert: async (record) => {
      if (records.has(record.id)) throw new Error(`Access request '${record.id}' is already stored`)
      records.set(record.id, clone(record))
      return clone(record)
    },
    save: async (record) => {
      if (!records.has(record.id)) throw new Error(`Access request '${record.id}' is not stored`)
      records.set(record.id, clone(record))
      return clone(record)
    },
    readers: async () => [...readers.values()].map(clone),
    addReader: async (reader) => {
      readers.set(key(reader), clone(reader))
    },
    close: async () => {},
  }
}
