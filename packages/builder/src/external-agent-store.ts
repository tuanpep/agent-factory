export * as ExternalAgentStore from "./external-agent-store"

import type { ExternalAgent } from "@xone/contracts/external-agent"

/** The admin's inventory of agents that run elsewhere. One per tool and name, whatever their case. */
export interface Store {
  /** Oldest first. */
  list(): Promise<ExternalAgent.Info[]>
  get(id: string): Promise<ExternalAgent.Info | undefined>
  /** Inserts or replaces by ID. False, storing nothing, when another ID has the same tool and name. */
  save(record: ExternalAgent.Info): Promise<boolean>
  remove(id: string): Promise<void>
  close(): Promise<void>
}

export const key = (record: { tool: string; name: string }) =>
  JSON.stringify([record.tool.toLowerCase(), record.name.toLowerCase()])

export function memory(): Store {
  const records = new Map<string, ExternalAgent.Info>()
  return {
    list: async () => [...records.values()].map((item) => ({ ...item })).toSorted((a, b) => a.id.localeCompare(b.id)),
    get: async (id) => {
      const found = records.get(id)
      return found ? { ...found } : undefined
    },
    save: async (record) => {
      if ([...records.values()].some((item) => item.id !== record.id && key(item) === key(record))) return false
      records.set(record.id, { ...record })
      return true
    },
    remove: async (id) => {
      records.delete(id)
    },
    close: async () => {},
  }
}
