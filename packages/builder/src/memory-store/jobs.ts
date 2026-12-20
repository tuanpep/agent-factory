export * as Jobs from "./jobs"

/** Lifecycle of one background memory-extraction job, keyed by the run that finished. */
export type Status = "running" | "done" | "failed"

export interface Record {
  runID: string
  status: Status
  owner?: string
  attempts: number
  error?: string
  updatedAt: string
}

/**
 * Durable state for background memory extraction. A claim is a compare-and-swap: only one process runs a finished
 * run's job, and a running claim older than `staleBefore` is taken over after its process died.
 */
export interface Store {
  claim(runID: string, owner: string, now: Date, staleBefore: Date): Promise<boolean>
  complete(runID: string, now: Date): Promise<void>
  fail(runID: string, error: string, now: Date): Promise<void>
  get(runID: string): Promise<Record | undefined>
  close(): Promise<void>
}

/** In-memory adapter: tests and when nothing should be kept. */
export function memory(): Store {
  const records = new Map<string, Record>()
  const clone = (record: Record): Record => structuredClone(record)
  return {
    async claim(runID, owner, now, staleBefore) {
      const existing = records.get(runID)
      if (existing && existing.status === "done") return false
      if (existing?.status === "failed") return false
      if (existing && Date.parse(existing.updatedAt) >= staleBefore.getTime()) return false
      const record: Record = {
        runID,
        status: "running",
        owner,
        attempts: (existing?.attempts ?? 0) + 1,
        updatedAt: now.toISOString(),
      }
      records.set(runID, record)
      return true
    },
    async complete(runID, now) {
      const existing = records.get(runID)
      if (!existing) return
      records.set(runID, { ...existing, status: "done", error: undefined, updatedAt: now.toISOString() })
    },
    async fail(runID, error, now) {
      const existing = records.get(runID)
      if (!existing) return
      records.set(runID, { ...existing, status: "failed", error, updatedAt: now.toISOString() })
    },
    get: async (runID) => {
      const record = records.get(runID)
      return record && clone(record)
    },
    close: async () => {},
  }
}
