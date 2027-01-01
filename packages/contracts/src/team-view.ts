export * as TeamView from "./team-view"

import { z } from "zod"

import { AgentRecord } from "./agent-record"
import { Id } from "./id"

/**
 * What a team lead sees about the agents that serve a team: counts and exceptions only. Nothing here names a run, a
 * session, a message or the person a run was for.
 */

/** A calendar month in UTC. */
export const Month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Use a month as YYYY-MM")
export type Month = z.infer<typeof Month>

export const Team = z.object({ id: Id.Team, name: z.string() })
export type Team = z.infer<typeof Team>

export const Led = z.object({ teams: z.array(Team) })
export type Led = z.infer<typeof Led>

/** The five measures of one agent in one month. A share or time is absent when there was nothing to measure. */
export const Measures = z.object({
  runs: z.number().int().nonnegative(),
  /** Share of runs that completed, 0 to 1. */
  completed: z.number().min(0).max(1).nullable(),
  /** How many different people it worked for. */
  people: z.number().int().nonnegative(),
  /** Share of tool calls that answered with an error, 0 to 1. */
  toolErrors: z.number().min(0).nullable(),
  averageSeconds: z.number().nonnegative().nullable(),
})
export type Measures = z.infer<typeof Measures>

export const Agent = z.object({
  id: Id.Agent,
  name: z.string(),
  ownerName: z.string().nullable(),
  state: AgentRecord.State,
  month: Measures,
  previous: Measures,
})
export type Agent = z.infer<typeof Agent>

/**
 * `failure` and `limit` count finished runs of the last 30 days, `long_wait` counts requests still open after four
 * hours, and `spend` is a spending limit close to being reached.
 */
export const ExceptionKind = z.enum(["failure", "long_wait", "limit", "spend"])
export type ExceptionKind = z.infer<typeof ExceptionKind>

export const Exception = z.object({
  kind: ExceptionKind,
  /** Absent for the team's own spending limit. */
  agentID: Id.Agent.optional(),
  name: z.string(),
  count: z.number().int().positive(),
  /** The newest failure or limit, or the oldest open request. */
  at: z.string().optional(),
})
export type Exception = z.infer<typeof Exception>

export const Review = z.object({ at: z.string(), by: z.string() })
export type Review = z.infer<typeof Review>

export const Overview = z.object({
  team: Team,
  month: Month,
  agents: z.array(Agent),
  exceptions: z.array(Exception),
  /** The latest time a lead marked this month's measures reviewed. */
  review: Review.nullable(),
})
export type Overview = z.infer<typeof Overview>

export const Query = z.object({ month: Month.optional() })
export type Query = z.infer<typeof Query>

export const ReviewInput = z.object({ month: Month })
export type ReviewInput = z.infer<typeof ReviewInput>
