export * as AgentRegistryView from "./agent-registry"

import type { AgentRecord } from "@xone/contracts/agent-record"
import type { AgentRegistry } from "@xone/contracts/agent-registry"
import type { Auth } from "@xone/contracts/auth"
import { Spend } from "@xone/contracts/spend"
import type { Usage } from "@xone/contracts/usage"

import { Access } from "./access"

export interface Input {
  /** The agent table: the list has one row for each. */
  agents: () => Promise<readonly { id: string; name: string }[]>
  record: (agentID: string) => AgentRecord.Info | undefined
  usage: (query: Usage.Query, actor?: Auth.Actor) => Promise<Usage.Report>
  accounts: () => Promise<readonly { id: string; name?: string; disabled: boolean }[]>
  lastUsed: () => Promise<Map<string, string>>
  published: (agentID: string) => boolean
  reachable: (now: string) => Promise<{ triggers: string[]; keys: string[] }>
  endpoints: () => AgentRegistry.Report["endpoints"]
  now?: () => number
}

/** When the ID was made: the first 48 bits of a UUIDv7 are the time in milliseconds. */
const createdAt = (id: string) =>
  new Date(
    Number.parseInt(
      id
        .slice(id.indexOf("_") + 1)
        .replaceAll("-", "")
        .slice(0, 12),
      16,
    ),
  ).toISOString()

export function create(deps: Input) {
  /** Every agent, for admins. `channels` holds the agents a messaging channel leads to. */
  return async (actor?: Auth.Actor, channels: ReadonlySet<string> = new Set()): Promise<AgentRegistry.Report> => {
    if (actor) Access.requireAdmin(actor)
    const now = new Date(deps.now?.() ?? Date.now())
    const since = Spend.windowStart("month", now)
    const [agents, accounts, lastUsed, usage, reachable] = await Promise.all([
      deps.agents(),
      deps.accounts(),
      deps.lastUsed(),
      deps.usage({ groupBy: "agent", since }, actor),
      deps.reachable(now.toISOString()),
    ])
    const people = new Map(accounts.map((account) => [account.id, account]))
    const spent = new Map(usage.rows.map((row) => [row.key, row.usage.cost]))
    const triggers = new Set(reachable.triggers)
    const keys = new Set(reachable.keys)
    const items = agents.flatMap((agent): AgentRegistry.Row[] => {
      const record = deps.record(agent.id)
      if (!record) return []
      const owner = record.ownerID === null ? undefined : people.get(record.ownerID)
      return [
        {
          agentID: record.agentID,
          name: agent.name,
          scope: record.scope,
          state: record.state,
          ownerID: record.ownerID,
          ...(owner?.name === undefined ? {} : { ownerName: owner.name }),
          // With no account list there is nothing to call an owner missing from.
          ownerDisabled: record.ownerID !== null && people.size > 0 && (owner === undefined || owner.disabled),
          ownerConfirmedAt: record.ownerConfirmedAt,
          tier: record.riskTier,
          createdAt: createdAt(agent.id),
          lastUsedAt: lastUsed.get(agent.id) ?? record.lastUsedAt,
          spendMonth: spent.get(agent.id) ?? 0,
          reviewDue: record.reviewDue,
          ...(record.handOverAt === null
            ? {}
            : {
                handOverAt: record.handOverAt,
                successorName: people.get(record.successorID ?? "")?.name ?? record.successorID ?? "",
              }),
          published: deps.published(agent.id),
          mcp: record.mcp,
          a2a: record.a2a,
          schedules: triggers.has(agent.id),
          keys: keys.has(agent.id),
          channels: channels.has(agent.id),
          revision: record.revision,
        },
      ]
    })
    return { generatedAt: now.toISOString(), since, endpoints: deps.endpoints(), items }
  }
}
