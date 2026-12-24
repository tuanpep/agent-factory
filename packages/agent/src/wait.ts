export * as Wait from "./wait"

import type { Event } from "@xone/contracts/event"
import { Id } from "@xone/contracts/id"
import type { Wait as WaitContract } from "@xone/contracts/wait"

import type { Loop } from "./loop"
import type { Store } from "./store"

/**
 * This process no longer holds the run, so it may send nothing and add nothing to it. Thrown out of the loop; the
 * outcome the caller then tries to record is refused by the store.
 */
export class Superseded extends Error {
  override name = "SupersededError"
  constructor() {
    super("Not sent: another process took over this run.")
  }
}

/** How a call's asks are stored and, after a restart, continued. */
export interface Binding {
  step: number
  /** What the run continues from, stored with a new wait. */
  checkpoint: () => Loop.Checkpoint
  /** Stored waits of this call from before a restart, continued in place of new ones. */
  prior?: readonly WaitContract.Info[]
}

/** What a gate knows of a new wait. */
export type Opening = Pick<
  WaitContract.Info,
  "id" | "runID" | "callID" | "attempt" | "kind" | "tool" | "role" | "request" | "schema" | "actions"
> & { actor?: string; timeoutMs: number }

/** How a wait is proposed to end. `raw` holds the response as it came, which is never stored. */
export type Proposal = Store.WaitDecision & { raw?: unknown }

export interface Closed {
  wait: WaitContract.Info
  raw?: unknown
}

export interface Options {
  store: Store.Store
  owner: string
  now: () => number
  /** How often a waiting call reads its wait again, for decisions another process accepted. */
  pollMs?: number
}

export type Waits = ReturnType<typeof create>

/**
 * The durable side of the gates: a wait is stored before anyone is asked, and whatever ends it is the one decision
 * the store accepted.
 */
export function create(options: Options) {
  const sleepers = new Map<string, (raw: unknown) => void>()
  const timers = new Set<ReturnType<typeof setInterval>>()
  let detached = false

  return {
    /**
     * The stored wait for one ask: the prior one of the same attempt when it asked the same thing, else a new one.
     * The ID and expiry of a continued wait are the ones it was first stored with.
     */
    async open(opening: Opening, binding: Binding): Promise<WaitContract.Info> {
      const { timeoutMs, actor, ...fields } = opening
      const prior = binding.prior?.findLast((wait) => wait.kind === opening.kind && wait.attempt === opening.attempt)
      if (prior && sameRequest(prior.request, opening.request)) return prior
      // What it asked about has changed, so its answer would not be for this.
      if (prior) await options.store.decideWait(prior.id, { status: "cancelled" }, options.now(), options.owner)
      const now = options.now()
      const wait: WaitContract.Info = {
        ...fields,
        step: binding.step,
        ...(actor === undefined ? {} : { actor }),
        createdAt: new Date(now).toISOString(),
        expiresAt: new Date(now + timeoutMs).toISOString(),
        status: "pending",
      }
      if (!(await options.store.openWait(options.owner, wait, binding.checkpoint()))) throw new Superseded()
      return wait
    },

    /**
     * Resolves once the wait has its terminal decision, whether this process proposed it (`local`), another caller
     * stored it, or `wake` passed it on. Never resolves after `detach`, leaving the wait for the next process.
     */
    async settle(wait: WaitContract.Info, local: Promise<Proposal>): Promise<Closed> {
      const outside = Promise.withResolvers<{ raw?: unknown }>()
      sleepers.set(wait.id, (raw) => outside.resolve({ raw }))
      const timer = setInterval(() => {
        void (async () => {
          const found = await options.store.getWait(wait.id)
          if (found?.status !== "pending" || !(await options.store.holds(wait.runID, options.owner)))
            outside.resolve({})
        })().catch(() => undefined)
      }, options.pollMs ?? 1000)
      timers.add(timer)
      // It may have been decided before this process started to watch.
      if (wait.status !== "pending") outside.resolve({})
      const first = await Promise.race([
        local.then((proposal) => ({ proposal })),
        outside.promise.then((woken) => ({ woken })),
      ]).finally(() => {
        clearInterval(timer)
        timers.delete(timer)
        sleepers.delete(wait.id)
      })
      if (detached) return new Promise<never>(() => {})
      const proposal = "proposal" in first ? first.proposal : undefined
      const result = proposal
        ? await options.store.decideWait(wait.id, proposal, options.now(), options.owner)
        : undefined
      const closed = result?.wait ?? (await options.store.getWait(wait.id))
      if (!(await options.store.holds(wait.runID, options.owner))) throw new Superseded()
      if (!closed || closed.status === "pending") throw new Superseded()
      const raw = result?.won ? proposal!.raw : "woken" in first ? first.woken.raw : undefined
      return { wait: closed, ...(raw === undefined ? {} : { raw }) }
    },

    /** Tells a call waiting in this process that its wait was decided. */
    wake(waitID: string, raw?: unknown) {
      sleepers.get(waitID)?.(raw)
    },

    /** Stops watching every wait without deciding any: the process is closing. */
    detach() {
      detached = true
      timers.forEach((timer) => clearInterval(timer))
      timers.clear()
    },
  }
}

