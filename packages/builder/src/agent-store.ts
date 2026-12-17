export * as AgentStore from "./agent-store"

import type { AgentSpec } from "@xone/contracts/agent-spec"

import { Revision } from "./revision"

/** Where agent definitions live. Names are unique, ignoring case. */
export interface Store {
  /** Oldest first: the first primary agent is the default. */
  list(): Promise<AgentSpec.Info[]>
  /** The same definitions with the optimistic revision each was read at. */
  entries(): Promise<Revision.Entry<AgentSpec.Info>[]>
  create(spec: AgentSpec.Info): Promise<Revision.Entry<AgentSpec.Info>>
  /** Compare-and-swap on `expectedRevision`; throws `Revision.ConflictError` with the latest entry when stale. */
  update(spec: AgentSpec.Info, expectedRevision: number): Promise<Revision.Entry<AgentSpec.Info>>
  remove(id: string): Promise<void>
  close(): Promise<void>
}

/** In-memory adapter: tests, when nothing should be kept. */
export function memory(): Store {
  const records = new Map<string, Revision.Entry<AgentSpec.Info>>()
  const clone = (entry: Revision.Entry<AgentSpec.Info>): Revision.Entry<AgentSpec.Info> => ({
    value: structuredClone(entry.value),
    revision: entry.revision,
  })
  return {
    list: async () => [...records.values()].map((entry) => structuredClone(entry.value)),
    entries: async () => [...records.values()].map(clone),
    async create(spec) {
      const entry = { value: structuredClone(spec), revision: 1 }
      records.set(spec.id, entry)
      return clone(entry)
    },
    async update(spec, expectedRevision) {
      const current = records.get(spec.id)
      if (!current || current.revision !== expectedRevision) {
        throw new Revision.ConflictError(`Agent ${spec.id} changed while saving`, current ? clone(current) : undefined)
      }
      const next = { value: structuredClone(spec), revision: current.revision + 1 }
      records.set(spec.id, next)
      return clone(next)
    },
    remove: async (id) => void records.delete(id),
    close: async () => {},
  }
}
