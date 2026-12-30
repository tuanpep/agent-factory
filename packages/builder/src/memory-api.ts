export * as MemoryApi from "./memory-api"

import type { AgentSpec as AgentSpecContract } from "@xone/contracts/agent-spec"
import { Memory } from "@xone/contracts/memory"

import { Access } from "./access"
import type { Builder } from "./builder"
import { MemoryStore } from "./memory-store"
import type { Workspaces } from "./workspaces"

/** Everything the long-term memory API needs from the Builder. */
export interface Input {
  /** The guarded store, so every write passes the memory policy. */
  store: MemoryStore.Store
  /** Resolves once queued memory embedding is done. */
  settled: Builder.Info["memory"]["settled"]
  /** Every value to redact from one user's export. */
  secretValues: (userID: string) => string[]
  spec: (agentID: string) => AgentSpecContract.Info | undefined
  workspaces: Pick<Workspaces.Service, "enforced" | "workspaceOf">
}

export function create(deps: Input) {
  const { store, workspaces } = deps

  const api: Builder.Info["memory"] = {
    listOwned: (userID, options) => store.listOwned(userID, options),
    getOwned: async (userID, memoryID) => {
      const current = await store.get(memoryID)
      return current && Memory.ownedNamespace(current.namespace, userID) ? current : undefined
    },
    approveOwned: async (userID, memoryID, input = {}) => {
      const owned = (await store.listOwned(userID)).find((entry) => entry.id === memoryID)
      if (!owned || owned.status !== "pending") return undefined
      return store.update(owned.namespace, memoryID, { status: "active", ...input })
    },
    updateOwned: async (userID, memoryID, input) => {
      const current = await store.get(memoryID)
      if (!current || !Memory.ownedNamespace(current.namespace, userID)) return undefined
      return store.update(current.namespace, memoryID, {
        ...input,
        source: { by: "user", userID },
      })
    },
    versionsOwned: async (userID, memoryID) => {
      const current = await store.get(memoryID)
      if (!current || !Memory.ownedNamespace(current.namespace, userID)) return undefined
      return store.versions(current.namespace, memoryID)
    },
    forgetOwned: async (userID, memoryID) => {
      const current = await store.get(memoryID)
      if (!current || !Memory.ownedNamespace(current.namespace, userID) || current.status === "invalid") return false
      const forgotten = await store.update(current.namespace, memoryID, {
        status: "invalid",
        source: { by: "user", userID },
      })
      return Boolean(forgotten)
    },
    purgeOwned: async (userID, memoryID) => {
      const current = await store.get(memoryID)
      if (!current || !Memory.ownedNamespace(current.namespace, userID)) return false
      return store.removeOwned(userID, memoryID)
    },
    removeOwned: (userID, memoryID) => store.removeOwned(userID, memoryID),
    exportOwned: async (userID) => {
      const owned = await store.listOwned(userID, { status: "all", includeInvalid: true })
      // A secret saved after the memory was written must still not leave with the export.
      const secretValues = deps.secretValues(userID)
      const clean = (memory: Memory.Info): Memory.Info => ({
        ...memory,
        text: Memory.redact(memory.text, secretValues),
        ...(memory.topic === undefined ? {} : { topic: Memory.redact(memory.topic, secretValues) }),
      })
      const memories = await Promise.all(
        owned.map(async (memory) => ({
          memory: clean(memory),
          versions: (await store.versions(memory.namespace, memory.id)).map(clean),
        })),
      )
      return { version: 1, exportedAt: new Date().toISOString(), memories }
    },
    settled: deps.settled,
    preferences: (userID) => store.preferences(userID),
    updatePreferences: (userID, input) => store.setPreferences(userID, input),
    purgeUser: (userID) => store.purgeUser(userID),
    purgeAllOwned: (userID) => store.purgeUser(userID, { keepOptOut: true }),
    listShared: async (agentID, actor) => {
      Access.requireSharedMemoryMaintainer(actor)
      return store.list(Memory.sharedNamespace(agentID))
    },
    statsShared: async (agentID, actor) => {
      Access.requireSharedMemoryMaintainer(actor)
      const all = await store.all()
      const scope = (deps.spec(agentID)?.memory ?? Memory.DEFAULT_SETTINGS).scope
      const shared = all.filter((entry) => entry.namespace === Memory.sharedNamespace(agentID))
      const personal = all.filter((entry) => {
        if (!entry.namespace.startsWith("user:") || scope === "none") return false
        if (scope === "user") return !entry.namespace.includes("/agent:")
        return entry.namespace.endsWith(`/agent:${agentID}`)
      })
      const counts = async (records: Memory.Info[]): Promise<Memory.Counts> => {
        const revisions = await Promise.all(records.map((entry) => store.versions(entry.namespace, entry.id)))
        return {
          entries: records.length,
          active: records.filter((entry) => entry.status === "active").length,
          pending: records.filter((entry) => entry.status === "pending").length,
          invalid: records.filter((entry) => entry.status === "invalid").length,
          revisions: revisions.reduce((sum, list) => sum + list.length, 0),
          characters: records.reduce((sum, entry) => sum + entry.text.length, 0),
        }
      }
      return { shared: await counts(shared), personal: await counts(personal) }
    },
    createShared: async (agentID, input, actor) => {
      Access.requireSharedMemoryMaintainer(actor)
      const namespace = Memory.sharedNamespace(agentID)
      const source: Memory.Source = { by: "maintainer", userID: actor.id }
      if (input.memoryID !== undefined) {
        // Read before the entry, so an owner's later change of mind refuses the write.
        const asOf = new Date().toISOString()
        const personal = await store.get(input.memoryID)
        if (!personal || !personal.namespace.startsWith("user:") || personal.status !== "active") return undefined
        const sourceAgent = Memory.agentOfNamespace(personal.namespace)
        if (
          sourceAgent &&
          workspaces.enforced() &&
          workspaces.workspaceOf("agent", sourceAgent) !== workspaces.workspaceOf("agent", agentID)
        )
          return undefined
        if (!Memory.ownedNamespace(personal.namespace, actor.id) && !personal.shareable)
          throw new MemoryStore.Refused("no_consent")
        return store.save(namespace, personal.text, {
          kind: personal.kind,
          status: "active",
          source,
          asOf,
          subject: personal.namespace,
          pinned: personal.pinned,
          ...(personal.topic === undefined ? {} : { topic: personal.topic }),
          ...(personal.expiresAt === undefined ? {} : { expiresAt: personal.expiresAt }),
        })
      }
      if (input.text === undefined) return undefined
      return store.save(namespace, input.text, {
        kind: input.kind ?? "fact",
        status: input.status ?? "active",
        source,
        ...(input.topic === undefined ? {} : { topic: Memory.redact(input.topic) }),
        ...(input.expiresAt === undefined ? {} : { expiresAt: input.expiresAt }),
      })
    },
    updateShared: async (agentID, memoryID, input, actor) => {
      Access.requireSharedMemoryMaintainer(actor)
      return store.update(Memory.sharedNamespace(agentID), memoryID, {
        ...input,
        ...(input.topic === undefined || input.topic === null ? {} : { topic: Memory.redact(input.topic) }),
        source: { by: "maintainer", userID: actor.id },
      })
    },
    removeShared: async (agentID, memoryID, actor) => {
      Access.requireSharedMemoryMaintainer(actor)
      return store.remove(Memory.sharedNamespace(agentID), memoryID)
    },
  }

  return api
}
