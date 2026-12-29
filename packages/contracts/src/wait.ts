export * as Wait from "./wait"

import { z } from "zod"

/** What a run waits for: a person's approval or answer, an account connection, a review or an outside reply. */
export const Kind = z.enum(["approval", "question", "connection", "review", "external"])
export type Kind = z.infer<typeof Kind>

/** `pending` moves once, to one of the others, and never changes again. */
export const Status = z.enum(["pending", "resolved", "denied", "expired", "cancelled"])
export type Status = z.infer<typeof Status>

/** The caller a decision came through, when it was not one of the sites or the HTTP API. */
export const Via = z.object({
  transport: z.literal("a2a"),
  /** Set when an agent API key sent it. */
  keyID: z.string().optional(),
})
export type Via = z.infer<typeof Via>

export const Decision = z.object({
  /** One of the wait's `actions`. Absent when the wait expired or was cancelled. */
  action: z.string().optional(),
  /** The response as it may be stored: known secrets hidden, and a connection only by its ID. */
  data: z.unknown().optional(),
  /** The user who decided, when a person did. */
  by: z.string().optional(),
  via: Via.optional(),
  /** Names the delivery that carried the reply, so that a repeat of it is known. */
  key: z.string().optional(),
  at: z.string(),
})
export type Decision = z.infer<typeof Decision>

/** A stored pending request, and what became of it. */
export const Info = z.object({
  /** The ID of the request it stands for, so the reply to either names the same thing. */
  id: z.string(),
  runID: z.string(),
  step: z.number().int(),
  callID: z.string(),
  /** Above 1 when an edit replaced the call that was asked about before. */
  attempt: z.number().int().positive(),
  kind: Kind,
  tool: z.string(),
  /** Only this user, or an admin, may answer. Absent for a run without a user: admins only. */
  actor: z.string().optional(),
  /** Set when the answerer must hold this role, whoever started the run. */
  role: z.enum(["admin"]).optional(),
  /** What is asked, as it may be shown: screened values and references, never credentials. */
  request: z.record(z.string(), z.unknown()),
  /** JSON Schema of the reply's `data`. */
  schema: z.record(z.string(), z.unknown()),
  /** The actions a person may reply with. */
  actions: z.array(z.string()),
  expiresAt: z.string(),
  createdAt: z.string(),
  status: Status,
  decision: Decision.optional(),
})
export type Info = z.infer<typeof Info>

/** The body of `POST /api/waits/:waitID/reply`. */
export const Reply = z.object({
  action: z.string().min(1).max(40),
  data: z.unknown().optional(),
  /** When given, the reply is refused unless the wait is for this attempt. */
  attempt: z.number().int().positive().optional(),
})
export type Reply = z.infer<typeof Reply>

export const Query = z.object({ runID: z.string().optional(), workspaceID: z.string().optional() })
export type Query = z.infer<typeof Query>
