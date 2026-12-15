export * as Queue from "./queue"

/** Runs work one at a time per key, in the order it was added. Work for different keys does not wait on each other. */
export type Queue = <T>(key: string, work: () => T | Promise<T>) => Promise<T>

export function create(): Queue {
  const tails = new Map<string, Promise<void>>()
  return (key, work) => {
    const next = (tails.get(key) ?? Promise.resolve()).then(work)
    // A failure belongs to its caller; the work behind it still runs. The last one out removes the key.
    const tail: Promise<void> = next
      .then(
        () => undefined,
        () => undefined,
      )
      .then(() => {
        if (tails.get(key) === tail) tails.delete(key)
      })
    tails.set(key, tail)
    return next
  }
}
