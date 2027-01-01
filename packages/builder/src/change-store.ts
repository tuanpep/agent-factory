export * as ChangeStore from "./change-store"

/**
 * A counter that moves whenever a stored definition changes, so each process can tell cheaply that what it holds in
 * memory is out of date.
 */
export interface Store {
  stamp(): Promise<number>
  /** Called after a write is committed. Returns the new stamp. */
  mark(): Promise<number>
  close(): Promise<void>
}

export function memory(): Store {
  let current = 0
  return {
    stamp: async () => current,
    mark: async () => ++current,
    close: async () => {},
  }
}

/** The same store, calling `mark` after each of the named writes succeeds. */
export function tracked<S extends object>(store: S, writes: readonly (keyof S)[], mark: () => Promise<void>): S {
  const wrapped = writes.map((name) => [
    name,
    async (...args: unknown[]) => {
      const result = await (store[name] as (...input: unknown[]) => Promise<unknown>).apply(store, args)
      await mark()
      return result
    },
  ])
  return Object.assign(Object.create(store) as S, Object.fromEntries(wrapped))
}
