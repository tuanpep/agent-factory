export * as Sampling from "./sampling"

import type { Model } from "@xone/agent/model"
import { Queue } from "@xone/agent/queue"
import type { Store } from "@xone/agent/store"
import type { AgentSpec } from "@xone/contracts/agent-spec"
import type { Evaluation } from "@xone/contracts/evaluation"
import { Id } from "@xone/contracts/id"
import type { Run } from "@xone/contracts/run"
import { TokenUsage } from "@xone/contracts/token-usage"

import { Hash } from "./hash"
import type { ScoreStore } from "./score-store"
import { Scoring } from "./scoring"

/** A sample still pending after this long belongs to a process that is gone. Longer than any policy's timeout. */
const INTERRUPTED_AFTER_MS = 60 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000
/** How long past its timeout a sent call may still be settling before its cost counts as lost. */
const SETTLING_MS = 60 * 1000

/** The model a judge check runs on, with the price its provider has configured for it. */
export interface Judge {
  model: Model.Info
  price?: { inputPerMTok: number; outputPerMTok: number; cachedPerMTok?: number; cacheWritePerMTok?: number }
}

/** Only an explicit price of zero makes a call free. */
const free = (price: NonNullable<Judge["price"]>) =>
  [price.inputPerMTok, price.outputPerMTok, price.cachedPerMTok ?? 0, price.cacheWritePerMTok ?? 0].every(
    (amount) => amount === 0,
  )

export interface Options {
  store: ScoreStore.Store
  runs: Pick<Store.Store, "get" | "events" | "messages">
  /** The policies in the platform settings as they are now. */
  policies: () => readonly Evaluation.Policy[]
  /** The spec of the release the run ran with. */
  spec: (run: Run.Info) => Promise<AgentSpec.Info | undefined>
  version: (run: Run.Info) => number
  /** Undefined when the provider cannot be used. The model has no fallbacks: only the priced one is called. */
  judge: (spec: AgentSpec.Info | undefined, policy: Evaluation.Policy) => Judge | undefined
  secrets: (runID: string) => Promise<readonly string[]>
  /** Whether the run's user may still act. */
  active?: (userID: string) => Promise<boolean>
}

/** What a policy asks of a run. A change makes a new revision, so results of two rubrics are never added up. */
export function revision(policy: Evaluation.Policy): string {
  return Hash.sha256({ check: policy.check, provider: policy.provider ?? null, threshold: policy.threshold })
}

/**
 * Scores a sample of delivered runs on its own queue. Nothing here writes to a run, its events or its scores, so a
 * slow or broken scorer cannot change what the user got.
 */
