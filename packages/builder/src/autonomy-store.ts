export * as AutonomyStore from "./autonomy-store"

import type { Autonomy } from "@xone/contracts/autonomy"

/** An agent that started on probation. It stays on it until `passedAt` is set. */
export interface Probation {
  agentID: string
  startedAt: string
  passedAt: string | null
  passedBy: string | null
}

export interface State {
  probations: Probation[]
  /** Oldest first, revoked ones included. */
  grants: Autonomy.Grant[]
  /** Oldest first. */
  reversals: Autonomy.Reversal[]
}

/** Probations, the decisions that let an action run unasked, and the reports that take them back. */
export interface Store {
  load(): Promise<State>
  /** Keeps the first row of an agent. */
  startProbation(probation: Probation): Promise<void>
  passProbation(agentID: string, by: string, at: string): Promise<void>
  /** Inserts a grant or replaces the one with the same ID. */
  saveGrant(grant: Autonomy.Grant): Promise<void>
  /** False when this run and tool were already reported. */
  addReversal(reversal: Autonomy.Reversal): Promise<boolean>
  removeAgent(agentID: string): Promise<void>
  close(): Promise<void>
}

export function memory(): Store {
  const probations = new Map<string, Probation>()
  const grants = new Map<string, Autonomy.Grant>()
  const reversals: Autonomy.Reversal[] = []
  return {
    load: async () =>
      structuredClone({ probations: [...probations.values()], grants: [...grants.values()], reversals }),
    startProbation: async (probation) => {
      if (!probations.has(probation.agentID)) probations.set(probation.agentID, structuredClone(probation))
    },
    passProbation: async (agentID, by, at) => {
      const found = probations.get(agentID)
      if (found) probations.set(agentID, { ...found, passedAt: at, passedBy: by })
    },
    saveGrant: async (grant) => {
      grants.set(grant.id, structuredClone(grant))
    },
    addReversal: async (reversal) => {
      const same = (item: Autonomy.Reversal) =>
        item.agentID === reversal.agentID && item.runID === reversal.runID && item.tool === reversal.tool
      if (reversals.some(same)) return false
      reversals.push(structuredClone(reversal))
      return true
    },
    removeAgent: async (agentID) => {
      probations.delete(agentID)
      for (const grant of grants.values()) if (grant.agentID === agentID) grants.delete(grant.id)
      reversals.splice(0, reversals.length, ...reversals.filter((item) => item.agentID !== agentID))
    },
    close: async () => {},
  }
}
