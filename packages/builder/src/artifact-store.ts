export * as ArtifactStore from "./artifact-store"

import type { Artifact } from "@xone/contracts/artifact"

export interface Reservation {
  id: string
  runID: string
  step: number
  callID: string
  filename: string
  mediaType: string
  sizeBytes: number
  digest: string
}

type Status = "pending" | "ready" | "abandoned"

export interface Row extends Artifact.Info {
  digest: string
  status: Status
  writable: boolean
}

export interface SearchQuery {
  q?: string
  /** Earliest creation time, epoch milliseconds. */
  since?: number
  /** Only artifacts produced by these runs. Absent searches every run. */
  runIDs?: string[]
  limit?: number
  offset?: number
}

export interface SearchResult {
  items: { runID: string; artifact: Artifact.Info }[]
  total: number
}

export interface Scope {
  runID: string
  id: string
}

export interface Store {
  reserve(input: Reservation, expiresAt: number): Promise<Row>
  ready(runID: string, id: string, expiresAt: number, signal?: AbortSignal): Promise<boolean>
  list(runID: string): Promise<Artifact.Info[]>
  get(runID: string, id: string): Promise<Artifact.Info | undefined>
  search(query?: SearchQuery): Promise<SearchResult>
  abandon(graceMs: number): Promise<{ runID: string; id: string; ageMs: number }[]>
  /** Claim durable tombstones for deletion, revisiting them even after a successful delete. */
  due(recheckMs: number): Promise<Scope[]>
  /** Hides every artifact of these runs and blocks late finalization, returning the bytes to delete. */
  tombstone(runIDs: string[]): Promise<Scope[]>
  /** Removes index rows after their object bytes were removed. */
  remove(scopes: Scope[]): Promise<void>
}

export const BATCH = 100

/** In-memory adapter with an injectable database clock for lifecycle tests. */
export function memory(now = Date.now): Store {
  type Entry = {
    info: Artifact.Info
    runID: string
    digest: string
    status: Status
    created: number
    deadline: number
    recheckAt: number
  }
  const executions = new Map<string, Entry>()
  const ids = new Map<string, Entry>()

  return {
    async reserve(input, expiresAt) {
      const { id, runID, step, callID, filename, mediaType, sizeBytes, digest } = input
      const execution = JSON.stringify([runID, step, callID])
      const created = now()
      const entry = executions.get(execution) ?? {
        info: { id, filename, mediaType, sizeBytes, createdAt: new Date(created).toISOString() },
        runID,
        digest,
        status: "pending",
        created,
        deadline: expiresAt,
        recheckAt: 0,
      }
      executions.set(execution, entry)
      ids.set(entry.info.id, entry)
      return { ...entry.info, digest: entry.digest, status: entry.status, writable: now() < entry.deadline }
    },
    async ready(runID, id, expiresAt, signal) {
      const row = ids.get(id)
      if (
        signal?.aborted ||
        !row ||
        row.runID !== runID ||
        row.status !== "pending" ||
        now() >= Math.min(row.deadline, expiresAt)
      )
        return false
      row.status = "ready"
      return true
    },
    async list(runID) {
      return [...ids.values()].filter((row) => row.runID === runID && row.status === "ready").map((row) => row.info)
    },
    async get(runID, id) {
      const row = ids.get(id)
      return row?.runID === runID && row.status === "ready" ? row.info : undefined
    },
    async search(query = {}) {
      const term = query.q?.trim().toLowerCase() ?? ""
      const runIDs = query.runIDs === undefined ? undefined : new Set(query.runIDs)
      const matching = [...ids.values()]
        .filter(
          (row) =>
            row.status === "ready" &&
            (!term || row.info.filename.toLowerCase().includes(term)) &&
            (query.since === undefined || row.created >= query.since) &&
            (runIDs === undefined || runIDs.has(row.runID)),
        )
        .toSorted((a, b) => b.info.createdAt.localeCompare(a.info.createdAt) || b.info.id.localeCompare(a.info.id))
      const offset = query.offset ?? 0
      const limit = query.limit ?? 20
      return {
        items: matching.slice(offset, offset + limit).map((row) => ({ runID: row.runID, artifact: row.info })),
        total: matching.length,
      }
    },
    async abandon(graceMs) {
      const time = now()
      return [...ids.values()]
        .filter((row) => row.status === "pending" && row.deadline + graceMs <= time)
        .slice(0, BATCH)
        .map((row) => {
          row.status = "abandoned"
          return { runID: row.runID, id: row.info.id, ageMs: time - row.created }
        })
    },
    async due(recheckMs) {
      const time = now()
      return [...ids.values()]
        .filter((row) => row.status === "abandoned" && row.recheckAt <= time)
        .sort((a, b) => a.recheckAt - b.recheckAt)
        .slice(0, BATCH)
        .map((row) => {
          row.recheckAt = time + recheckMs
          return { runID: row.runID, id: row.info.id }
        })
    },
    async tombstone(runIDs) {
      const wanted = new Set(runIDs)
      return [...ids.values()]
        .filter((row) => wanted.has(row.runID))
        .map((row) => {
          row.status = "abandoned"
          return { runID: row.runID, id: row.info.id }
        })
    },
    async remove(scopes) {
      for (const scope of scopes) {
        const row = ids.get(scope.id)
        if (!row || row.runID !== scope.runID) continue
        ids.delete(scope.id)
        for (const [execution, entry] of executions) {
          if (entry === row) executions.delete(execution)
        }
      }
    },
  }
}
