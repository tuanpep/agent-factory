export * as AccessRequest from "./access-request"

import { z } from "zod"

import { Id } from "./id"

/** What the person is missing. The public shape never names a private toolbox or knowledge base. */
export const Need = z.enum(["use", "tool", "knowledge"])
export type Need = z.infer<typeof Need>

export const State = z.enum(["pending", "approved", "declined"])
export type State = z.infer<typeof State>

/** What the person who asked may see. Private resource names stay off this shape. */
export const Public = z.object({
  id: Id.AccessRequest,
  agentID: Id.Agent,
  agentName: z.string(),
  reason: z.string(),
  need: Need,
  state: State,
  decisionNote: z.string().nullable(),
  createdAt: z.string(),
  decidedAt: z.string().nullable(),
})
export type Public = z.infer<typeof Public>

export const CreateInput = z.object({
  reason: z.string().trim().min(1).max(500),
})
export type CreateInput = z.infer<typeof CreateInput>

/** How many access requests one person may send in a UTC day. */
export const DAILY_LIMIT = 5
