export * as Throttle from "./throttle"

interface Entry {
  failures: number
  resetAt: number
  blockedUntil: number
}

export interface Limiter {
  blocked(key: string, now?: number): boolean
  fail(key: string, now?: number): void
  reset(key: string): void
  /** Current number of tracked keys, after pruning. */
  size(now?: number): number
}

/**
 * In-memory sign-in throttling. Keys are per normalized email; a success clears the key. Expired entries are pruned
 * on each check and the map is capped so unique emails cannot grow it without bound.
 */
export function create(
  options: { maxAttempts?: number; windowMs?: number; blockMs?: number; maxEntries?: number } = {},
): Limiter {
  const maxAttempts = options.maxAttempts ?? 5
  const windowMs = options.windowMs ?? 10 * 60_000
  const blockMs = options.blockMs ?? 10 * 60_000
  const maxEntries = options.maxEntries ?? 10_000
  const attempts = new Map<string, Entry>()
  const expired = (entry: Entry, now: number) => entry.blockedUntil <= now && entry.resetAt <= now
  const prune = (now: number) => {
    for (const [key, entry] of attempts) if (expired(entry, now)) attempts.delete(key)
  }
  return {
    blocked(key, now = Date.now()) {
      prune(now)
      const entry = attempts.get(key)
      if (!entry) return false
      if (entry.blockedUntil > now) return true
      if (expired(entry, now)) attempts.delete(key)
      return false
    },
    fail(key, now = Date.now()) {
      prune(now)
      const current = attempts.get(key)
      const entry =
        !current || expired(current, now) ? { failures: 0, resetAt: now + windowMs, blockedUntil: 0 } : current
      entry.failures += 1
      if (entry.failures >= maxAttempts) entry.blockedUntil = now + blockMs
      // Re-insert so map order tracks recent failures and eviction drops the least recently touched key.
      attempts.delete(key)
      attempts.set(key, entry)
      while (attempts.size > maxEntries) {
        const oldest = attempts.keys().next().value
        if (oldest === undefined) break
        attempts.delete(oldest)
      }
    },
    reset(key) {
      attempts.delete(key)
    },
    size(now = Date.now()) {
      prune(now)
      return attempts.size
    },
  }
}
