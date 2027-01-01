export * as ArtifactStore from "./artifact-store"

import type { Artifact } from "@xone/contracts/artifact"

export interface Reservation {
  id: string
  runID: string
  /** Conversation the run belongs to, when any; artifacts in one session share a workspace. */
  sessionID?: string | null
  step: number
  callID: string
  filename: string
  mediaType: string
  sizeBytes: number
  digest: string
}

export interface SessionFileReservation {
  id: string
  sessionID: string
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
  /** Conversation the run belonged to when the artifact was written. */
  sessionID?: string | null
}

export interface SessionFileScope {
  sessionID: string
  id: string
}

/** One stored file, wherever it hangs: a run's artifact or a conversation's upload. */
export interface FileRef {
  id: string
  runID?: string
  sessionID?: string
  filename: string
  sizeBytes: number
  createdAt: string
}

export interface Store {
  /** Every file that can be read, for the retention policy. */
  inventory(): Promise<FileRef[]>
  reserve(input: Reservation, expiresAt: number): Promise<Row>
  ready(runID: string, id: string, expiresAt: number, signal?: AbortSignal): Promise<boolean>
  list(runID: string): Promise<Artifact.Info[]>
  get(runID: string, id: string): Promise<Artifact.Info | undefined>
  /** Finds a ready artifact by its globally unique ID, across runs. */
  locate(id: string): Promise<{ runID: string; artifact: Artifact.Info } | undefined>
  /** Resolves the conversation a run belongs to, when this store can see runs. */
  sessionOf?(runID: string): Promise<string | null | undefined>
  /** Ready artifacts across every run of one session. */
  listSessionArtifacts(sessionID: string): Promise<{ runID: string; artifact: Artifact.Info }[]>
  search(query?: SearchQuery): Promise<SearchResult>
  abandon(graceMs: number): Promise<{ runID: string; id: string; ageMs: number }[]>
  /** Claim durable tombstones for deletion, revisiting them even after a successful delete. */
  due(recheckMs: number): Promise<Scope[]>
  /** Hides every artifact of these runs and blocks late finalization, returning the bytes to delete. */
  tombstone(runIDs: string[]): Promise<Scope[]>
  /** Removes index rows after their object bytes were removed. */
  remove(scopes: Scope[]): Promise<void>
  /** Ready artifacts and session files created before `before` (epoch ms), oldest first, up to `BATCH` each. */
  expired(before: number): Promise<{ artifacts: Scope[]; sessionFiles: SessionFileScope[] }>
  /** Records an uploaded file in a session's workspace. */
  saveSessionFile(input: SessionFileReservation): Promise<Artifact.Info>
  listSessionFiles(sessionID: string): Promise<Artifact.Info[]>
  getSessionFile(sessionID: string, id: string): Promise<Artifact.Info | undefined>
  /** Hides uploaded files in the requested sessions and records them for cleanup. */
  tombstoneSessionFiles(sessionIDs: string[]): Promise<SessionFileScope[]>
  /** Rotate up to `BATCH` tombstoned uploads to the back of the cleanup queue and return them. */
  dueSessionFiles(): Promise<SessionFileScope[]>
  removeSessionFiles(scopes: SessionFileScope[]): Promise<void>
}

export const BATCH = 100

