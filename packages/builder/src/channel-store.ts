export * as ChannelStore from "./channel-store"

import type { Channel } from "@xone/contracts/channel"

import type { SecretBox } from "./secret-box"

/** A binding as stored: its view plus the two signing secrets, as ciphertext only. */
export interface BindingRecord {
  binding: Channel.Binding
  inbound: SecretBox.Sealed
  outbound: SecretBox.Sealed
}

export type SealedSecrets = Pick<BindingRecord, "inbound" | "outbound">

/** Whether two sealed pairs are the same ciphertext under the same keys. */
export function sameSecrets(a: SealedSecrets, b: SealedSecrets) {
  const parts = ({ inbound, outbound }: SealedSecrets) =>
    JSON.stringify([inbound, outbound].map(({ keyID, alg, nonce, ciphertext }) => [keyID, alg, nonce, ciphertext]))
  return parts(a) === parts(b)
}

export interface SenderRecord extends Channel.Sender {
  bindingID: string
}

/** A thread belongs to the first mapped user who wrote in it, and to one Chat session. */
export interface ThreadRecord {
  bindingID: string
  workspaceID: string
  threadID: string
  userID: string
  sessionID: string
}

export interface EventKey {
  bindingID: string
  workspaceID: string
  eventID: string
}

/** `received` still has work to do, `dispatched` has a run whose replies are owed, `done` never changes again. */
export type EventState = "received" | "dispatched" | "done"

export interface EventRecord extends EventKey {
  state: EventState
  /** Of everything the channel sent, so an event ID cannot be reused for something else. */
  digest: string
  threadID?: string
  senderID?: string
  userID?: string
  /** The message, kept only until its run is stored. */
  text?: string
  runID?: string
  receivedAt: string
}

/** A single-use action: one intent on one attempt of one wait, for one sender in one thread. */
export interface ActionRecord {
  id: string
  bindingID: string
  workspaceID: string
  threadID: string
  senderID: string
  userID: string
  waitID: string
  attempt: number
  intent: Channel.Intent
  expiresAt: string
  usedAt: string | null
}

/**
 * `sending` is written before anything leaves, so a process that died mid-send leaves a delivery that is looked up
 * before it is sent again. `unconfirmed` is the same once the send failed without saying what happened.
 */
export type DeliveryState = "pending" | "sending" | "unconfirmed" | "delivered" | "failed"

/** One message owed to the channel, once per binding, run and event or action identity. */
export interface DeliveryRecord {
  id: string
  bindingID: string
  /** Empty for a notice about an event that started no run. */
  runID: string
  identity: string
  /** The mapped sender and user it is for: it is not sent once the mapping is gone. */
  senderID: string
  userID: string
  /** Set on a notice of a pending request: it is not sent once the request is closed. */
  waitID?: string
  message: Channel.Message
  state: DeliveryState
  attempts: number
  /** When it may next be tried; while `sending`, when the sender is presumed dead. */
  nextAt: string
  reference?: string
  revision: number
}

export interface Store {
  createBinding(record: BindingRecord): Promise<void>
  binding(id: string): Promise<BindingRecord | undefined>
  /** Oldest first. */
  listBindings(): Promise<BindingRecord[]>
  /** Sets or clears `disabledAt`; setting keeps the first time. Undefined when there is no such binding. */
  setDisabled(id: string, disabledAt: string | null): Promise<BindingRecord | undefined>
  /** Compare-and-swap of both sealed secrets. False when the stored ones are not `expected` any more. */
  replaceSecrets(id: string, expected: SealedSecrets, next: SealedSecrets): Promise<boolean>

  /** False, storing nothing, when the sender is already mapped. */
  addSender(sender: SenderRecord): Promise<boolean>
  sender(bindingID: string, senderID: string): Promise<SenderRecord | undefined>
  listSenders(bindingID: string): Promise<SenderRecord[]>
  removeSender(bindingID: string, senderID: string): Promise<boolean>

  /** Stores the event unless its binding, workspace and event ID are taken, and answers with what is stored. */
  claimEvent(event: EventRecord): Promise<{ created: boolean; event: EventRecord }>
  event(key: EventKey): Promise<EventRecord | undefined>
  /** Replaces an event that is not `done`; a `done` event stays as it is. */
  saveEvent(event: EventRecord): Promise<void>
  /** Events that are not `done`, oldest first. */
  openEvents(): Promise<EventRecord[]>

  /** Stores the thread unless it exists, and answers with what is stored. */
  claimThread(thread: ThreadRecord): Promise<ThreadRecord>
  thread(bindingID: string, workspaceID: string, threadID: string): Promise<ThreadRecord | undefined>

  /** Stores the action unless the binding has one for this wait, attempt and intent, and answers with what is stored. */
  claimAction(action: ActionRecord): Promise<ActionRecord>
  action(id: string): Promise<ActionRecord | undefined>
  /** False when it was already used. */
  useAction(id: string, at: string): Promise<boolean>

