export * as Session from "./session"

import { z } from "zod"

/** A conversation with one agent: each follow-up task is a run that starts from the previous run's history. */
export const Info = z.object({
  id: z.string(),
  agent: z.string(),
  title: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** The newest run, whose history the next run continues. */
  lastRunID: z.string().nullable(),
})
export type Info = z.infer<typeof Info>

export const CreateInput = z.object({
  agent: z.string().min(1).optional(),
  title: z.string().trim().min(1).max(200).optional(),
})
export type CreateInput = z.infer<typeof CreateInput>
