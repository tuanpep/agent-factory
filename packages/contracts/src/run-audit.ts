export * as RunAudit from "./run-audit"

import { z } from "zod"

import { Evaluation } from "./evaluation"
import { Event } from "./event"
import { Run } from "./run"
import { Score } from "./score"
import { TokenUsage } from "./token-usage"
import { Wait } from "./wait"

/**
 * What an operator may read to explain a run: a projection of the stored run, its release, events, waits, write
 * records, usage and scores. It names what happened and never carries the task, input values, messages, model text,
 * tool arguments or tool output. It is built on every read, so it is never stored.
 */

/**
 * How complete the recorded token usage is. `pending`: the run has not ended. `partial`: some of the work, here or in a
 * delegated run, reported none. `missing`: nothing was reported, which is not the same as zero.
 */
export const TokenState = z.enum(["recorded", "partial", "missing", "pending"])
export type TokenState = z.infer<typeof TokenState>

/** Cost is only ever an estimate from configured prices. `unpriced`: tokens were used and no price was applied. */
export const CostState = z.enum(["estimated", "partial", "unpriced", "missing", "pending"])
export type CostState = z.infer<typeof CostState>

export const Usage = z.object({
  /** The run's recorded usage, which already holds what its delegated runs used. Never add the children to it. */
  total: TokenUsage.Info,
  /** `total` without the delegated runs: summing `own` over the whole tree gives the root's `total`. */
  own: TokenUsage.Info,
  tokens: TokenState,
  cost: CostState,
  /** Failed model calls, here and delegated, that may have been billed and reported no usage. Absent when none. */
  unreportedAttempts: z.number().int().positive().optional(),
})
export type Usage = z.infer<typeof Usage>

/** What was passed in, described without its content. */
export const Input = z.object({
  taskCharacters: z.number().int().nonnegative(),
  /** Declared input names, without their values. */
  fields: z.array(z.string()),
  /** Inputs the agent does not declare. Their names are the caller's own text, so they are only counted. */
  hiddenFields: z.number().int().nonnegative(),
})
export type Input = z.infer<typeof Input>

export const Dependency = z.object({
  kind: z.enum(["agent", "prompt", "skill", "policy", "guardrail", "tool", "knowledge"]),
  id: z.string(),
  name: z.string().optional(),
  version: z.number().int().optional(),
  hash: z.string().optional(),
})
export type Dependency = z.infer<typeof Dependency>

/** One model call that answered. `usage` is null when the provider reported none. */
export const Step = z.object({
  step: z.number().int(),
  time: z.string(),
  model: z.string().optional(),
  provider: z.string().optional(),
  finishReason: z.string().nullable(),
  usage: TokenUsage.Info.nullable(),
})
export type Step = z.infer<typeof Step>

/** One model call that failed. `unknown`: it may have been billed, and no usage came back. */
export const Attempt = z.object({
  step: z.number().int(),
  time: z.string(),
  model: z.string().optional(),
  provider: z.string().optional(),
  reason: z.string(),
  billing: z.enum(["not_billed", "unknown"]),
})
export type Attempt = z.infer<typeof Attempt>

export const ActionState = z.enum(["running", "waiting", "done", "failed", "unknown", "notRun", "rejected"])
export type ActionState = z.infer<typeof ActionState>

/**
 * Why the agent could call a tool: where the tool comes from. The definitions that grant it are the run's release, and
 * what decided this call is `approval`. Names only, never a description or an argument.
 */
export const Grant = z.object({
  /** `toolbox`: one of the agent's toolboxes. `platform`: a tool the engine itself adds, such as search or delegation. */
  source: z.enum(["toolbox", "platform"]),
  toolboxID: z.string().optional(),
  toolbox: z.string().optional(),
  version: z.number().int().positive().optional(),
})
export type Grant = z.infer<typeof Grant>

/** One tool call. */
export const Action = z.object({
  step: z.number().int(),
  callID: z.string(),
  tool: z.string(),
  effect: z.enum(["read", "idempotent", "unsafe"]).optional(),
  grant: Grant.optional(),
  resources: z.array(z.string()),
  approval: z.enum(["allowed", "denied", "rejected", "none"]).optional(),
  notRun: Event.NotRun.optional(),
  state: ActionState,
  durationMs: z.number().optional(),
  childRunID: z.string().optional(),
  /** The effect ID of its write record, when it sent or was held back by a write. */
  effectID: z.string().optional(),
})
export type Action = z.infer<typeof Action>

