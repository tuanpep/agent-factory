export * as TriggerStore from "./trigger-store"

import type { Integration } from "@xone/contracts/integration"
import type { Trigger } from "@xone/contracts/trigger"

import { Revision } from "./revision"

/** A stored trigger plus the parts kept out of the API record: its webhook secret hash and cron cursor. */
export interface TriggerRecord {
  trigger: Trigger.Info
  /** SHA-256 of the webhook secret, never the secret itself. Null for cron triggers. */
  secretHash: string | null
  /** When a cron trigger is next due, as an ISO time. Null for webhook triggers or disabled ones. */
  nextRunAt: string | null
  /** When this cron trigger last started a run, for the `lastRunAt` computed input. */
  lastRunAt?: string | null
}

/** A cron trigger due at `now`, with the cursor it was read at for compare-and-swap. */
export interface DueTrigger {
  trigger: Trigger.Info
  dueAt: string
  lastRunAt?: string | null
}

/** Triggers and agent-scoped API keys. Both live with their agent and are managed through the builder. */
/** The ID that names a binding's caller within its kind. */
export function callerID(caller: Integration.Caller): string {
  return caller.kind === "agent_key" ? caller.keyID : caller.triggerID
}

export interface Store {
  list(agentID: string): Promise<Trigger.Info[]>
  get(id: string): Promise<Trigger.Info | undefined>
  record(id: string): Promise<Revision.Entry<TriggerRecord> | undefined>
  create(record: TriggerRecord): Promise<Revision.Entry<TriggerRecord>>
  /** Compare-and-swap on `expectedRevision`; throws `Revision.ConflictError` with the latest entry when stale. */
  update(record: TriggerRecord, expectedRevision: number): Promise<Revision.Entry<TriggerRecord>>
  /** False when no trigger has that ID. */
  remove(id: string): Promise<boolean>
  /** Cron triggers enabled and due at or before `now`, ordered by due time then ID. */
  due(now: string): Promise<DueTrigger[]>
  /**
   * Claims a due cron occurrence by compare-and-swap on its cursor: it advances from `dueAt` to `nextRunAt` only if
   * the row is still due at `dueAt`. When two processes find the same trigger only one wins.
   */
  claim(triggerID: string, dueAt: string, nextRunAt: string, at: string): Promise<boolean>
  /** Removes every trigger and API key belonging to a deleted agent. */
  removeForAgent(agentID: string): Promise<void>

  /** The agents that have an enabled trigger, and those with a key that still works at `now`. */
  reachable(now: string): Promise<{ triggers: string[]; keys: string[] }>
  listKeys(agentID: string): Promise<Trigger.Key[]>
  getKey(id: string): Promise<Trigger.Key | undefined>
  createKey(key: Trigger.Key, tokenHash: string): Promise<Trigger.Key>
  keyByHash(tokenHash: string): Promise<Trigger.Key | undefined>
  /** Revokes a key of this agent; an already revoked key keeps its original time. Undefined when not found. */
  revokeKey(agentID: string, keyID: string, at: string): Promise<Trigger.Key | undefined>
  touchKey(id: string, at: string): Promise<void>
  /** An agent's integration bindings, revoked ones included, newest first. */
  listBindings(agentID: string): Promise<Integration.Binding[]>
  /** The caller's live binding, else its latest revoked one. Undefined when it never had one. */
  bindingOf(caller: Integration.Caller): Promise<Integration.Binding | undefined>
  /** False, storing nothing, when the caller already has a live binding. */
  createBinding(binding: Integration.Binding): Promise<boolean>
  /** Sets `revokedAt` once. Undefined when the agent has no binding with that ID. */
  revokeBinding(agentID: string, bindingID: string, at: string): Promise<Integration.Binding | undefined>
  close(): Promise<void>
}

