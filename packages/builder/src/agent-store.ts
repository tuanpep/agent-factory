export * as AgentStore from "./agent-store"

import type { AgentSpec } from "@xone/contracts/agent-spec"

import { Hash } from "./hash"
import { Revision } from "./revision"

/** One immutable published version of an agent. */
export interface VersionRecord {
  agentID: string
  version: number
  spec: AgentSpec.Info
  hash: string
  changelog: string | null
  author: string
  createdAt: string
}

/** Who publishes a version and when it must still match the head revision the caller read. */
export interface PublishOptions {
  author: string
  changelog?: string | null
  expectedRevision?: number
}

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
  /** Oldest first. */
  versions(agentID: string): Promise<VersionRecord[]>
  version(agentID: string, version: number): Promise<VersionRecord | undefined>
  /** Appends an immutable snapshot of the agent's current spec. */
  publish(agentID: string, options: PublishOptions): Promise<VersionRecord>
  close(): Promise<void>
}

/** In-memory adapter: tests, when nothing should be kept. */
export function memory(): Store {
  const records = new Map<string, Revision.Entry<AgentSpec.Info>>()
  const history = new Map<string, VersionRecord[]>()
  const clone = (entry: Revision.Entry<AgentSpec.Info>): Revision.Entry<AgentSpec.Info> => ({
    value: structuredClone(entry.value),
    revision: entry.revision,
  })
  const cloneVersion = (record: VersionRecord): VersionRecord => structuredClone(record)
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
    async remove(id) {
      records.delete(id)
      history.delete(id)
    },
    versions: async (agentID) =>
      (history.get(agentID) ?? []).map(cloneVersion).toSorted((a, b) => a.version - b.version),
    async version(agentID, version) {
      const found = history.get(agentID)?.find((record) => record.version === version)
      return found && cloneVersion(found)
    },
    async publish(agentID, options) {
      const current = records.get(agentID)
      if (!current) throw new Revision.ConflictError(`Agent ${agentID} does not exist`)
      if (options.expectedRevision !== undefined && current.revision !== options.expectedRevision) {
        throw new Revision.ConflictError(`Agent ${agentID} changed while saving`, clone(current))
      }
      const spec = structuredClone(current.value)
      const list = history.get(agentID) ?? []
      const record: VersionRecord = {
        agentID,
        version: Math.max(0, ...list.map((entry) => entry.version)) + 1,
        spec,
        hash: Hash.sha256(spec),
        changelog: options.changelog ?? null,
        author: options.author,
        createdAt: new Date().toISOString(),
      }
      list.push(record)
      history.set(agentID, list)
      return cloneVersion(record)
    },
    close: async () => {},
  }
}
