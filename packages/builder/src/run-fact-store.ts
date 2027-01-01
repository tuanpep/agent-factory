export * as RunFactStore from "./run-fact-store"

import type { RunFact } from "@xone/contracts/run-fact"

/** Append-only: a revision is never changed or removed through this port. */
export interface Store {
  /** False, storing nothing, when that run already has that revision. */
  append(fact: RunFact.Info): Promise<boolean>
  /** The latest revision of each of these runs that has one. */
  latest(runIDs: readonly string[]): Promise<Map<string, RunFact.Info>>
  /** Oldest first. */
  revisions(runID: string): Promise<RunFact.Info[]>
  /** The latest revision of each matching run, newest run first, at most `limit`. */
  list(query: Omit<RunFact.Query, "runID" | "limit">, limit: number): Promise<RunFact.Info[]>
  /** Every revision numbered above `seq` in the order they were appended, at most `limit`. */
  since(seq: number, limit: number): Promise<{ seq: number; fact: RunFact.Info }[]>
  /** When each agent last finished a run that was not a test. */
  lastUsed(): Promise<Map<string, string>>
  close(): Promise<void>
}

export function memory(): Store {
  const runs = new Map<string, RunFact.Info[]>()
  const appended: RunFact.Info[] = []
  const last = (runID: string) => runs.get(runID)?.at(-1)
  return {
    append: async (fact) => {
      const found = runs.get(fact.runID) ?? []
      if (found.some((item) => item.revision === fact.revision)) return false
      runs.set(fact.runID, [...found, structuredClone(fact)])
      appended.push(structuredClone(fact))
      return true
    },
    latest: async (runIDs) =>
      new Map(
        runIDs.flatMap((id) => {
          const found = last(id)
          return found ? [[id, structuredClone(found)] as const] : []
        }),
      ),
    revisions: async (runID) => structuredClone(runs.get(runID) ?? []),
    list: async (query, limit) =>
      [...runs.keys()]
        .sort()
        .reverse()
        .map((id) => last(id)!)
        .filter(
          (fact) =>
            (query.agentID === undefined || fact.agentID === query.agentID) &&
            (query.userID === undefined || fact.userID === query.userID) &&
            (query.from === undefined || fact.finishedAt >= query.from) &&
            (query.to === undefined || fact.finishedAt <= query.to),
        )
        .slice(0, limit)
        .map((fact) => structuredClone(fact)),
    since: async (seq, limit) =>
      appended.slice(seq, seq + limit).map((fact, index) => ({ seq: seq + index + 1, fact: structuredClone(fact) })),
    lastUsed: async () => {
      const found = new Map<string, string>()
      for (const fact of [...runs.values()].flat()) {
        if (fact.workClass === "test") continue
        if (fact.finishedAt > (found.get(fact.agentID) ?? "")) found.set(fact.agentID, fact.finishedAt)
      }
      return found
    },
    close: async () => {},
  }
}