/** In-memory adapter: tests, when nothing should be kept. */
export function memory(): Store {
  const triggers = new Map<string, Revision.Entry<TriggerRecord>>()
  const keys = new Map<string, { key: Trigger.Key; tokenHash: string }>()
  const bindings = new Map<string, Integration.Binding>()
  const clone = <T>(value: T): T => structuredClone(value)
  const ofCaller = (caller: Integration.Caller) =>
    [...bindings.values()]
      .filter((entry) => entry.caller.kind === caller.kind && callerID(entry.caller) === callerID(caller))
      .toSorted((a, b) => Number(a.revokedAt !== null) - Number(b.revokedAt !== null) || b.id.localeCompare(a.id))
  const copyTrigger = (entry: Revision.Entry<TriggerRecord>): Revision.Entry<TriggerRecord> => clone(entry)
  const triggerOrder = (a: Revision.Entry<TriggerRecord>, b: Revision.Entry<TriggerRecord>) =>
    a.value.trigger.createdAt.localeCompare(b.value.trigger.createdAt) ||
    a.value.trigger.id.localeCompare(b.value.trigger.id)
  const keyOrder = (a: Trigger.Key, b: Trigger.Key) =>
    b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id)
  return {
    list: async (agentID) =>
      [...triggers.values()]
        .filter((entry) => entry.value.trigger.agentID === agentID)
        .toSorted(triggerOrder)
        .map((entry) => clone(entry.value.trigger)),
    get: async (id) => {
      const found = triggers.get(id)
      return found ? clone(found.value.trigger) : undefined
    },
    record: async (id) => {
      const found = triggers.get(id)
      return found ? copyTrigger(found) : undefined
    },
    async create(record) {
      const entry = { value: clone(record), revision: 1 }
      triggers.set(record.trigger.id, entry)
      return copyTrigger(entry)
    },
    async update(record, expectedRevision) {
      const current = triggers.get(record.trigger.id)
      if (!current || current.revision !== expectedRevision) {
        throw new Revision.ConflictError(
          `Trigger ${record.trigger.id} changed while saving`,
          current ? copyTrigger(current) : undefined,
        )
      }
      const next = { value: clone(record), revision: current.revision + 1 }
      triggers.set(record.trigger.id, next)
      return copyTrigger(next)
    },
    remove: async (id) => triggers.delete(id),
    due: async (now) => {
      const cutoff = Date.parse(now)
      return [...triggers.values()]
        .filter((entry) => {
          const { trigger, nextRunAt } = entry.value
          return trigger.kind === "cron" && trigger.enabled && nextRunAt !== null && Date.parse(nextRunAt) <= cutoff
        })
        .toSorted(
          (a, b) =>
            Date.parse(a.value.nextRunAt!) - Date.parse(b.value.nextRunAt!) ||
            a.value.trigger.id.localeCompare(b.value.trigger.id),
        )
        .map((entry) => ({
          trigger: clone(entry.value.trigger),
          dueAt: entry.value.nextRunAt!,
          lastRunAt: entry.value.lastRunAt ?? null,
        }))
    },
    claim: async (triggerID, dueAt, nextRunAt, at) => {
      const entry = triggers.get(triggerID)
      if (!entry) return false
      const { trigger } = entry.value
      const current = entry.value.nextRunAt
      if (trigger.kind !== "cron" || !trigger.enabled || current === null) return false
      if (Date.parse(current) !== Date.parse(dueAt)) return false
      entry.value = { ...entry.value, nextRunAt, lastRunAt: at }
      return true
    },
    removeForAgent: async (agentID) => {
      for (const [id, entry] of triggers) if (entry.value.trigger.agentID === agentID) triggers.delete(id)
      for (const [id, entry] of keys) if (entry.key.agentID === agentID) keys.delete(id)
      for (const [id, binding] of bindings) if (binding.agentID === agentID) bindings.delete(id)
    },

    reachable: async (now) => ({
      triggers: [
        ...new Set(
          [...triggers.values()]
            .filter((entry) => entry.value.trigger.enabled)
            .map((entry) => entry.value.trigger.agentID),
        ),
      ],
      keys: [
        ...new Set(
          [...keys.values()]
            .filter(({ key }) => key.revokedAt === null && (!key.expiresAt || key.expiresAt > now))
            .map(({ key }) => key.agentID),
        ),
      ],
    }),
    listKeys: async (agentID) =>
      [...keys.values()]
        .map((entry) => entry.key)
        .filter((key) => key.agentID === agentID)
        .toSorted(keyOrder)
        .map(clone),
    getKey: async (id) => {
      const found = keys.get(id)
      return found ? clone(found.key) : undefined
    },
    createKey: async (key, tokenHash) => {
      keys.set(key.id, { key: clone(key), tokenHash })
      return clone(key)
    },
    keyByHash: async (tokenHash) => {
      const found = [...keys.values()].find((entry) => entry.tokenHash === tokenHash)
      return found ? clone(found.key) : undefined
    },
    revokeKey: async (agentID, keyID, at) => {
      const found = keys.get(keyID)
      if (!found || found.key.agentID !== agentID) return undefined
      if (found.key.revokedAt === null) found.key = { ...found.key, revokedAt: at }
      return clone(found.key)
    },
    touchKey: async (id, at) => {
      const found = keys.get(id)
      if (found && found.key.revokedAt === null) found.key = { ...found.key, lastUsedAt: at }
    },
    listBindings: async (agentID) =>
      [...bindings.values()]
        .filter((binding) => binding.agentID === agentID)
        .toSorted((a, b) => b.id.localeCompare(a.id))
        .map(clone),
    bindingOf: async (caller) => clone(ofCaller(caller)[0]),
    createBinding: async (binding) => {
      if (ofCaller(binding.caller).some((entry) => entry.revokedAt === null)) return false
      bindings.set(binding.id, clone(binding))
      return true
    },
    revokeBinding: async (agentID, bindingID, at) => {
      const found = bindings.get(bindingID)
      if (!found || found.agentID !== agentID) return undefined
      const revoked = { ...found, revokedAt: found.revokedAt ?? at }
      bindings.set(bindingID, revoked)
      return clone(revoked)
    },
    close: async () => {},
  }
}
