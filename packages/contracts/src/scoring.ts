export * as Scoring from "./scoring"

import { z } from "zod"

/**
 * One assertion checked against a finished agent run. These are the agent-test assertion shapes from the registry
 * contracts; scoring keeps its own copy here so it can compile without the agent-test feature.
 */
const assertionChecks = [
  z.strictObject({ type: z.literal("answer_contains"), text: z.string().min(1) }),
  z.strictObject({ type: z.literal("answer_not_contains"), text: z.string().min(1) }),
  z.strictObject({ type: z.literal("tool_called"), tool: z.string().min(1) }),
  z.strictObject({ type: z.literal("tool_not_called"), tool: z.string().min(1) }),
  z.strictObject({ type: z.literal("permission_asked"), tool: z.string().min(1).optional() }),
  z.strictObject({ type: z.literal("finished_ok") }),
] as const

export const Assertion = z.discriminatedUnion("type", assertionChecks)
export type Assertion = z.infer<typeof Assertion>

/** A model-judged score with a rubric. `model` overrides the model name within the agent's selected provider. */
export const Judge = z.strictObject({
  type: z.literal("judge"),
  rubric: z.string().trim().min(1, "Add a scoring rubric").max(8000),
  model: z.string().trim().min(1).max(200).optional(),
})
export type Judge = z.infer<typeof Judge>

/** Whether the finished run has a completed, non-empty answer. */
export const OutputValid = z.strictObject({ type: z.literal("output_valid") })
export type OutputValid = z.infer<typeof OutputValid>

export const Check = z.discriminatedUnion("type", [...assertionChecks, Judge, OutputValid])
export type Check = z.infer<typeof Check>

/** Deterministic sampling: hash(runID, scorerID) < rate, optionally limited to run origins. */
export const Sample = z.strictObject({
  rate: z.number().min(0).max(1),
  origins: z.array(z.string().trim().min(1)).optional(),
})
export type Sample = z.infer<typeof Sample>

export const Scorer = z.strictObject({
  id: z.string().trim().min(1).max(100),
  check: Check,
  sample: Sample,
})
export type Scorer = z.infer<typeof Scorer>

const settings = z.object({
  scorers: z.array(Scorer).default([]),
})

/** Scorers configured on an agent. Scorer IDs are unique within one agent. */
export const Settings = settings.superRefine((value, ctx) => {
  const seen = new Set<string>()
  value.scorers.forEach((scorer, index) => {
    if (seen.has(scorer.id)) {
      ctx.addIssue({ code: "custom", path: ["scorers", index, "id"], message: `Duplicate scorer id '${scorer.id}'` })
    }
    seen.add(scorer.id)
  })
})
export type Settings = z.infer<typeof Settings>
