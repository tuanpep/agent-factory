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
