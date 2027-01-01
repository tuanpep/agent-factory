export * as Inbox from "./inbox"

import { z } from "zod"

import { Id } from "./id"
import { Spend } from "./spend"
import { Wait } from "./wait"

/** What an inbox row points at. The wait, approval or run stays the single source of the message. */
export const SourceKind = z.enum(["wait", "approval", "run", "access", "spend", "personal_agent", "request"])
export type SourceKind = z.infer<typeof SourceKind>

/** Inbox kinds: a wait's own kind, a governance approval, a finished run's result, or a spending limit warning. */
export const Kind = z.enum(["approval", "question", "connection", "review", "external", "result", "access", "spend"])
export type Kind = z.infer<typeof Kind>

/** One person's pointer to something waiting for them. It holds a read state and no message text. */
export const Info = z.object({
  id: Id.Inbox,
  recipientID: Id.User,
  kind: Kind,
  sourceKind: SourceKind,
  sourceID: z.string().min(1),
  runID: z.string().optional(),
  sessionID: z.string().optional(),
  agentID: z.string().optional(),
  agent: z.string().optional(),
  readAt: z.string().optional(),
  closedAt: z.string().optional(),
  createdAt: z.string(),
  expiresAt: z.string().optional(),
  /** Joined from the stored wait when the item points at one. Never stored on the inbox row. */
  wait: Wait.Info.optional(),
  /** Joined from the stored access request. Never names a private toolbox to the person who asked. */
  access: z
    .object({
      id: z.string().min(1),
      agentID: z.string().min(1),
      agentName: z.string(),
      requesterName: z.string(),
      reason: z.string(),
      need: z.enum(["use", "tool", "knowledge"]),
      state: z.enum(["pending", "approved", "declined"]),
      decisionNote: z.string().nullable(),
    })
    .optional(),
  /** A promotion or a request for a new agent, and where it stands. */
  request: z
    .object({
      id: z.string().min(1),
      kind: z.enum(["promotion", "hiring"]),
      name: z.string(),
      state: z.enum(["pending", "changes", "approved", "rejected", "withdrawn"]),
      note: z.string().nullable(),
    })
    .optional(),
  /** A spending limit close to being reached, computed when read. */
  spend: z
    .object({
      scope: Spend.Scope,
      name: z.string().optional(),
      window: Spend.Window,
      spent: z.number().nonnegative(),
      limit: z.number().nonnegative(),
    })
    .optional(),
})
export type Info = z.infer<typeof Info>

export const Query = z.object({
  kind: Kind.optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  offset: z.coerce.number().int().min(0).optional(),
})
export type Query = z.infer<typeof Query>

export const Page = z.object({
  items: z.array(Info),
  total: z.number().int().nonnegative(),
})
export type Page = z.infer<typeof Page>

export const Count = z.object({
  waiting: z.number().int().nonnegative(),
  unread: z.number().int().nonnegative(),
})
export type Count = z.infer<typeof Count>
