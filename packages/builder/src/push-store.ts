export * as PushStore from "./push-store"

import type { SecretBox } from "./secret-box"

/** Who made a setting. A notification is sent only while that caller may still read the task. */
export interface Owner {
  userID: string
  /** The agent API key it was made with, whose runs belong to `userID`. */
  keyID?: string
}

/** Where to tell a caller about one task. The token and credentials are kept as ciphertext only. */
export interface ConfigRecord {
  taskID: string
  /** Unique within the task; the caller may choose it. */
  id: string
  url: string
  /** The HTTP authentication scheme of the sealed credentials. Not a secret. */
  scheme: string | null
  /** The token and credentials as one sealed value; null when the caller gave neither. */
  sealed: SecretBox.Sealed | null
  owner?: Owner
  createdAt: string
}

export type DeliveryState = "pending" | "delivered" | "failed" | "superseded"

/** One notification owed to one setting, once per identity. */
export interface DeliveryRecord {
  id: string
  taskID: string
  configID: string
  identity: string
  /** The task has ended: nothing is queued after it, and the setting goes once it is finished. */
  final: boolean
  /** The request body, as JSON. */
  payload: string
  state: DeliveryState
  /** Sends begun, counted when the delivery is claimed. */
  attempts: number
  /** When it may next be claimed; while claimed, when the claimer is presumed dead. */
  nextAt: string
  /** How the last send failed. Never holds a header or the body. */
  error?: string
  revision: number
}

/** Whether two sealed values are the same ciphertext under the same key. */
export function sameSealed(a: SecretBox.Sealed | null, b: SecretBox.Sealed) {
  const parts = ({ keyID, alg, nonce, ciphertext }: SecretBox.Sealed) => JSON.stringify([keyID, alg, nonce, ciphertext])
  return a !== null && parts(a) === parts(b)
}

export interface Store {
  /**
   * Stores the setting, replacing the one with the same task and ID and keeping its deliveries. False, storing nothing,
   * when it is new and the task already has `limit` settings.
   */
  putConfig(record: ConfigRecord, limit: number): Promise<boolean>
  config(taskID: string, id: string): Promise<ConfigRecord | undefined>
  /** Oldest first. */
  configs(taskID: string): Promise<ConfigRecord[]>
  /** Every setting that keeps a sealed value. */
  sealedConfigs(): Promise<ConfigRecord[]>
  /** Removes the setting and its deliveries. Does nothing when there is none. */
  removeConfig(taskID: string, id: string): Promise<void>
  removeTask(taskID: string): Promise<void>
  /** Compare-and-swap of the sealed value. False when the stored one is not `expected` any more. */
  replaceSealed(taskID: string, id: string, expected: SecretBox.Sealed, next: SecretBox.Sealed): Promise<boolean>

  /**
   * Stores the delivery and supersedes the pending ones of its setting, in one step. Does nothing when the setting is
   * gone, has a delivery of this identity, or has a final one.
   */
  enqueue(delivery: DeliveryRecord): Promise<void>
  /** At most `limit` pending deliveries whose `nextAt` has passed, longest waiting first. */
  due(now: string, limit: number): Promise<DeliveryRecord[]>
  /** Oldest first. */
  deliveries(taskID: string): Promise<DeliveryRecord[]>
  /**
   * Compare-and-swap on `delivery.revision`: stores it with the next revision and answers with that. Undefined when it
   * changed or went first.
   */
  saveDelivery(delivery: DeliveryRecord): Promise<DeliveryRecord | undefined>
  /** Tasks with a setting that has no final delivery yet. */
  watched(): Promise<string[]>
  /** Removes settings whose final delivery was delivered or given up, with their deliveries. */
  prune(): Promise<void>
  close(): Promise<void>
}

export function memory(): Store {
  const configs = new Map<string, ConfigRecord>()
  const deliveries = new Map<string, DeliveryRecord>()
  const key = (taskID: string, id: string) => JSON.stringify([taskID, id])
  const clone = <T>(value: T): T => structuredClone(value)
  const oldest = (a: ConfigRecord, b: ConfigRecord) =>
    a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)
  const of = (taskID: string, configID: string) =>
    [...deliveries.values()].filter((entry) => entry.taskID === taskID && entry.configID === configID)
  const remove = (taskID: string, id: string) => {
    configs.delete(key(taskID, id))
    for (const entry of of(taskID, id)) deliveries.delete(entry.id)
  }
  const ofTask = (taskID: string) => [...configs.values()].filter((entry) => entry.taskID === taskID)

  return {
    putConfig: async (record, limit) => {
      const id = key(record.taskID, record.id)
      if (!configs.has(id) && ofTask(record.taskID).length >= limit) return false
      configs.set(id, clone(record))
      return true
    },
    config: async (taskID, id) => clone(configs.get(key(taskID, id))),
    configs: async (taskID) => ofTask(taskID).toSorted(oldest).map(clone),
    sealedConfigs: async () => [...configs.values()].filter((entry) => entry.sealed !== null).map(clone),
    removeConfig: async (taskID, id) => remove(taskID, id),
    removeTask: async (taskID) => ofTask(taskID).forEach((entry) => remove(taskID, entry.id)),
    replaceSealed: async (taskID, id, expected, next) => {
      const found = configs.get(key(taskID, id))
      if (!found || !sameSealed(found.sealed, expected)) return false
      found.sealed = clone(next)
      return true
    },

    enqueue: async (delivery) => {
      if (!configs.has(key(delivery.taskID, delivery.configID))) return
      const found = of(delivery.taskID, delivery.configID)
      if (found.some((entry) => entry.final || entry.identity === delivery.identity)) return
      for (const entry of found.filter((entry) => entry.state === "pending"))
        deliveries.set(entry.id, { ...entry, state: "superseded", revision: entry.revision + 1 })
      deliveries.set(delivery.id, clone(delivery))
    },
    due: async (now, limit) =>
      [...deliveries.values()]
        .filter((entry) => entry.state === "pending" && entry.nextAt <= now)
        .toSorted((a, b) => a.nextAt.localeCompare(b.nextAt) || a.id.localeCompare(b.id))
        .slice(0, limit)
        .map(clone),
    deliveries: async (taskID) =>
      [...deliveries.values()]
        .filter((entry) => entry.taskID === taskID)
        .toSorted((a, b) => a.id.localeCompare(b.id))
        .map(clone),
    saveDelivery: async (delivery) => {
      if (deliveries.get(delivery.id)?.revision !== delivery.revision) return undefined
      const next = { ...clone(delivery), revision: delivery.revision + 1 }
      deliveries.set(delivery.id, next)
      return clone(next)
    },
    watched: async () => [
      ...new Set(
        [...configs.values()]
          .filter((config) => !of(config.taskID, config.id).some((entry) => entry.final))
          .map((config) => config.taskID),
      ),
    ],
    prune: async () => {
      for (const entry of [...deliveries.values()])
        if (entry.final && (entry.state === "delivered" || entry.state === "failed"))
          remove(entry.taskID, entry.configID)
    },
    close: async () => {},
  }
}
