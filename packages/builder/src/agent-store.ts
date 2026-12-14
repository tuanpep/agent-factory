export * as AgentStore from "./agent-store"

import type { AgentSpec } from "@xone/contracts/agent-spec"

/** Where agent definitions live. Names are unique, ignoring case. */
export interface Store {
  /** Oldest first: the first primary agent is the default. */
  list(): Promise<AgentSpec.Info[]>
  create(spec: AgentSpec.Info): Promise<void>
  update(spec: AgentSpec.Info): Promise<void>
  remove(id: string): Promise<void>
  close(): Promise<void>
}

/** In-memory adapter: tests, when nothing should be kept. */
export function memory(): Store {
  const specs = new Map<string, AgentSpec.Info>()
  const write = async (spec: AgentSpec.Info) => {
    specs.set(spec.id, structuredClone(spec))
  }
  return {
    list: async () => structuredClone([...specs.values()]),
    create: write,
    update: write,
    remove: async (id) => void specs.delete(id),
    close: async () => {},
  }
}
