export * as Setup from "./setup"

import { z } from "zod"

import { Secret } from "./secret"

/** What a fresh install still needs, for the setup screen. */
export const Missing = z.enum(["provider", "model", "agent"])
export type Missing = z.infer<typeof Missing>

export const Info = z.object({
  /** Nothing is missing. */
  ready: z.boolean(),
  missing: z.array(Missing),
  /** Secrets sealed with another key than the server has now; the admin sets them again. */
  unreadableSecrets: z.array(Secret.Name).default([]),
})
export type Info = z.infer<typeof Info>
