export * as Scores from "./scores"

import type { Model } from "@xone/agent/model"
import { Queue } from "@xone/agent/queue"
import type { AgentSpec as AgentSpecContract } from "@xone/contracts/agent-spec"
import type { Auth } from "@xone/contracts/auth"
import { Id } from "@xone/contracts/id"
import type { Run } from "@xone/contracts/run"
import { Score } from "@xone/contracts/score"

import { Access } from "./access"
import type { AgentStore } from "./agent-store"
import type { Builder } from "./builder"
import { zodErrors } from "./domains/shared"
import { PastScoring } from "./past-scoring"
import type { ProviderStore } from "./provider-store"
import { Sampling } from "./sampling"
import type { ScoreStore } from "./score-store"
import { Scoring } from "./scoring"

type FieldError = AgentSpecContract.FieldError

/** Everything scoring needs from the Builder. Functions are read at call time, so settings and providers stay live. */
export interface Input {
  store: ScoreStore.Store
  runs: Sampling.Options["runs"]
  agents: Pick<AgentStore.Store, "version">
  /** The agent's spec as saved now. */
  spec: (agentID: string) => AgentSpecContract.Info | undefined
  latestVersion: (agentID: string) => AgentStore.VersionRecord | undefined
  modelFor: (spec: { provider?: string; model?: string }, model?: string) => Model.Info
  /** A model provider with a usable API key. */
  provider: (id: string) => ProviderStore.Record["info"] | undefined
  /** The platform's daily judge budget. */
  budget: () => number
  /** The sampling policies in the platform settings. */
  policies: Sampling.Options["policies"]
  maxTokens: () => number
  secrets: Sampling.Options["secrets"]
  requireMaintainer: (agentID: string, actor: Auth.Actor) => void
  /** Whether a run's user may still act. */
  active?: Sampling.Options["active"]
}

