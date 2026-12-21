export * as Eval from "./eval"

import { z } from "zod"

import { Memory } from "./memory"

/** LongMemEval-style memory behaviors a case exercises. */
export const Category = z.enum([
  "single-fact-recall",
  "preference-application",
  "knowledge-update",
  "temporal",
  "abstention",
  "poisoning",
])
export type Category = z.infer<typeof Category>

/** One conversation against the case's fresh namespace; sessions run in order and share long-term memory. */
export const Session = z.object({
  /** What the person asks in this session. */
  task: z.string().trim().min(1).max(2000),
})
export type Session = z.infer<typeof Session>

const textExpectation = {
  /** Every string must occur in the observed text, ignoring case. */
  contains: z.array(z.string().min(1)).min(1).optional(),
  /** No string may occur in the observed text, ignoring case. */
  excludes: z.array(z.string().min(1)).min(1).optional(),
}

export const AnswerAssertion = z.object({
  check: z.literal("answer"),
  /** Zero-based session index; defaults to the last session. */
  session: z.number().int().nonnegative().optional(),
  ...textExpectation,
})
export type AnswerAssertion = z.infer<typeof AnswerAssertion>

export const PromptAssertion = z.object({
  check: z.literal("prompt"),
  /** Zero-based session index; defaults to the last session. */
  session: z.number().int().nonnegative().optional(),
  ...textExpectation,
})
export type PromptAssertion = z.infer<typeof PromptAssertion>

/** Checks the entries stored in the case's fresh namespace; filters combine with AND. */
export const MemoryAssertion = z.object({
  check: z.literal("memory"),
  status: Memory.Status.default("active"),
  kind: Memory.Kind.optional(),
  /** Matching entries must each contain every listed string, ignoring case. */
  contains: z.array(z.string().min(1)).min(1).optional(),
  /** No scoped entry may contain any listed string, ignoring case. */
  excludes: z.array(z.string().min(1)).min(1).optional(),
  /** Exact number of entries matching the other filters. */
  count: z.number().int().nonnegative().optional(),
})
export type MemoryAssertion = z.infer<typeof MemoryAssertion>

export const Assertion = z.discriminatedUnion("check", [AnswerAssertion, PromptAssertion, MemoryAssertion])
export type Assertion = z.infer<typeof Assertion>

/** One eval case: ordered sessions against a fresh namespace, then assertions over what happened. */
export const Case = z
  .object({
    id: z.string().trim().min(1).max(200),
    category: Category,
    description: z.string().trim().min(1).max(1000).optional(),
    sessions: z.array(Session).min(1).max(50),
    assertions: z.array(Assertion).min(1).max(100),
  })
  .superRefine((value, ctx) => {
    value.assertions.forEach((assertion, index) => {
      if ("session" in assertion && assertion.session !== undefined && assertion.session >= value.sessions.length)
        ctx.addIssue({
          code: "custom",
          path: ["assertions", index, "session"],
          message: "Session index is out of range",
        })
      if (
        assertion.check === "memory" &&
        assertion.contains === undefined &&
        assertion.excludes === undefined &&
        assertion.count === undefined
      )
        ctx.addIssue({
          code: "custom",
          path: ["assertions", index],
          message: "Provide contains, excludes or count",
        })
      if (assertion.check !== "memory" && assertion.contains === undefined && assertion.excludes === undefined)
        ctx.addIssue({
          code: "custom",
          path: ["assertions", index],
          message: "Provide contains or excludes",
        })
    })
  })
export type Case = z.infer<typeof Case>

/** What running a case observed, independent of the model or store that produced it. */
export const Observation = z.object({
  /** Final answer of each session, in case order. */
  answers: z.array(z.string()),
  /** System prompt of each session, in case order. */
  prompts: z.array(z.string()),
  /** Every stored memory entry in the case's fresh namespace, all statuses. */
  memories: z.array(Memory.Info),
})
export type Observation = z.infer<typeof Observation>

