export * as Permission from "./permission"

import type { Event } from "@xone/contracts/event"
import { Id } from "@xone/contracts/id"
import type { Permission as PermissionContract } from "@xone/contracts/permission"

import { PermissionPolicy } from "./permission/policy"

export type Decision = { allowed: true } | { allowed: false; reason: "denied" | "rejected"; message?: string }

export interface AskInput {
  runID: string
  callID: string
  tool: string
  resources: string[]
  arguments: string
}

export interface Options {
  ruleset: PermissionContract.Ruleset
  /** After this long without a reply, an `ask` counts as rejected. */
  timeoutMs: number
  /** Awaited, so the record of a decision is stored before the decision takes effect. */
  publish: (runID: string, input: Event.Input) => unknown
  /** Approvals that outlive a run. Without it, `remember` is ignored. */
  saved?: {
    list(): Promise<PermissionContract.SavedRule[]>
    add(rule: PermissionContract.SavedRule): Promise<void>
  }
}

/**
 * The permission gate: decides tool calls against the ruleset and, for `ask`, waits for a person.
 * Replies come from any adapter (HTTP, a test, auto-approve). Pending requests are process-wide.
 */
export function create(options: Options): Gate {
  const pending = new Map<
    string,
    {
      request: PermissionContract.Request
      settle: (reply: PermissionContract.Reply, timedOut: boolean, message?: string, remember?: boolean) => void
    }
  >()
  // `always` replies, per run: run ID -> tool name -> the resources approved for the rest of that run. A tool whose
  // approved call touched nothing has an empty set.
  const always = new Map<string, Map<string, Set<string>>>()
  /** A call is covered when every resource it touches was approved; one with no resources, when the tool was. */
  const granted = (input: AskInput) => {
    const approved = always.get(input.runID)?.get(input.tool)
    return approved !== undefined && input.resources.every((resource) => approved.has(resource))
  }

  async function ask(
    input: AskInput,
    ruleset: PermissionContract.Ruleset,
    agentID: string | null,
    noRemember: string[] = [],
    signal?: AbortSignal,
    timeoutMs?: number,
    userID?: string,
  ): Promise<Decision> {
    // A locked tool still follows direct allow/deny/ask rules, but saved approvals never cover it.
    const locked = noRemember.includes(input.tool)
    const action = locked
      ? PermissionPolicy.evaluateAll(ruleset, input.tool, input.resources)
      : PermissionPolicy.evaluateSaved(
          ruleset,
          (await options.saved?.list()) ?? [],
          agentID,
          input.tool,
          input.resources,
          userID,
        )
    if (action === "deny") return { allowed: false, reason: "denied" }
    if (action === "allow" || (!locked && granted(input))) return { allowed: true }
    // Cancelled while the rules were read: `release` has run already and would not find this request.
    if (signal?.aborted) return { allowed: false, reason: "rejected" }

    const request = { id: Id.create("permission"), ...input }
    // Register before publishing: a listener may reply synchronously, inside publish.
    const answer = new Promise<{
      reply: PermissionContract.Reply
      timedOut: boolean
      message?: string
      remember: boolean
    }>((resolve) => {
      const timer = setTimeout(() => settle("reject", true), timeoutMs ?? options.timeoutMs)
      const settle = (reply: PermissionContract.Reply, timedOut: boolean, message?: string, remember?: boolean) => {
        clearTimeout(timer)
        pending.delete(request.id)
        // A message only means something with a rejection, and remembering only with `always`.
        resolve({
          reply,
          timedOut,
          remember: reply === "always" && remember === true && options.saved !== undefined,
          ...(reply === "reject" && message ? { message } : {}),
        })
      }
      pending.set(request.id, { request, settle })
    })
    try {
      await options.publish(input.runID, { type: "permission.asked", request })
    } catch (cause) {
      // Nobody was asked, so nobody will answer: drop the request and its timer.
      pending.get(request.id)?.settle("reject", false)
      throw cause
    }
    const answered = await answer
    // A locked tool asks every time: its `always` neither saves a rule nor covers the rest of the run.
    const { remember, ...result } = locked ? { ...answered, remember: false } : answered
    await options.publish(input.runID, {
      type: "permission.replied",
      requestID: request.id,
      callID: input.callID,
      ...result,
      ...(remember ? { remembered: true } : {}),
    })
    if (remember) await save(input, agentID, userID)
    if (result.reply === "always" && !locked) {
      const tools = always.get(input.runID) ?? new Map<string, Set<string>>()
      const approved = tools.get(input.tool) ?? new Set<string>()
      input.resources.forEach((resource) => approved.add(resource))
      always.set(input.runID, tools.set(input.tool, approved))
    }
    return result.reply === "reject"
      ? { allowed: false, reason: "rejected", ...(result.message ? { message: result.message } : {}) }
      : { allowed: true }
  }

  /** One rule per resource the call touched, or one for the whole tool when it touched none. It covers `userID` only. */
  async function save(input: AskInput, agentID: string | null, userID: string | undefined) {
    const existing = (await options.saved?.list()) ?? []
    const patterns = input.resources.length ? [...new Set(input.resources)] : ["*"]
    const missing = patterns.filter(
      (pattern) =>
        !existing.some(
          (rule) =>
            rule.agentID === agentID &&
            rule.userID === userID &&
            rule.tool === input.tool &&
            rule.pattern === pattern,
        ),
    )
    for (const pattern of missing) {
      await options.saved?.add({
        id: Id.create("rule"),
        agentID,
        ...(userID ? { userID } : {}),
        tool: input.tool,
        pattern,
        action: "allow",
        createdAt: new Date().toISOString(),
      })
    }
  }

  /** A gate sharing this one's pending requests and `always` grants but deciding by the given scope. */
  function scopedGate(
    base: Gate,
    ruleset: PermissionContract.Ruleset,
    agentID: string | null,
    noRemember: string[],
    timeoutMs?: number,
    userID?: string,
  ): Gate {
    return {
      ...base,
      ask: (input, signal) => ask(input, ruleset, agentID, noRemember, signal, timeoutMs, userID),
      reconfirm: (tool) =>
        scopedGate(
          base,
          PermissionPolicy.strictest(ruleset, { "*": "ask" }),
          agentID,
          [...new Set([...noRemember, tool])],
          timeoutMs,
          userID,
        ),
    }
  }

  const gate: Gate = {
    ask: (input, signal) => ask(input, options.ruleset, null, [], signal),

    /** The same gate (shared pending requests and grants) deciding by `ruleset`, for the agent's saved approvals. */
    scoped: (ruleset, agentID, noRemember, timeoutMs, userID) =>
      scopedGate(gate, ruleset, agentID ?? null, noRemember ?? [], timeoutMs, userID),

    reconfirm: (tool) =>
      scopedGate(gate, PermissionPolicy.strictest(options.ruleset, { "*": "ask" }), null, [tool], undefined, undefined),

    /** Returns false when no request with that ID is waiting. */
    reply(requestID: string, reply: PermissionContract.Reply, message?: string, remember?: boolean) {
      const entry = pending.get(requestID)
      entry?.settle(reply, false, message, remember)
      return entry !== undefined
    },

    list(runID?: string) {
      return [...pending.values()].map((entry) => entry.request).filter((request) => !runID || request.runID === runID)
    },

    /** Ends a run: its pending requests count as rejected, and its `always` grants are dropped. */
    release(runID: string) {
      ;[...pending.values()]
        .filter((entry) => entry.request.runID === runID)
        .forEach((entry) => entry.settle("reject", false))
      always.delete(runID)
    },
  }
  return gate
}

