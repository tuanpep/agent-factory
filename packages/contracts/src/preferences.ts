export * as Preferences from "./preferences"

import { z } from "zod"

/** Per-install Chat preferences that are not tied to one session. */
export const Info = z.object({
  /** Agents the sidebar shows first, in display order. */
  pinnedAgentIDs: z.array(z.string().min(1)),
})
export type Info = z.infer<typeof Info>

export const UpdateInput = z.object({
  pinnedAgentIDs: z.array(z.string().min(1)).max(500).optional(),
})
export type UpdateInput = z.infer<typeof UpdateInput>