export function create(options: Options) {
  const { store, runs } = options
  const selection = Queue.create()
  const execution = Queue.create()
  const report = (runID: string) => (cause: unknown) => console.error(`Could not sample run ${runID}:`, cause)
  const now = () => new Date().toISOString()

  const sweep = async () => {
    await store.expireEvaluations(now())
    await store.interruptEvaluations(new Date(Date.now() - INTERRUPTED_AFTER_MS).toISOString(), now())
  }

  const expiresAt = (run: Run.Info, policy: Evaluation.Policy) =>
    policy.retentionDays === undefined
      ? undefined
      : new Date(Date.parse(run.finishedAt ?? run.createdAt) + policy.retentionDays * DAY_MS).toISOString()

  /** Why this policy may not use this run now. Asked before a run is sampled and again before and after scoring. */
  async function refusal(run: Run.Info, policy: Evaluation.Policy): Promise<Evaluation.Unavailable | undefined> {
    if (!policy.enabled || !policy.agentIDs.includes(run.agentID)) return "out_of_scope"
    if (run.status === "running" || !policy.statuses.includes(run.status)) return "out_of_scope"
    if (policy.origins?.length && !policy.origins.includes(Scoring.originOf(run))) return "out_of_scope"
    if (run.userID !== undefined && options.active && !(await options.active(run.userID))) return "out_of_scope"
    if (policy.consent === undefined) return "consent_revoked"
    if (policy.consent === "user" && (run.userID === undefined || !(await store.consent(run.userID))))
      return "consent_revoked"
    const expires = expiresAt(run, policy)
    return expires !== undefined && expires <= now() ? "expired" : undefined
  }

  /**
   * Why no call may be made for this policy now. Only a judge costs money, and one whose cost cannot be bounded is not
   * called: its model needs a price, and unless that is zero, no call sent today may have an unknown cost.
   */
  async function unaffordable(policy: Evaluation.Policy, judge: Judge | undefined) {
    if (policy.check.type !== "judge") return undefined
    if (policy.dailyBudget === undefined) return "budget"
    // A provider that cannot be used is reported as that when the sample runs.
    if (!judge) return undefined
    if (!judge.price) return "unpriced"
    const since = `${now().slice(0, 10)}T00:00:00.000Z`
    if ((await store.evaluationCost(policy.id, since)) >= policy.dailyBudget) return "budget"
    const staleBefore = new Date(Date.now() - policy.timeoutSeconds * 1000 - SETTLING_MS).toISOString()
    return !free(judge.price) && (await store.evaluationCostUnknown(policy.id, since, staleBefore))
      ? "cost_unknown"
      : undefined
  }

  async function select(runID: string) {
    const policies = options.policies().filter((policy) => policy.enabled)
    if (!policies.length) return
    const run = await runs.get(runID)
    // A delegated run was not delivered to anyone, and a draft run is a test of no release.
    if (
      !run ||
      run.status === "running" ||
      run.parentRunID ||
      run.origin?.kind === "app" ||
      run.snapshot?.target.kind === "draft"
    )
      return
    await sweep()
    for (const policy of policies) {
      if ((await refusal(run, policy)) !== undefined) continue
      const selected = Scoring.fraction(run.id, policy.id) < policy.rate
      const short = selected ? await unaffordable(policy, options.judge(await options.spec(run), policy)) : undefined
      const createdAt = now()
      const hash = run.snapshot?.target.hash
      const expires = expiresAt(run, policy)
      const record: Evaluation.Info = {
        id: Id.create("evaluation"),
        runID: run.id,
        agentID: run.agentID,
        release: { version: options.version(run), ...(hash === undefined ? {} : { hash }) },
        policyID: policy.id,
        rubricRevision: revision(policy),
        scorer: {
          id: policy.id,
          type: policy.check.type,
          ...(policy.provider === undefined ? {} : { provider: policy.provider }),
        },
        status: !selected ? "skipped" : short ? "unavailable" : "pending",
        ...(short ? { unavailable: short } : {}),
        createdAt,
        finishedAt: selected && !short ? null : createdAt,
        ...(expires === undefined ? {} : { expiresAt: expires }),
      }
      if (!(await store.claimEvaluation(record)) || record.status !== "pending") continue
      // One sample at a time, so a budget is overrun by at most the call that reaches it.
      void execution("samples", () => execute(record)).catch(report(run.id))
    }
  }

  async function execute(record: Evaluation.Info) {
    const stored = (await store.evaluationsByRun(record.runID)).find((entry) => entry.id === record.id)
    if (stored?.status !== "pending") return
    let current = record
    // Stored before anything is sent, so a call that never settles still counts as one of unknown cost.
    const dispatch = async (scorer: Evaluation.Info["scorer"]) => {
      const sent = { ...current, scorer, sentAt: now(), costUnknown: true }
      if (!(await store.settleEvaluation(sent))) return false
      current = sent
      return true
    }
    const outcome = await evaluate(record, dispatch).catch((cause: unknown): Partial<Evaluation.Info> => {
      report(record.runID)(cause)
      return { status: "unavailable", unavailable: "scorer_unavailable" }
    })
    await store.settleEvaluation({ ...current, ...outcome, finishedAt: now() })
  }

  async function evaluate(
    record: Evaluation.Info,
    dispatch: (scorer: Evaluation.Info["scorer"]) => Promise<boolean>,
  ): Promise<Partial<Evaluation.Info>> {
    const unavailable = (reason: Evaluation.Unavailable) => ({ status: "unavailable" as const, unavailable: reason })
    const policy = options.policies().find((entry) => entry.id === record.policyID)
    const run = await runs.get(record.runID)
    if (!policy || !run) return unavailable("out_of_scope")
    if (revision(policy) !== record.rubricRevision) return unavailable("rubric_changed")
    const refused = await refusal(run, policy)
    if (refused !== undefined) return unavailable(refused)
    const events = await runs.events(run.id)
    const secrets = await options.secrets(run.id)
    const scored = (result: Scoring.Outcome) => ({
      status: "scored" as const,
      value: result.value,
      passed: result.value >= policy.threshold,
      // PostgreSQL JSON refuses NUL, which a model can reply with.
      note: Scoring.redactReason(result.reason, secrets).replaceAll("\u0000", ""),
    })
    const check = policy.check
    if (check.type === "output_valid") return scored(Scoring.outputValid(run))
    if (check.type !== "judge") return scored(Scoring.evaluateAssertion(check, run, events))
    const judge = options.judge(await options.spec(run), policy)
    const short = await unaffordable(policy, judge)
    if (short !== undefined) return unavailable(short)
    if (!judge) return unavailable("scorer_unavailable")
    const { model, price } = judge
    const scorer = { ...record.scorer, model: model.id }
    const messages = Scoring.judgeMessages({
      run,
      events,
      messages: await runs.messages(run.id),
      rubric: check.rubric,
      secrets,
    })
    if (!(await dispatch(scorer))) return {}
    const signal = AbortSignal.timeout(policy.timeoutSeconds * 1000)
    const response = await Promise.race([
      model.generate({ messages, signal, outputSchema: Scoring.VERDICT_SCHEMA }),
      // For an adapter that ignores the signal.
      new Promise<never>((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true })),
    ]).catch((cause: unknown) => {
      report(run.id)(cause)
      return undefined
    })
    // A free model's cost is known whatever happens to the call.
    const freed = price !== undefined && free(price)
    if (!response) return { ...unavailable(signal.aborted ? "timeout" : "scorer_unavailable"), costUnknown: !freed }
    const spent = {
      costUnknown: !freed && response.usage?.cost === undefined,
      ...(response.usage ? { usage: TokenUsage.of(response.usage) } : {}),
    }
    // Consent or scope may have gone while the model was answering: what it said is then not kept.
    const gone = await refusal(run, policy)
    if (gone !== undefined) return { ...unavailable(gone), ...spent }
    const verdict =
      response.finishReason === "length" ? undefined : Scoring.parseVerdict(response.message.content ?? "")
    return { ...(verdict ? scored(verdict) : unavailable("unreadable_verdict")), ...spent }
  }

  return {
    /** Call when a run has finished. Returns at once; calling it again for the same run adds nothing. */
    completed(runID: string) {
      void selection(runID, () => select(runID)).catch(report(runID))
    },
    async listByRun(runID: string) {
      await sweep()
      return store.evaluationsByRun(runID)
    },
    async listByAgent(agentID: string) {
      await sweep()
      return store.evaluationsByAgent(agentID)
    },
    async consent(userID: string): Promise<Evaluation.Consent> {
      return { granted: await store.consent(userID) }
    },
    async setConsent(userID: string, granted: boolean): Promise<Evaluation.Consent> {
      await store.setConsent(userID, granted)
      return { granted }
    },
    forget: (runIDs: string[]) => store.redactEvaluations(runIDs),
  }
}

