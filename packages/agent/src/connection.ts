export * as Connection from "./connection"

import type { Connection as ConnectionContract } from "@xone/contracts/connection"
import type { Event } from "@xone/contracts/event"
import { Id } from "@xone/contracts/id"
import type { Wait as WaitContract } from "@xone/contracts/wait"

import type { OnAsk } from "./permission"
import type { Wait } from "./wait"

/** What a tool needs connected before it may continue: one toolbox auth scheme. */
export interface Need {
  toolboxID: string
  /** Toolbox name for the "Connect <toolbox>" card. */
  toolbox: string
  authSchemeID: string
}

export interface AskInput extends Need {
  runID: string
  callID: string
  tool: string
  arguments: string
  /** Stores the ask as a durable wait. */
  wait?: Wait.Binding
}

export type Decision =
  | { connected: true; connectionID?: string }
  | { connected: false; outcome: Exclude<ConnectionContract.Outcome, "connected"> }

export interface Options {
  /** After this long without a connection, an `ask` counts as timed out. */
  timeoutMs: number
  /** Awaited, so the ask is stored before anyone sees it and before the wait begins. */
  publish: (runID: string, input: Event.Input) => unknown
  /** Stores asks and accepts one outcome for each. */
  waits?: Wait.Waits
  now?: () => number
}

interface Answered {
  outcome: ConnectionContract.Outcome
  connectionID?: string
  repliedBy?: string
  via?: WaitContract.Via
}

interface Pending {
  request: ConnectionContract.Request
  key: string
  userID?: string
  done: Promise<Decision>
  settle: (outcome: ConnectionContract.Outcome, connectionID?: string) => void
}

/**
 * The connection gate: pauses one tool call until its user connects a missing per-user auth scheme, with the same
 * timeout, cancel and resume rules as a permission ask. Replies come from any adapter (HTTP, a test, the OAuth
 * callback). Pending asks are process-wide, like permission asks.
 */
