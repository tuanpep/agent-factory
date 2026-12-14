export * as TestCase from "./test-case"

import { z } from "zod"

import { Id } from "./id"
import { Run } from "./run"

/** What a test checks about the finished run. Data, so cases can be stored and shown. */
export const Check = z.discriminatedUnion("type", [
  z.object({ type: z.literal("status"), is: Run.Status }),
  z.object({ type: z.literal("answer_contains"), text: z.string().min(1), ignoreCase: z.boolean().default(false) }),
  z.object({ type: z.literal("tool_called"), tool: z.string().min(1), times: z.number().int().positive().optional() }),
  z.object({ type: z.literal("tool_not_called"), tool: z.string().min(1) }),
  z.object({ type: z.literal("max_steps"), value: z.number().int().positive() }),
  /** The output (typed-output agents) deep-equals this value. */
  z.object({ type: z.literal("output_equals"), value: z.unknown() }),
])
export type Check = z.infer<typeof Check>

export const Info = z.object({
  id: Id.TestCase,
  agentID: Id.Agent,
  name: z.string().trim().min(1).max(120),
  task: z.string().trim().min(1),
  checks: z.array(Check).min(1),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type Info = z.infer<typeof Info>

export const Input = Info.pick({ name: true, task: true, checks: true })
export type Input = z.infer<typeof Input>

export const CheckResult = z.object({ check: Check, passed: z.boolean(), message: z.string() })
export type CheckResult = z.infer<typeof CheckResult>

/** The task and checks are copies, so editing the case does not rewrite old results. */
export const Result = z.object({
  testCaseID: Id.TestCase,
  /** Open its trace. Null when the run never started. */
  runID: z.string().nullable(),
  task: z.string(),
  checks: z.array(CheckResult),
  passed: z.boolean(),
})
export type Result = z.infer<typeof Result>

export const EvalRun = z.object({
  id: Id.EvalRun,
  agentID: Id.Agent,
  agentVersion: z.number().int().positive(),
  status: z.enum(["running", "finished", "failed"]),
  passed: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  createdAt: z.string(),
  finishedAt: z.string().nullable(),
  results: z.array(Result),
})
export type EvalRun = z.infer<typeof EvalRun>

/** Run these cases (all when `testCaseIDs` is unset) against the draft or the published version. */
export const RunInput = z.object({
  testCaseIDs: z.array(Id.TestCase).min(1).optional(),
  draft: z.boolean().default(false),
})
export type RunInput = z.infer<typeof RunInput>
