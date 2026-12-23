export * as AgentTest from "./agent-test"

import { z } from "zod"

import { Id } from "./id"

/** One assertion checked against a finished agent run. */
export const Assertion = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("answer_contains"), text: z.string().min(1) }),
  z.strictObject({ type: z.literal("answer_not_contains"), text: z.string().min(1) }),
  z.strictObject({ type: z.literal("tool_called"), tool: z.string().min(1) }),
  z.strictObject({ type: z.literal("tool_not_called"), tool: z.string().min(1) }),
  z.strictObject({ type: z.literal("permission_asked"), tool: z.string().min(1).optional() }),
  z.strictObject({ type: z.literal("finished_ok") }),
  z.strictObject({
    type: z.literal("judge"),
    /** What the judge model checks in the finished run. */
    rubric: z
      .string()
      .trim()
      .min(1, "Write the rubric the judge applies")
      .max(8000, "Use a rubric of at most 8000 characters"),
    /** Studio-managed model provider that runs the judge. */
    provider: Id.Provider,
    /** Model from the provider; unset uses the provider's first model. */
    model: z.string().trim().min(1).max(200, "Use a model name of at most 200 characters").optional(),
    /** Minimum score from 0 to 1 the judge must return for the assertion to pass. */
    threshold: z.number().min(0).max(1).default(0.7),
  }),
])
export type Assertion = z.infer<typeof Assertion>

const name = z.string().trim().min(1).max(120)
const task = z.string().trim().min(1).max(4000)

/** Create or replace a saved test case. The ID and agent come from the path. */
export const CaseInput = z.object({
  name,
  task,
  assertions: z.array(Assertion).min(1),
})
export type CaseInput = z.input<typeof CaseInput>

/** A saved agent test case: a task plus assertions over the run outcome. */
export const Case = CaseInput.extend({
  id: Id.AgentTest,
  agentID: Id.Agent,
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type Case = z.infer<typeof Case>

/**
 * One part pin applied while compiling the candidate: the same kinds as `Run.PartPin`, without a content hash,
 * because the version is chosen on purpose for the test rather than recorded after a real run.
 */
export const PartOverride = z.object({
  kind: z.enum(["skill", "prompt", "policy"]),
  id: z.string().min(1),
  version: z.number().int().positive(),
  /** The label it was resolved through, if any. */
  label: z.string().optional(),
})
export type PartOverride = z.infer<typeof PartOverride>

/** Which agent snapshot to compile, plus optional part version overrides. */
export const Candidate = z.object({
  agent: z.union([
    z.strictObject({ version: z.number().int().positive() }),
    z.strictObject({ draft: z.literal(true) }),
  ]),
  overrides: z.array(PartOverride).default([]),
})
export type Candidate = z.infer<typeof Candidate>

/** `scripted` checks wiring with a fixed model; `agent` uses the agent's configured model for behavior. */
export const Model = z.enum(["scripted", "agent"])
export type Model = z.infer<typeof Model>

export const RunStatus = z.enum(["pending", "running", "passed", "failed", "error"])
export type RunStatus = z.infer<typeof RunStatus>

/** Outcome of one assertion in a finished test run. */
export const AssertionResult = z.object({
  index: z.number().int().nonnegative(),
  passed: z.boolean(),
  /** Judge score from 0 to 1, when the assertion used a judge model. */
  score: z.number().min(0).max(1).optional(),
  message: z.string().optional(),
})
export type AssertionResult = z.infer<typeof AssertionResult>

/** Start a test run against a candidate resolution without publishing. */
export const RunInput = z.object({
  caseID: Id.AgentTest,
  candidate: Candidate,
  /** Defaults to the scripted model so CI stays deterministic. */
  model: Model.default("scripted"),
})
export type RunInput = z.infer<typeof RunInput>

/**
 * What a result is evidence about. A draft and a published version stay different targets even with equal content, and
 * a result says nothing about a target or a digest it does not name.
 */
export const Identity = z.object({
  target: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("draft"), revision: z.number().int().positive(), hash: z.string() }),
    z.strictObject({ kind: z.literal("version"), version: z.number().int().positive(), hash: z.string() }),
  ]),
  /** Digest of the manifest the run was compiled from, part overrides included. Absent when nothing compiled. */
  digest: z.string().optional(),
  compiler: z.number().int().positive(),
  /** Hash of the case's task and assertions as they were run. */
  caseHash: z.string(),
})
export type Identity = z.infer<typeof Identity>

/** One execution of a saved case against a candidate. */
export const Run = z.object({
  id: Id.AgentTestRun,
  caseID: Id.AgentTest,
  candidate: Candidate,
  model: Model,
  /** Absent on results recorded before identities were stored: they cannot be attributed to any configuration. */
  identity: Identity.optional(),
  status: RunStatus,
  results: z.array(AssertionResult).default([]),
  /** Present when status is `error`. */
  error: z.string().optional(),
  createdAt: z.string(),
  finishedAt: z.string().nullable().optional(),
})
export type Run = z.infer<typeof Run>
