export * as TestSpendStore from "./test-spend-store"

/** What one trial of a saved agent test cost. Kept apart from runs, so tests never count towards any other limit. */
export interface Entry {
  agentID: string
  testRunID: string
  /** The release the trial ran, so its cost forecasts that release. */
  digest: string | null
  cost: number
  at: string
}

export interface Store {
  add(entry: Entry): Promise<void>
  /** Oldest first. */
  list(query?: { agentID?: string; since?: string }): Promise<Entry[]>
  close(): Promise<void>
}

export function memory(): Store {
  const entries: Entry[] = []
  return {
    add: async (entry) => void entries.push(structuredClone(entry)),
    list: async (query = {}) =>
      structuredClone(
        entries.filter(
          (entry) =>
            (query.agentID === undefined || entry.agentID === query.agentID) &&
            (query.since === undefined || entry.at >= query.since),
        ),
      ),
    close: async () => {},
  }
}
