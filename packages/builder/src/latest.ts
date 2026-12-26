export * as Latest from "./latest"

/**
 * Brings an in-memory copy up to date with storage. Loads run one at a time, so an older snapshot is never applied over
 * a newer one, and a load repeats when this process wrote meanwhile. `apply` must be synchronous: readers then see the
 * whole old copy or the whole new one. Callers waiting for the same load share it.
 */
export function loader<Loaded, Result>(options: {
  /** Moves on every write this process applies to the copy. */
  writes: () => number
  load: () => Promise<Loaded>
  apply: (loaded: Loaded) => Result
}): () => Promise<Result> {
  let waiting: Promise<Result> | undefined
  let last: Promise<unknown> = Promise.resolve()
  const run = async () => {
    waiting = undefined
    while (true) {
      const before = options.writes()
      const loaded = await options.load()
      if (before === options.writes()) return options.apply(loaded)
    }
  }
  return () => {
    if (waiting) return waiting
    const next = last.then(run, run)
    waiting = next
    last = next.catch(() => undefined)
    return next
  }
}
