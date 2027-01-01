export * as AgentRequestStore from "./agent-request-store"

import type { JobRequest } from "@xone/contracts/job-request"
import type { Promotion } from "@xone/contracts/promotion"

import { Revision } from "./revision"

/** A promotion as stored. The examples are already test cases in `candidate`; flags keep their excerpt. */
export type PromotionData = Pick<
  Promotion.Info,
  | "audience"
  | "ownerID"
  | "backupOwnerID"
  | "name"
  | "purpose"
  | "candidate"
  | "dropped"
  | "flags"
  | "warnings"
  | "contributions"
  | "results"
  | "note"
> & {
  /** Root digest of the frozen candidate, so what is published is what was reviewed. */
  digest: string
  /** The first version everyone may see. Set on approval; earlier ones stay private. */
  sharedVersion?: number
}

export type HiringData = Pick<JobRequest.Info, "description" | "agentID" | "riskTier" | "permissions" | "note">

interface Base {
  id: string
  requesterID: string
  revision: number
  reviewerID: string | null
  createdAt: string
  decidedAt: string | null
}

export type PromotionRecord = Base & {
  kind: "promotion"
  agentID: string
  state: Promotion.State
  data: PromotionData
}
export type HiringRecord = Base & { kind: "hiring"; agentID: null; state: JobRequest.State; data: HiringData }
export type Record = PromotionRecord | HiringRecord

export interface Store {
  get(id: string): Promise<Record | undefined>
  list(): Promise<Record[]>
  /** Refuses a second open promotion of one agent. */
  insert(record: Record): Promise<Record>
  /** Replaces the record when it is still at `expectedRevision`, and counts the revision up. */
  save(record: Record, expectedRevision: number): Promise<Record>
  close(): Promise<void>
}

export const OPEN: readonly string[] = ["pending", "changes"]

export function memory(): Store {
  const records = new Map<string, Record>()
  const clone = <T>(value: T): T => structuredClone(value)
  return {
    get: async (id) => {
      const record = records.get(id)
      return record ? clone(record) : undefined
    },
    list: async () => [...records.values()].map(clone).toSorted((a, b) => a.id.localeCompare(b.id)),
    insert: async (record) => {
      const open = [...records.values()].some(
        (other) => record.agentID !== null && other.agentID === record.agentID && OPEN.includes(other.state),
      )
      if (open) throw new Revision.ConflictError("This agent already has an open request", undefined)
      records.set(record.id, clone(record))
      return clone(record)
    },
    save: async (record, expectedRevision) => {
      const current = records.get(record.id)
      if (!current || current.revision !== expectedRevision)
        throw new Revision.ConflictError(
          "The request changed; reload and retry.",
          current ? { value: clone(current), revision: current.revision } : undefined,
        )
      const next = { ...record, revision: expectedRevision + 1 } as Record
      records.set(record.id, clone(next))
      return clone(next)
    },
    close: async () => {},
  }
}
