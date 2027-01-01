export * as Portfolio from "./portfolio"

import type { AgentRecord } from "@xone/contracts/agent-record"
import type { Auth } from "@xone/contracts/auth"
import type { Autonomy } from "@xone/contracts/autonomy"
import type { Portfolio as Contract } from "@xone/contracts/portfolio"
import type { RunFact } from "@xone/contracts/run-fact"
import { Score } from "@xone/contracts/score"

import { Access } from "./access"
import type { RunFactStore } from "./run-fact-store"
import type { ScoreStore } from "./score-store"
import type { TestSpendStore } from "./test-spend-store"

const FACT_LIMIT = 10_000
const DAY = 24 * 60 * 60 * 1000

export interface Input {
  facts: Pick<RunFactStore.Store, "list">
  scores: Pick<ScoreStore.Store, "listByAgent">
  testSpend: Pick<TestSpendStore.Store, "list">
  records: () => AgentRecord.Info[]
  name: (agentID: string) => string | undefined
  /** Published versions with the digest of their release. */
  versions: (agentID: string) => Promise<{ version: number; digest: string | null }[]>
  reversals: (agentID: string, since: string) => Autonomy.Reversal[]
  requireReader: (agentID: string, actor: Auth.Actor) => void
}

const average = (costs: number[]) => (costs.length ? costs.reduce((sum, cost) => sum + cost, 0) / costs.length : null)
const total = (costs: number[]) => costs.reduce((sum, cost) => sum + cost, 0)

export function create(deps: Input) {
  async function costs(agentID: string, actor: Auth.Actor): Promise<Contract.AgentCosts | undefined> {
    if (deps.name(agentID) === undefined) return undefined
    deps.requireReader(agentID, actor)
    const [versions, spent, facts] = await Promise.all([
      deps.versions(agentID),
      deps.testSpend.list({ agentID }),
      deps.facts.list({ agentID }, FACT_LIMIT),
    ])
    return {
      agentID,
      versions: versions
        .toSorted((a, b) => b.version - a.version)
        .map(({ version, digest }) => {
          // A test of the draft that became this release counts: it ran the same pinned behavior.
          const trials = new Map<string, number>()
          for (const entry of spent.filter((entry) => digest !== null && entry.digest === digest))
            trials.set(entry.testRunID, (trials.get(entry.testRunID) ?? 0) + entry.cost)
          const real = facts
            .filter(
              (fact) => fact.workClass !== "test" && fact.target?.kind === "version" && fact.target.number === version,
            )
            .map((fact) => fact.usage.cost)
          return {
            version,
            forecastPerRun: average([...trials.values()]),
            testRuns: trials.size,
            actualPerRun: average(real),
            actualRuns: real.length,
            actualCost: total(real),
          }
        }),
    }
  }

  async function row(record: AgentRecord.Info, facts: RunFact.Info[], since: string): Promise<Contract.Row> {
    const feedback = (await deps.scores.listByAgent(record.agentID)).filter(
      (score) => score.scorerID === Score.FEEDBACK_SCORER_ID && score.createdAt >= since,
    )
    const completed = facts.filter((fact) => fact.status === "completed").length
    // Delegated runs are inside their parent's usage; `own` adds up without counting them twice.
    const cost = total(facts.map((fact) => fact.own.cost))
    return {
      agentID: record.agentID,
      name: deps.name(record.agentID) ?? record.agentID,
      scope: record.scope,
      state: record.state,
      ownerID: record.ownerID,
      adoption: { people: new Set(facts.flatMap((fact) => fact.userID ?? [])).size, runs: facts.length },
      quality: {
        completed,
        thumbsUp: feedback.filter((score) => score.value >= 0.5).length,
        thumbsDown: feedback.filter((score) => score.value < 0.5).length,
        reversals: deps.reversals(record.agentID, since).length,
      },
      value: {
        cost,
        actions: total(
          facts.map(
            (fact) => fact.actions.filter((action) => action.effect !== "read" && action.outcome === "ok").length,
          ),
        ),
        costPerCompletedRun: completed ? cost / completed : null,
      },
    }
  }

  async function report(query: Contract.Query, actor: Auth.Actor): Promise<Contract.Report> {
    Access.requireAdmin(actor)
    const since = new Date(Date.now() - query.days * DAY).toISOString()
    const [all, tests] = await Promise.all([
      deps.facts.list({ from: since }, FACT_LIMIT + 1),
      deps.testSpend.list({ since }),
    ])
    const facts = all.slice(0, FACT_LIMIT).filter((fact) => fact.workClass !== "test")
    const rows = await Promise.all(
      deps
        .records()
        .filter((record) => record.scope !== "personal")
        .map((record) =>
          row(
            record,
            facts.filter((fact) => fact.agentID === record.agentID),
            since,
          ),
        ),
    )
    return {
      since,
      testCost: total(tests.map((entry) => entry.cost)),
      rows: rows.toSorted((a, b) => b.adoption.runs - a.adoption.runs || a.name.localeCompare(b.name)),
      truncated: all.length > FACT_LIMIT,
    }
  }

  return { report, costs }
}
