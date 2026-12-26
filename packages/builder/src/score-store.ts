export * as ScoreStore from "./score-store"

import type { Evaluation } from "@xone/contracts/evaluation"
import type { Score } from "@xone/contracts/score"

/**
 * Where scores for finished runs live. Scores are append-only records. Sampled evaluations are kept apart from them, so
 * nothing that reads scores (traces, test-case copies, trends) ever sees one.
 */
export interface Store {
  create(score: Score.Info): Promise<Score.Info>
  /** Oldest first. */
  listByRun(runID: string): Promise<Score.Info[]>
  /** Oldest first. */
  listByAgent(agentID: string): Promise<Score.Info[]>
  /** Stores a person's label, replacing that person's earlier one on the same score. */
  saveLabel(label: Score.Label): Promise<Score.Label>
  /** Ordered by score, then by who labelled. */
  labelsByAgent(agentID: string): Promise<Score.Label[]>
  /** Stores the record unless this run already has one for its rubric revision and policy. True when stored. */
  claimEvaluation(evaluation: Evaluation.Info): Promise<boolean>
  /** Replaces a record only while it is still pending. False when it is not. */
  settleEvaluation(evaluation: Evaluation.Info): Promise<boolean>
  /** Oldest first. */
  evaluationsByRun(runID: string): Promise<Evaluation.Info[]>
  /** Oldest first. */
  evaluationsByAgent(agentID: string): Promise<Evaluation.Info[]>
  /** Dollars spent by one policy's records that finished at or after `since`. */
  evaluationCost(policyID: string, since: string): Promise<number>
  /**
   * Whether a call sent at or after `since` cost an unknown amount. A record still pending counts only when it was sent
   * before `staleBefore`: that call is no longer running.
   */
  evaluationCostUnknown(policyID: string, since: string, staleBefore: string): Promise<boolean>
  /** Records still pending from before `before` become unavailable as `interrupted`: their process is gone. */
  interruptEvaluations(before: string, at: string): Promise<void>
  /** Removes records whose retention ended at or before `now`. */
  expireEvaluations(now: string): Promise<void>
  /** Drops the scorer's notes of these runs, keeping what is counted. */
  redactEvaluations(runIDs: string[]): Promise<void>
  /** False until the user grants it. */
  consent(userID: string): Promise<boolean>
  setConsent(userID: string, granted: boolean): Promise<void>
  close(): Promise<void>
}

function order(a: Score.Info, b: Score.Info) {
  return a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)
}

/** In-memory adapter: tests, when nothing should be kept. */
export function memory(): Store {
  const scores = new Map<string, Score.Info>()
  const evaluations = new Map<string, Evaluation.Info>()
  const consents = new Map<string, boolean>()
  const labels = new Map<string, Score.Label>()
  const clone = (score: Score.Info): Score.Info => structuredClone(score)
  const key = (record: Evaluation.Info) => JSON.stringify([record.runID, record.rubricRevision, record.policyID])
  const listed = (keep: (record: Evaluation.Info) => boolean) =>
    [...evaluations.values()]
      .filter(keep)
      .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
      .map((record) => structuredClone(record))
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
    saveLabel: async (label) => {
      labels.set(JSON.stringify([label.scoreID, label.userID]), structuredClone(label))
      return structuredClone(label)
    },
    labelsByAgent: async (agentID) =>
      [...labels.values()]
        .filter((label) => label.agentID === agentID)
        .toSorted((a, b) => a.scoreID.localeCompare(b.scoreID) || a.userID.localeCompare(b.userID))
        .map((label) => structuredClone(label)),
    claimEvaluation: async (record) => {
      if (evaluations.has(key(record))) return false
      evaluations.set(key(record), structuredClone(record))
      return true
    },
    settleEvaluation: async (record) => {
      const current = evaluations.get(key(record))
      if (current?.id !== record.id || current.status !== "pending") return false
      evaluations.set(key(record), structuredClone(record))
      return true
    },
    evaluationsByRun: async (runID) => listed((record) => record.runID === runID),
    evaluationsByAgent: async (agentID) => listed((record) => record.agentID === agentID),
    evaluationCost: async (policyID, since) =>
      listed((record) => record.policyID === policyID && (record.finishedAt ?? "") >= since).reduce(
        (total, record) => total + (record.usage?.cost ?? 0),
        0,
      ),
    evaluationCostUnknown: async (policyID, since, staleBefore) =>
      listed(
        (record) =>
          record.policyID === policyID &&
          record.costUnknown === true &&
          (record.sentAt ?? "") >= since &&
          (record.status !== "pending" || (record.sentAt ?? "") < staleBefore),
      ).length > 0,
    interruptEvaluations: async (before, at) => {
      for (const [id, record] of evaluations)
        if (record.status === "pending" && record.createdAt < before)
          evaluations.set(id, { ...record, status: "unavailable", unavailable: "interrupted", finishedAt: at })
    },
    expireEvaluations: async (now) => {
      for (const [id, record] of evaluations)
        if (record.expiresAt !== undefined && record.expiresAt <= now) evaluations.delete(id)
    },
    redactEvaluations: async (runIDs) => {
      for (const [id, { note, ...record }] of evaluations)
        if (note !== undefined && runIDs.includes(record.runID)) evaluations.set(id, record)
    },
    consent: async (userID) => consents.get(userID) ?? false,
    setConsent: async (userID, granted) => void consents.set(userID, granted),
    close: async () => {},
  }
}
