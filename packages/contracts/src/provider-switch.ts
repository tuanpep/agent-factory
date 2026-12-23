export * as ProviderSwitch from "./provider-switch"

import { z } from "zod"

import { Id } from "./id"
import { ModelChoice } from "./model-choice"

/**
 * One approved switch to another provider, before a run has produced anything. An admin approves provider pairs with
 * measured evidence in the platform settings; an agent lists the model profiles and data destinations it allows.
 */

/** How much measured evidence a pair needs. There is no default: nothing can be enabled until an admin sets it. */
export const Threshold = z.strictObject({
  minimumSamples: z.number().int().positive(),
  /** The share of measured calls the alternative must have answered, above 0 and at most 1. */
  minimumSuccessRate: z.number().positive().max(1),
})
export type Threshold = z.infer<typeof Threshold>

/** What was measured on the alternative, as the approving admin recorded it. */
export const Evidence = z
  .strictObject({
    samples: z.number().int().positive(),
    successes: z.number().int().nonnegative(),
    measuredFrom: z.iso.datetime(),
    measuredTo: z.iso.datetime(),
    /** Where the measurement can be checked, such as a report name. */
    source: z.string().trim().min(1, "Say where the measurement came from").max(500),
  })
  .refine((value) => value.successes <= value.samples, {
    message: "Successes cannot exceed samples",
    path: ["successes"],
  })
  .refine((value) => Date.parse(value.measuredFrom) <= Date.parse(value.measuredTo), {
    message: "The measurement ends before it starts",
    path: ["measuredTo"],
  })
export type Evidence = z.infer<typeof Evidence>

/** An approved provider pair: the alternative `to` may take over from `from`. */
export const Pair = z.strictObject({
  from: ModelChoice.Fallback,
  to: ModelChoice.Fallback,
  evidence: Evidence,
  /** What the alternative was checked to support. A request that needs more is never switched to it. */
  supports: z
    .strictObject({
      tools: z.boolean().default(false),
      strictSchemas: z.boolean().default(false),
      attachments: z.boolean().default(false),
    })
    .prefault({}),
})
export type Pair = z.infer<typeof Pair>

/** A named place data may be sent, and the providers that send it there. */
export const Destination = z.strictObject({
  id: ModelChoice.Slug,
  providers: z.array(Id.Provider).min(1, "List at least one provider").max(50),
})
export type Destination = z.infer<typeof Destination>

const unique = (values: readonly string[]) => new Set(values).size === values.length

/** The platform's approvals. Removing a pair or a destination's provider revokes it for every run at once. */
export const Platform = z.strictObject({
  threshold: Threshold.optional(),
  destinations: z
    .array(Destination)
    .max(50)
    .default([])
    .refine((entries) => unique(entries.map((entry) => entry.id)), "IDs must be unique"),
  pairs: z
    .array(Pair)
    .max(50)
    .default([])
    .refine((pairs) => unique(pairs.map((pair) => JSON.stringify([pair.from, pair.to]))), "List each pair once"),
})
export type Platform = z.infer<typeof Platform>

/** An agent's opt-in: model profiles in the order they are tried, and where its data may go when one is used. */
export const Choice = z.strictObject({
  profiles: z
    .array(ModelChoice.Slug)
    .min(1, "List at least one model profile")
    .max(3, "Allow at most 3 alternatives")
    .refine(unique, "List each profile once"),
  destinations: z.array(ModelChoice.Slug).min(1, "List at least one permitted destination").max(10),
})
export type Choice = z.infer<typeof Choice>

/** One alternative as a release records it. */
export const Alternative = z.strictObject({
  profile: ModelChoice.Slug,
  provider: Id.Provider,
  model: ModelChoice.Fallback.shape.model,
  destination: ModelChoice.Slug,
})
export type Alternative = z.infer<typeof Alternative>

/** True when the evidence reaches the threshold. */
export function sufficient(evidence: Evidence, threshold: Threshold): boolean {
  return (
    evidence.samples >= threshold.minimumSamples &&
    evidence.successes / evidence.samples >= threshold.minimumSuccessRate
  )
}
