export * as RunFact from "./run-fact"

import { z } from "zod"

import { ModelChoice } from "./model-choice"

import { AgentRecord } from "./agent-record"
import { Run } from "./run"
import { TokenUsage } from "./token-usage"
import { Wait } from "./wait"

/**
 * The evidence of one finished run, kept after its chat is deleted. It holds identifiers, fixed words, counts and times
 * only: never the task, messages, model text, tool arguments, output, resources, error text or a person's name.
 */

/** `interactive`: a person present. `background`: schedule, webhook or key. `test`: a draft run and what it delegated. */
export const WorkClass = z.enum(["interactive", "background", "test"])
export type WorkClass = z.infer<typeof WorkClass>

export const Action = z.object({
  step: z.number().int(),
  /** `unknown` for a call that named no tool of the run: such a name is model text. */
  tool: z.string(),
  effect: z.enum(["read", "idempotent", "unsafe"]).optional(),
  toolboxID: z.string().optional(),
  toolboxVersion: z.number().int().positive().optional(),
  approval: z.enum(["allowed", "denied", "rejected", "none"]).optional(),
  notRun: z.string().optional(),
  /** What the call answered; `unknown` when no answer was recorded. Writes say more. */
  outcome: z.enum(["ok", "error", "unknown"]),
  time: z.string(),
  durationMs: z.number().optional(),
  effectID: z.string().optional(),
  childRunID: z.string().optional(),
})
export type Action = z.infer<typeof Action>

export const Approval = z.object({
  id: z.string(),
  step: z.number().int(),
  tool: z.string(),
  kind: Wait.Kind,
  status: Wait.Status,
  decidedBy: z.string().optional(),
  askedAt: z.string(),
  decidedAt: z.string().optional(),
})
export type Approval = z.infer<typeof Approval>

export const Write = z.object({
  id: z.string(),
  step: z.number().int(),
  tool: z.string(),
  state: Run.WriteState,
  repeatable: z.boolean(),
  /** A later finding. The reviewer's reference and link are free text and are left out. */
  reconciliation: Run.Reconciliation.pick({ outcome: true, source: true, by: true, at: true }).optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type Write = z.infer<typeof Write>

export const Origin = z.object({
  /** `app` is a call an MCP app asked for. It is no choice for routing or sampling rules. */
  kind: z.enum([...ModelChoice.ORIGINS, "app"]),
  triggerID: z.string().optional(),
  keyID: z.string().optional(),
  grantID: z.string().optional(),
})
export type Origin = z.infer<typeof Origin>

export const Info = z.object({
  runID: z.string(),
  /** 1 when the run ended; one more each time the stored facts changed, as when an uncertain write is settled. */
  revision: z.number().int().positive(),
  recordedAt: z.string(),
  parentRunID: z.string().optional(),
  sessionID: z.string().optional(),
  agentID: z.string(),
  /** The published version or draft revision the run was accepted with. */
  target: z
    .object({ kind: z.enum(["version", "draft"]), number: z.number().int().positive(), hash: z.string() })
    .optional(),
  /** The agent's audience and team when the fact was first recorded. */
  scope: AgentRecord.Scope.optional(),
  teamID: z.string().optional(),
  /** The person whose authority the run used. */
  userID: z.string().optional(),
  /** The account that acted: the agent's own when it has one, else the person's. */
  accountID: z.string().optional(),
  origin: Origin.optional(),
  workClass: WorkClass,
  model: z.string(),
  status: Run.Status,
  stopReason: Run.StopReason.optional(),
  startedAt: z.string(),
  finishedAt: z.string(),
  steps: z.number().int(),
  toolCalls: z.number().int(),
  toolErrors: z.number().int(),
  /** Includes what delegated runs used. Sum `own` over facts, never `usage`. */
  usage: TokenUsage.Info,
  own: TokenUsage.Info,
  actions: z.array(Action),
  approvals: z.array(Approval),
  writes: z.array(Write),
})
export type Info = z.infer<typeof Info>

/** Latest revision of each run, newest run first. With `runID`, every revision of that run, oldest first. */
export const Query = z.object({
  runID: z.string().min(1).optional(),
  agentID: z.string().min(1).optional(),
  userID: z.string().min(1).optional(),
  /** ISO times on `finishedAt`. */
  from: z.string().optional(),
  to: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(10000).optional(),
})
export type Query = z.infer<typeof Query>

export const Export = z.object({ generatedAt: z.string(), items: z.array(Info), truncated: z.boolean() })
export type Export = z.infer<typeof Export>
