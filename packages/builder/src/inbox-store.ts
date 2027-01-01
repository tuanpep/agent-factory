export * as InboxStore from "./inbox-store"

import type { Inbox } from "@xone/contracts/inbox"

/** One stored inbox pointer. The wait or run it names stays the source of the message. */
export type Item = Omit<Inbox.Info, "wait" | "agent" | "expiresAt" | "sessionID" | "access"> & {
  sessionID?: string
}

export interface Store {
  get(id: string): Promise<Item | undefined>
  list(recipientID: string): Promise<Item[]>
  find(recipientID: string, sourceKind: Inbox.SourceKind, sourceID: string): Promise<Item | undefined>
  insert(item: Item): Promise<Item>
  save(item: Item): Promise<Item>
  closeSource(sourceKind: Inbox.SourceKind, sourceID: string, at: string): Promise<void>
  close(): Promise<void>
}

export function memory(): Store {
  const items = new Map<string, Item>()
  const clone = (item: Item): Item => structuredClone(item)
  return {
    get: async (id) => {
      const item = items.get(id)
      return item ? clone(item) : undefined
    },
    list: async (recipientID) =>
      [...items.values()]
        .filter((item) => item.recipientID === recipientID)
        .map(clone)
        .toSorted((a, b) => b.id.localeCompare(a.id)),
    find: async (recipientID, sourceKind, sourceID) => {
      const found = [...items.values()].find(
        (item) =>
          item.recipientID === recipientID &&
          item.sourceKind === sourceKind &&
          item.sourceID === sourceID &&
          item.closedAt === undefined,
      )
      return found ? clone(found) : undefined
    },
    insert: async (item) => {
      if (items.has(item.id)) throw new Error(`Inbox item '${item.id}' is already stored`)
      items.set(item.id, clone(item))
      return clone(item)
    },
    save: async (item) => {
      if (!items.has(item.id)) throw new Error(`Inbox item '${item.id}' is not stored`)
      items.set(item.id, clone(item))
      return clone(item)
    },
    closeSource: async (sourceKind, sourceID, at) => {
      for (const [id, item] of items) {
        if (item.sourceKind === sourceKind && item.sourceID === sourceID && item.closedAt === undefined)
          items.set(id, { ...item, closedAt: at })
      }
    },
    close: async () => {},
  }
}