  /** Does nothing when the binding, run and identity already have a delivery. */
  enqueue(delivery: DeliveryRecord): Promise<void>
  /** Deliveries neither delivered nor failed whose `nextAt` has passed, oldest first. */
  due(now: string): Promise<DeliveryRecord[]>
  /** Oldest first. */
  deliveries(bindingID: string): Promise<DeliveryRecord[]>
  /**
   * Compare-and-swap on `delivery.revision`: stores it with the next revision and answers with that. Undefined when
   * another process changed it first.
   */
  saveDelivery(delivery: DeliveryRecord): Promise<DeliveryRecord | undefined>
  close(): Promise<void>
}

export function memory(): Store {
  const bindings = new Map<string, BindingRecord>()
  const senders = new Map<string, SenderRecord>()
  const events = new Map<string, EventRecord>()
  const threads = new Map<string, ThreadRecord>()
  const actions = new Map<string, ActionRecord>()
  const deliveries = new Map<string, DeliveryRecord>()
  const key = (...parts: (string | number)[]) => JSON.stringify(parts)
  const eventKey = (event: EventKey) => key(event.bindingID, event.workspaceID, event.eventID)
  const clone = <T>(value: T): T => structuredClone(value)
  const byID = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id)

  return {
    createBinding: async (record) => void bindings.set(record.binding.id, clone(record)),
    binding: async (id) => clone(bindings.get(id)),
    listBindings: async () =>
      [...bindings.values()].toSorted((a, b) => a.binding.id.localeCompare(b.binding.id)).map(clone),
    setDisabled: async (id, disabledAt) => {
      const found = bindings.get(id)
      if (!found) return undefined
      found.binding.disabledAt = disabledAt === null ? null : (found.binding.disabledAt ?? disabledAt)
      return clone(found)
    },
    replaceSecrets: async (id, expected, next) => {
      const found = bindings.get(id)
      if (!found || !sameSecrets(found, expected)) return false
      bindings.set(id, clone({ ...found, inbound: next.inbound, outbound: next.outbound }))
      return true
    },

    addSender: async (sender) => {
      const id = key(sender.bindingID, sender.senderID)
      if (senders.has(id)) return false
      senders.set(id, clone(sender))
      return true
    },
    sender: async (bindingID, senderID) => clone(senders.get(key(bindingID, senderID))),
    listSenders: async (bindingID) =>
      [...senders.values()]
        .filter((sender) => sender.bindingID === bindingID)
        .toSorted((a, b) => (a.senderID < b.senderID ? -1 : 1))
        .map(clone),
    removeSender: async (bindingID, senderID) => senders.delete(key(bindingID, senderID)),

    claimEvent: async (event) => {
      const found = events.get(eventKey(event))
      if (found) return { created: false, event: clone(found) }
      events.set(eventKey(event), clone(event))
      return { created: true, event: clone(event) }
    },
    event: async (input) => clone(events.get(eventKey(input))),
    saveEvent: async (event) => {
      const found = events.get(eventKey(event))
      if (found && found.state !== "done") events.set(eventKey(event), clone(event))
    },
    openEvents: async () =>
      [...events.values()]
        .filter((event) => event.state !== "done")
        .toSorted((a, b) => a.receivedAt.localeCompare(b.receivedAt))
        .map(clone),

    claimThread: async (thread) => {
      const id = key(thread.bindingID, thread.workspaceID, thread.threadID)
      const found = threads.get(id)
      if (!found) threads.set(id, clone(thread))
      return clone(found ?? thread)
    },
    thread: async (bindingID, workspaceID, threadID) => clone(threads.get(key(bindingID, workspaceID, threadID))),

    claimAction: async (action) => {
      const found = [...actions.values()].find(
        (entry) =>
          entry.bindingID === action.bindingID &&
          entry.waitID === action.waitID &&
          entry.attempt === action.attempt &&
          entry.intent === action.intent,
      )
      if (!found) actions.set(action.id, clone(action))
      return clone(found ?? action)
    },
    action: async (id) => clone(actions.get(id)),
    useAction: async (id, at) => {
      const found = actions.get(id)
      if (!found || found.usedAt !== null) return false
      found.usedAt = at
      return true
    },

    enqueue: async (delivery) => {
      const taken = [...deliveries.values()].some(
        (entry) =>
          entry.bindingID === delivery.bindingID &&
          entry.runID === delivery.runID &&
          entry.identity === delivery.identity,
      )
      if (!taken) deliveries.set(delivery.id, clone(delivery))
    },
    due: async (now) =>
      [...deliveries.values()]
        .filter((entry) => entry.state !== "delivered" && entry.state !== "failed" && entry.nextAt <= now)
        .toSorted(byID)
        .map(clone),
    deliveries: async (bindingID) =>
      [...deliveries.values()]
        .filter((entry) => entry.bindingID === bindingID)
        .toSorted(byID)
        .map(clone),
    saveDelivery: async (delivery) => {
      if (deliveries.get(delivery.id)?.revision !== delivery.revision) return undefined
      const next = { ...clone(delivery), revision: delivery.revision + 1 }
      deliveries.set(delivery.id, next)
      return clone(next)
    },
    close: async () => {},
  }
}
