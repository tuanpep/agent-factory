export * as AgentRecords from "./agent-records"

import type { AgentRecord } from "@xone/contracts/agent-record"
import type { Auth } from "@xone/contracts/auth"

import { Access } from "./access"
import type { AgentRecordStore } from "./agent-record-store"
import type { AgentStore } from "./agent-store"

export interface Account {
  id: string
  disabled: boolean
  service?: boolean
}

export interface Input {
  store: AgentRecordStore.Store
  agents: Pick<AgentStore.Store, "list" | "versions" | "maintainers">
  listAccounts?: () => Promise<Account[]>
  requireAgentRead: (agentID: string, actor: Auth.Actor) => void
  serialize: <T>(task: () => Promise<T>) => Promise<T>
}

/** The record a newly stored or backfilled agent starts with. */
export function proposed(input: { agentID: string; published: boolean; ownerID: string | null }): AgentRecord.Info {
  return {
    agentID: input.agentID,
    scope: "company",
    state: input.published ? "active" : "configuring",
    ownerID: input.ownerID,
    backupOwnerID: null,
    teamID: null,
    purpose: "",
    riskTier: null,
    actsAs: "user",
    principalID: null,
    ownerConfirmedAt: null,
    lastReviewedAt: null,
    reviewDue: null,
    lastUsedAt: null,
    revision: 1,
  }
}

/** First maintainer in stored order who is an enabled person, else empty. */
export function proposedOwner(maintainers: readonly string[], accounts: readonly Account[]): string | null {
  if (accounts.length === 0) return maintainers[0] ?? null
  const byID = new Map(accounts.map((account) => [account.id, account]))
  return (
    maintainers.find((id) => {
      const account = byID.get(id)
      return account !== undefined && !account.disabled && !account.service
    }) ?? null
  )
}

export async function create(deps: Input) {
  const records = new Map<string, AgentRecord.Info>()

  const remember = (record: AgentRecord.Info) => {
    records.set(record.agentID, record)
    return record
  }

  async function accounts() {
    return (await deps.listAccounts?.()) ?? []
  }

  async function load() {
    records.clear()
    for (const record of await deps.store.list()) records.set(record.agentID, record)
  }

  async function backfill() {
    const listed = await accounts()
    const agents = await deps.agents.list()
    const live = new Set(agents.map((agent) => agent.id))
    for (const agent of agents) {
      if (records.has(agent.id)) continue
      const [versions, maintainers] = await Promise.all([
        deps.agents.versions(agent.id),
        deps.agents.maintainers(agent.id),
      ])
      remember(
        await deps.store.insertIfAbsent(
          proposed({
            agentID: agent.id,
            published: versions.length > 0,
            ownerID: proposedOwner(maintainers, listed),
          }),
        ),
      )
    }
    for (const agentID of [...records.keys()]) {
      if (live.has(agentID)) continue
      await deps.store.remove(agentID)
      records.delete(agentID)
    }
  }

  await load()
  await backfill()

  async function opened(agentID: string, published: boolean, actor?: Auth.Actor) {
    if (records.has(agentID)) return records.get(agentID)!
    const listed = await accounts()
    const maintainers = actor ? [actor.id] : await deps.agents.maintainers(agentID)
    const ownerFromActor =
      actor && (listed.length === 0 || proposedOwner([actor.id], listed) === actor.id) ? actor.id : null
    return remember(
      await deps.store.insertIfAbsent(
        proposed({
          agentID,
          published,
          ownerID: ownerFromActor ?? proposedOwner(maintainers, listed),
        }),
      ),
    )
  }

  async function published(agentID: string) {
    const current = records.get(agentID)
    if (!current || current.state !== "configuring") return current
    return remember(await deps.store.save({ ...current, state: "active" }, current.revision))
  }

  async function removed(agentID: string) {
    await deps.store.remove(agentID)
    records.delete(agentID)
  }

  async function reload() {
    await load()
    await backfill()
  }

  const api = {
    get: (agentID: string, actor?: Auth.Actor) => {
      if (actor) deps.requireAgentRead(agentID, actor)
      const record = records.get(agentID)
      return record ? structuredClone(record) : undefined
    },
    list: (actor?: Auth.Actor) => {
      if (actor) Access.requireAdmin(actor)
      return [...records.values()]
        .map((record) => structuredClone(record))
        .toSorted((a, b) => a.agentID.localeCompare(b.agentID))
    },
  }

  return { api, opened, published, removed, reload, backfill }
}

export type Service = Awaited<ReturnType<typeof create>>
