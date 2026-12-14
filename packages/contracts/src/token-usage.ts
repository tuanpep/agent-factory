export * as TokenUsage from "./token-usage"

import { z } from "zod"

/** Token counts for one model call, or summed over a run. */
export const Info = z.object({
  input: z.number().int().nonnegative(),
  output: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
})
export type Info = z.infer<typeof Info>

export function empty(): Info {
  return { input: 0, output: 0, total: 0 }
}

export function add(a: Info, b: Info): Info {
  return { input: a.input + b.input, output: a.output + b.output, total: a.total + b.total }
}
