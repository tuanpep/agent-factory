export * as SpendReport from "./spend"

import type { Auth } from "@xone/contracts/auth"
import type { Settings } from "@xone/contracts/settings"
import { Spend } from "@xone/contracts/spend"
import type { Store } from "@xone/agent/store"

import { Access } from "./access"

export interface Team extends Spend.Team {
  leadIDs: readonly string[]
}

export interface Account {
  id: string
  name: string
  role: Auth.Role
  disabled?: boolean
  service?: boolean
}

export interface Input {
  runs: Pick<Store.Store, "spending">
  settings: () => Settings.Info
  teams: () => readonly Team[]
  accounts: () => Promise<readonly Account[]>
  agents: () => readonly { id: string; name: string }[]
  /** Who answers for an agent, warned before its limit is reached. */
  ownersOf: (agentID: string) => readonly (string | undefined)[]
  now?: () => number
}

/** A limit close to being reached, and who is told. */
export interface Warning {
  /** Names the limit and the day or month, so each is told once. */
  key: string
  scope: Spend.Scope
  id?: string
  name?: string
  window: Spend.Window
  spent: number
  limit: number
  recipients: string[]
}

export function create(deps: Input) {
  async function report(): Promise<Spend.Report> {
    const now = new Date(deps.now?.() ?? Date.now())
    const since = { day: Spend.windowStart("day", now), month: Spend.windowStart("month", now) }
    const quotas = deps.settings().quotas
    const warnPercent = quotas.warnPercent ?? Spend.WARN_PERCENT
    const [day, month, accounts] = await Promise.all([
      deps.runs.spending(since.day),
      deps.runs.spending(since.month),
      deps.accounts(),
    ])
    const teams = deps.teams()
    const people = new Map(accounts.map((account) => [account.id, account]))
    const agentNames = new Map(deps.agents().map((agent) => [agent.id, agent.name]))
    const payer = (userID: string) => Spend.payingTeam(userID, teams, quotas.payingTeams)
    const amounts = (query: Spend.Query): Spend.Amounts => ({
      day: Spend.total(day, query),
      month: Spend.total(month, query),
    })
    const row = (
      input: Pick<Spend.Row, "scope" | "id" | "name">,
      limit: Settings.Quota,
      own: Settings.Quota | undefined,
      spent: Spend.Amounts,
    ): Spend.Row => ({
      ...input,
      limit,
      ...(own ? { own } : {}),
      spent,
      remaining: {
        ...(limit.daily === undefined ? {} : { day: limit.daily - spent.day }),
        ...(limit.monthly === undefined ? {} : { month: limit.monthly - spent.month }),
      },
      status: Spend.status(limit, spent, warnPercent),
    })
    const named = (name: string | undefined) => (name === undefined ? {} : { name })
    const noTeam = (entries: readonly Spend.Entry[]) =>
      entries.reduce((sum, entry) => (entry.userID && !payer(entry.userID) ? sum + entry.cost : sum), 0)
    const unowned = (entries: readonly Spend.Entry[]) =>
      entries.reduce((sum, entry) => (entry.userID ? sum : sum + entry.cost), 0)
    const userIDs = new Set([
      ...month.flatMap((entry) => (entry.userID ? [entry.userID] : [])),
      ...Object.keys(quotas.users ?? {}),
    ])
    const agentIDs = new Set([...month.flatMap((entry) => entry.agentIDs), ...Object.keys(quotas.agents ?? {})])
    const largest = (a: Spend.Row, b: Spend.Row) => b.spent.month - a.spent.month || a.id!.localeCompare(b.id!)
    return {
      since,
      warnPercent,
      company: row({ scope: "company" }, Spend.override(quotas.company, undefined), quotas.company, amounts({})),
      teams: [
        ...teams.map((team) =>
          row(
            { scope: "team", id: team.id, name: team.name },
            Spend.override(quotas.teams?.[team.id], undefined),
            quotas.teams?.[team.id],
            amounts(Spend.teamQuery(team, teams, quotas.payingTeams)),
          ),
        ),
        row({ scope: "team" }, {}, undefined, { day: noTeam(day), month: noTeam(month) }),
      ],
      users: [...userIDs]
        .map((userID) =>
          row(
            { scope: "user", id: userID, ...named(people.get(userID)?.name) },
            Spend.override(quotas.user, quotas.users?.[userID]),
            quotas.users?.[userID],
            amounts({ userID }),
          ),
        )
        .toSorted(largest),
      agents: [...agentIDs]
        .map((agentID) =>
          row(
            { scope: "agent", id: agentID, ...named(agentNames.get(agentID)) },
            Spend.override(quotas.agent, quotas.agents?.[agentID]),
            quotas.agents?.[agentID],
            amounts({ agentID, delegated: true }),
          ),
        )
        .toSorted(largest),
      unowned: { day: unowned(day), month: unowned(month) },
      people: accounts
        .filter((account) => !account.disabled && !account.service)
        .map((account) => {
          const paying = payer(account.id)
          return {
            userID: account.id,
            name: account.name,
            teamIDs: teams.filter((team) => team.memberIDs.includes(account.id)).map((team) => team.id),
            ...(paying ? { payingTeamID: paying.id } : {}),
          }
        }),
      agentNames: [...agentNames].map(([id, name]) => ({ id, name })),
      generatedAt: now.toISOString(),
    }
  }

  /** Every limit at or past the share an admin warns at. The owner of what is limited and the admins are told. */
  async function warnings(): Promise<Warning[]> {
    const quotas = deps.settings().quotas
    if (!hasLimit(quotas)) return []
    const [current, accounts] = await Promise.all([report(), deps.accounts()])
    const active = accounts.filter((account) => !account.disabled && !account.service)
    const admins = active.filter((account) => account.role === "admin").map((account) => account.id)
    const owners = (row: Spend.Row): readonly (string | undefined)[] => {
      if (row.scope === "user") return [row.id]
      if (row.scope === "agent") return deps.ownersOf(row.id!)
      if (row.scope === "team") return deps.teams().find((team) => team.id === row.id)?.leadIDs ?? []
      return []
    }
    return [current.company, ...current.teams, ...current.users, ...current.agents].flatMap((row) =>
      Spend.WINDOWS.flatMap((window): Warning[] => {
        const limit = Spend.maxOf(row.limit, window)
        const spent = row.spent[window]
        if (limit === undefined || limit <= 0 || spent * 100 < limit * current.warnPercent) return []
        const known = new Set(active.map((account) => account.id))
        return [
          {
            key: `${row.scope}:${row.id ?? "all"}:${window}:${current.since[window]}`,
            scope: row.scope,
            ...(row.id === undefined ? {} : { id: row.id }),
            ...(row.name === undefined ? {} : { name: row.name }),
            window,
            spent,
            limit,
            recipients: [...new Set([...admins, ...owners(row)])].filter(
              (id): id is string => id !== undefined && known.has(id),
            ),
          },
        ]
      }),
    )
  }

  return {
    warnings,
    report: async (actor?: Auth.Actor) => {
      if (actor) Access.requireAdmin(actor)
      return report()
    },
  }
}

/** Whether any limit is set, so warnings cost nothing on an install without one. */
function hasLimit(quotas: Settings.Info["quotas"]) {
  return [
    quotas.user,
    quotas.agent,
    quotas.company,
    ...Object.values(quotas.teams ?? {}),
    ...Object.values(quotas.users ?? {}),
    ...Object.values(quotas.agents ?? {}),
  ].some((limit) => limit?.daily !== undefined || limit?.monthly !== undefined)
}
