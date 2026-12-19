export * as RateLimit from "./rate-limit"

/** The acceptance flows that share the rate-limit key layout. */
export const ACTIONS = ["login", "reset", "invite", "forgot"] as const
export type Action = (typeof ACTIONS)[number]
export type Dimension = "email" | "ip"

/** Keys are `<action>:<dimension>:<value>`: `login:email:<normalized>`, `login:ip:<addr>`, and the same for reset/invite/forgot. */
export function key(action: Action, dimension: Dimension, value: string) {
  return `${action}:${dimension}:${value}`
}

export interface Policy {
  maxFailures: number
  windowMs: number
  blockMs: number
}

export interface Status {
  blocked: boolean
  /** Whole seconds until the block ends; 0 when not blocked. */
  retryAfterSeconds: number
}

/** Persistent failure counters with a fixed window and a block once the threshold is reached. */
export interface Store {
  /** Whether the key is blocked at `now`, pruned of expired entries. */
  blocked(key: string, now?: number): Promise<Status>
  /** Records one failure under `policy` and reports whether the key is now blocked. */
  fail(key: string, policy: Policy, now?: number): Promise<Status>
  /** Clears a key after a successful attempt. */
  reset(key: string): Promise<void>
  /** Deletes entries whose failure window and block have both ended. */
  prune(now?: number): Promise<void>
  /** Number of tracked entries after pruning. */
  size(now?: number): Promise<number>
  close(): Promise<void>
}

interface Entry {
  failures: number
  resetAt: number
  blockedUntil: number
}

function status(blockedUntil: number, now: number): Status {
  if (blockedUntil <= now) return { blocked: false, retryAfterSeconds: 0 }
  return { blocked: true, retryAfterSeconds: Math.ceil((blockedUntil - now) / 1000) }
}

/**
 * In-memory adapter: tests and installs with nothing to keep. Expired entries are pruned on each operation and the
 * map is capped so unique keys cannot grow it without bound.
 */
export function memory(options: { maxEntries?: number } = {}): Store {
  const maxEntries = options.maxEntries ?? 10_000
  const attempts = new Map<string, Entry>()
  const expired = (entry: Entry, now: number) => entry.blockedUntil <= now && entry.resetAt <= now
  const prune = (now: number) => {
    for (const [key, entry] of attempts) if (expired(entry, now)) attempts.delete(key)
  }
  return {
    async blocked(key, now = Date.now()) {
      prune(now)
      const entry = attempts.get(key)
      if (!entry) return status(0, now)
      if (entry.blockedUntil > now) return status(entry.blockedUntil, now)
      if (expired(entry, now)) attempts.delete(key)
      return status(0, now)
    },
    async fail(key, policy, now = Date.now()) {
      prune(now)
      const current = attempts.get(key)
      const entry =
        !current || expired(current, now) ? { failures: 0, resetAt: now + policy.windowMs, blockedUntil: 0 } : current
      entry.failures += 1
      if (entry.failures >= policy.maxFailures) entry.blockedUntil = now + policy.blockMs
      // Re-insert so map order tracks recent failures and eviction drops the least recently touched key.
      attempts.delete(key)
      attempts.set(key, entry)
      while (attempts.size > maxEntries) {
        const oldest = attempts.keys().next().value
        if (oldest === undefined) break
        attempts.delete(oldest)
      }
      return status(entry.blockedUntil, now)
    },
    async reset(key) {
      attempts.delete(key)
    },
    async prune(now = Date.now()) {
      prune(now)
    },
    async size(now = Date.now()) {
      prune(now)
      return attempts.size
    },
    close: async () => {},
  }
}
