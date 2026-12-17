export * as Audit from "./audit"

import { z } from "zod"

import { Id } from "./id"

export const Approval = z.enum(["allowed", "denied", "rejected", "none"])
export type Approval = z.infer<typeof Approval>

/** One toolbox tool call from the audit trail. Never carries output, arguments or task text. */
export const Call = z.object({
  runID: z.string(),
  seq: z.number().int().positive(),
  time: z.string(),
  callID: z.string(),
  tool: z.string(),
  toolboxID: Id.Toolbox.optional(),
  toolboxVersion: z.number().int().positive().optional(),
  definitionHash: z.string().optional(),
  targets: z.array(z.string()),
  approval: Approval,
  outcome: z.enum(["ok", "error"]),
  durationMs: z.number(),
})
export type Call = z.infer<typeof Call>

export const Export = z.object({
  generatedAt: z.string(),
  items: z.array(Call),
  truncated: z.boolean(),
})
export type Export = z.infer<typeof Export>

/** Query values are URL strings; `limit` is coerced by Zod. */
export const Query = z.object({
  from: z.string().optional(),
  to: z.string().optional(),
  toolboxID: Id.Toolbox.optional(),
  runID: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(10000).optional(),
})
export type Query = z.infer<typeof Query>
