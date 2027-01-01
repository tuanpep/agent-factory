export * as Delegation from "./delegation"

import type { TokenUsage } from "@xone/contracts/token-usage"

import type { Agent } from "./agent"
import { Transform } from "./transform"

/**
 * Whether `child` can end a conversation in `parent`'s place: whatever `parent` promises its caller, `child` must
 * promise too. A result schema and the transforms of the result have to be the same, and each required output file has to
 * be required of the child.
 */
export function compatible(parent: Agent.Info, child: Agent.Info): boolean {
  const schema = parent.output?.schema
  if (schema !== undefined && canonical(schema) !== canonical(child.output?.schema)) return false
  // The child's result is published as the parent's, so what the parent's transforms would drop must be dropped there.
  if (canonical(Transform.at(parent.transforms, "output")) !== canonical(Transform.at(child.transforms, "output")))
    return false
  return (parent.output?.files ?? [])
    .filter((file) => file.required)
    .every((file) =>
      (child.output?.files ?? []).some(
        (other) =>
          other.required && other.name === file.name && (!file.mediaType || other.mediaType === file.mediaType),
      ),
    )
}

/** The same JSON whatever order object keys were written in. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_, entry: unknown) =>
    entry && typeof entry === "object" && !Array.isArray(entry)
      ? Object.fromEntries(Object.entries(entry).toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : entry,
  )
}

/** Whether `own` limits everything `parent` limits, so a child can take less than all that is left. */
export function bounded(parent: Agent.Budget | undefined, own: Agent.Budget | undefined): boolean {
  return DIMENSIONS.every(([limit]) => parent?.[limit] === undefined || own?.[limit] !== undefined)
}

const DIMENSIONS = [
  ["maxTokens", "total"],
  ["maxCost", "cost"],
] as const

export interface Claim {
  /** The delegating run. */
  parent: string
  /** Unique among the delegating run's live children. */
  key: string
  /** The delegating run's limits. */
  limit: Agent.Budget | undefined
  /** The child's own limits. */
  own: Agent.Budget | undefined
  /** What the delegating run and its finished children have used. Read again each time the claim is tried. */
  spent: () => TokenUsage.Info
}

/**
 * Bounds how many children of one run go at once, and shares that run's budget between them. A child reserves what it
 * may use until its actual usage is charged: its own limit where it has one and it fits, otherwise all that is left,
 * so its siblings wait. Reservations of live siblings never add up to more than the run has left.
 */
export function pool(maxParallel: number) {
  const held = new Map<string, Map<string, Agent.Budget>>()
  const waiting = new Map<string, Set<() => void>>()

  function wake(parent: string) {
    const woken = waiting.get(parent)
    waiting.delete(parent)
    woken?.forEach((resume) => resume())
  }

  function free(claim: Claim) {
    const reserved = [...(held.get(claim.parent)?.values() ?? [])]
    const spent = claim.spent()
    return DIMENSIONS.flatMap(([limit, used]) => {
      const max = claim.limit?.[limit]
      if (max === undefined) return []
      const left = max - spent[used] - reserved.reduce((sum, entry) => sum + (entry[limit] ?? 0), 0)
      return [{ limit, left, own: claim.own?.[limit] }]
    })
  }

  /**
   * Takes the claim now, with whatever is left, even nothing. Returns the child's limits, or undefined when the
   * delegating run has none to share and the child's own stand.
   */
  function take(claim: Claim): Agent.Budget | undefined {
    const granted = Object.fromEntries(
      free(claim).map(({ limit, left, own }) => [limit, Math.max(0, Math.min(own ?? left, left))]),
    )
    held.set(claim.parent, (held.get(claim.parent) ?? new Map()).set(claim.key, granted))
    return claim.limit ? { ...claim.own, ...granted } : undefined
  }

  /** What these live children were granted: theirs to spend, so not the delegating run's. */
  function reserved(parent: string, keys: Iterable<string>) {
    const grants = [...keys].map((key) => held.get(parent)?.get(key))
    return {
      total: grants.reduce((sum, grant) => sum + (grant?.maxTokens ?? 0), 0),
      cost: grants.reduce((sum, grant) => sum + (grant?.maxCost ?? 0), 0),
    }
  }

  return {
    take,
    reserved,
    /** Waits for a place and for budget. `exhausted` when nothing is left and no sibling will give any back. */
    async claim(claim: Claim, signal?: AbortSignal): Promise<{ budget?: Agent.Budget } | "exhausted" | "cancelled"> {
      while (!signal?.aborted) {
        const siblings = held.get(claim.parent)?.size ?? 0
        const left = free(claim)
        const short = left.some((entry) => entry.own === undefined || entry.own > entry.left)
        if (siblings < maxParallel && !(siblings && short)) {
          if (left.some((entry) => entry.left <= 0)) return "exhausted"
          const budget = take(claim)
          return budget ? { budget } : {}
        }
        const { promise, resolve } = Promise.withResolvers<void>()
        waiting.set(claim.parent, (waiting.get(claim.parent) ?? new Set()).add(resolve))
        signal?.addEventListener("abort", () => resolve(), { once: true })
        await promise
      }
      return "cancelled"
    },
    release(parent: string, key: string) {
      held.get(parent)?.delete(key)
      wake(parent)
    },
    clear(parent: string) {
      held.delete(parent)
      wake(parent)
    },
  }
}
