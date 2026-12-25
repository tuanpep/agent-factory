export * as Score from "./score"

import { z } from "zod"

import { Id } from "./id"

/** Whether a score came from a configured agent scorer or was entered by a user. */
export const Source = z.enum(["scorer", "user"])
export type Source = z.infer<typeof Source>

/** The scorer ID every thumbs-up/down feedback score uses. */
export const FEEDBACK_SCORER_ID = "feedback"

/** A person's thumbs-up or thumbs-down on a finished run. */
export const FeedbackRating = z.enum(["up", "down"])
export type FeedbackRating = z.infer<typeof FeedbackRating>

export const FeedbackInput = z.strictObject({
  rating: FeedbackRating,
  reason: z.string().trim().max(2000).optional(),
})
export type FeedbackInput = z.infer<typeof FeedbackInput>

/** One score for a finished run. The value is normalized to 0..1. */
export const Info = z.object({
  id: Id.Score,
  runID: z.string().min(1),
  agentID: z.string().min(1),
  /** The published agent version the run resolved, 0 when it predates versions. */
  agentVersion: z.number().int().nonnegative(),
  scorerID: z.string().min(1),
  value: z.number().min(0).max(1),
  reason: z.string(),
  source: Source,
  createdAt: z.string(),
})
export type Info = z.infer<typeof Info>

/** A person's own judgment of what a scorer scored: the run should have passed, or should have failed. */
export const Verdict = z.enum(["pass", "fail"])
export type Verdict = z.infer<typeof Verdict>

export const LabelInput = z.strictObject({ verdict: Verdict })
export type LabelInput = z.infer<typeof LabelInput>

/** The value a score passes from, when it is compared with a person's label. */
export const PASS_VALUE = 0.5

/** One person's label on one scorer's score. Labelling again replaces it. */
export const Label = z.object({
  scoreID: Id.Score,
  runID: z.string().min(1),
  agentID: z.string().min(1),
  scorerID: z.string().min(1),
  userID: z.string().min(1),
  verdict: Verdict,
  updatedAt: z.string(),
})
export type Label = z.infer<typeof Label>
