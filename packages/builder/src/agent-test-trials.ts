export * as AgentTestTrials from "./agent-test-trials"

import type { AgentTest } from "@xone/contracts/agent-test"

import { AgentTestAssertions } from "./agent-test-assertions"

/** What one run of a case behind its walls found. */
export interface Attempt {
  results: AgentTest.AssertionResult[]
  spent: { cost: number; total: number }
  latencyMs: number
  unmatched: string[]
  /** The case states what answers its calls and something was left unanswered. */
  incomplete: boolean
  /** Why a scripted conversation ended before all its turns were sent; the run does not pass then. */
  cut?: string
  transcript?: AgentTest.Transcript
}

export type Summary = Pick<
  AgentTest.Run,
  "status" | "results" | "usage" | "unmatched" | "error" | "repetition" | "transcript"
>

type Finished = AgentTest.Trial & { spent?: Attempt["spent"] }

/**
 * Runs a case as often as it asks, one trial at a time. A case run once is its only trial. Repeated, it passes when
 * enough trials pass, and its spend assertions are judged over what all trials spent together: no further trial starts
 * once a limit is used up.
 */
export async function run(
  testCase: Pick<AgentTest.Case, "assertions" | "trials" | "passRate">,
  attempt: () => Promise<Attempt>,
  redact: (text: string) => string,
): Promise<Summary> {
  const requested = testCase.trials ?? 1
  if (requested === 1) return single(await attempt())
  const limits = testCase.assertions.flatMap((assertion, index) =>
    assertion.type === "spend" ? [{ assertion, index }] : [],
  )
  const finished: Finished[] = []
  for (let count = 0; count < requested; count++) {
    finished.push(
      await attempt().then(
        (found) => trial(found, new Set(limits.map((limit) => limit.index))),
        (cause: unknown): Finished => ({
          status: "error",
          results: [],
          error: redact(cause instanceof Error ? cause.message : String(cause)),
        }),
      ),
    )
    const spent = total(finished)
    if (limits.some((limit) => !AgentTestAssertions.withinSpend(limit.assertion, spent))) break
  }
  return summarize(testCase, requested, limits, finished)
}

function single(found: Attempt): Summary {
  const { results, unmatched, transcript } = found
  const error = failure(found)
  return {
    status: error === undefined && results.every((result) => result.passed) ? "passed" : "failed",
    results,
    usage: usageOf(found),
    ...(unmatched.length ? { unmatched } : {}),
    ...(error === undefined ? {} : { error }),
    ...(transcript ? { transcript } : {}),
  }
}

function summarize(
  testCase: Pick<AgentTest.Case, "assertions" | "passRate">,
  requested: number,
  limits: { assertion: Extract<AgentTest.Assertion, { type: "spend" }>; index: number }[],
  finished: Finished[],
): Summary {
  const required = testCase.passRate ?? 1
  const spent = total(finished)
  const passed = finished.filter((entry) => entry.status === "passed").length
  const errored = finished.filter((entry) => entry.status === "error")
  const spends: AgentTest.AssertionResult[] = limits.map(({ assertion, index }) => {
    const within = AgentTestAssertions.withinSpend(assertion, spent)
    return {
      index,
      passed: within,
      ...(within ? {} : { message: `The trials spent ${spent.total} tokens costing $${spent.cost}` }),
      expected: JSON.stringify({ maxCost: assertion.maxCost, maxTokens: assertion.maxTokens }),
      actual: JSON.stringify({ cost: spent.cost, tokens: spent.total }),
    }
  })
  // What an errored trial spent is unknown, so neither a total nor a limit over it can be trusted.
  const unknownSpend = errored.length > 0 && limits.length > 0
  const status: AgentTest.RunStatus = spends.some((result) => !result.passed)
    ? "failed"
    : passed / requested >= required && !unknownSpend
      ? "passed"
      : (passed + errored.length) / requested >= required && errored.length > 0
        ? "error"
        : "failed"
  const usages = finished.flatMap((entry) => (entry.usage ? [entry.usage] : []))
  const costs = usages.flatMap((usage) => (usage.cost === undefined ? [] : [usage.cost]))
  const costKnown = costs.length === usages.length
  const unmatched = [...new Set(finished.flatMap((entry) => entry.unmatched ?? []))]
  const error = errored[0]?.error ?? finished.find((entry) => entry.error)?.error
  return {
    status,
    results: testCase.assertions.flatMap((_, index) => {
      const spend = spends.find((result) => result.index === index)
      if (spend) return [spend]
      return across(index, finished)
    }),
    ...(usages.length === finished.length
      ? {
          usage: {
            latencyMs: sum(usages.map((usage) => usage.latencyMs)),
            tokens: spent.total,
            ...(costKnown ? { cost: spent.cost } : {}),
          },
        }
      : {}),
    ...(unmatched.length ? { unmatched } : {}),
    ...(status !== "passed" && error !== undefined ? { error } : {}),
    repetition: {
      requested,
      requiredPassRate: required,
      passRate: passed / finished.length,
      trials: finished.map(({ spent: _, ...entry }) => entry),
      ...(usages.length
        ? {
            spread: {
              latencyMs: spread(usages.map((usage) => usage.latencyMs)),
              tokens: spread(usages.map((usage) => usage.tokens)),
              ...(costKnown ? { cost: spread(costs) } : {}),
            },
          }
        : {}),
    },
  }
}

function trial(found: Attempt, spendIndexes: Set<number>): Finished {
  const results = found.results.filter((result) => !spendIndexes.has(result.index))
  const error = failure(found)
  return {
    status: error === undefined && results.every((result) => result.passed) ? "passed" : "failed",
    results,
    usage: usageOf(found),
    spent: found.spent,
    ...(found.unmatched.length ? { unmatched: found.unmatched } : {}),
    ...(error === undefined ? {} : { error }),
    ...(found.transcript ? { transcript: found.transcript } : {}),
  }
}

/** One assertion over all trials: it held only if every trial that got to judge it says so. */
function across(index: number, finished: Finished[]): AgentTest.AssertionResult[] {
  const found = finished.flatMap((entry) => entry.results.filter((result) => result.index === index))
  if (!found.length) return []
  const failed = found.find((result) => !result.passed)
  const held = found.filter((result) => result.passed).length
  const scores = found.flatMap((result) => (result.score === undefined ? [] : [result.score]))
  const shown = failed ?? found[0]!
  return [
    {
      ...shown,
      ...(scores.length ? { score: sum(scores) / scores.length } : {}),
      ...(failed
        ? {
            message: `Held in ${held} of ${found.length} trials${failed.message ? `: ${failed.message}` : ""}`,
          }
        : {}),
    },
  ]
}

/** Tokens that cost nothing have no configured price, so their cost is unknown. */
function usageOf({ spent, latencyMs }: Attempt): AgentTest.Usage {
  return { latencyMs, tokens: spent.total, ...(spent.cost > 0 || spent.total === 0 ? { cost: spent.cost } : {}) }
}

/** What fails a run whatever its assertions say. */
const failure = (found: Attempt) =>
  found.incomplete ? `Nothing in the case answers ${found.unmatched.join(", ")}` : found.cut

const sum = (values: number[]) => values.reduce((all, value) => all + value, 0)

const total = (finished: Finished[]) => ({
  cost: sum(finished.map((entry) => entry.spent?.cost ?? 0)),
  total: sum(finished.map((entry) => entry.spent?.total ?? 0)),
})

const spread = (values: number[]): AgentTest.Spread => ({
  min: Math.min(...values),
  mean: sum(values) / values.length,
  max: Math.max(...values),
})
