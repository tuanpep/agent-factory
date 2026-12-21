export * as ScoreStore from "./score-store"

import type { Score } from "@xone/contracts/score"

/** Where scores for finished runs live. Scores are append-only records. */
export interface Store {
  create(score: Score.Info): Promise<Score.Info>
  /** Oldest first. */
  listByRun(runID: string): Promise<Score.Info[]>
  /** Oldest first. */
  listByAgent(agentID: string): Promise<Score.Info[]>
  close(): Promise<void>
}

function order(a: Score.Info, b: Score.Info) {
  return a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)
}

/** In-memory adapter: tests, when nothing should be kept. */
export function memory(): Store {
  const scores = new Map<string, Score.Info>()
  const clone = (score: Score.Info): Score.Info => structuredClone(score)
  return {
    create: async (score) => {
      scores.set(score.id, clone(score))
      return clone(score)
    },
    listByRun: async (runID) =>
      [...scores.values()]
        .filter((score) => score.runID === runID)
        .toSorted(order)
        .map(clone),
    listByAgent: async (agentID) =>
      [...scores.values()]
        .filter((score) => score.agentID === agentID)
        .toSorted(order)
        .map(clone),
    close: async () => {},
  }
}