/** A stored request the run waited on, and its decision. What was asked and answered is left out. */
export const Approval = z.object({
  requestID: z.string(),
  callID: z.string(),
  kind: Wait.Kind,
  tool: z.string(),
  attempt: z.number().int(),
  status: Wait.Status,
  action: z.string().optional(),
  decidedBy: z.string().optional(),
  askedAt: z.string(),
  decidedAt: z.string().optional(),
})
export type Approval = z.infer<typeof Approval>

/** The evidence of one write: a `Run.Write` without its arguments and error text. */
export const Effect = Run.Write.pick({
  id: true,
  step: true,
  callID: true,
  tool: true,
  state: true,
  repeatable: true,
  reconciliation: true,
  createdAt: true,
  updatedAt: true,
})
export type Effect = z.infer<typeof Effect>

/** Something else that changed the course of the run. `code` is a fixed word, never free text. */
export const Note = z.object({
  kind: z.enum([
    "resumed",
    "compacted",
    "retried",
    "switched",
    "unswitched",
    "loop",
    "guard",
    "transform",
    "budget",
  ]),
  step: z.number().int().optional(),
  code: z.string().optional(),
})
export type Note = z.infer<typeof Note>

export const Entry = z.object({
  seq: z.number().int(),
  time: z.string(),
  type: z.string(),
  tool: z.string().optional(),
})
export type Entry = z.infer<typeof Entry>

/** Scores and sampled evaluations, without their explanations. None recorded is neither a pass nor a fail. */
export const Quality = z.object({
  scores: z.array(Score.Info.pick({ id: true, scorerID: true, value: true, source: true, createdAt: true })),
  evaluations: z.array(
    Evaluation.Info.pick({
      id: true,
      policyID: true,
      status: true,
      unavailable: true,
      value: true,
      passed: true,
      finishedAt: true,
    }),
  ),
})
export type Quality = z.infer<typeof Quality>

const fields = {
  runID: z.string(),
  parentRunID: z.string().nullable(),
  sessionID: z.string().nullable(),
  agentID: z.string(),
  agent: z.string(),
  /** Whose authority the run used. A delegated run carries its parent's. */
  initiator: z.object({ userID: z.string().optional(), name: z.string().optional() }),
  origin: Run.Origin.optional(),
  input: Input,
  /** What the run was accepted with. `digest` is of the published release, when it has one. */
  release: z.object({
    target: Run.Target.optional(),
    digest: z.string().optional(),
    compiler: z.number().int().optional(),
  }),
  requestedModel: z.string(),
  /** The models that answered, in the order first used. */
  models: z.array(z.string()),
  dependencies: z.array(Dependency),
  status: z.union([z.literal("running"), Run.Status]),
  phase: z.enum(["accepted", "running", "waiting", "terminal"]),
  stopReason: Run.StopReason.optional(),
  /** What an error that ended the run came from, never its message. Absent when it was not recorded. */
  failure: Run.Failure.optional(),
  outcome: z.object({
    /** Whether it completed with an answer. A run that ended otherwise stores why as its answer. */
    answered: z.boolean(),
    structuredResult: z.boolean(),
    warnings: z.array(z.string()),
  }),
  startedAt: z.string(),
  finishedAt: z.string().nullable(),
  latencyMs: z.number().nonnegative().nullable(),
  stepCount: z.number().int(),
  steps: z.array(Step),
  /** Failed model calls, oldest first. Absent when there were none. */
  attempts: z.array(Attempt).optional(),
  actions: z.array(Action),
  approvals: z.array(Approval),
  effects: z.array(Effect),
  /** Everything the actions touched, once each. */
  resources: z.array(z.string()),
  notes: z.array(Note),
  events: z.array(Entry),
  usage: Usage,
  quality: Quality,
}

export interface Node extends z.infer<z.ZodObject<typeof fields>> {
  /** The runs this one delegated to, oldest first. */
  children: Node[]
}

export const Node: z.ZodType<Node> = z.lazy(() => z.object({ ...fields, children: z.array(Node) }))

export const Info = z.object({ generatedAt: z.string(), run: Node })
export type Info = z.infer<typeof Info>
