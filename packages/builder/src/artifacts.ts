export * as Artifacts from "./artifacts"

import { Tool } from "@xone/agent/tool"
import type { Artifact } from "@xone/contracts/artifact"
import { Id } from "@xone/contracts/id"
import type { Files } from "@xone/tools/files"

import type { ArtifactStore } from "./artifact-store"
import type { FileStore } from "./file-store"

const MEDIA_TYPE = "text/plain; charset=utf-8"
const WRITE_MS = 15_000
const CONFIRM_MS = 8_000
const SWEEP_IO_MS = 8_000
const READ_MS = 8_000
const GRACE_MS = 60_000
const RECHECK_MS = 10 * 60_000
export const SWEEP_MS = 30_000

type Scope = { runID: string; id: string }
type Diagnostic = Partial<Scope> & {
  event: "ready" | "write_failed" | "abandoned" | "cleanup_failed" | "read_failed" | "missing_object"
  category?: string
  sizeBytes?: number
  ageMs?: number
}

export interface Service extends Files.Artifacts {
  download(runID: string, id: string, signal?: AbortSignal): Promise<{ info: Artifact.Info; blob: Blob } | undefined>
  search(query?: ArtifactStore.SearchQuery): Promise<ArtifactStore.SearchResult>
  sweep(): Promise<void>
  /** Tombstones, deletes object bytes and removes index rows for every artifact of these runs. */
  deleteRuns(runIDs: string[]): Promise<void>
}

export class Unavailable extends Tool.Error {}