/** A review or an outside reply a call needs before it is sent. */
export interface HoldInput {
  runID: string
  callID: string
  tool: string
  actor?: string
  kind: "review" | "external"
  role?: "admin"
  /** What is asked, already screened. */
  prompt: string
  arguments: string
  actions: string[]
  /** JSON Schema of the reply's `data`. */
  schema: Record<string, unknown>
  timeoutMs: number
  /** An unattended run cannot wait for anyone. */
  unattended?: boolean
}

/** The gate for waits that only a stored reply answers. */
export function holds(waits: Waits, publish: (runID: string, input: Event.Input) => unknown, now: () => number) {
  const pending = new Map<string, { runID: string; end: (status: "cancelled") => void }>()
  return {
    async ask(input: HoldInput, binding: Binding, signal?: AbortSignal): Promise<WaitContract.Info> {
      const { timeoutMs, unattended, prompt, arguments: args, schema, actions, ...fields } = input
      const id = Id.create("wait")
      const wait = await waits.open(
        {
          ...fields,
          id,
          attempt: 1,
          request: { id, tool: input.tool, prompt, arguments: args },
          schema,
          actions,
          timeoutMs,
        },
        binding,
      )
      const local = Promise.withResolvers<Proposal>()
      const timer = setTimeout(
        () => local.resolve({ status: "expired" }),
        Math.max(0, Date.parse(wait.expiresAt) - now()),
      )
      const abort = () => local.resolve({ status: "cancelled" })
      if (signal?.aborted) abort()
      else signal?.addEventListener("abort", abort, { once: true })
      pending.set(wait.id, { runID: input.runID, end: abort })
      const closing = waits.settle(wait, local.promise)
      closing.catch(() => undefined)
      await publish(input.runID, {
        type: "wait.opened",
        requestID: wait.id,
        callID: input.callID,
        kind: input.kind,
        prompt: String(wait.request.prompt),
        actions: wait.actions,
        expiresAt: wait.expiresAt,
      })
      if (unattended) local.resolve({ status: "denied" })
      const closed = await closing.finally(() => {
        clearTimeout(timer)
        signal?.removeEventListener("abort", abort)
        pending.delete(wait.id)
      })
      await publish(input.runID, {
        type: "wait.closed",
        requestID: wait.id,
        callID: input.callID,
        status: closed.wait.status,
        ...(closed.wait.decision?.action ? { action: closed.wait.decision.action } : {}),
        ...(closed.wait.decision?.by ? { repliedBy: closed.wait.decision.by } : {}),
      })
      // What this process received unscreened reaches the tool; after a restart only the stored form does.
      return closed.raw === undefined
        ? closed.wait
        : { ...closed.wait, decision: { ...closed.wait.decision!, data: closed.raw } }
    },
    release(runID: string) {
      pending.forEach((entry) => entry.runID === runID && entry.end("cancelled"))
    },
  }
}

export type Holds = ReturnType<typeof holds>

/** Two safe payloads ask the same thing, whatever their request IDs. */
function sameRequest(a: Record<string, unknown>, b: Record<string, unknown>) {
  const canonical = ({ id: _, tainted: __, pin: ___, ...request }: Record<string, unknown>) =>
    JSON.stringify(request, (_key, value) =>
      value && typeof value === "object" && !Array.isArray(value)
        ? Object.fromEntries(Object.entries(value).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)))
        : value,
    )
  return canonical(a) === canonical(b)
}
