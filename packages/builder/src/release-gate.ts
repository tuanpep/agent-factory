export * as ReleaseGate from "./release-gate"

import type { AgentRelease } from "@xone/contracts/agent-release"
import type { AgentTest } from "@xone/contracts/agent-test"

import { Hash } from "./hash"

/** What one case asks and answers, without its name: evidence holds only while this hash does. */
export function caseHash(testCase: AgentTest.Case): string {
  return Hash.sha256({
    task: testCase.task,
    ...(testCase.conversation ? { conversation: testCase.conversation } : {}),
    assertions: testCase.assertions,
    ...(testCase.script ? { script: testCase.script } : {}),
    ...(testCase.dataset ? { dataset: testCase.dataset } : {}),
    ...(testCase.approvals ? { approvals: testCase.approvals } : {}),
    ...((testCase.trials ?? 1) > 1 ? { trials: testCase.trials, passRate: testCase.passRate ?? 1 } : {}),
  })
}

/** A run as one side of a comparison. */
export function side(run: AgentTest.Run): AgentRelease.Side {
  const repeated = run.repetition
  // Totals of fewer trials than asked for do not compare with full ones.
  const complete = !repeated || repeated.trials.length === repeated.requested
  const failures = [
    ...(run.error === undefined ? [] : [run.error]),
    ...run.results.filter((result) => !result.passed).map((result) => result.message ?? `Assertion ${result.index}`),
  ]
  return {
    runID: run.id as AgentRelease.Side["runID"],
    status: run.status,
    ...(complete ? run.usage : {}),
    failures: repeated
      ? [
          `${repeated.trials.filter((trial) => trial.status === "passed").length} of ${repeated.requested} trials passed`,
          ...(run.status === "passed" ? [] : failures),
        ]
      : failures,
  }
}

/** A side that errored recorded nothing to judge. */
const judged = (found: AgentRelease.Side | undefined) => found?.status === "passed" || found?.status === "failed"

const difference = (before: number | undefined, after: number | undefined) =>
  before === undefined || after === undefined ? undefined : after - before

export function compareCase(input: {
  testCase: AgentTest.Case
  critical: boolean
  /** False when the label points to nothing, so there is no baseline side. */
  hasBaseline: boolean
  baseline?: AgentRelease.Side
  candidate?: AgentRelease.Side
}): AgentRelease.CaseComparison {
  const { testCase, baseline, candidate } = input
  const costDelta = difference(baseline?.cost, candidate?.cost)
  const latencyDeltaMs = difference(baseline?.latencyMs, candidate?.latencyMs)
  const outcome: AgentRelease.Outcome =
    !judged(candidate) || (input.hasBaseline && !judged(baseline))
      ? "missing"
      : candidate!.status === "passed"
        ? baseline?.status === "failed"
          ? "fixed"
          : "passed"
        : baseline?.status === "passed"
          ? "regressed"
          : "failed"
  return {
    caseID: testCase.id,
    name: testCase.name,
    critical: input.critical,
    caseHash: caseHash(testCase),
    ...(baseline ? { baseline } : {}),
    ...(candidate ? { candidate } : {}),
    outcome,
    ...(costDelta === undefined ? {} : { costDelta }),
    ...(latencyDeltaMs === undefined ? {} : { latencyDeltaMs }),
  }
}

/** A mandatory case nothing saved answers to. */
export function absentCase(caseID: string): AgentRelease.CaseComparison {
  return { caseID: caseID as AgentRelease.CaseComparison["caseID"], name: "", critical: true, outcome: "missing" }
}

const total = (values: readonly (number | undefined)[]) => values.reduce<number>((sum, value) => sum + (value ?? 0), 0)

export function summarize(cases: readonly AgentRelease.CaseComparison[]): AgentRelease.Report["summary"] {
  const costs = cases.flatMap((entry) => (entry.costDelta === undefined ? [] : [entry.costDelta]))
  const latencies = cases.flatMap((entry) => (entry.latencyDeltaMs === undefined ? [] : [entry.latencyDeltaMs]))
  return {
    regressions: cases.filter((entry) => entry.outcome === "regressed").length,
    missing: cases.filter((entry) => entry.outcome === "missing").length,
    failedCritical: cases.filter((entry) => entry.critical && entry.candidate?.status === "failed").length,
    ...(costs.length ? { costDelta: total(costs) } : {}),
    ...(latencies.length ? { latencyDeltaMs: total(latencies) } : {}),
  }
}

/** Why the evidence allows no movement under the policy. Without a policy nothing blocks. */
export function blockers(
  policy: AgentRelease.Policy | null,
  cases: readonly AgentRelease.CaseComparison[],
  hasBaseline: boolean,
): string[] {
  if (!policy) return []
  const named = (entry: AgentRelease.CaseComparison) => entry.name || entry.caseID
  const perCase = cases.flatMap((entry) => {
    if (!entry.candidate || !judged(entry.candidate))
      return [`${entry.critical ? "Critical case" : "Case"} '${named(entry)}' has no result for the candidate`]
    return entry.critical && entry.candidate.status !== "passed" ? [`Critical case '${named(entry)}' failed`] : []
  })
  const { maxRegressions, maxCostIncrease, maxLatencyIncrease } = policy.thresholds
  const regressions = cases.filter((entry) => entry.outcome === "regressed").length
  const unjudged = (entry: AgentRelease.CaseComparison) => entry.baseline !== undefined && !judged(entry.baseline)
  const increase = (metric: "cost" | "latencyMs", name: string, limit: number | undefined): string[] => {
    if (limit === undefined || !hasBaseline) return []
    const compared = cases.filter((entry) => entry.baseline && entry.candidate)
    if (compared.some((entry) => entry.baseline![metric] === undefined || entry.candidate![metric] === undefined))
      return [`The ${name} of a run is unknown, so its threshold cannot be checked`]
    const before = total(compared.map((entry) => entry.baseline![metric]))
    const after = total(compared.map((entry) => entry.candidate![metric]))
    return after > before * (1 + limit)
      ? [`Total ${name} rose from ${before} to ${after}, above the allowed ${limit}`]
      : []
  }
  return [
    ...perCase,
    ...(maxRegressions !== undefined && cases.some(unjudged)
      ? ["The baseline has no result for some cases, so regressions cannot be counted"]
      : []),
    ...(maxRegressions !== undefined && regressions > maxRegressions
      ? [`${regressions} case(s) regressed; ${maxRegressions} allowed`]
      : []),
    ...increase("cost", "cost", maxCostIncrease),
    ...increase("latencyMs", "latency", maxLatencyIncrease),
  ]
}

/** The saved cases are still exactly the ones a report ran, and every mandatory one is among them. */
export function sameCases(report: AgentRelease.Report, saved: readonly AgentTest.Case[]): boolean {
  const ran = new Map(report.cases.flatMap((entry) => (entry.caseHash ? [[entry.caseID, entry.caseHash]] : [])))
  return ran.size === saved.length && saved.every((testCase) => ran.get(testCase.id) === caseHash(testCase))
}

/** Whether moving `label` needs the policy's checks. */
export function guards(policy: AgentRelease.Policy, label: string, weight: number): boolean {
  return policy.labels.includes(label) || (weight > 0 && policy.labels.includes("production"))
}
