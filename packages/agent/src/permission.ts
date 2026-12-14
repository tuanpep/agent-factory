export * as Permission from "./permission"

import type { Event } from "@xone/contracts/event"
import { Identifier } from "@xone/contracts/identifier"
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
  publish: (runID: string, input: Event.Input) => void
  /** Approvals that outlive a run. Without it, `remember` is ignored. */
  saved?: {
    list(): PermissionContract.SavedRule[]
    add(rule: PermissionContract.SavedRule): void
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
  // `always` replies, per run: run ID -> tool names allowed for the rest of that run.
  const always = new Map<string, Set<string>>()

  async function ask(
    input: AskInput,
    ruleset: PermissionContract.Ruleset,
    agentID: string | null,
    noRemember: string[] = [],
  ): Promise<Decision> {
    const action = PermissionPolicy.evaluateSaved(
      ruleset,
      options.saved?.list() ?? [],
      agentID,
      input.tool,
      input.resources,
    )
    if (action === "deny") return { allowed: false, reason: "denied" }
    if (action === "allow" || always.get(input.runID)?.has(input.tool)) return { allowed: true }

    const request = { id: Identifier.ascending("per"), ...input }
    // Register before publishing: a listener may reply synchronously, inside publish.
    const answer = new Promise<{
      reply: PermissionContract.Reply
      timedOut: boolean
      message?: string
      remember: boolean
    }>((resolve) => {
      const timer = setTimeout(() => settle("reject", true), options.timeoutMs)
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
    options.publish(input.runID, { type: "permission.asked", request })
    const answered = await answer
    // A locked tool asks every time: its `always` neither saves a rule nor covers the rest of the run.
    const locked = noRemember.includes(input.tool)
    const { remember, ...result } = locked ? { ...answered, remember: false } : answered
    options.publish(input.runID, {
      type: "permission.replied",
      requestID: request.id,
      callID: input.callID,
      ...result,
      ...(remember ? { remembered: true } : {}),
    })
    if (remember) save(input, agentID)
    if (result.reply === "always" && !locked)
      always.set(input.runID, (always.get(input.runID) ?? new Set()).add(input.tool))
    return result.reply === "reject"
      ? { allowed: false, reason: "rejected", ...(result.message ? { message: result.message } : {}) }
      : { allowed: true }
  }

  /** One rule per resource the call touched, or one for the whole tool when it touched none. */
  function save(input: AskInput, agentID: string | null) {
    const existing = options.saved?.list() ?? []
    const patterns = input.resources.length ? [...new Set(input.resources)] : ["*"]
    patterns
      .filter(
        (pattern) =>
          !existing.some((rule) => rule.agentID === agentID && rule.tool === input.tool && rule.pattern === pattern),
      )
      .forEach((pattern) =>
        options.saved?.add({
          id: Identifier.ascending("rul"),
          agentID,
          tool: input.tool,
          pattern,
          action: "allow",
          createdAt: new Date().toISOString(),
        }),
      )
  }

  const gate: Gate = {
    ask: (input) => ask(input, options.ruleset, null),

    /** The same gate (shared pending requests and grants) deciding by `ruleset`, for the agent's saved approvals. */
    scoped: (ruleset, agentID, noRemember) => ({
      ...gate,
      ask: (input) => ask(input, ruleset, agentID ?? null, noRemember),
    }),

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
  ask(input: AskInput): Promise<Decision>
  /**
   * A gate that shares this one's pending requests and `always` grants but decides by `ruleset`. An `always` reply
   * for a tool in `noRemember` counts as `once`.
   */
  scoped(ruleset: PermissionContract.Ruleset, agentID?: string, noRemember?: string[]): Gate
  /**
   * Returns false when no request with that ID is waiting. `remember` with `always` saves the grant for the run's
   * agent beyond this run.
   */
  reply(requestID: string, reply: PermissionContract.Reply, message?: string, remember?: boolean): boolean
  list(runID?: string): PermissionContract.Request[]
  /** Ends a run: its pending requests count as rejected, and its `always` grants are dropped. */
  release(runID: string): void
}
