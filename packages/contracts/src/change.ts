export * as Change from "./change"

import { z } from "zod"

import { Id } from "./id"

/** Lifecycle of a proposed change against a published version. */
export const State = z.enum(["open", "submitted", "approved", "rejected", "superseded"])
export type State = z.infer<typeof State>

/** Decision state of a review bound to one revision of a change request. */
export const ReviewState = z.enum(["pending", "approved", "rejected", "superseded"])
export type ReviewState = z.infer<typeof ReviewState>

/** One conflicting field reported by a three-way merge. */
export const FieldError = z.object({
  path: z.array(z.union([z.string(), z.number()])),
  message: z.string(),
})
export type FieldError = z.infer<typeof FieldError>

/** A review bound to one revision and hash of a change request; a newer revision makes it stale. */
export const Review = z.object({
  id: Id.ChangeReview,
  changeID: Id.ChangeRequest,
  version: z.number().int().positive(),
  hash: z.string(),
  submitterID: Id.User,
  submitterName: z.string(),
  state: ReviewState,
  note: z.string().nullable(),
  decisionNote: z.string().nullable(),
  reviewerID: Id.User.nullable(),
  reviewerName: z.string().nullable(),
  publishedVersion: z.number().int().positive().nullable(),
  revision: z.number().int().positive(),
  createdAt: z.string(),
  decidedAt: z.string().nullable(),
})
export type Review = z.infer<typeof Review>

/** Open a change request against a published base version. */
export const OpenInput = z.object({
  baseVersion: z.number().int().positive(),
  title: z.string().trim().max(200).optional(),
  description: z.string().trim().max(2000).optional(),
})
export type OpenInput = z.infer<typeof OpenInput>

export const ListQuery = z.object({ state: State.optional() })
export type ListQuery = z.infer<typeof ListQuery>

/** Submit a change request revision for review. */
export const SubmitInput = z.object({
  note: z.string().trim().max(500).optional(),
  expectedRevision: z.number().int().positive(),
})
export type SubmitInput = z.infer<typeof SubmitInput>

/** Approve (which publishes) or reject a change request at a specific revision. */
export const DecideInput = z.object({
  note: z.string().trim().max(500).optional(),
  expectedRevision: z.number().int().positive(),
})
export type DecideInput = z.infer<typeof DecideInput>

/** Rebase a change request onto the latest published version. */
export const RebaseInput = z.object({
  expectedRevision: z.number().int().positive(),
})
export type RebaseInput = z.infer<typeof RebaseInput>
