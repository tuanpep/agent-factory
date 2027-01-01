export * as TeamView from "./team-view"

import type { Store as RunStore } from "@xone/agent/store"
import type { AgentRecord } from "@xone/contracts/agent-record"
import type { Auth } from "@xone/contracts/auth"
import type { RunFact } from "@xone/contracts/run-fact"
import type { TeamView as Contract } from "@xone/contracts/team-view"

import type { AuditStore } from "./audit-store"
import type { SpendReport } from "./spend"
import type { WorkspaceStore } from "./workspace-store"

export interface Input {
  /** Read on every request, so someone who stops being a lead loses the view at once. */
  workspaces: WorkspaceStore.Store
  /** Everyone on a team, the company directory's people included. */
  teams: () => { id: string; memberIDs: string[] }[]
  records: () => AgentRecord.Info[]
  /** Agents a live grant gives to this team. */
  grantedTo: (teamID: string) => string[]
  agentName: (agentID: string) => string | undefined
  accounts: () => Promise<{ id: string; name: string }[]>
  facts: (query: RunFact.Query) => Promise<RunFact.Export>
  runs: Pick<RunStore.Store, "waits" | "get">
  spendWarnings: () => Promise<SpendReport.Warning[]>
  audit: AuditStore.Store
  now?: () => number
}

const DAY = 86_400_000
const EXCEPTION_DAYS = 30
const LONG_WAIT_MS = 4 * 3_600_000
const FACT_LIMIT = 10_000
const REVIEWED = "team.measures_reviewed"
const FAILED = new Set(["failed", "interrupted", "looped", "blocked"])
const LIMITS = new Set(["steps", "tokens", "cost", "quota"])

