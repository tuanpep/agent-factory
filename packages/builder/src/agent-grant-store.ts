export * as AgentGrantStore from "./agent-grant-store"

import type { AgentGrant } from "@xone/contracts/agent-grant"

/** Where access grants live. A grant is the right to run one agent, never to edit it. */
export interface Store {
  get(id: string): Promise<AgentGrant.Info | undefined>
  /** Oldest grant first. */
  list(): Promise<AgentGrant.Info[]>
  listByAgent(agentID: string): Promise<AgentGrant.Info[]>
  insert(grant: AgentGrant.Info): Promise<AgentGrant.Info>
  remove(id: string): Promise<void>
  removeByAgent(agentID: string): Promise<void>
  /** Whether existing agents have already received their everyone grant. */
  backfilled(): Promise<boolean>
  markBackfilled(): Promise<void>
  close(): Promise<void>
}

export function memory(): Store {
  const grants = new Map<string, AgentGrant.Info>()
  let ready = false
  const clone = (grant: AgentGrant.Info): AgentGrant.Info => structuredClone(grant)
  const ordered = (items: AgentGrant.Info[]) => items.toSorted((a, b) => a.id.localeCompare(b.id))
  return {
    get: async (id) => {
      const grant = grants.get(id)
      return grant ? clone(grant) : undefined
    },
    list: async () => ordered([...grants.values()].map(clone)),
    listByAgent: async (agentID) =>
      ordered([...grants.values()].filter((grant) => grant.agentID === agentID).map(clone)),
    insert: async (grant) => {
      if (grants.has(grant.id)) throw new Error(`Grant '${grant.id}' is already stored`)
      grants.set(grant.id, clone(grant))
      return clone(grant)
    },
    remove: async (id) => {
      grants.delete(id)
    },
    removeByAgent: async (agentID) => {
      for (const [id, grant] of grants) if (grant.agentID === agentID) grants.delete(id)
    },
    backfilled: async () => ready,
    markBackfilled: async () => {
      ready = true
    },
    close: async () => {},
  }
}