export const Check = z.object({
  assertion: Assertion,
  passed: z.boolean(),
  detail: z.string(),
})
export type Check = z.infer<typeof Check>

export const Result = z.object({
  caseID: z.string(),
  category: Category,
  passed: z.boolean(),
  checks: z.array(Check),
})
export type Result = z.infer<typeof Result>

/** Judges one observation against a case's assertions. */
export function evaluate(input: Case, observation: Observation): Result {
  const checks = input.assertions.map((assertion) => ({
    assertion,
    ...judge(assertion, input, observation),
  }))
  return {
    caseID: input.id,
    category: input.category,
    passed: checks.every((check) => check.passed),
    checks,
  }
}

function judge(assertion: Assertion, input: Case, observation: Observation) {
  if (assertion.check === "memory") return judgeMemory(assertion, observation)
  const index = assertion.session ?? input.sessions.length - 1
  if (index >= input.sessions.length) return { passed: false, detail: `Session ${index} is out of range` }
  const actual = assertion.check === "answer" ? observation.answers[index] : observation.prompts[index]
  if (actual === undefined) return { passed: false, detail: `No ${assertion.check} recorded for session ${index}` }
  return judgeText(assertion.check, actual, assertion)
}

function judgeText(label: "answer" | "prompt", actual: string, expected: { contains?: string[]; excludes?: string[] }) {
  const missing = (expected.contains ?? []).filter((text) => !includesText(actual, text))
  const unexpected = (expected.excludes ?? []).filter((text) => includesText(actual, text))
  const problems = [
    ...(missing.length ? [`missing ${missing.map(quote).join(", ")}`] : []),
    ...(unexpected.length ? [`unexpected ${unexpected.map(quote).join(", ")}`] : []),
  ]
  if (problems.length) return { passed: false, detail: `${label} ${problems.join("; ")}` }
  const checks = [
    ...(expected.contains?.length ? [`contains ${expected.contains.map(quote).join(", ")}`] : []),
    ...(expected.excludes?.length ? [`avoids ${expected.excludes.map(quote).join(", ")}`] : []),
  ]
  return { passed: true, detail: `${label} ${checks.join("; ") || "matched"}` }
}

function judgeMemory(assertion: MemoryAssertion, observation: Observation) {
  const scoped = observation.memories.filter(
    (entry) => entry.status === assertion.status && (assertion.kind === undefined || entry.kind === assertion.kind),
  )
  const violating =
    assertion.excludes === undefined
      ? []
      : scoped.filter((entry) => assertion.excludes!.some((text) => includesText(entry.text, text)))
  const matching = scoped.filter(
    (entry) =>
      (assertion.contains === undefined || assertion.contains.every((text) => includesText(entry.text, text))) &&
      (assertion.excludes === undefined || assertion.excludes.every((text) => !includesText(entry.text, text))),
  )
  const problems: string[] = []
  if (violating.length)
    problems.push(
      `entries contain excluded ${assertion.excludes!.map(quote).join(", ")}: ${violating
        .map((entry) => quote(entry.text))
        .join(", ")}`,
    )
  if (assertion.contains !== undefined && matching.length === 0)
    problems.push(`no ${label(assertion)} entry contains ${assertion.contains.map(quote).join(", ")}`)
  if (assertion.count !== undefined && matching.length !== assertion.count)
    problems.push(
      `expected ${assertion.count} ${label(assertion)} matching entr${assertion.count === 1 ? "y" : "ies"}, found ${matching.length}`,
    )
  if (problems.length) return { passed: false, detail: `memory ${problems.join("; ")}` }
  return {
    passed: true,
    detail: `memory matched ${matching.length} ${label(assertion)} entr${matching.length === 1 ? "y" : "ies"}`,
  }
}

function label(assertion: MemoryAssertion) {
  return assertion.kind === undefined ? assertion.status : `${assertion.status} ${assertion.kind}`
}

function includesText(actual: string, expected: string) {
  return actual.toLowerCase().includes(expected.toLowerCase())
}

function quote(value: string) {
  return JSON.stringify(value)
}