export function create(deps: Input) {
  const now = () => deps.now?.() ?? Date.now()

  /** The stored teams this person leads right now. */
  async function led(actor: Auth.Actor) {
    const workspaces = await deps.workspaces.list()
    const teams = (await Promise.all(workspaces.map((workspace) => deps.workspaces.teams(workspace.id)))).flat()
    const mine = await Promise.all(
      teams.map(async (team) =>
        (await deps.workspaces.teamMembers(team.id)).some((item) => item.userID === actor.id && item.role === "lead")
          ? team
          : undefined,
      ),
    )
    return mine
      .filter((team) => team !== undefined)
      .map((team) => ({ id: team.id as Contract.Team["id"], name: team.name }))
      .toSorted((a, b) => a.name.localeCompare(b.name))
  }

  /** The agents the team owns or may use. Personal agents are never a team's. */
  function serving(teamID: string) {
    const granted = new Set(deps.grantedTo(teamID))
    return deps
      .records()
      .filter(
        (record) =>
          record.scope !== "personal" &&
          record.state !== "offboarded" &&
          (record.teamID === teamID || granted.has(record.agentID)),
      )
      .map((record) => ({
        record,
        name: deps.agentName(record.agentID) ?? record.agentID,
        own: record.teamID === teamID,
      }))
      .toSorted((a, b) => a.name.localeCompare(b.name))
  }

  async function overview(teamID: string, query: Contract.Query, actor: Auth.Actor) {
    const team = (await led(actor)).find((item) => item.id === teamID)
    if (!team) return undefined
    const month = query.month ?? new Date(now()).toISOString().slice(0, 7)
    const previous = shift(month, -1)
    const since = new Date(now() - EXCEPTION_DAYS * DAY).toISOString()
    const members = new Set(deps.teams().find((item) => item.id === teamID)?.memberIDs)
    const agents = serving(teamID)
    const people = new Map((await deps.accounts()).map((account) => [account.id, account.name]))
    // A company agent's runs count only where they were for someone on the team.
    const counts = (own: boolean, userID: string | undefined) => own || (userID !== undefined && members.has(userID))
    const facts = new Map(
      await Promise.all(
        agents.map(async ({ record, own }) => {
          const from = [`${previous}-01`, since].toSorted()[0]
          const found = await deps.facts({ agentID: record.agentID, from, limit: FACT_LIMIT })
          return [
            record.agentID,
            found.items.filter((fact) => fact.workClass !== "test" && counts(own, fact.userID)),
          ] as const
        }),
      ),
    )
    const waiting = await longWaits(new Map(agents.map((agent) => [agent.record.agentID, agent.own])), counts)
    const exceptions: Contract.Exception[] = agents.flatMap(({ record, name }) => {
      const recent = facts.get(record.agentID)!.filter((fact) => fact.finishedAt >= since)
      const agentID = record.agentID
      return [
        counted("failure", agentID, name, recent.filter((fact) => FAILED.has(fact.status)).map(finished)),
        counted("limit", agentID, name, recent.filter((fact) => LIMITS.has(fact.stopReason ?? "")).map(finished)),
        counted("long_wait", agentID, name, waiting.get(agentID) ?? [], "oldest"),
      ].filter((item) => item !== undefined)
    })
    const warnings = (await deps.spendWarnings()).flatMap((warning): Contract.Exception[] => {
      if (warning.scope === "team" && warning.id === teamID) return [{ kind: "spend", name: team.name, count: 1 }]
      const agent = warning.scope === "agent" && agents.find((item) => item.record.agentID === warning.id)
      return agent ? [{ kind: "spend", agentID: agent.record.agentID, name: agent.name, count: 1 }] : []
    })
    return {
      team,
      month,
      agents: agents.map(({ record, name }) => ({
        id: record.agentID,
        name,
        ownerName: record.ownerID ? (people.get(record.ownerID) ?? null) : null,
        state: record.state,
        month: measures(facts.get(record.agentID)!, month),
        previous: measures(facts.get(record.agentID)!, previous),
      })),
      exceptions: [...exceptions, ...warnings],
      review: await reviewOf(teamID, month, people),
    } satisfies Contract.Overview
  }

  /** When each request still open after four hours was asked, by agent. */
  async function longWaits(agents: Map<string, boolean>, counts: (own: boolean, userID?: string) => boolean) {
    const found = new Map<string, string[]>()
    const pending = await deps.runs.waits({ status: "pending" })
    for (const wait of pending) {
      if (now() - Date.parse(wait.createdAt) < LONG_WAIT_MS || Date.parse(wait.expiresAt) <= now()) continue
      const run = await deps.runs.get(wait.runID)
      const own = run && agents.get(run.agentID)
      if (!run || own === undefined || !counts(own, run.userID)) continue
      found.set(run.agentID, [...(found.get(run.agentID) ?? []), wait.createdAt])
    }
    return found
  }

  async function reviewOf(teamID: string, month: string, people: Map<string, string>): Promise<Contract.Review | null> {
    const found = (await deps.audit.list()).findLast(
      (entry) => entry.type === REVIEWED && entry.subject === teamID && entry.reason === month,
    )
    return found ? { at: found.time, by: (found.actor && people.get(found.actor)) || "" } : null
  }

  /** Records that a lead looked at a month's measures. Undefined for anyone who does not lead the team. */
  async function review(teamID: string, month: string, actor: Auth.Actor): Promise<Contract.Review | undefined> {
    if (!(await led(actor)).some((item) => item.id === teamID)) return undefined
    const saved = await deps.audit.append({
      type: REVIEWED,
      actor: actor.id,
      subject: teamID,
      ip: null,
      userAgent: null,
      outcome: "ok",
      reason: month,
    })
    return { at: saved.time, by: actor.name }
  }

  return { led: async (actor: Auth.Actor) => ({ teams: await led(actor) }), overview, review }
}

const finished = (fact: RunFact.Info) => fact.finishedAt

function counted(
  kind: Contract.ExceptionKind,
  agentID: Contract.Agent["id"],
  name: string,
  times: string[],
  which: "newest" | "oldest" = "newest",
): Contract.Exception | undefined {
  const sorted = times.toSorted()
  const at = which === "oldest" ? sorted[0] : sorted.at(-1)
  return at === undefined ? undefined : { kind, agentID, name, count: times.length, at }
}

function measures(facts: RunFact.Info[], month: string): Contract.Measures {
  const runs = facts.filter((fact) => fact.finishedAt.startsWith(month))
  const calls = runs.reduce((sum, fact) => sum + fact.toolCalls, 0)
  const errors = runs.reduce((sum, fact) => sum + fact.toolErrors, 0)
  const milliseconds = runs.reduce((sum, fact) => sum + Date.parse(fact.finishedAt) - Date.parse(fact.startedAt), 0)
  return {
    runs: runs.length,
    completed: runs.length ? runs.filter((fact) => fact.status === "completed").length / runs.length : null,
    people: new Set(runs.flatMap((fact) => fact.userID ?? [])).size,
    toolErrors: calls ? errors / calls : null,
    averageSeconds: runs.length ? Math.max(0, milliseconds / runs.length / 1000) : null,
  }
}

function shift(month: string, by: number) {
  const [year, index] = month.split("-").map(Number)
  return new Date(Date.UTC(year!, index! - 1 + by, 1)).toISOString().slice(0, 7)
}
