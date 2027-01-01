export * as Spend from "./spend"

import { z } from "zod"

import type { Settings } from "./settings"

/**
 * Spending limits and the money spent against them. The engine that stops a run and the report an admin reads use the
 * same limits and the same queries, so they cannot disagree.
 */
export const Scope = z.enum(["company", "team", "user", "agent"])
export type Scope = z.infer<typeof Scope>

export const Window = z.enum(["day", "month"])
export type Window = z.infer<typeof Window>

export const WINDOWS: readonly Window[] = Window.options

/** The share of a limit at which the owner and admins are warned, unless an admin chose another. */
export const WARN_PERCENT = 80

/** Which runs count. No field counts every run. */
export interface Query {
  userID?: string
  userIDs?: readonly string[]
  agentID?: string
  /** With `agentID`: also the runs delegated by that agent's runs, at any depth. */
  delegated?: boolean
}

/** What some runs spent: the person who started them, their agent and the agents that delegated to it. */
export interface Entry {
  userID?: string
  /** The run's own agent first. */
  agentIDs: readonly string[]
  cost: number
}

export function total(entries: readonly Entry[], query: Query): number {
  const users = query.userIDs === undefined ? undefined : new Set(query.userIDs)
  return entries.reduce((sum, entry) => {
    const counted =
      (query.userID === undefined || entry.userID === query.userID) &&
      (users === undefined || (entry.userID !== undefined && users.has(entry.userID))) &&
      (query.agentID === undefined ||
        (query.delegated ? entry.agentIDs.includes(query.agentID) : entry.agentIDs[0] === query.agentID))
    return counted ? sum + entry.cost : sum
  }, 0)
}

export interface Team {
  id: string
  name: string
  memberIDs: readonly string[]
}

export interface Limit {
  scope: Scope
  /** The team, person or agent. Absent for the company. */
  id?: string
  name?: string
  daily?: number
  monthly?: number
  query: Query
}

/** The first moment of the current UTC day or calendar month. */
export function windowStart(window: Window, now: Date): string {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), window === "day" ? now.getUTCDate() : 1),
  ).toISOString()
}

export function maxOf(limit: { daily?: number; monthly?: number }, window: Window) {
  return window === "day" ? limit.daily : limit.monthly
}

/**
 * The one team that pays for a person: the one an admin chose, while they are still on it, and otherwise the oldest
 * team they are on. Team IDs sort by creation.
 */
export function payingTeam(
  userID: string,
  teams: readonly Team[],
  chosen: Readonly<Record<string, string>> = {},
): Team | undefined {
  const own = teams.filter((team) => team.memberIDs.includes(userID)).toSorted((a, b) => a.id.localeCompare(b.id))
  return own.find((team) => team.id === chosen[userID]) ?? own[0]
}

/** An exception replaces the default window by window, so what it leaves unset stays the default. */
export function override(base: Settings.Quota | undefined, own: Settings.Quota | undefined): Settings.Quota {
  const daily = own?.daily ?? base?.daily
  const monthly = own?.monthly ?? base?.monthly
  return { ...(daily === undefined ? {} : { daily }), ...(monthly === undefined ? {} : { monthly }) }
}

/** The query of a team's spend: what the people it pays for spent. */
export function teamQuery(team: Team, teams: readonly Team[], chosen?: Readonly<Record<string, string>>): Query {
  return { userIDs: team.memberIDs.filter((userID) => payingTeam(userID, teams, chosen)?.id === team.id) }
}

/**
 * Every limit a run is held to. `agents` is the run's own agent first, then the agents whose runs delegated to it.
 * A run nobody signed in for counts towards the company and agent limits only.
 */
export function limits(input: {
  quotas: Settings.Quotas | undefined
  userID?: string
  agents: readonly { id: string; name?: string }[]
  teams?: readonly Team[]
}): Limit[] {
  const { quotas, userID, agents, teams = [] } = input
  if (!quotas) return []
  const team = userID === undefined ? undefined : payingTeam(userID, teams, quotas.payingTeams)
  const all: Limit[] = [
    { scope: "company", ...override(quotas.company, undefined), query: {} },
    ...(team
      ? [
          {
            scope: "team" as const,
            id: team.id,
            name: team.name,
            ...override(quotas.teams?.[team.id], undefined),
            query: teamQuery(team, teams, quotas.payingTeams),
          },
        ]
      : []),
    ...(userID === undefined
      ? []
      : [{ scope: "user" as const, id: userID, ...override(quotas.user, quotas.users?.[userID]), query: { userID } }]),
    ...agents.map((agent) => ({
      scope: "agent" as const,
      id: agent.id,
      ...(agent.name ? { name: agent.name } : {}),
      ...override(quotas.agent, quotas.agents?.[agent.id]),
      query: { agentID: agent.id, delegated: true },
    })),
  ]
  return all.filter((limit) => limit.daily !== undefined || limit.monthly !== undefined)
}

/** The spend of one row, over the current day and month. */
export const Amounts = z.object({ day: z.number().nonnegative(), month: z.number().nonnegative() })
export type Amounts = z.infer<typeof Amounts>

const Money = z.object({
  daily: z.number().nonnegative().optional(),
  monthly: z.number().nonnegative().optional(),
})

export const Row = z.object({
  scope: Scope,
  /** Absent for the company, and for the team row of people on no team. */
  id: z.string().optional(),
  name: z.string().optional(),
  /** The limit that applies: the default, narrowed or raised by this row's own. */
  limit: Money,
  /** The limit set for this row alone, when there is one. */
  own: Money.optional(),
  spent: Amounts,
  /** Limit less spend, below zero once it is passed. Only for windows with a limit. */
  remaining: z.object({ day: z.number().optional(), month: z.number().optional() }),
  status: z.enum(["ok", "warning", "over"]),
})
export type Row = z.infer<typeof Row>

export const Person = z.object({
  userID: z.string(),
  name: z.string(),
  teamIDs: z.array(z.string()),
  /** The team that pays, absent for a person on no team. */
  payingTeamID: z.string().optional(),
})
export type Person = z.infer<typeof Person>

export const Report = z.object({
  since: z.object({ day: z.string(), month: z.string() }),
  warnPercent: z.number(),
  company: Row,
  /** Every team, then the spend of no team. Their spend adds up to the company's, less runs nobody signed in for. */
  teams: z.array(Row),
  /** People who spent this month or have their own limit. */
  users: z.array(Row),
  /** Agents that spent this month or have their own limit. An agent's spend includes what its runs delegated. */
  agents: z.array(Row),
  /** Spend of runs nobody signed in for, such as schedules and webhooks. No person or team pays it. */
  unowned: Amounts,
  /** Who an admin may set a limit or a paying team for. */
  people: z.array(Person),
  agentNames: z.array(z.object({ id: z.string(), name: z.string() })),
  generatedAt: z.string(),
})
export type Report = z.infer<typeof Report>

export function status(
  limit: { daily?: number; monthly?: number },
  spent: Amounts,
  warnPercent: number,
): Row["status"] {
  const shares = WINDOWS.flatMap((window) => {
    const max = maxOf(limit, window)
    return max === undefined ? [] : [{ spent: spent[window], max }]
  })
  if (shares.some((share) => share.spent > share.max)) return "over"
  return shares.some((share) => share.max > 0 && share.spent * 100 >= share.max * warnPercent) ? "warning" : "ok"
}
