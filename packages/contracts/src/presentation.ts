export * as Presentation from "./presentation"

import { z } from "zod"

/** Reserved whole assistant reply, never part of the user-facing answer. */
export const USE = "[show-presentation]"

/** Wire envelope. Unknown versions and libraries can travel without requiring a client upgrade. */
export const Info = z.object({
  format: z.string().min(1).max(40),
  library: z.string().min(1).max(80),
  version: z.number().int().positive(),
  document: z.string().min(1).max(8192),
})
export type Info = z.infer<typeof Info>

/** A malformed optional presentation must not discard the run or its text answer. */
export const Optional = Info.optional().catch(undefined)
