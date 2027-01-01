export * as Artifacts from "./artifacts"

import { createHmac } from "node:crypto"

import { Tool } from "@xone/agent/tool"
import type { Artifact } from "@xone/contracts/artifact"
import { Id } from "@xone/contracts/id"
import type { Files } from "@xone/tools/files"

import type { ArtifactStore } from "./artifact-store"
import { Extract } from "./extract"
import type { FileStore } from "./file-store"
import { Tokens } from "./trigger-store/tokens"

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
  list(runID: string, signal?: AbortSignal): Promise<Artifact.Info[]>
  listWorkspace(runID: string, signal?: AbortSignal): Promise<Artifact.Info[]>
  readWorkspace(runID: string, filename: string, signal?: AbortSignal): Promise<string | undefined>
  download(runID: string, id: string, signal?: AbortSignal): Promise<{ info: Artifact.Info; blob: Blob } | undefined>
  /** Downloads another version of the same filename in the artifact's workspace, anchored by its artifact ID. */
  downloadVersion(
    runID: string,
    id: string,
    version: number,
    signal?: AbortSignal,
  ): Promise<{ info: Artifact.Info; blob: Blob } | undefined>
  /** Metadata and owning run of a ready artifact, found by its globally unique ID. */
  lookup(id: string, signal?: AbortSignal): Promise<{ runID: string; info: Artifact.Info } | undefined>
  /** Downloads a ready artifact by its globally unique ID, for signed public links. */
  downloadByID(id: string, signal?: AbortSignal): Promise<{ info: Artifact.Info; blob: Blob } | undefined>
  /**
   * Signs an expiring download token for one artifact; default lifetime is one hour. `notAfter` keeps the link from
   * outliving the file.
   */
  link(
    artifactID: string,
    expiresInSeconds?: number,
    now?: number,
    notAfter?: number,
  ): { token: string; expiresAt: string }
  /** When retention ends this file, in epoch milliseconds; undefined keeps it. Past it, nothing serves the file. */
  expiresAt(info: Pick<Artifact.Info, "createdAt">): number | undefined
  /** Verifies a token produced by `link` for this artifact ID and checks that it has not expired. */
  verifyLink(artifactID: string, token: string, now?: number): boolean
  /** Metadata of a workspace file by ID: a run artifact, a session upload or a session artifact. */
  workspaceInfo(runID: string, id: string, signal?: AbortSignal): Promise<Artifact.Info | undefined>
  /** Metadata of a session workspace file by ID, before a run exists. */
  sessionInfo(sessionID: string, id: string): Promise<Artifact.Info | undefined>
  /** Raw bytes and extracted text of a workspace file by ID, for model input. */
  attachment(
    runID: string,
    id: string,
    signal?: AbortSignal,
  ): Promise<{ filename: string; mediaType: string; bytes: Uint8Array; text?: string } | undefined>
  /** Raw bytes and extracted text of a session workspace file by ID, before a run exists. */
  sessionAttachment(
    sessionID: string,
    id: string,
    signal?: AbortSignal,
  ): Promise<{ filename: string; mediaType: string; bytes: Uint8Array; text?: string } | undefined>
  search(query?: ArtifactStore.SearchQuery): Promise<ArtifactStore.SearchResult>
  sweep(): Promise<void>
  /** Tombstones, deletes object bytes and removes index rows for every artifact of these runs and session files. */
  deleteRuns(runIDs: string[]): Promise<void>
  /** Uploads a file into a session's workspace so its runs can read it and a session delete cleans it up. */
  upload(
    sessionID: string,
    input: { filename: string; content?: string; bytes?: Uint8Array<ArrayBuffer>; mediaType?: string },
    signal?: AbortSignal,
  ): Promise<Artifact.Info>
  /** Removes uploaded session files and their object bytes for these sessions. */
  deleteSessions(sessionIDs: string[]): Promise<void>
  /** Every readable file, for the retention policy. */
  inventory(): Promise<ArtifactStore.FileRef[]>
  /** Removes exactly these files: the object bytes first, then their index rows. Throws when that fails. */
  discard(refs: ArtifactStore.FileRef[]): Promise<void>
  /** The bytes of a file, whatever became of its run. */
  bytes(ref: Pick<ArtifactStore.FileRef, "id" | "runID" | "sessionID">): Promise<Blob | undefined>
}

export class Unavailable extends Tool.Error {}

