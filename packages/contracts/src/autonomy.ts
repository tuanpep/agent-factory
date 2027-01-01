export * as Autonomy from "./autonomy"

import { z } from "zod"

import { AgentRecord } from "./agent-record"
import { Id } from "./id"

/** Why one action may not, or does not yet, run without a person. */
export const Blocker = z.enum([
  "disabled",
  "not_enforced",
  "personal",
  "probation",
  "inactive",
  "tier",
  "destructive",
  "policy",
  "history",
  "reversals",
])
export type Blocker = z.infer<typeof Blocker>

/** An approver's decision that one action of one agent no longer asks. */
export const Grant = z.object({
  id: Id.AutonomyGrant,
  agentID: Id.Agent,
  tool: z.string(),
  toolboxID: z.string().nullable(),
  grantedBy: z.string(),
  grantedAt: z.string(),
  /** How many approved calls the decision rested on. */
  evidence: z.number().int().nonnegative(),
  revokedAt: z.string().nullable(),
  revokedBy: z.string().nullable(),
  /** `reversals`: taken back automatically. `person`: taken back by hand. */
  revokedFor: z.enum(["reversals", "person"]).nullable(),
})
export type Grant = z.infer<typeof Grant>

/** A person's report that something an agent did had to be undone. */
export const Reversal = z.object({
  id: Id.Reversal,
  agentID: Id.Agent,
  tool: z.string(),
  runID: z.string(),
  reason: z.string(),
  by: z.string(),
  at: z.string(),
})
export type Reversal = z.infer<typeof Reversal>

export const ReversalInput = z.strictObject({
  runID: z.string().min(1),
  tool: z.string().min(1),
  reason: z.string().trim().min(1).max(500),
})
export type ReversalInput = z.infer<typeof ReversalInput>

export const GrantInput = z.strictObject({ tool: z.string().min(1) })
export type GrantInput = z.infer<typeof GrantInput>

/** One write the agent can make, with the evidence for letting it run unasked. */
export const Action = z.object({
  tool: z.string(),
  risk: z.enum(["write", "destructive"]),
  /** Calls a person approved that then succeeded, test runs left out. */
  approved: z.number().int().nonnegative(),
  reversals: z.number().int().nonnegative(),
  blockers: z.array(Blocker),
  /** The standing decision. It has no effect while `blockers` names anything. */
  grant: Grant.nullable(),
})
export type Action = z.infer<typeof Action>

export const Status = z.object({
  agentID: Id.Agent,
  enabled: z.boolean(),
  state: AgentRecord.State,
  thresholds: z.object({
    minApprovals: z.number().int(),
    minRuns: z.number().int(),
    maxReversals: z.number().int(),
    windowDays: z.number().int(),
  }),
  probation: z.object({
    /** Finished runs that completed, test runs left out. */
    runs: z.number().int().nonnegative(),
    reversals: z.number().int().nonnegative(),
    /** True while the agent is on probation and its record is good enough to leave. */
    eligible: z.boolean(),
  }),
  actions: z.array(Action),
  grants: z.array(Grant),
  reversals: z.array(Reversal),
})
export type Status = z.infer<typeof Status>