/** In-memory adapter with an injectable database clock for lifecycle tests. */
export function memory(now = Date.now): Store {
  type Entry = {
    info: Artifact.Info
    runID: string
    sessionID: string | null
    digest: string
    status: Status
    created: number
    deadline: number
    recheckAt: number
  }
  type SessionFileEntry = {
    info: Artifact.Info
    sessionID: string
    digest: string
    created: number
    cleanupOrder?: number
  }
  let cleanupOrder = 0
  const executions = new Map<string, Entry>()
  const ids = new Map<string, Entry>()
  const sessionFiles = new Map<string, SessionFileEntry>()
  const nextVersion = (sessionID: string | null, runID: string, filename: string) => {
    const versions = [
      ...[...ids.values()]
        .filter(
          (row) =>
            row.info.filename === filename &&
            (sessionID === null ? row.sessionID === null && row.runID === runID : row.sessionID === sessionID),
        )
        .map((row) => row.info.version),
      ...[...sessionFiles.values()]
        .filter((entry) => sessionID !== null && entry.sessionID === sessionID && entry.info.filename === filename)
        .map((entry) => entry.info.version),
    ]
    return Math.max(0, ...versions) + 1
  }

  const iso = (time: number) => new Date(time).toISOString()
  return {
    inventory: async () => [
      ...[...ids.values()]
        .filter((row) => row.status === "ready")
        .map((row) => ({
          id: row.info.id,
          runID: row.runID,
          ...(row.sessionID ? { sessionID: row.sessionID } : {}),
          filename: row.info.filename,
          sizeBytes: row.info.sizeBytes,
          createdAt: iso(row.created),
        })),
      ...[...sessionFiles.values()]
        .filter((entry) => entry.cleanupOrder === undefined)
        .map((entry) => ({
          id: entry.info.id,
          sessionID: entry.sessionID,
          filename: entry.info.filename,
          sizeBytes: entry.info.sizeBytes,
          createdAt: iso(entry.created),
        })),
    ],
    async reserve(input, expiresAt) {
      const { id, runID, step, callID, filename, mediaType, sizeBytes, digest } = input
      const execution = JSON.stringify([runID, step, callID])
      const existing = executions.get(execution)
      const created = now()
      const entry = existing ?? {
        info: {
          id,
          filename,
          mediaType,
          sizeBytes,
          version: nextVersion(input.sessionID ?? null, runID, filename),
          createdAt: new Date(created).toISOString(),
        },
        runID,
        sessionID: input.sessionID ?? null,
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
    async locate(id) {
      const row = ids.get(id)
      return row?.status === "ready" ? { runID: row.runID, artifact: row.info } : undefined
    },
    async listSessionArtifacts(sessionID) {
      return [...ids.values()]
        .filter((row) => row.sessionID === sessionID && row.status === "ready")
        .map((row) => ({ runID: row.runID, artifact: row.info }))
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
          return { runID: row.runID, id: row.info.id, sessionID: row.sessionID }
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
    async expired(before) {
      return {
        artifacts: [...ids.values()]
          .filter((row) => row.status === "ready" && row.created < before)
          .toSorted((a, b) => a.created - b.created || a.info.id.localeCompare(b.info.id))
          .slice(0, BATCH)
          .map((row) => ({ runID: row.runID, id: row.info.id, sessionID: row.sessionID })),
        sessionFiles: [...sessionFiles.values()]
          .filter((entry) => entry.cleanupOrder === undefined && entry.created < before)
          .toSorted((a, b) => a.created - b.created || a.info.id.localeCompare(b.info.id))
          .slice(0, BATCH)
          .map((entry) => ({ sessionID: entry.sessionID, id: entry.info.id })),
      }
    },
    async saveSessionFile(input) {
      const created = now()
      const info: Artifact.Info = {
        id: input.id,
        filename: input.filename,
        mediaType: input.mediaType,
        sizeBytes: input.sizeBytes,
        version: nextVersion(input.sessionID, "", input.filename),
        createdAt: new Date(created).toISOString(),
      }
      sessionFiles.set(input.id, { info, sessionID: input.sessionID, digest: input.digest, created })
      return info
    },
    async listSessionFiles(sessionID) {
      return [...sessionFiles.values()]
        .filter((entry) => entry.sessionID === sessionID && entry.cleanupOrder === undefined)
        .map((entry) => entry.info)
    },
    async getSessionFile(sessionID, id) {
      const entry = sessionFiles.get(id)
      return entry?.sessionID === sessionID && entry.cleanupOrder === undefined ? entry.info : undefined
    },
    async tombstoneSessionFiles(sessionIDs) {
      const wanted = new Set(sessionIDs)
      return [...sessionFiles.values()]
        .filter((entry) => wanted.has(entry.sessionID))
        .map((entry) => {
          entry.cleanupOrder ??= ++cleanupOrder
          return { sessionID: entry.sessionID, id: entry.info.id }
        })
    },
    async dueSessionFiles() {
      return [...sessionFiles.values()]
        .filter((entry) => entry.cleanupOrder !== undefined)
        .toSorted((a, b) => a.cleanupOrder! - b.cleanupOrder!)
        .slice(0, BATCH)
        .map((entry) => {
          entry.cleanupOrder = ++cleanupOrder
          return { sessionID: entry.sessionID, id: entry.info.id }
        })
    },
    async removeSessionFiles(scopes) {
      for (const scope of scopes) {
        const entry = sessionFiles.get(scope.id)
        if (entry?.sessionID === scope.sessionID) sessionFiles.delete(scope.id)
      }
    },
  }
}