export function create(options: {
  store: ArtifactStore.Store
  files: FileStore.Store
  /** Live setting: a boolean or provider; an update applies to later writes without restart. */
  writes: boolean | (() => boolean)
  /** Optional live age cap in days for stored artifacts and session files; unset keeps them indefinitely. */
  retentionDays?: number | (() => number | undefined)
  /** Asked before the age limit deletes anything: true keeps every file, as a legal hold does. */
  keep?: () => Promise<boolean>
  /** Secret for signed artifact links. Defaults to a random per-process key. */
  linkSecret?: string | Uint8Array
  /** Resolves the conversation a run belongs to; defaults to the store adapter when it can see runs. */
  sessionOf?: (runID: string) => Promise<string | null | undefined> | string | null | undefined
  report?: (entry: Diagnostic) => void
  writeMs?: number
  graceMs?: number
  recheckMs?: number
  sweepMs?: number
}): Service {
  const { store, files, report } = options
  const linkKey =
    typeof options.linkSecret === "string"
      ? new TextEncoder().encode(options.linkSecret)
      : (options.linkSecret ?? crypto.getRandomValues(new Uint8Array(32)))
  const writeMs = options.writeMs ?? WRITE_MS
  /** The sweep removes expired files later; reads refuse them as soon as they expire. */
  const retention = () => {
    const days = typeof options.retentionDays === "function" ? options.retentionDays() : options.retentionDays
    return days !== undefined && days > 0 ? days * 24 * 60 * 60 * 1000 : undefined
  }
  const expiresAt = (info: Pick<Artifact.Info, "createdAt">) => {
    const kept = retention()
    return kept === undefined ? undefined : Date.parse(info.createdAt) + kept
  }
  const live = (info: Pick<Artifact.Info, "createdAt">) => (expiresAt(info) ?? Infinity) > Date.now()
  const list = (runID: string, signal?: AbortSignal) =>
    readWithin(signal, async (budget) => (await readStorage(budget, () => store.list(runID), "index")).filter(live))

  function sessionResolver() {
    if (options.sessionOf) return options.sessionOf
    return store.sessionOf ? (runID: string) => store.sessionOf!(runID) : undefined
  }

  async function resolveSession(runID: string) {
    const resolver = sessionResolver()
    if (!resolver) return null
    const found = await storage(async () => (await resolver(runID)) ?? null, "index")
    return found ?? null
  }

  async function workspaceEntries(runID: string, sessionID: string | null): Promise<WorkspaceEntry[]> {
    return (await storedEntries(runID, sessionID)).filter((entry) => live(entry.info))
  }

  async function storedEntries(runID: string, sessionID: string | null): Promise<WorkspaceEntry[]> {
    if (!sessionID) return (await store.list(runID)).map((info) => ({ info, key: key({ runID, id: info.id }) }))
    const [uploads, artifacts] = await Promise.all([
      store.listSessionFiles(sessionID),
      store.listSessionArtifacts(sessionID),
    ])
    return [
      ...uploads.map((info) => ({ info, key: sessionKey({ sessionID, id: info.id }) })),
      ...artifacts.map(({ runID: owner, artifact }) => ({
        info: artifact,
        key: key({ runID: owner, id: artifact.id }),
      })),
    ]
  }

  async function loadBlob(entry: WorkspaceEntry, budget: AbortSignal) {
    budget.throwIfAborted()
    const blob = await readStorage(budget, () => files.get(entry.key), "object").catch((cause: unknown) => {
      report?.({ event: "read_failed", runID: entry.reportRunID, id: entry.info.id, category: "object" })
      throw cause
    })
    if (!blob || blob.size !== entry.info.sizeBytes) {
      report?.({
        event: "missing_object",
        runID: entry.reportRunID,
        id: entry.info.id,
        category: blob ? "size_mismatch" : "missing",
      })
      throw new Unavailable("Artifact bytes are unavailable.")
    }
    return blob
  }

  async function findArtifact(runID: string, id: string, budget: AbortSignal): Promise<WorkspaceEntry | undefined> {
    const found = await findStored(runID, id, budget)
    return found && live(found.info) ? found : undefined
  }

  async function findStored(runID: string, id: string, budget: AbortSignal): Promise<WorkspaceEntry | undefined> {
    const own = await readStorage(budget, () => store.get(runID, id), "index")
    if (own) return { info: own, key: key({ runID, id }), reportRunID: runID }
    budget.throwIfAborted()
    const sessionID = await resolveSession(runID)
    budget.throwIfAborted()
    if (!sessionID) return undefined
    const upload = await readStorage(budget, () => store.getSessionFile(sessionID, id), "index")
    if (upload) return { info: upload, key: sessionKey({ sessionID, id }), reportRunID: runID }
    const artifacts = await readStorage(budget, () => store.listSessionArtifacts(sessionID), "index")
    const match = artifacts.find(({ artifact }) => artifact.id === id)
    return match ? { info: match.artifact, key: key({ runID: match.runID, id }), reportRunID: runID } : undefined
  }

  async function readAttachment(entry: WorkspaceEntry, budget: AbortSignal, runID?: string) {
    const blob = await loadBlob({ ...entry, reportRunID: runID }, budget)
    const bytes = new Uint8Array(await blob.arrayBuffer())
    const text = entry.info.mediaType.startsWith("image/")
      ? undefined
      : await Extract.text(bytes, entry.info.filename).catch(() => undefined)
    return {
      filename: entry.info.filename,
      mediaType: entry.info.mediaType,
      bytes,
      ...(text === undefined ? {} : { text }),
    }
  }

  async function removeSessions(sessionIDs: string[]) {
    if (!sessionIDs.length) return
    const scopes = await storage(() => store.tombstoneSessionFiles(sessionIDs), "index")
    await removeSessionFiles(scopes)
  }

  async function removeSessionFiles(scopes: ArtifactStore.SessionFileScope[]) {
    if (!scopes.length) return
    try {
      await until(AbortSignal.timeout(WRITE_MS), files.remove(scopes.map((scope) => sessionKey(scope))))
    } catch {
      report?.({ event: "cleanup_failed", category: "delete" })
      return
    }
    await until(AbortSignal.timeout(WRITE_MS), store.removeSessionFiles(scopes)).catch(() => {
      report?.({ event: "cleanup_failed", category: "index" })
    })
  }

  async function load(runID: string, id: string, budget: AbortSignal) {
    const scope = { runID, id }
    const info = await readStorage(budget, () => store.get(runID, id), "index")
    if (!info || !live(info)) return undefined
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
    search: (query) =>
      readWithin(undefined, async (budget) => {
        const found = await readStorage(budget, () => store.search(query), "index")
        const items = found.items.filter((hit) => live(hit.artifact))
        return { items, total: found.total - (found.items.length - items.length) }
      }),
    listWorkspace: (runID, signal) =>
      readWithin(signal, async (budget) => {
        const sessionID = await resolveSession(runID)
        budget.throwIfAborted()
        const entries = await readStorage(budget, () => workspaceEntries(runID, sessionID), "index")
        return latestByName(entries)
          .sort((a, b) => a.info.filename.localeCompare(b.info.filename))
          .map((entry) => entry.info)
      }),
    readWorkspace: (runID, filename, signal) =>
      readWithin(signal, async (budget) => {
        const sessionID = await resolveSession(runID)
        budget.throwIfAborted()
        const entries = await readStorage(budget, () => workspaceEntries(runID, sessionID), "index")
        const entry = latestByName(entries).find((candidate) => candidate.info.filename === filename)
        if (!entry) return undefined
        return (await loadBlob({ ...entry, reportRunID: runID }, budget)).text()
      }),
    download: (runID, id, signal) => readWithin(signal, (budget) => load(runID, id, budget)),
    downloadVersion: (runID, id, version, signal) =>
      readWithin(signal, async (budget) => {
        const anchor = await findArtifact(runID, id, budget)
        if (!anchor) return undefined
        const sessionID = await resolveSession(runID)
        budget.throwIfAborted()
        const entries = await readStorage(budget, () => workspaceEntries(runID, sessionID), "index")
        const match = entries.find(
          (entry) => entry.info.filename === anchor.info.filename && entry.info.version === version,
        )
        if (!match) return undefined
        const blob = await loadBlob({ ...match, reportRunID: runID }, budget)
        return { info: match.info, blob }
      }),
    lookup: (id, signal) =>
      readWithin(signal, async (budget) => {
        const found = await readStorage(budget, () => store.locate(id), "index")
        return found && live(found.artifact) ? { runID: found.runID, info: found.artifact } : undefined
      }),
    downloadByID: (id, signal) =>
      readWithin(signal, async (budget) => {
        const found = await readStorage(budget, () => store.locate(id), "index")
        if (!found) return undefined
        return load(found.runID, id, budget)
      }),
    expiresAt,
    link(artifactID, expiresInSeconds = 3600, now = Date.now(), notAfter = Infinity) {
      const seconds = Math.min(Math.max(Math.floor(expiresInSeconds), 1), 30 * 24 * 60 * 60)
      const expiresAt = Math.min(now + seconds * 1000, notAfter)
      const payload = Buffer.from(JSON.stringify({ id: artifactID, exp: expiresAt })).toString("base64url")
      const signature = createHmac("sha256", linkKey).update(payload).digest("base64url")
      return { token: `${payload}.${signature}`, expiresAt: new Date(expiresAt).toISOString() }
    },
    verifyLink(artifactID, token, now = Date.now()) {
      const dot = token.lastIndexOf(".")
      if (dot <= 0) return false
      const payload = token.slice(0, dot)
      const signature = token.slice(dot + 1)
      const expected = createHmac("sha256", linkKey).update(payload).digest("base64url")
      if (!Tokens.equal(signature, expected)) return false
      try {
        const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
          id?: unknown
          exp?: unknown
        }
        return parsed.id === artifactID && typeof parsed.exp === "number" && parsed.exp > now
      } catch {
        return false
      }
    },
    workspaceInfo: (runID, id, signal) =>
      readWithin(signal, async (budget) => {
        const entry = await findArtifact(runID, id, budget)
        return entry?.info
      }),
    sessionInfo: (sessionID, id) =>
      readWithin(undefined, async (budget) => {
        const entries = await readStorage(budget, () => workspaceEntries("", sessionID), "index")
        return entries.find((entry) => entry.info.id === id)?.info
      }),
    attachment: (runID, id, signal) =>
      readWithin(signal, async (budget) => {
        const entry = await findArtifact(runID, id, budget)
        if (!entry) return undefined
        return readAttachment(entry, budget, runID)
      }),
    sessionAttachment: (sessionID, id, signal) =>
      readWithin(signal, async (budget) => {
        const entries = await readStorage(budget, () => workspaceEntries("", sessionID), "index")
        const entry = entries.find((candidate) => candidate.info.id === id)
        return entry ? readAttachment(entry, budget) : undefined
      }),
    read: (runID, id, signal) =>
      readWithin(signal, async (budget) => {
        const entry = await findArtifact(runID, id, budget)
        if (!entry) return undefined
        return (await loadBlob(entry, budget)).text()
      }),
    async upload(sessionID, input, signal) {
      if (signal?.aborted) throw new Tool.Error("Session file upload was cancelled.")
      if (
        !input.filename ||
        input.filename === "." ||
        input.filename === ".." ||
        /[\\/\p{Cc}\p{Cf}\p{Cs}]/u.test(input.filename)
      )
        throw new Tool.Error("Use a plain filename without separators or control characters.")
      const bytes = input.bytes ?? new TextEncoder().encode(input.content ?? "")
      const mediaType = input.mediaType ?? MEDIA_TYPE
      const reservation: ArtifactStore.SessionFileReservation = {
        id: Id.create("artifact"),
        sessionID,
        filename: input.filename,
        mediaType,
        sizeBytes: bytes.length,
        digest: new Bun.CryptoHasher("sha256").update(bytes).digest("hex"),
      }
      const info = await storage(() => store.saveSessionFile(reservation), "index")
      try {
        await storage(() => files.put(sessionKey({ sessionID, id: info.id }), bytes, mediaType), "object")
      } catch (cause) {
        await store.removeSessionFiles([{ sessionID, id: info.id }]).catch(() => undefined)
        throw cause
      }
      return info
    },
    async write(input, { runID, step, callID, signal }) {
      const { filename } = input
      const allowed = typeof options.writes === "function" ? options.writes() : options.writes
      if (!allowed) throw new Tool.Error("Artifact writes are disabled; no file was saved.")
      const expiresAt = Date.now() + writeMs
      const monotonicEnd = performance.now() + writeMs
      const timeout = AbortSignal.timeout(writeMs)
      const deadline = signal ? AbortSignal.any([signal, timeout]) : timeout
      let sessionID: string | null = null
      try {
        sessionID = await until(deadline, resolveSession(runID))
      } catch (cause) {
        report?.({
          event: "write_failed",
          runID,
          category: deadline.aborted ? "deadline_or_cancel" : "session",
        })
        throw cause
      }
      const bytes = input.encoding === "base64" ? decodeBase64(input.content) : new TextEncoder().encode(input.content)
      const mediaType = input.mediaType ?? (input.encoding === "base64" ? "application/octet-stream" : MEDIA_TYPE)
      const request = {
        id: Id.create("artifact"),
        runID,
        sessionID,
        step,
        callID,
        filename,
        sizeBytes: bytes.length,
        mediaType,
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
        await storage(() => files.put(key(scope), bytes, mediaType), "object")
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
      const sessionIDs = [
        ...new Set(
          scopes.map((scope) => scope.sessionID).filter((id): id is string => typeof id === "string" && id.length > 0),
        ),
      ]
      if (scopes.length) {
        try {
          await until(AbortSignal.timeout(WRITE_MS), files.remove(scopes.map(key)))
        } catch {
          report?.({ event: "cleanup_failed", category: "delete" })
          return
        }
        await store.remove(scopes).catch(() => {
          report?.({ event: "cleanup_failed", category: "index" })
        })
      }
      await removeSessions(sessionIDs)
    },
    deleteSessions: removeSessions,
    inventory: () => store.inventory(),
    async discard(refs) {
      if (!refs.length) return
      await files.remove(refs.map(objectKey))
      const uploads = refs.filter((ref) => !ref.runID)
      await store.remove(refs.flatMap((ref) => (ref.runID ? [{ runID: ref.runID, id: ref.id }] : [])))
      await store.removeSessionFiles(uploads.map((ref) => ({ sessionID: ref.sessionID!, id: ref.id })))
    },
    bytes: (ref) => files.get(objectKey(ref)),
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
    const sessionFiles = await until(
      AbortSignal.timeout(options.sweepMs ?? SWEEP_IO_MS),
      store.dueSessionFiles(),
    ).catch(() => {
      report?.({ event: "cleanup_failed", category: "index" })
      return []
    })
    // Remove individual rows on success so one failing object cannot hold up the rest of the batch.
    await Promise.all(sessionFiles.map((scope) => removeSessionFiles([scope])))
    await expire()
  }

  async function expire() {
    const kept = retention()
    if (kept === undefined || (await options.keep?.())) return
    const cutoff = Date.now() - kept
    const found = await until(AbortSignal.timeout(options.sweepMs ?? SWEEP_IO_MS), store.expired(cutoff)).catch(() => {
      report?.({ event: "cleanup_failed", category: "retention" })
      return undefined
    })
    if (!found) return
    if (found.artifacts.length) {
      try {
        await until(AbortSignal.timeout(WRITE_MS), files.remove(found.artifacts.map(key)))
        await until(AbortSignal.timeout(WRITE_MS), store.remove(found.artifacts))
      } catch {
        report?.({ event: "cleanup_failed", category: "retention" })
      }
    }
    if (found.sessionFiles.length) {
      try {
        await until(AbortSignal.timeout(WRITE_MS), files.remove(found.sessionFiles.map(sessionKey)))
        await until(AbortSignal.timeout(WRITE_MS), store.removeSessionFiles(found.sessionFiles))
      } catch {
        report?.({ event: "cleanup_failed", category: "retention" })
      }
    }
  }
}

