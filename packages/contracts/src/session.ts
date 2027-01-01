export * as Session from "./session"

import { z } from "zod"

import { AgentSpec } from "./agent-spec"

/** A conversation with one agent: each follow-up task is a run that starts from the previous run's history. */
/** Where a session was branched from. The source session and its runs stay as they were. */
export const BranchedFrom = z.object({
  sessionID: z.string(),
  /** The turn that was regenerated or edited. */
  runID: z.string(),
  /** The turns before it, oldest first: this session shows them and continues from the last one. */
  inheritedRunIDs: z.array(z.string()),
})
export type BranchedFrom = z.infer<typeof BranchedFrom>

export const Info = z.object({
  id: z.string(),
  /** Every run of the session uses this agent. Survives renames. */
  agentID: z.string(),
  /** The agent's name when the session started, for display. */
  agent: z.string(),
  /** The agent version pinned when the session started; absent on sessions stored before this was recorded. */
  agentVersion: z.number().int().positive().optional(),
  /**
   * The label routing split that picked the pinned agent version when the session started. Absent when label routing
   * was not active or on sessions stored before this was recorded.
   */
  label: z.string().optional(),
  /**
   * The signed-in user who created it; only that user or an admin may see, change, continue or delete it. Absent on
   * sessions stored before this was recorded, which only admins may use.
   */
  userID: z.string().optional(),
  title: z.string(),
  pinned: z.boolean().default(false),
  archived: z.boolean().default(false),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** The newest run, whose history the next run continues. */
  lastRunID: z.string().nullable(),
  /** Present on a session made by regenerating or editing a turn of another one. */
  branchedFrom: BranchedFrom.optional(),
})
export type Info = z.infer<typeof Info>

export const CreateInput = z
  .object({
    /** The ID of the session's agent. The server's default agent when left out. */
    agentID: z.string().min(1).optional(),
    /** Resolve the agent through this label when starting the session; `production` by default. */
    label: AgentSpec.Label.optional(),
    /** Pin this exact agent version instead of following a label. */
    version: z.number().int().positive().optional(),
    title: z.string().trim().min(1).max(200).optional(),
  })
  .superRefine((input, ctx) => {
    if (input.label !== undefined && input.version !== undefined)
      ctx.addIssue({ code: "custom", path: ["version"], message: "Use a label or a version, not both" })
  })
export type CreateInput = z.infer<typeof CreateInput>

/** Branches a session at one of its turns: `task` replaces the message, and without it the turn is run again. */
export const BranchInput = z.object({
  runID: z.string().min(1),
  task: z.string().trim().min(1, "Describe a task").optional(),
})
export type BranchInput = z.infer<typeof BranchInput>

export const UpdateInput = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  pinned: z.boolean().optional(),
  archived: z.boolean().optional(),
})
export type UpdateInput = z.infer<typeof UpdateInput>

export const TimeRange = z.enum(["any", "today", "week", "month"])
export type TimeRange = z.infer<typeof TimeRange>

/** Filters and page window for the session list. String fields are URL query values. */
export const ListQuery = z.object({
  /** Matches the title or the agent name, ignoring case. */
  q: z.string().trim().min(1).max(200).optional(),
  /** Comma-separated agent IDs. A session matches any one of them. */
  agentIDs: z.string().min(1).max(4000).optional(),
  time: TimeRange.optional(),
  archived: z.enum(["true", "false"]).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  offset: z.coerce.number().int().min(0).optional(),
  workspaceID: z.string().optional(),
})
export type ListQuery = z.infer<typeof ListQuery>

/** One page of sessions, the total matching the filters, and the unfiltered active/archived counts. */
export const Page = z.object({
  items: z.array(Info),
  total: z.number().int().nonnegative(),
  counts: z.object({
    active: z.number().int().nonnegative(),
    archived: z.number().int().nonnegative(),
  }),
})
export type Page = z.infer<typeof Page>
