export * as Agent from "./agent"

import { z } from "zod"

/** `primary` agents take tasks from people; `subagent` agents only run when another agent delegates to them. */
export const Mode = z.enum(["primary", "subagent", "all"])
export type Mode = z.infer<typeof Mode>

/** What clients may know about an agent. Prompts and rules stay on the server. */
export const Summary = z.object({
  name: z.string(),
  description: z.string(),
  mode: Mode,
  model: z.string(),
  tools: z.array(z.string()),
})
export type Summary = z.infer<typeof Summary>
