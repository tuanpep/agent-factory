export * as Change from "./change"

import { z } from "zod"

import { Id } from "./id"

/** Where a change came from. */
export const Source = z.enum(["web", "import", "first_start", "revert"])
export type Source = z.infer<typeof Source>

/** The version of one entity that a change wrote. */
export const Touched = z.object({
  /** `settings` or the entity's ID. */
  id: Id.Config,
  version: z.number().int().positive(),
})
export type Touched = z.infer<typeof Touched>

/** One entry of a history page: a save, publish, import or revert. */
export const Entry = z.object({
  id: Id.Change,
  source: Source,
  note: z.string().nullable(),
  /** The change this one undid. */
  reverts: Id.Change.nullable(),
  createdAt: z.string(),
  versions: z.array(Touched),
})
export type Entry = z.infer<typeof Entry>

/** An immutable body. */
export const Version = z.object({
  id: Id.Config,
  version: z.number().int().positive(),
  /** sha256 of the canonical JSON. */
  hash: z.string(),
  changeID: Id.Change,
  createdAt: z.string(),
  data: z.unknown(),
})
export type Version = z.infer<typeof Version>

/** A save may carry a note that lands on its change entry. */
export const Note = z.object({ note: z.string().trim().min(1).max(500).optional() })
export type Note = z.infer<typeof Note>

/** `If-Match` carries a live version or a draft etag: a positive integer. */
export const Etag = z.number().int().positive()
export type Etag = z.infer<typeof Etag>

/** The 409 body when `If-Match` is stale: what is current, so the form can offer to reload. */
export const Conflict = z.object({
  error: z.object({ code: z.literal("conflict"), message: z.string() }),
  current: z.object({ etag: Etag, data: z.unknown() }),
})
export type Conflict = z.infer<typeof Conflict>

/** `POST …/revert`: undo one change. It writes new versions; history is never rewritten. */
export const RevertInput = z.object({ changeID: Id.Change, note: Note.shape.note })
export type RevertInput = z.infer<typeof RevertInput>
