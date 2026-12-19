export * as Artifact from "./artifact"

import { z } from "zod"

import { Session } from "./session"

/** Largest file a session workspace accepts as an attachment. */
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024

export const Info = z.object({
  id: z.string().min(1),
  filename: z.string().min(1),
  mediaType: z.string(),
  sizeBytes: z.number().int().nonnegative(),
  createdAt: z.iso.datetime(),
})
export type Info = z.infer<typeof Info>

export const ListQuery = z.object({
  /** Matches the file name, ignoring case. */
  q: z.string().trim().min(1).max(200).optional(),
  time: Session.TimeRange.optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  offset: z.coerce.number().int().min(0).optional(),
})
export type ListQuery = z.infer<typeof ListQuery>

/** A ready artifact with the run and conversation that produced it. */
export const Entry = Info.extend({
  runID: z.string(),
  agent: z.string(),
  sessionID: z.string().nullable(),
})
export type Entry = z.infer<typeof Entry>

export const Page = z.object({
  items: z.array(Entry),
  total: z.number().int().nonnegative(),
})
export type Page = z.infer<typeof Page>
