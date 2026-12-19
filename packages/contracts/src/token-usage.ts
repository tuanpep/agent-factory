export * as TokenUsage from "./token-usage"

import { z } from "zod"

/** Token counts and cost for one model call, or summed over a run. */
export const Info = z.object({
  input: z.number().int().nonnegative(),
  output: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
  /** Prompt tokens served from the provider's cache; included in `input`. */
  cached: z.number().int().nonnegative().default(0),
  /** Estimated cost in US dollars at the provider's configured model price; 0 when unpriced. */
  cost: z.number().nonnegative().default(0),
})
export type Info = z.infer<typeof Info>

export function empty(): Info {
  return { input: 0, output: 0, total: 0, cached: 0, cost: 0 }
}

export function add(a: Info, b: Info): Info {
  return {
    input: a.input + b.input,
    output: a.output + b.output,
    total: a.total + b.total,
    cached: a.cached + b.cached,
    cost: a.cost + b.cost,
  }
}

/** `a` minus `b`, each count clamped at zero: recovers a run's own usage from a total that folded in children. */
export function subtract(a: Info, b: Info): Info {
  const diff = (x: number, y: number) => Math.max(0, x - y)
  return {
    input: diff(a.input, b.input),
    output: diff(a.output, b.output),
    total: diff(a.total, b.total),
    cached: diff(a.cached, b.cached),
    cost: diff(a.cost, b.cost),
  }
}

/** Normalizes a model adapter's optional cached count and cost into a complete usage record. */
export function of(usage: { input: number; output: number; total: number; cached?: number; cost?: number }): Info {
  return {
    input: usage.input,
    output: usage.output,
    total: usage.total,
    cached: usage.cached ?? 0,
    cost: usage.cost ?? 0,
  }
}
