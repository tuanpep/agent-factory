export * as PersonalAgent from "./personal-agent"

import { z } from "zod"

/** What a signed-in person may do with personal agents. */
export const Rights = z.object({
  create: z.boolean(),
  submit: z.boolean(),
  schedule: z.boolean(),
  /** Who can change this, when something is refused. */
  message: z.string().optional(),
})
export type Rights = z.infer<typeof Rights>
