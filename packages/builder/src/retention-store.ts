export * as RetentionStore from "./retention-store"

import type { Retention } from "@xone/contracts/retention"

export interface State {
  /** Null until an admin has chosen. Nothing ever fills this in by itself. */
  policy: Retention.Policy | null
  revision: number
  updatedAt: string | null
  updatedBy: string | null
  /**
   * When this install started keeping a retention policy. Shared agents made later have memory off until a period is
   * chosen; null leaves every agent as it was.
   */
  installedAt: string | null
}

/** Where the policy, the legal holds and what they kept live. */
export interface Store {
  state(): Promise<State>
  savePolicy(next: Omit<State, "installedAt">): Promise<void>
  /** Oldest first. */
  holds(): Promise<Retention.Hold[]>
  putHold(hold: Retention.Hold): Promise<void>
  /** Oldest first. */
  items(): Promise<Retention.HeldItem[]>
  putItem(item: Retention.HeldItem): Promise<void>
  removeItem(id: string): Promise<void>
  /** Runs `work` while no other server changes holds or the deletion list. */
  locked<T>(work: () => Promise<T>): Promise<T>
  close(): Promise<void>
}

/** In-memory adapter: tests, when nothing should be kept. */
export function memory(options: { installedAt?: string } = {}): Store {
  let state: State = {
    policy: null,
    revision: 0,
    updatedAt: null,
    updatedBy: null,
    installedAt: options.installedAt ?? null,
  }
  const holds = new Map<string, Retention.Hold>()
  const items = new Map<string, Retention.HeldItem>()
  const sorted = <T extends { id: string }>(values: Iterable<T>) =>
    structuredClone([...values].toSorted((a, b) => a.id.localeCompare(b.id)))
  return {
    state: async () => structuredClone(state),
    savePolicy: async (next) => {
      state = { ...structuredClone(next), installedAt: state.installedAt }
    },
    holds: async () => sorted(holds.values()),
    putHold: async (hold) => void holds.set(hold.id, structuredClone(hold)),
    items: async () => sorted(items.values()),
    putItem: async (item) => void items.set(item.id, structuredClone(item)),
    removeItem: async (id) => void items.delete(id),
    locked: (work) => work(),
    close: async () => {},
  }
}