/** Counts per release, policy and rubric revision, newest release first. */
export function report(records: readonly Evaluation.Info[]): Evaluation.Report[] {
  const groups = records.reduce((found, record) => {
    const key = JSON.stringify([record.release, record.policyID, record.rubricRevision])
    return found.set(key, [...(found.get(key) ?? []), record])
  }, new Map<string, Evaluation.Info[]>())
  return [...groups.values()]
    .map((group) => {
      const first = group[0]!
      const count = (keep: (record: Evaluation.Info) => boolean) => group.filter(keep).length
      const scored = count((record) => record.status === "scored")
      return {
        release: first.release,
        policyID: first.policyID,
        rubricRevision: first.rubricRevision,
        eligible: group.length,
        selected: count((record) => record.status !== "skipped"),
        scored,
        failed: count((record) => record.passed === false),
        unavailable: count((record) => record.status === "unavailable"),
        pending: count((record) => record.status === "pending"),
        reasons: group.reduce<Evaluation.Report["reasons"]>(
          (reasons, { unavailable }) =>
            unavailable ? { ...reasons, [unavailable]: (reasons[unavailable] ?? 0) + 1 } : reasons,
          {},
        ),
        coverage: scored / group.length,
        cost: group.reduce((total, record) => total + (record.usage?.cost ?? 0), 0),
      }
    })
    .toSorted((a, b) => b.release.version - a.release.version || a.policyID.localeCompare(b.policyID))
}
