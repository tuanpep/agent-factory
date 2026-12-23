export * as Connection from "./connection"

import type { Connection as ConnectionContract } from "@xone/contracts/connection"
import type { Event } from "@xone/contracts/event"
import { Id } from "@xone/contracts/id"

import type { OnAsk } from "./permission"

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
}

export type Decision =
  | { connected: true; connectionID?: string }
  | { connected: false; outcome: Exclude<ConnectionContract.Outcome, "connected"> }

export interface Options {
  /** After this long without a connection, an `ask` counts as timed out. */
  timeoutMs: number
  /** Awaited, so the ask is stored before anyone sees it and before the wait begins. */
  publish: (runID: string, input: Event.Input) => unknown
}

interface Answered {
  outcome: ConnectionContract.Outcome
  connectionID?: string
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

    const request: ConnectionContract.Request = { id: Id.create("connection"), ...input }
    const answered = Promise.withResolvers<Answered>()
    const finished = Promise.withResolvers<Decision>()
    let settled = false
    let timer: ReturnType<typeof setTimeout>
    const settle = (outcome: ConnectionContract.Outcome, connectionID?: string) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener("abort", abort)
      pending.delete(request.id)
      if (byKey.get(key)?.request.id === request.id) byKey.delete(key)
      answered.resolve({ outcome, ...(connectionID ? { connectionID } : {}) })
    }
    const abort = () => settle("cancelled")
    timer = setTimeout(() => settle("timed_out"), timeoutMs)
    signal?.addEventListener("abort", abort, { once: true })
    const entry: Pending = { request, key, ...(userID ? { userID } : {}), done: finished.promise, settle }
    pending.set(request.id, entry)
    byKey.set(key, entry)

    void (async () => {
      try {
        await options.publish(input.runID, { type: "connection.required", request })
      } catch (cause) {
        // Nobody was asked, so nobody will answer: drop the request and its timer.
        settle("cancelled")
        finished.reject(cause)
        return
      }
      // Saved between the caller's look and the ask: that save found nothing to answer, so look once more.
      const found = pending.has(request.id) ? await current?.().catch(() => undefined) : undefined
      if (found) settle("connected", found)
      // An unattended run cannot wait for a person to connect an account.
      if (onAsk === "reject" && pending.has(request.id)) settle("rejected")
      const resolved = await answered.promise
      await options.publish(input.runID, {
        type: "connection.resolved",
        requestID: request.id,
        callID: input.callID,
        outcome: resolved.outcome,
        ...(resolved.connectionID ? { connectionID: resolved.connectionID } : {}),
      })
      finished.resolve(decisionOf(resolved))
    })().catch((cause: unknown) => finished.reject(cause))
    return finished.promise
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
      ;[...pending.values()]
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
