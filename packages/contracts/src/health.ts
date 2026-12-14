export * as Health from "./health"

import { z } from "zod"

export const Info = z.object({
  ok: z.literal(true),
  model: z.string(),
  tools: z.array(z.string()),
})
export type Info = z.infer<typeof Info>
