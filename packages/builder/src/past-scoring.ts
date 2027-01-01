export * as PastScoring from "./past-scoring"

import { Compaction } from "@xone/agent/compaction"
import type { Model } from "@xone/agent/model"
import type { Store } from "@xone/agent/store"
import type { Run } from "@xone/contracts/run"
import type { Score } from "@xone/contracts/score"
import type { Scoring as ScoringContract } from "@xone/contracts/scoring"

import type { Sampling } from "./sampling"
import { Scoring } from "./scoring"

/** A judge call that takes longer is given up and counted at its upper estimate. */
const TIMEOUT_MS = 60_000

export interface Options {
  runs: Pick<Store.Store, "get" | "events" | "messages">
  scores: (runID: string) => Promise<Score.Info[]>
  /** Keeps work on one run in order with its live scoring. */
  queue: <T>(runID: string, task: () => Promise<T>) => Promise<T>
  secrets: (runID: string) => Promise<readonly string[]>
  record: (run: Run.Info, scorerID: string, outcome: Scoring.Outcome, secrets: readonly string[]) => Promise<Score.Info>
  /** What is left of the platform's daily judge budget. */
  budget: () => number
  spend: (cost: number) => void
  /** The most output tokens one judge reply may take. */
  maxTokens: () => number
}

export interface Input {
  agentID: string
  scorer: ScoringContract.Scorer
  runIDs: readonly string[]
  maxCost: number
  /** The priced model of a judge scorer. */
  judge?: Required<Sampling.Judge>
  /** Whether the caller may see this run. */
  allowed: (run: Run.Info) => boolean
}

/** An upper estimate of one call: every prompt token at the dearest input price and a reply of the most tokens. */
function estimate(messages: Model.Message[], price: Required<Sampling.Judge>["price"], maxTokens: number) {
  const input = Math.max(price.inputPerMTok, price.cacheWritePerMTok ?? 0)
  return (Compaction.estimate(messages) * input + maxTokens * price.outputPerMTok) / 1_000_000
}

/** Scores the chosen runs one at a time, so the limit is checked before each call with the ones before it counted. */
export async function score(options: Options, input: Input): Promise<Score.RunsResult> {
  const results: Score.RunsResult["results"] = []
  let cost = 0
  for (const runID of input.runIDs) {
    const found = await options.queue(runID, async () => {
      const run = await options.runs.get(runID)
      if (!run || run.agentID !== input.agentID || !input.allowed(run)) return { status: "not_found" as const }
      if (run.status === "running") return { status: "unfinished" as const }
      const existing = (await options.scores(runID)).find(
        (entry) => entry.source === "scorer" && entry.scorerID === input.scorer.id,
      )
      if (existing) return { status: "already_scored" as const, score: existing }
      const events = await options.runs.events(runID)
      const secrets = await options.secrets(runID)
      const save = async (outcome: Scoring.Outcome) => ({
        status: "scored" as const,
        score: await options.record(run, input.scorer.id, outcome, secrets),
      })
      const check = input.scorer.check
      if (check.type === "output_valid") return save(Scoring.outputValid(run))
      if (check.type !== "judge") return save(Scoring.evaluateAssertion(check, run, events))
      const judge = input.judge
      if (!judge) return { status: "failed" as const }
      const messages = Scoring.judgeMessages({
        run,
        events,
        messages: await options.runs.messages(runID),
        rubric: check.rubric,
        secrets,
      })
      const most = estimate(messages, judge.price, options.maxTokens())
      if (cost + most > input.maxCost) return { status: "over_limit" as const }
      if (most > options.budget()) return { status: "over_budget" as const }
      const signal = AbortSignal.timeout(TIMEOUT_MS)
      const response = await judge.model
        .generate({ messages, signal, outputSchema: Scoring.VERDICT_SCHEMA })
        .catch((cause: unknown) => {
          console.error(`Judge scorer '${input.scorer.id}' failed for run ${runID}:`, cause)
          return undefined
        })
      const spent = response?.usage?.cost ?? most
      cost += spent
      options.spend(spent)
      // A cut-off or unreadable verdict is not stored, so the run can be scored again.
      const verdict =
        !response || response.finishReason === "length"
          ? undefined
          : Scoring.parseVerdict(response.message.content ?? "")
      return verdict ? save(verdict) : { status: "failed" as const }
    })
    results.push({ runID, ...found })
  }
  return { results, cost }
}
