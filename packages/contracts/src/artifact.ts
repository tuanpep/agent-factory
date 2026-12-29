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
  /** Per (session, filename), or per (run, filename) for runs without a session; older versions sort first. */
  version: z.number().int().positive(),
  createdAt: z.iso.datetime(),
})
export type Info = z.infer<typeof Info>

export const ListQuery = z.object({
  /** Matches the file name, ignoring case. */
  q: z.string().trim().min(1).max(200).optional(),
  time: Session.TimeRange.optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  offset: z.coerce.number().int().min(0).optional(),
  workspaceID: z.string().optional(),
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

/** Input for a signed, expiring link to one artifact (a few minutes to thirty days; default one hour). */
export const LinkInput = z.object({
  expiresInSeconds: z
    .number()
    .int()
    .min(1)
    .max(30 * 24 * 60 * 60)
    .optional(),
})
export type LinkInput = z.infer<typeof LinkInput>

/** A signed download URL for one artifact. Anyone with the URL may download it until `expiresAt`. */
export const Link = z.object({
  url: z.string().min(1),
  expiresAt: z.iso.datetime(),
})
export type Link = z.infer<typeof Link>

/** Query of the public signed-download route. */
export const DownloadQuery = z.object({
  token: z.string().min(1),
})
export type DownloadQuery = z.infer<typeof DownloadQuery>

/** Optional version selector for an authenticated run download: same filename, across the run's session workspace. */
export const VersionQuery = z.object({
  version: z.coerce.number().int().positive().optional(),
})
export type VersionQuery = z.infer<typeof VersionQuery>
