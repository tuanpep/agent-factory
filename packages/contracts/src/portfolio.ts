export * as Portfolio from "./portfolio"

import { z } from "zod"

import { AgentRecord } from "./agent-record"
import { Id } from "./id"

/** One published version: what its test runs suggest a task costs, beside what tasks have cost. */
export const VersionCost = z.object({
  version: z.number().int().positive(),
  /** Average cost of one priced test run of this release. Null when it has none. */
  forecastPerRun: z.number().nonnegative().nullable(),
  testRuns: z.number().int().nonnegative(),
  /** Average cost of one real run of this version. Null before it has run. */
  actualPerRun: z.number().nonnegative().nullable(),
  actualRuns: z.number().int().nonnegative(),
  actualCost: z.number().nonnegative(),
})
export type VersionCost = z.infer<typeof VersionCost>

/** Costs are estimates from configured prices, never an invoice. Newest version first. */
export const AgentCosts = z.object({ agentID: Id.Agent, versions: z.array(VersionCost) })
export type AgentCosts = z.infer<typeof AgentCosts>

export const Query = z.object({ days: z.coerce.number().int().min(1).max(365).default(30) })
export type Query = z.infer<typeof Query>

export const Row = z.object({
  agentID: Id.Agent,
  name: z.string(),
  scope: AgentRecord.Scope,
  state: AgentRecord.State,
  ownerID: z.string().nullable(),
  adoption: z.object({
    /** Different people who started a run. */
    people: z.number().int().nonnegative(),
    runs: z.number().int().nonnegative(),
  }),
  quality: z.object({
    completed: z.number().int().nonnegative(),
    thumbsUp: z.number().int().nonnegative(),
    thumbsDown: z.number().int().nonnegative(),
    reversals: z.number().int().nonnegative(),
  }),
  value: z.object({
    cost: z.number().nonnegative(),
    /** Writes that reached a system and succeeded. */
    actions: z.number().int().nonnegative(),
    /** Null when nothing completed. */
    costPerCompletedRun: z.number().nonnegative().nullable(),
  }),
})
export type Row = z.infer<typeof Row>

export const Report = z.object({
  since: z.string(),
  /** Spent on tests in the period, by every agent. Not part of any row. */
  testCost: z.number().nonnegative(),
  rows: z.array(Row),
  truncated: z.boolean(),
})
export type Report = z.infer<typeof Report>