export function create(options: {
  store: ArtifactStore.Store
  files: FileStore.Store
  /** Live setting: a boolean or provider; an update applies to later writes without restart. */
  writes: boolean | (() => boolean)
  report?: (entry: Diagnostic) => void
  writeMs?: number
  graceMs?: number
  recheckMs?: number
  sweepMs?: number
}): Service {
  const { store, files, report } = options
  const writeMs = options.writeMs ?? WRITE_MS
  const list = (runID: string, signal?: AbortSignal) =>
    readWithin(signal, (budget) => readStorage(budget, () => store.list(runID), "index"))

  async function load(runID: string, id: string, budget: AbortSignal) {
    const scope = { runID, id }
    const info = await readStorage(budget, () => store.get(runID, id), "index")
    if (!info) return undefined
    budget.throwIfAborted()
    const blob = await readStorage(budget, () => files.get(key(scope)), "object").catch((cause: unknown) => {
      report?.({ event: "read_failed", ...scope, category: "object" })
      throw cause
    })
    if (!blob || blob.size !== info.sizeBytes) {
      report?.({ event: "missing_object", ...scope, category: blob ? "size_mismatch" : "missing" })
      throw new Unavailable("Artifact bytes are unavailable.")
    }
    return { info, blob }
  }

  let sweeping: Promise<void> | undefined
  return {
    list,
    search: (query) => readWithin(undefined, (budget) => readStorage(budget, () => store.search(query), "index")),
    download: (runID, id, signal) => readWithin(signal, (budget) => load(runID, id, budget)),
    read: (runID, id, signal) => readWithin(signal, async (budget) => (await load(runID, id, budget))?.blob.text()),
    async write({ filename, content }, { runID, step, callID, signal }) {
      const allowed = typeof options.writes === "function" ? options.writes() : options.writes
      if (!allowed) throw new Tool.Error("Artifact writes are disabled; no file was saved.")
      const expiresAt = Date.now() + writeMs
      const monotonicEnd = performance.now() + writeMs
      const timeout = AbortSignal.timeout(writeMs)
      const deadline = signal ? AbortSignal.any([signal, timeout]) : timeout
      const bytes = new TextEncoder().encode(content)
      const request = {
        id: Id.create("artifact"),
        runID,
        step,
        callID,
        filename,
        sizeBytes: bytes.length,
        mediaType: MEDIA_TYPE,
        digest: new Bun.CryptoHasher("sha256").update(bytes).digest("hex"),
      }
      let artifactID: string | undefined
      let category = "reservation"
      const active = () => {
        if (deadline.aborted || Date.now() >= expiresAt || performance.now() >= monotonicEnd)
          throw new Tool.Error(signal?.aborted ? "Artifact write was cancelled." : "Artifact write timed out.")
      }

      async function upload() {
        active()
        category = "reservation"
        const row = await storage(() => store.reserve(request, expiresAt), "index")
        artifactID = row.id
        active()
        category = "conflict"
        if (row.digest !== request.digest || row.filename !== filename)
          throw new Tool.Error("This execution already reserved a different artifact.")
        const scope = { runID, id: row.id }
        if (row.status === "ready") return { scope, ready: true }
        category = "expired"
        if (row.status === "abandoned" || !row.writable) throw new Tool.Error("This artifact reservation has expired.")

        category = "upload"
        await storage(() => files.put(key(scope), bytes, MEDIA_TYPE), "object")
        return { scope, ready: false }
      }

      let publishing = false
      try {
        const { scope, ready } = await until(
          deadline,
          upload().catch((cause: unknown) => {
            if (!(cause instanceof Unavailable) || deadline.aborted) throw cause
            return upload()
          }),
        )
        active()
        if (!ready) {
          publishing = true
          category = "finalization"
          // The write deadline gates the UPDATE, not its acknowledgement. A lost acknowledgement is unknown.
          const result = await until(
            AbortSignal.timeout(CONFIRM_MS),
            store.ready(runID, scope.id, expiresAt, deadline),
          ).catch(() => undefined)
          if (result === true) {
            report?.({ event: "ready", ...scope, sizeBytes: bytes.length })
          } else {
            // A concurrent retry or a commit with a lost response may already have published this ID.
            const found = await until(AbortSignal.timeout(CONFIRM_MS), store.get(runID, scope.id)).catch(() => null)
            if (!found) {
              if (result === undefined || found === null) {
                category = "publication_unknown"
                throw new Tool.Error(
                  "Artifact publication could not be confirmed. Check this run's files before retrying.",
                )
              }
              throw new Tool.Error("This artifact reservation has expired or was cancelled.")
            }
          }
        }
        return { id: scope.id, filename }
      } catch (cause) {
        report?.({
          event: "write_failed",
          runID,
          id: artifactID,
          category: !publishing && deadline.aborted ? "deadline_or_cancel" : category,
        })
        if (!publishing) active()
        throw cause
      }
    },
    sweep: () =>
      (sweeping ??= sweep().finally(() => {
        sweeping = undefined
      })),
    async deleteRuns(runIDs) {
      if (!runIDs.length) return
      const scopes = await store.tombstone(runIDs)
      if (!scopes.length) return
      try {
        await until(AbortSignal.timeout(WRITE_MS), files.remove(scopes.map(key)))
      } catch {
        report?.({ event: "cleanup_failed", category: "delete" })
        return
      }
      await store.remove(scopes).catch(() => {
        report?.({ event: "cleanup_failed", category: "index" })
      })
    },
  }

  async function sweep() {
    const due = await (async () => {
      const budget = AbortSignal.timeout(options.sweepMs ?? SWEEP_IO_MS)
      const abandoned = await until(budget, store.abandon(options.graceMs ?? GRACE_MS))
      for (const row of abandoned) report?.({ event: "abandoned", ...row })
      if (budget.aborted) throw budget.reason
      return until(budget, store.due(options.recheckMs ?? RECHECK_MS))
    })().catch(() => {
      report?.({ event: "cleanup_failed", category: "index" })
      return []
    })
    await Promise.all(
      due.map(async (scope) => {
        await until(AbortSignal.timeout(WRITE_MS), files.remove([key(scope)])).catch(() => {
          report?.({ event: "cleanup_failed", ...scope, category: "delete" })
        })
      }),
    )
  }
}

function readWithin<T>(signal: AbortSignal | undefined, operation: (budget: AbortSignal) => Promise<T>) {
  const timeout = AbortSignal.timeout(READ_MS)
  const budget = signal ? AbortSignal.any([signal, timeout]) : timeout
  return until(
    budget,
    Promise.resolve().then(() => operation(budget)),
  ).catch((cause: unknown) => {
    if (signal?.aborted) throw new Tool.Error("Artifact read was cancelled.")
    if (timeout.aborted) throw new Unavailable("Artifact read timed out.")
    throw cause
  })
}

function readStorage<T>(budget: AbortSignal, operation: () => Promise<T>, category: "index" | "object") {
  budget.throwIfAborted()
  return storage(operation, category)
}

function key({ runID, id }: Scope) {
  return `artifacts/${runID}/${id}`
}

function storage<T>(operation: () => Promise<T>, category: "index" | "object") {
  return operation().catch(() => {
    throw new Unavailable(`Artifact ${category} storage is unavailable.`)
  })
}

/** Racing non-abortable storage limits the caller's wait, not the underlying I/O. */
async function until<T>(signal: AbortSignal, operation: Promise<T>): Promise<T> {
  const aborted = Promise.withResolvers<never>()
  const reject = () => aborted.reject(signal.reason)
  signal.addEventListener("abort", reject, { once: true })
  if (signal.aborted) reject()
  return Promise.race([operation, aborted.promise]).finally(() => signal.removeEventListener("abort", reject))
}