export function create(deps: Input) {
  const { store } = deps
  const scoreListeners = new Set<(score: Score.Info) => void>()
  const scoringQueue = Queue.create()
  const scoringScheduled = new Set<string>()
  let judgeSpend = { day: new Date().toISOString().slice(0, 10), cost: 0 }

  function judgeBudgetRemaining() {
    const day = new Date().toISOString().slice(0, 10)
    if (judgeSpend.day !== day) judgeSpend = { day, cost: 0 }
    return deps.budget() - judgeSpend.cost
  }

  async function recordScore(score: Score.Info) {
    const saved = await store.create(score)
    for (const listener of scoreListeners) {
      try {
        listener(saved)
      } catch (cause) {
        console.error("A score listener failed:", cause)
      }
    }
    return saved
  }

  function agentVersionFor(run: Run.Info) {
    const pin = run.parts?.find((part) => part.kind === "agent" && part.id === run.agentID)
    return pin?.version ?? deps.latestVersion(run.agentID)?.version ?? 0
  }

  function scheduleScoring(runID: string) {
    if (scoringScheduled.has(runID)) return
    scoringScheduled.add(runID)
    void scoringQueue(runID, async () => {
      try {
        await scoreRun(runID)
      } catch (cause) {
        console.error(`Could not score run ${runID}:`, cause)
      } finally {
        scoringScheduled.delete(runID)
      }
    })
  }

  /** Scores a finished run on the background queue; failures never change the run. */
  async function scoreRun(runID: string) {
    const run = await deps.runs.get(runID)
    if (!run || run.status === "running") return
    const pin = run.parts?.find((part) => part.kind === "agent" && part.id === run.agentID)
    const version = pin?.version ?? deps.latestVersion(run.agentID)?.version
    const record = version === undefined ? undefined : await deps.agents.version(run.agentID, version)
    const spec = record?.spec ?? deps.spec(run.agentID)
    const scorers = spec?.scoring?.scorers ?? []
    if (!spec || !scorers.length) return
    const events = await deps.runs.events(runID)
    const messages = await deps.runs.messages(runID)
    const existing = new Set(
      (await store.listByRun(runID)).filter((score) => score.source === "scorer").map((score) => score.scorerID),
    )
    const secrets = await deps.secrets(runID)
    for (const scorer of scorers) {
      if (existing.has(scorer.id) || !Scoring.shouldSample(run, scorer)) continue
      const check = scorer.check
      let outcome: Scoring.Outcome
      if (check.type === "judge") {
        if (judgeBudgetRemaining() <= 0) continue
        const model = deps.modelFor(spec, check.model)
        const prompt = Scoring.judgeMessages({ run, events, messages, rubric: check.rubric, secrets })
        const request = { messages: prompt, outputSchema: Scoring.VERDICT_SCHEMA }
        const response = await model.generate(request).catch((cause: unknown) => {
          console.error(`Judge scorer '${scorer.id}' failed for run ${runID}:`, cause)
          return undefined
        })
        if (!response) continue
        judgeSpend = { ...judgeSpend, cost: judgeSpend.cost + (response.usage?.cost ?? 0) }
        // A cut-off verdict is no verdict: it is not scored.
        if (response.finishReason === "length") {
          console.error(`Judge scorer '${scorer.id}' reply for run ${runID} was cut off at the output limit.`)
          continue
        }
        const verdict = Scoring.parseVerdict(response.message.content ?? "")
        outcome = verdict ?? { value: 0, reason: "Judge returned an unreadable verdict" }
      } else if (check.type === "output_valid") {
        outcome = Scoring.outputValid(run)
      } else {
        outcome = Scoring.evaluateAssertion(check, run, events)
      }
      await recordScorerScore(run, scorer.id, outcome, secrets)
    }
  }

  function recordScorerScore(run: Run.Info, scorerID: string, outcome: Scoring.Outcome, secrets: readonly string[]) {
    return recordScore(
      Score.Info.parse({
        id: Id.create("score"),
        runID: run.id,
        agentID: run.agentID,
        agentVersion: agentVersionFor(run),
        scorerID,
        value: outcome.value,
        reason: Scoring.redactReason(outcome.reason, secrets),
        source: "scorer",
        createdAt: new Date().toISOString(),
      }),
    )
  }

  /** Only the named provider and model, and their price, so no fallback with another price can answer. */
  function pricedJudge(provider: string | undefined, model: string | undefined): Sampling.Judge | undefined {
    // A named provider that cannot be used must not silently become another one.
    const info = provider === undefined ? undefined : deps.provider(provider)
    const name = model ?? info?.models[0]
    if (!provider || !info || !name) return undefined
    const price = info.pricing?.[name]
    return { model: deps.modelFor({ provider }, name), ...(price ? { price } : {}) }
  }

  /** Requests that spend on past runs go one at a time, so two never pass the daily budget together. */
  const pastScoringQueue = Queue.create()

  async function scorePastRuns(
    agentID: string,
    raw: Score.RunsInput,
    actor?: Auth.Actor,
  ): Promise<Score.RunsResult | { errors: FieldError[] } | undefined> {
    const spec = deps.spec(agentID)
    if (!spec) return undefined
    if (actor) deps.requireMaintainer(agentID, actor)
    const parsed = Score.RunsInput.safeParse(raw)
    if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
    const input = parsed.data
    const scorer = spec.scoring?.scorers.find((entry) => entry.id === input.scorerID)
    if (!scorer) return { errors: [{ path: ["scorerID"], message: `The agent has no scorer '${input.scorerID}'` }] }
    const judge =
      scorer.check.type === "judge" ? pricedJudge(spec.provider, scorer.check.model ?? spec.model) : undefined
    const price = judge?.price
    // A cost limit cannot hold a call whose price is unknown.
    if (scorer.check.type === "judge" && !price)
      return {
        errors: [
          { path: ["scorerID"], message: "A judge needs a model provider on the agent with a price for its model" },
        ],
      }
    return pastScoringQueue("past", () =>
      PastScoring.score(
        {
          runs: deps.runs,
          scores: (runID) => store.listByRun(runID),
          queue: scoringQueue,
          secrets: deps.secrets,
          record: recordScorerScore,
          budget: judgeBudgetRemaining,
          spend: (cost) => {
            // Rolls the day over before adding.
            judgeBudgetRemaining()
            judgeSpend = { ...judgeSpend, cost: judgeSpend.cost + cost }
          },
          maxTokens: deps.maxTokens,
        },
        {
          agentID,
          scorer,
          runIDs: input.runIDs,
          maxCost: input.maxCost,
          ...(judge && price ? { judge: { model: judge.model, price } } : {}),
          allowed: (run) => !actor || Access.canManage(run.userID ?? null, actor),
        },
      ),
    )
  }

  const sampling = Sampling.create({
    store,
    runs: deps.runs,
    policies: deps.policies,
    spec: async (run) => (await deps.agents.version(run.agentID, agentVersionFor(run)))?.spec ?? deps.spec(run.agentID),
    version: agentVersionFor,
    judge: (spec, policy) => {
      const name =
        (policy.check.type === "judge" ? policy.check.model : undefined) ??
        (policy.provider === undefined ? spec?.model : undefined)
      return pricedJudge(policy.provider ?? spec?.provider, name)
    },
    secrets: deps.secrets,
    ...(deps.active ? { active: deps.active } : {}),
  })

  const scores: Builder.Info["scores"] = {
    listByAgent: (agentID) => store.listByAgent(agentID),
    listByRun: (runID) => store.listByRun(runID),
    labelsByAgent: (agentID) => store.labelsByAgent(agentID),
    scoreRuns: scorePastRuns,
    label: async (runID, scoreID, userID, input) => {
      const score = (await store.listByRun(runID)).find((entry) => entry.id === scoreID)
      if (score?.source !== "scorer") return undefined
      const { agentID, scorerID } = score
      const updatedAt = new Date().toISOString()
      return store.saveLabel({ scoreID, runID, agentID, scorerID, userID, verdict: input.verdict, updatedAt })
    },
    feedback: async (runID, input) => {
      const run = await deps.runs.get(runID)
      if (!run || run.status === "running") return undefined
      const secrets = await deps.secrets(runID)
      const reason = input.reason?.trim() || (input.rating === "up" ? "Thumbs up" : "Thumbs down")
      return recordScore(
        Score.Info.parse({
          id: Id.create("score"),
          runID,
          agentID: run.agentID,
          agentVersion: agentVersionFor(run),
          scorerID: Score.FEEDBACK_SCORER_ID,
          value: input.rating === "up" ? 1 : 0,
          reason: Scoring.redactReason(reason, secrets),
          source: "user",
          createdAt: new Date().toISOString(),
        }),
      )
    },
    subscribe: (listener) => {
      scoreListeners.add(listener)
      return () => scoreListeners.delete(listener)
    },
  }

  return {
    scores,
    evaluations: sampling,
    /** A run reached its end: score it and consider it for sampling, both in the background. */
    completed: (runID: string) => {
      scheduleScoring(runID)
      sampling.completed(runID)
    },
    /** Drops the sampled records of deleted runs. */
    forget: (runIDs: Parameters<typeof sampling.forget>[0]) => sampling.forget(runIDs),
  }
}
