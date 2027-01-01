export * as ExternalAgents from "./external-agents"

import type { Audit } from "@xone/contracts/audit"
import type { ExternalAgent } from "@xone/contracts/external-agent"
import { Id } from "@xone/contracts/id"

import { ExternalAgentStore } from "./external-agent-store"

/** Everything the inventory of outside agents needs from the Builder. */
export interface Input {
  store: ExternalAgentStore.Store
  /** Appends to the configuration audit. Only the record's ID is written. */
  record: (type: Audit.ConfigType, actor: string | null, target: string) => Promise<unknown>
}

const empty = { owner: "", purpose: "", url: "", status: "running" as const }

/**
 * Records what admins say runs elsewhere. Route policy decides who may call this; it never calls out to any of them.
 */
export function create(deps: Input) {
  const { store } = deps

  async function add(input: ExternalAgent.Input, actor: string | null) {
    const time = new Date().toISOString()
    const created: ExternalAgent.Info = {
      ...empty,
      ...input,
      id: Id.create("externalAgent"),
      recordedBy: actor,
      createdAt: time,
      updatedAt: time,
    }
    if (!(await store.save(created))) return undefined
    await deps.record("config.external_agent.recorded", actor, created.id)
    return created
  }

  async function replace(current: ExternalAgent.Info, next: ExternalAgent.Info, actor: string | null) {
    const saved = { ...next, updatedAt: new Date().toISOString() }
    if (!(await store.save(saved))) return undefined
    await deps.record("config.external_agent.updated", actor, current.id)
    return saved
  }

  return {
    list: () => store.list(),
    /** `taken` when that tool already has an agent of that name. */
    create: async (input: ExternalAgent.Input, actor: string | null) => (await add(input, actor)) ?? ("taken" as const),
    /** Replaces every field. Undefined when there is no such record. */
    update: async (id: string, input: ExternalAgent.Input, actor: string | null) => {
      const current = await store.get(id)
      if (!current) return undefined
      return (await replace(current, { ...current, ...empty, ...input }, actor)) ?? ("taken" as const)
    },
    import: async (input: ExternalAgent.ImportInput, actor: string | null): Promise<ExternalAgent.ImportResult> => {
      const known = new Map((await store.list()).map((item) => [ExternalAgentStore.key(item), item]))
      const result = { added: 0, updated: 0, skipped: 0 }
      // In order, so a later line about the same agent wins.
      for (const item of input.items) {
        const current = known.get(ExternalAgentStore.key(item))
        const next = current ? { ...current, ...item } : undefined
        if (
          current &&
          next &&
          (Object.keys(item) as (keyof typeof item)[]).every((field) => current[field] === next[field])
        )
          continue
        const saved = current && next ? await replace(current, next, actor) : await add(item, actor)
        if (!saved) {
          result.skipped++
          continue
        }
        known.set(ExternalAgentStore.key(saved), saved)
        result[current ? "updated" : "added"]++
      }
      return result
    },
    /** False when there is no such record. */
    remove: async (id: string, actor: string | null) => {
      if (!(await store.get(id))) return false
      await store.remove(id)
      await deps.record("config.external_agent.removed", actor, id)
      return true
    },
  }
}
