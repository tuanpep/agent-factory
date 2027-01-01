export * as Approval from "./approval"

import { z } from "zod"

import { AgentRecord } from "./agent-record"
import { Id } from "./id"

/**
 * Review kinds the queue can hold. Every kind but `provider` is live; `provider` is reserved for later governance decisions and never appear until those flows exist.
 */
export const Kind = z.enum(["agent", "toolbox", "library", "access", "promotion", "hiring", "provider"])
export type Kind = z.infer<typeof Kind>

export const LIVE_KINDS = [
  "agent",
  "toolbox",
  "library",
  "access",
  "promotion",
  "hiring",
] as const satisfies readonly Kind[]

export const State = z.enum(["pending", "approved", "rejected", "superseded"])
export type State = z.infer<typeof State>

/** One review, read from the source that owns it. The queue stores no copy of an open review. */
export const Item = z.object({
  id: z.string().min(1),
  kind: Kind,
  subjectID: z.string().min(1),
  subjectName: z.string().min(1),
  changeID: Id.ChangeRequest.optional(),
  revision: z.number().int().positive().optional(),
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
  /** Who built or changed the version. None of them may approve it. */
  contributors: z.array(z.string()).optional(),
  /** A live version published before approvals existed, waiting for an admin to confirm it. */
  beforeGovernance: z.boolean().optional(),
  /** Why the caller may not approve this review, when they may not. */
  blocked: z.enum(["contributor", "admin", "republish"]).optional(),
})
export type Item = z.infer<typeof Item>

export const ListQuery = z.object({
  kind: Kind.optional(),
  /** Omit or pass `pending` for open reviews. `all` returns every recorded review. */
  state: z.union([State, z.literal("all")]).optional(),
})
export type ListQuery = z.infer<typeof ListQuery>

export const DecideInput = z.object({
  note: z.string().trim().max(500).optional(),
  /** The version the decider looked at. Required to approve a promotion. */
  expectedVersion: z.number().int().positive().optional(),
  /** Hiring only: the tier the new agent gets, and who sets it up. */
  riskTier: AgentRecord.RiskTier.optional(),
  builderID: Id.User.optional(),
})
export type DecideInput = z.infer<typeof DecideInput>
