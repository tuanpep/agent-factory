export * as ToolboxReview from "./toolbox-review"

import { z } from "zod"

import { Id } from "./id"

export const State = z.enum(["pending", "approved", "rejected", "superseded"])
export type State = z.infer<typeof State>

/** Lifecycle of a change request draft against a published base version. */
export const ChangeState = z.enum(["open", "submitted", "approved", "rejected", "superseded"])
export type ChangeState = z.infer<typeof ChangeState>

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
  /** Change request this review belongs to, when it reviews a change request instead of the toolbox draft. */
  changeID: Id.ChangeRequest.optional(),
  /** Revision of the change request the review was bound to; a later revision shows as changed since review. */
  revision: z.number().int().positive().optional(),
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
  workspaceID: z.string().optional(),
})
export type ListQuery = z.infer<typeof ListQuery>

export const ChangeListQuery = z.object({
  state: ChangeState.optional(),
})
export type ChangeListQuery = z.infer<typeof ChangeListQuery>

/** Submit a change request revision for review. */
export const ChangeSubmitInput = z.object({
  note: z.string().trim().max(500).optional(),
  expectedRevision: z.number().int().positive(),
})
export type ChangeSubmitInput = z.infer<typeof ChangeSubmitInput>

/** Approve (which publishes) or reject a change request at a specific revision. */
export const ChangeDecideInput = z.object({
  note: z.string().trim().max(500).optional(),
  expectedRevision: z.number().int().positive(),
})
export type ChangeDecideInput = z.infer<typeof ChangeDecideInput>

/** Rebase a change request onto the latest published version. */
export const ChangeRebaseInput = z.object({
  expectedRevision: z.number().int().positive(),
})
export type ChangeRebaseInput = z.infer<typeof ChangeRebaseInput>
