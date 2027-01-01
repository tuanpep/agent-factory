export * as AgentRecordStore from "./agent-record-store"

import type { AgentRecord } from "@xone/contracts/agent-record"

import { Revision } from "./revision"

/** Where agent records live. One row per agent, beside the versioned definition. */
export interface Store {
  get(agentID: string): Promise<AgentRecord.Info | undefined>
  /** Oldest agent ID first. */
  list(): Promise<AgentRecord.Info[]>
  /** Stores the record when the agent has none. Returns the stored record. */
  insertIfAbsent(record: AgentRecord.Info): Promise<AgentRecord.Info>
  /** Replaces the record when it is still at `expectedRevision`. */
  save(record: AgentRecord.Info, expectedRevision: number): Promise<AgentRecord.Info>
  remove(agentID: string): Promise<void>
  close(): Promise<void>
}

export function memory(): Store {
  const records = new Map<string, AgentRecord.Info>()
  const clone = (record: AgentRecord.Info): AgentRecord.Info => structuredClone(record)
  return {
    get: async (agentID) => {
      const record = records.get(agentID)
      return record ? clone(record) : undefined
    },
    list: async () => [...records.values()].map(clone).toSorted((a, b) => a.agentID.localeCompare(b.agentID)),
    insertIfAbsent: async (record) => {
      const existing = records.get(record.agentID)
      if (existing) return clone(existing)
      records.set(record.agentID, clone(record))
      return clone(record)
    },
    save: async (record, expectedRevision) => {
      const existing = records.get(record.agentID)
      if (!existing || existing.revision !== expectedRevision)
        throw new Revision.ConflictError(
          `Agent record '${record.agentID}' changed while saving`,
          existing ? { value: clone(existing), revision: existing.revision } : undefined,
        )
      const next = { ...record, revision: expectedRevision + 1 }
      records.set(record.agentID, clone(next))
      return clone(next)
    },
    remove: async (agentID) => {
      records.delete(agentID)
    },
    close: async () => {},
  }
}