interface WorkspaceEntry {
  info: Artifact.Info
  key: string
  reportRunID?: string
}

function latestByName(entries: WorkspaceEntry[]) {
  const byName = new Map<string, WorkspaceEntry>()
  const sorted = entries.toSorted(
    (a, b) => b.info.createdAt.localeCompare(a.info.createdAt) || b.info.id.localeCompare(a.info.id),
  )
  for (const entry of sorted) if (!byName.has(entry.info.filename)) byName.set(entry.info.filename, entry)
  return [...byName.values()]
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

/** Where a file's bytes are: a run's artifacts under the run, uploads under the conversation. */
function objectKey(ref: { id: string; runID?: string; sessionID?: string }) {
  return ref.runID ? key({ runID: ref.runID, id: ref.id }) : sessionKey({ sessionID: ref.sessionID!, id: ref.id })
}

function sessionKey({ sessionID, id }: { sessionID: string; id: string }) {
  return `sessions/${sessionID}/${id}`
}

function storage<T>(operation: () => Promise<T>, category: "index" | "object") {
  return operation().catch(() => {
    throw new Unavailable(`Artifact ${category} storage is unavailable.`)
  })
}

function decodeBase64(value: string): Uint8Array<ArrayBuffer> {
  if (value.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(value))
    throw new Tool.Error("Content is not valid base64.")
  const binary = atob(value)
  const bytes = new Uint8Array(new ArrayBuffer(binary.length))
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

/** Racing non-abortable storage limits the caller's wait, not the underlying I/O. */
async function until<T>(signal: AbortSignal, operation: Promise<T>): Promise<T> {
  const aborted = Promise.withResolvers<never>()
  const reject = () => aborted.reject(signal.reason)
  signal.addEventListener("abort", reject, { once: true })
  if (signal.aborted) reject()
  return Promise.race([operation, aborted.promise]).finally(() => signal.removeEventListener("abort", reject))
}
