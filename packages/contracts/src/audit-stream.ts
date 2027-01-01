export * as AuditStream from "./audit-stream"

import { z } from "zod"

/**
 * Every audit fact in one shape, numbered once. The format is described in `docs/audit-stream.md`. It only grows:
 * readers must ignore fields, categories and actions they do not know.
 */
export const VERSION = 1

export const Category = z.enum(["account", "configuration", "run", "tool_call", "approval", "write"])
export type Category = z.infer<typeof Category>

export const Result = z.enum(["ok", "error", "denied", "unknown"])
export type Result = z.infer<typeof Result>

export const Record = z.object({
  /** Assigned once, in the order records become readable. A repeated delivery carries the same number. */
  seq: z.number().int().positive(),
  /** When it happened, which for a run is not when the record was numbered. */
  time: z.string(),
  category: Category,
  action: z.string(),
  /** The person who did it, by user ID. Null when unknown or the system. */
  actor: z.string().nullable(),
  /** The account that acted, for runs: the agent's own when it has one. */
  account: z.string().nullable(),
  /** The item it was done to: a user, agent, run, tool or setting. */
  target: z.string(),
  result: Result,
  runID: z.string().optional(),
  agentID: z.string().optional(),
  detail: z.record(z.string(), z.union([z.string(), z.number()])),
})
export type Record = z.infer<typeof Record>

export const Query = z.object({
  /** Pull: records numbered above this, oldest first. */
  after: z.coerce.number().int().min(0).optional(),
  /** Search: the `next` of the previous page, for older records. */
  before: z
    .string()
    .regex(/^[^|]+\|\d+$/)
    .optional(),
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  category: Category.optional(),
  action: z.string().min(1).optional(),
  actor: z.string().min(1).optional(),
  account: z.string().min(1).optional(),
  target: z.string().min(1).optional(),
  result: Result.optional(),
  runID: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(1000).optional(),
})
export type Query = z.infer<typeof Query>

export const Page = z.object({
  version: z.number().int(),
  items: z.array(Record),
  /**
   * Pulling: the number to send as `after` next, even when the page is empty. Searching: the `before` of the next,
   * older page, and null at the end.
   */
  next: z.union([z.number().int(), z.string()]).nullable(),
})
export type Page = z.infer<typeof Page>
