export * as JobRequest from "./job-request"

import { z } from "zod"

import { AgentRecord } from "./agent-record"
import { AgentSpec } from "./agent-spec"
import { Id } from "./id"

const line = z.string().trim().min(1).max(500)
const lines = z.array(line).min(1).max(20)

/** One page about the job an agent would do. */
export const Description = z.strictObject({
  name: AgentSpec.Name,
  purpose: z.string().trim().min(1).max(500),
  inScope: lines,
  outOfScope: lines,
  systems: lines,
  limits: z.string().trim().min(1).max(2000),
  /** Who to ask about the job. */
  contactID: Id.User,
  measures: z.array(line).min(3, "Give at least three measures").max(5, "Give at most five measures"),
})
export type Description = z.infer<typeof Description>

export const State = z.enum(["pending", "approved", "rejected"])
export type State = z.infer<typeof State>

export const Action = z.enum(["allow", "ask", "deny"])

/** What a hired agent may do with each class of tool call, from its tier. */
export const PermissionSet = z.object({ read: Action, write: Action, destructive: Action })
export type PermissionSet = z.infer<typeof PermissionSet>

export const Info = z.object({
  id: z.string(),
  requesterID: Id.User,
  requesterName: z.string(),
  contactName: z.string(),
  state: State,
  description: Description,
  /** Set by the approver; the agent exists only from then on. */
  agentID: Id.Agent.nullable(),
  riskTier: AgentRecord.RiskTier.nullable(),
  permissions: PermissionSet.nullable(),
  note: z.string().nullable(),
  reviewerID: Id.User.nullable(),
  createdAt: z.string(),
  decidedAt: z.string().nullable(),
})
export type Info = z.infer<typeof Info>
