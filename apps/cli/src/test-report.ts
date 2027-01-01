export * as TestReport from "./test-report"

import type { AgentRelease } from "@xone/contracts/agent-release"
import type { AgentTest } from "@xone/contracts/agent-test"

/** A saved case and what its run found. A mandatory case the release policy names but nobody saved has no run. */
export interface Entry {
  caseID: string
  name: string
  status: AgentTest.RunStatus | "missing"
  run?: Omit<AgentTest.Run, "manifest">
}

export interface Gate {
  label: string
  reportID: string
  baseline: AgentRelease.Target | null
  summary: AgentRelease.Report["summary"]
  /** Why the release policy allows no movement. Empty: the gate is met. */
  blockers: string[]
}

export function entry(caseID: string, name: string, run: AgentTest.Run | undefined): Entry {
  if (!run) return { caseID, name, status: "missing" }
  const { manifest: _, ...rest } = run
  return { caseID, name, status: run.status, run: rest }
}

export function counts(entries: readonly Entry[]) {
  const passed = entries.filter((found) => found.status === "passed").length
  const errored = entries.filter((found) => found.status === "error").length
  const missing = entries.filter((found) => found.status === "missing").length
  return { total: entries.length, passed, failed: entries.length - passed - errored - missing, errored, missing }
}

export function format(entries: readonly Entry[], gate: Gate | null) {
  const found = counts(entries)
  const totals = [
    `${found.passed} passed`,
    `${found.failed} failed`,
    ...(found.errored ? [`${found.errored} errored`] : []),
    ...(found.missing ? [`${found.missing} missing`] : []),
  ].join(", ")
  return [
    ...entries.flatMap(lines),
    `${totals}.`,
    ...(!gate
      ? []
      : gate.blockers.length
        ? [`Gate '${gate.label}' missed:`, ...gate.blockers.map((blocker) => `  - ${blocker}`)]
        : [`Gate '${gate.label}' met.`]),
  ]
    .map((line) => `${line}\n`)
    .join("")
}

const LABELS = { passed: "PASS", failed: "FAIL", error: "ERROR", missing: "MISSING", pending: "PENDING" } as const

function lines({ name, status, run }: Entry) {
  const details = run ? [...trials(run), ...conversation(run)] : []
  const head = `${status === "running" ? "RUNNING" : LABELS[status]} ${name}${details.length ? ` (${details.join("; ")})` : ""}`
  if (!run || status === "passed") return [head]
  const reasons = [
    ...(run.error === undefined ? [] : [run.error]),
    ...run.results
      .filter((result) => !result.passed)
      .map((result) => result.message ?? `Assertion ${result.index + 1} did not hold`),
  ]
  return [head, ...reasons.map((reason) => `  - ${reason}`)]
}

function trials({ repetition }: Entry["run"] & {}) {
  if (!repetition) return []
  const ran = repetition.trials.length
  const passed = repetition.trials.filter((trial) => trial.status === "passed").length
  return [
    `${passed}/${ran} trials passed, pass rate ${percent(repetition.passRate)}, required ${percent(repetition.requiredPassRate)}`,
    ...(ran < repetition.requested ? [`stopped early, ${repetition.requested} requested`] : []),
  ]
}

/** One line for a conversation case: how long it went and why it ended, over all trials. */
function conversation(run: Entry["run"] & {}) {
  const transcripts = run.repetition
    ? run.repetition.trials.flatMap((trial) => (trial.transcript ? [trial.transcript] : []))
    : run.transcript
      ? [run.transcript]
      : []
  if (!transcripts.length) return []
  const turns = transcripts.map((transcript) => transcript.turns.length)
  const [min, max] = [Math.min(...turns), Math.max(...turns)]
  const ended = [...new Set(transcripts.map((transcript) => transcript.ended))]
  return [`${min === max ? min : `${min}-${max}`} ${max === 1 ? "turn" : "turns"}, ended ${ended.join(", ")}`]
}

const percent = (fraction: number) => `${Math.round(fraction * 100)}%`