export interface Gate {
  /** `signal` is the run's: once aborted, nobody is asked any more. */
  ask(input: AskInput, signal?: AbortSignal): Promise<Decision>
  /**
   * A gate that shares this one's pending requests and `always` grants but decides by `ruleset`. An `always` reply
   * covers the rest of the run only for the resources the request named: a later call is covered when every resource
   * it touches was approved. An `always` reply for a tool in `noRemember` counts as `once`. With `userID`, saved
   * approvals of other users never cover a call, and a remembered `always` covers only that user's runs.
   */
  scoped(
    ruleset: PermissionContract.Ruleset,
    agentID?: string,
    noRemember?: string[],
    timeoutMs?: number,
    userID?: string,
  ): Gate
  /**
   * The same gate (shared pending requests and grants) for re-confirming a call that may already have run: asks
   * even where the policy would allow `tool`, while a `deny` in its ruleset still denies. Saved, remembered and
   * `always` approvals never cover it, and the gate's agent, timeout and user are kept.
   */
  reconfirm(tool: string): Gate
  /**
   * Returns false when no request with that ID is waiting. `remember` with `always` saves the grant for the run's
   * agent beyond this run.
   */
  reply(requestID: string, reply: PermissionContract.Reply, message?: string, remember?: boolean): boolean
  list(runID?: string): PermissionContract.Request[]
  /** Ends a run: its pending requests count as rejected, and its `always` grants are dropped. */
  release(runID: string): void
}