export function create(options: Options): Gate {
  const pending = new Map<string, Pending>()
  const byKey = new Map<string, Pending>()

  const decisionOf = (answered: Answered): Decision =>
    answered.outcome === "connected"
      ? { connected: true, ...(answered.connectionID ? { connectionID: answered.connectionID } : {}) }
      : { connected: false, outcome: answered.outcome }

  async function ask(
    input: AskInput,
    timeoutMs: number,
    userID: string | undefined,
    signal?: AbortSignal,
    current?: Current,
    onAsk?: OnAsk,
  ): Promise<Decision> {
    const key = `${input.runID}\u0000${input.toolboxID}\u0000${input.authSchemeID}`
    // One pending ask per run and scheme: a second call waits on the same answer instead of asking twice.
    const existing = byKey.get(key)
    if (existing) return existing.done
    if (signal?.aborted) return { connected: false, outcome: "cancelled" }

    const { wait, ...asked } = input
    const fresh: ConnectionContract.Request = { id: Id.create("connection"), ...asked }
    // Claimed before the first await, so a second call for the same scheme waits on this ask.
    const finished = Promise.withResolvers<Decision>()
    const answered = Promise.withResolvers<Answered>()
    let settled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let id = fresh.id
    const settle = (outcome: ConnectionContract.Outcome, connectionID?: string) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener("abort", abort)
      pending.delete(id)
      if (byKey.get(key)?.request.id === id) byKey.delete(key)
      answered.resolve({ outcome, ...(connectionID ? { connectionID } : {}) })
    }
    const abort = () => settle("cancelled")
    signal?.addEventListener("abort", abort, { once: true })
    const entry: Pending = { request: fresh, key, ...(userID ? { userID } : {}), done: finished.promise, settle }
    byKey.set(key, entry)

    void (async () => {
      let stored: Awaited<ReturnType<Wait.Waits["open"]>> | undefined
      try {
        stored =
          wait && options.waits
            ? await options.waits.open(
                {
                  id: fresh.id,
                  runID: input.runID,
                  callID: input.callID,
                  attempt: 1,
                  kind: "connection",
                  tool: input.tool,
                  ...(userID ? { actor: userID } : {}),
                  request: { ...fresh },
                  schema: { type: "object", additionalProperties: false, properties: {} },
                  // Only saving a connection answers it `connected`; a person can only refuse.
                  actions: ["rejected"],
                  timeoutMs,
                },
                wait,
              )
            : undefined
        const request = stored ? (stored.request as ConnectionContract.Request) : fresh
        id = request.id
        if (!settled) {
          timer = setTimeout(
            () => settle("timed_out"),
            Math.max(0, stored ? Date.parse(stored.expiresAt) - (options.now ?? Date.now)() : timeoutMs),
          )
          entry.request = request
          pending.set(id, entry)
        }
        const closing = stored
          ? options.waits!.settle(stored, answered.promise.then(proposalOf)).then((closed) => {
              settle("cancelled")
              return storedOutcome(closed.wait)
            })
          : answered.promise
        closing.catch(() => undefined)
        await options.publish(input.runID, { type: "connection.required", request })
        // Saved between the caller's look and the ask: that save found nothing to answer, so look once more.
        const found = pending.has(id) ? await current?.().catch(() => undefined) : undefined
        if (found) settle("connected", found)
        // An unattended run cannot wait for a person to connect an account.
        if (onAsk === "reject" && pending.has(id)) settle("rejected")
        const resolved = await closing
        await options.publish(input.runID, {
          type: "connection.resolved",
          requestID: id,
          callID: input.callID,
          outcome: resolved.outcome,
          ...(resolved.connectionID ? { connectionID: resolved.connectionID } : {}),
          ...(resolved.repliedBy ? { repliedBy: resolved.repliedBy } : {}),
          ...(resolved.via ? { via: resolved.via } : {}),
        })
        finished.resolve(decisionOf(resolved))
      } catch (cause) {
        // Nobody was asked, so nobody will answer: drop the request and its timer.
        settle("cancelled")
        finished.reject(cause)
      }
    })()
    return finished.promise
  }

  function proposalOf({ outcome, connectionID }: Answered): Wait.Proposal {
    return {
      status:
        outcome === "connected"
          ? "resolved"
          : outcome === "rejected"
            ? "denied"
            : outcome === "timed_out"
              ? "expired"
              : "cancelled",
      action: outcome,
      ...(connectionID ? { data: { connectionID } } : {}),
    }
  }

  function storedOutcome(wait: Wait.Closed["wait"]): Answered {
    const connectionID = (wait.decision?.data as { connectionID?: string } | undefined)?.connectionID
    if (wait.status === "resolved") return { outcome: "connected", ...(connectionID ? { connectionID } : {}) }
    const { by, via } = wait.decision ?? {}
    return {
      outcome: wait.status === "expired" ? "timed_out" : wait.status === "denied" ? "rejected" : "cancelled",
      ...(by ? { repliedBy: by } : {}),
      ...(via ? { via } : {}),
    }
  }

  const gate: Gate = {
    ask: (input, signal, current) => ask(input, options.timeoutMs, undefined, signal, current),

    /** The same gate (shared pending asks) with this run's timeout, user and unattended ask policy. */
    scoped: (timeoutMs = options.timeoutMs, userID, onAsk) => ({
      ...gate,
      ask: (input, signal, current) => ask(input, timeoutMs, userID, signal, current, onAsk),
    }),

    /** Returns false when no request with that ID is waiting. */
    reply(requestID: string, outcome: ConnectionContract.Outcome, connectionID?: string) {
      const entry = pending.get(requestID)
      entry?.settle(outcome, connectionID)
      return entry !== undefined
    },

    /**
     * Resolves every pending ask for one toolbox scheme, only for `userID` when given. Returns how many it
     * resolved. A connection for one user never answers another user's ask.
     */
    connected(filter: { toolboxID: string; authSchemeID: string; userID?: string }, connectionID?: string) {
      let count = 0
      for (const entry of [...pending.values()]) {
        if (entry.request.toolboxID !== filter.toolboxID) continue
        if (entry.request.authSchemeID !== filter.authSchemeID) continue
        if (filter.userID !== undefined && entry.userID !== filter.userID) continue
        entry.settle("connected", connectionID)
        count++
      }
      return count
    },

    list(runID?: string) {
      return [...pending.values()].map((entry) => entry.request).filter((request) => !runID || request.runID === runID)
    },

    /** Ends a run: its pending connect asks count as cancelled. */
    release(runID: string) {
      ;[...new Set([...pending.values(), ...byKey.values()])]
        .filter((entry) => entry.request.runID === runID)
        .forEach((entry) => entry.settle("cancelled"))
    },
  }
  return gate
}

/** The connection that already satisfies the ask, when there is one. */
export type Current = () => Promise<string | undefined>

export interface Gate {
  /**
   * `signal` is the run's (or call's): once aborted, the wait settles as cancelled. `current` is read once the ask is
   * pending, so a connection saved just before it is not waited for.
   */
  ask(input: AskInput, signal?: AbortSignal, current?: Current): Promise<Decision>
  /**
   * A gate that shares this one's pending asks but uses `timeoutMs`, `userID` and an unattended ask policy. Pending
   * entries remember the user, so `connected` never satisfies another user's ask.
   */
  scoped(timeoutMs?: number, userID?: string, onAsk?: OnAsk): Gate
  /** Returns false when no request with that ID is waiting. */
  reply(requestID: string, outcome: ConnectionContract.Outcome, connectionID?: string): boolean
  /** Resolves every pending ask for one toolbox scheme, optionally scoped to its user. */
  connected(filter: { toolboxID: string; authSchemeID: string; userID?: string }, connectionID?: string): number
  list(runID?: string): ConnectionContract.Request[]
  /** Ends a run: its pending connect asks count as cancelled. */
  release(runID: string): void
}
