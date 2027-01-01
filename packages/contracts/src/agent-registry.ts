export * as AgentRegistry from "./agent-registry"

import { z } from "zod"

import { AgentRecord } from "./agent-record"
import { Id } from "./id"

/** One agent as an admin sees it: who answers for it, its state, what it spent and where it can be reached. */
export const Row = z.object({
  agentID: Id.Agent,
  name: z.string(),
  scope: AgentRecord.Scope,
  state: AgentRecord.State,
  ownerID: Id.User.nullable(),
  ownerName: z.string().optional(),
  /** The owner's account is disabled or gone. */
  ownerDisabled: z.boolean(),
  ownerConfirmedAt: z.string().nullable(),
  tier: AgentRecord.RiskTier.nullable(),
  createdAt: z.string(),
  /** When a run that was not a test last finished. */
  lastUsedAt: z.string().nullable(),
  /** Cost of this month's runs, counted as the usage report counts it for `groupBy=agent`. */
  spendMonth: z.number().nonnegative(),
  reviewDue: z.string().nullable(),
  /** A planned hand-over: when it happens and to whom. */
  handOverAt: z.string().optional(),
  successorName: z.string().optional(),
  published: z.boolean(),
  /** The agent's own switches. The endpoint must also be on for the install. */
  mcp: z.boolean(),
  a2a: z.boolean(),
  schedules: z.boolean(),
  keys: z.boolean(),
  channels: z.boolean(),
  revision: z.number().int().positive(),
})
export type Row = z.infer<typeof Row>

export const Report = z.object({
  generatedAt: z.string(),
  /** Where this month's spend starts. */
  since: z.string(),
  endpoints: z.object({ mcp: z.boolean(), a2a: z.boolean() }),
  items: z.array(Row),
})
export type Report = z.infer<typeof Report>

export const UNUSED_DAYS = 90

export const Filter = z.enum(["noOwner", "disabledOwner", "unconfirmed", "paused", "reviewOverdue", "unused"])
export type Filter = z.infer<typeof Filter>

/** Whether one agent is picked out by a filter at `now`. An agent that never ran counts from when it was made. */
export function matches(row: Row, filter: Filter, now: Date): boolean {
  if (filter === "noOwner") return row.ownerID === null
  if (filter === "disabledOwner") return row.ownerDisabled
  if (filter === "unconfirmed") return row.ownerID !== null && row.ownerConfirmedAt === null
  if (filter === "paused") return row.state === "paused"
  if (filter === "reviewOverdue") return row.reviewDue !== null && Date.parse(row.reviewDue) < now.getTime()
  return now.getTime() - Date.parse(row.lastUsedAt ?? row.createdAt) >= UNUSED_DAYS * 24 * 60 * 60 * 1000
}
