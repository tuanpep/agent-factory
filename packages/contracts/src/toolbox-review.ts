export * as ToolboxReview from "./toolbox-review"

import { z } from "zod"

import { Id } from "./id"

export const State = z.enum(["pending", "approved", "rejected", "superseded"])
export type State = z.infer<typeof State>

export const Record = z.object({
  id: Id.ToolboxReview,
  toolboxID: Id.Toolbox,
  version: z.number().int().positive(),
  hash: z.string(),
  submitterID: Id.User,
  submitterName: z.string(),
  state: State,
  note: z.string().nullable(),
  decisionNote: z.string().nullable(),
  reviewerID: Id.User.nullable(),
  reviewerName: z.string().nullable(),
  publishedVersion: z.number().int().positive().nullable(),
  createdAt: z.string(),
  decidedAt: z.string().nullable(),
})
export type Record = z.infer<typeof Record>

export const SubmitInput = z.object({
  note: z.string().trim().max(500).optional(),
  expectedDraftVersion: z.number().int().positive(),
  expectedPublishedVersion: z.number().int().positive().nullable().optional(),
})
export type SubmitInput = z.infer<typeof SubmitInput>

export const DecideInput = z.object({
  note: z.string().trim().max(500).optional(),
  expectedDraftVersion: z.number().int().positive(),
  expectedPublishedVersion: z.number().int().positive().nullable().optional(),
})
export type DecideInput = z.infer<typeof DecideInput>

export const ListQuery = z.object({
  state: State.optional(),
})
export type ListQuery = z.infer<typeof ListQuery>
