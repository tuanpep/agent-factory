export * as Completion from "./completion"

import { z } from "zod"

import { Id } from "./id"

/** Something a run must have before its answer counts as complete. Checked from the run's record, not its words. */
export const Evidence = z.discriminatedUnion("type", [
  /**
   * A knowledge passage was retrieved and the answer names its document. With `document`, a passage of that document.
   */
  z.strictObject({ type: z.literal("citation"), document: z.string().trim().min(1).max(300).optional() }),
  /** A call to this tool succeeded in this run. */
  z.strictObject({ type: z.literal("tool"), tool: z.string().trim().min(1).max(200) }),
])
export type Evidence = z.infer<typeof Evidence>

/** A model that scores the answer against a rubric, once the required evidence is there. */
export const Judge = z.strictObject({
  rubric: z.strictObject({
    /** Raise it when the text changes, so results of two rubrics are never read as one. */
    version: z.number().int().positive(),
    text: z.string().trim().min(1, "Add a rubric").max(8000),
  }),
  /** A score below this does not meet the criteria. */
  threshold: z.number().min(0).max(1),
  timeoutSeconds: z.number().int().min(1).max(300).default(30),
  /**
   * US dollars all judge calls of one run may cost together. A call that could cost more, or whose model has no
   * price, is not made.
   */
  maxCost: z.number().positive(),
  /** A model provider configured in Studio; unset uses the agent's. */
  provider: Id.Provider.optional(),
  /** A model that provider lists; unset uses the agent's model, or the named provider's first one. */
  model: z.string().trim().min(1).max(200).optional(),
})
export type Judge = z.infer<typeof Judge>

/**
 * Rules an answer must meet before it is published. Unmet rules give the agent up to `maxCorrections` feedback turns,
 * each with writes disabled. Off unless `enabled`.
 */
export const Policy = z
  .strictObject({
    enabled: z.boolean().default(false),
    evidence: z.array(Evidence).max(20).default([]),
    judge: Judge.optional(),
    /**
     * Feedback turns an unmet answer may be given; unset is one. No default is filled in, so a stored agent and its
     * release hashes stay as they were.
     */
    maxCorrections: z.number().int().min(1).max(3).optional(),
  })
  .refine((policy) => !policy.enabled || policy.evidence.length > 0 || policy.judge !== undefined, {
    message: "Add required evidence or a rubric",
    path: ["evidence"],
  })
export type Policy = z.infer<typeof Policy>

/** Why no verdict could be had. None of these is a pass. */
export const Unavailable = z.enum([
  /** The judge's provider or model cannot be used. */
  "unconfigured",
  "unpriced",
  "cost_ceiling",
  /** The run has no token, cost or quota budget left for the call. */
  "budget",
  "timeout",
  "judge_error",
  "unreadable_verdict",
  /** The process stopped while the call was out; it is not made again. */
  "interrupted",
])
export type Unavailable = z.infer<typeof Unavailable>

export const Outcome = z.enum(["met", "unmet", "unavailable"])
export type Outcome = z.infer<typeof Outcome>
