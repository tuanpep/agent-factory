export * as Evaluation from "./evaluation"

import { z } from "zod"

import { Id } from "./id"
import { Run } from "./run"
import { Scoring } from "./scoring"
import { TokenUsage } from "./token-usage"

/**
 * Sampled scoring of delivered runs. It only measures: a result is stored beside the run and never changes its answer,
 * output, events, scores or any release decision.
 */

/**
 * Why a run's content may be evaluated. `user`: only runs of a user who granted consent. `operator`: the operator
 * states that it already has the basis for every run in scope.
 */
export const ConsentBasis = z.enum(["user", "operator"])
export type ConsentBasis = z.infer<typeof ConsentBasis>

/** One opt-in sampling policy. Everything that allows content or money to be used is off or unset by default. */
export const Policy = z.strictObject({
  id: z.string().trim().min(1).max(100),
  enabled: z.boolean().default(false),
  /** The agents whose runs are in scope. */
  agentIDs: z.array(Id.Agent).min(1),
  /** The rubric: what each sampled run is checked against. */
  check: Scoring.Check,
  /** The model provider a `judge` check uses; unset uses the agent's. */
  provider: Id.Provider.optional(),
  /** Share of eligible runs to score, chosen deterministically per run and policy. */
  rate: z.number().min(0).max(1),
  /** Run origins in scope; unset takes every origin. */
  origins: z.array(z.string().trim().min(1)).optional(),
  /** Terminal statuses in scope. */
  statuses: z.array(Run.Status).min(1).default(["completed"]),
  /** A scored value below this is a failure. */
  threshold: z.number().min(0).max(1).default(0.5),
  /** Unset: no run is eligible. */
  consent: ConsentBasis.optional(),
  /** Days after a run finished during which it may be scored and its result is kept; unset sets no limit. */
  retentionDays: z.number().int().positive().optional(),
  /**
   * US dollars of `judge` calls per UTC day, separate from `scoring.budget`. Unset: no judge call is made. A judge
   * model is only called when its provider has a price for it. After a call to a priced model whose cost stays unknown,
   * no further call is made for the rest of that day.
   */
  dailyBudget: z.number().nonnegative().optional(),
  timeoutSeconds: z.number().positive().max(600).default(60),
})
export type Policy = z.infer<typeof Policy>

/** Why a selected run has no score. None of these is a pass or a fail. */
export const Unavailable = z.enum([
  "consent_revoked",
  "out_of_scope",
  "expired",
  "rubric_changed",
  "budget",
  /** The judge model has no configured price, so no call was made. */
  "unpriced",
  /** An earlier call today cost an unknown amount, so no further call was made. */
  "cost_unknown",
  "scorer_unavailable",
  "timeout",
  "unreadable_verdict",
  "interrupted",
])
export type Unavailable = z.infer<typeof Unavailable>

/** `skipped` runs were eligible and not selected by the sample. */
export const Status = z.enum(["skipped", "pending", "scored", "unavailable"])
export type Status = z.infer<typeof Status>

/** The redacted record of one eligible run under one rubric: no task, answer or transcript. */
export const Info = z.object({
  id: Id.Evaluation,
  runID: z.string().min(1),
  agentID: z.string().min(1),
  /** The release the run ran with: the published version and, when the run recorded it, its hash. */
  release: z.object({ version: z.number().int().nonnegative(), hash: z.string().optional() }),
  policyID: z.string(),
  rubricRevision: z.string(),
  scorer: z.object({
    id: z.string(),
    type: z.string(),
    provider: z.string().optional(),
    model: z.string().optional(),
  }),
  status: Status,
  unavailable: Unavailable.optional(),
  /** Set only when `status` is `scored`. */
  value: z.number().min(0).max(1).optional(),
  passed: z.boolean().optional(),
  /** The scorer's explanation, with known secret values redacted. Cleared when the conversation is deleted. */
  note: z.string().optional(),
  usage: TokenUsage.Info.optional(),
  /** When a judge call was sent for this record. */
  sentAt: z.string().optional(),
  /** A call was sent and what it cost is not known: it is in flight, or it failed, timed out or reported no usage. */
  costUnknown: z.boolean().optional(),
  createdAt: z.string(),
  finishedAt: z.string().nullable(),
  expiresAt: z.string().optional(),
})
export type Info = z.infer<typeof Info>

/** Sampling counts for one release under one rubric revision. */
export const Report = z.object({
  release: Info.shape.release,
  policyID: z.string(),
  rubricRevision: z.string(),
  eligible: z.number().int().nonnegative(),
  selected: z.number().int().nonnegative(),
  scored: z.number().int().nonnegative(),
  /** Scored runs below the policy's threshold. */
  failed: z.number().int().nonnegative(),
  unavailable: z.number().int().nonnegative(),
  pending: z.number().int().nonnegative(),
  reasons: z.partialRecord(Unavailable, z.number().int().positive()),
  /** Scored over eligible. */
  coverage: z.number().min(0).max(1),
  cost: z.number().nonnegative(),
})
export type Report = z.infer<typeof Report>

/** The signed-in user's consent to have their runs evaluated. Not granted until they say so. */
export const Consent = z.strictObject({ granted: z.boolean() })
export type Consent = z.infer<typeof Consent>
