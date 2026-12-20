export * as Permission from "./permission"

import type { Event } from "@xone/contracts/event"
import { Id } from "@xone/contracts/id"
import type { Permission as PermissionContract } from "@xone/contracts/permission"

import { PermissionPolicy } from "./permission/policy"

export type Decision =
  { allowed: true; arguments?: string } | { allowed: false; reason: "denied" | "rejected"; message?: string }

/** What an unattended run does when a tool asks for approval or a question. */
export type OnAsk = "reject" | "wait"

/** Feedback given to the model when an unattended run cannot wait for an approval. */
export const UNATTENDED_REJECTION =
  "This run is unattended and cannot ask a person for approval. Continue without this action or report that a person must approve it."

/** Feedback given to the model when an unattended run cannot wait for an answer. */
export const UNATTENDED_ANSWER = "No answer: this run is unattended and cannot ask a person."

export interface AskInput {
  runID: string
  callID: string
  tool: string
  resources: string[]
  arguments: string
  /** True once the run has taken in untrusted content, so the gate and its request carry the taint. */
  tainted?: boolean
  /** The tool's effect, used when no rule matches the tool or `*`. */
  effect?: "read" | "idempotent" | "unsafe"
}

export interface QuestionInput {
  runID: string
  callID: string
  question: string
  choices?: string[]
}

export interface QuestionResult {
  answer: string | null
  timedOut: boolean
  /** True when the run is unattended and could not wait for a person. */
  unattended?: boolean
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
      settle: (
        reply: PermissionContract.Reply,
        timedOut: boolean,
        message?: string,
        remember?: boolean,
        edit?: PermissionContract.Edit,
      ) => void
    }
  >()
  const pendingQuestions = new Map<
    string,
    {
      request: PermissionContract.Question
      settle: (answer: string | null, timedOut: boolean) => void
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
    onAsk?: OnAsk,
  ): Promise<Decision> {
    // A locked tool still follows direct allow/deny/ask rules, but saved approvals never cover it.
    const locked = noRemember.includes(input.tool)
    const action = locked
      ? PermissionPolicy.evaluateAll(ruleset, input.tool, input.resources, input.effect)
      : PermissionPolicy.evaluateSaved(
          ruleset,
          (await options.saved?.list()) ?? [],
          agentID,
          input.tool,
          input.resources,
          userID,
          input.effect,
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
      edit?: PermissionContract.Edit
    }>((resolve) => {
      const timer = setTimeout(() => settle("reject", true), timeoutMs ?? options.timeoutMs)
      const settle = (
        reply: PermissionContract.Reply,
        timedOut: boolean,
        message?: string,
        remember?: boolean,
        edit?: PermissionContract.Edit,
      ) => {
        clearTimeout(timer)
        pending.delete(request.id)
        // A message only means something with a rejection, remembering only with `always`, and editing only an allow.
        resolve({
          reply,
          timedOut,
          remember: reply === "always" && remember === true && options.saved !== undefined,
          ...(reply === "reject" && message ? { message } : {}),
          ...(reply !== "reject" && edit ? { edit } : {}),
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
    // An unattended run cannot wait for a person: reject immediately with feedback for the model.
    const autoRejected = onAsk === "reject" && pending.has(request.id)
    if (autoRejected) pending.get(request.id)?.settle("reject", false, UNATTENDED_REJECTION)
    const answered = await answer
    // A locked tool asks every time: its `always` neither saves a rule nor covers the rest of the run.
    const { remember, edit, ...result } = locked ? { ...answered, remember: false } : answered
    await options.publish(input.runID, {
      type: "permission.replied",
      requestID: request.id,
      callID: input.callID,
      ...result,
      ...(autoRejected ? { unattended: true } : {}),
      ...(remember ? { remembered: true } : {}),
      ...(edit ? { edit: { original: input.arguments, edited: edit.arguments } } : {}),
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
      : { allowed: true, ...(edit ? { arguments: edit.arguments } : {}) }
  }

  async function askQuestion(
    input: QuestionInput,
    signal?: AbortSignal,
    timeoutMs?: number,
    onAsk?: OnAsk,
  ): Promise<QuestionResult> {
    if (signal?.aborted) return { answer: null, timedOut: false }
    const request: PermissionContract.Question = {
      id: Id.create("input"),
      runID: input.runID,
      callID: input.callID,
      question: input.question,
      ...(input.choices?.length ? { choices: input.choices } : {}),
    }
    // Register before publishing: a listener may answer synchronously, inside publish.
    const answer = new Promise<QuestionResult>((resolve) => {
      const timer = setTimeout(() => settle(null, true), timeoutMs ?? options.timeoutMs)
      const settle = (value: string | null, timedOut: boolean) => {
        clearTimeout(timer)
        pendingQuestions.delete(request.id)
        resolve({ answer: value, timedOut })
      }
      pendingQuestions.set(request.id, { request, settle })
    })
    try {
      await options.publish(input.runID, { type: "input.requested", request })
    } catch (cause) {
      pendingQuestions.get(request.id)?.settle(null, false)
      throw cause
    }
    // An unattended run cannot wait for a person: end the question immediately.
    const autoRejected = onAsk === "reject" && pendingQuestions.has(request.id)
    if (autoRejected) pendingQuestions.get(request.id)?.settle(null, false)
    const result = await answer
    await options.publish(input.runID, {
      type: "input.replied",
      requestID: request.id,
      callID: input.callID,
      answer: result.answer,
      timedOut: result.timedOut,
      ...(autoRejected ? { unattended: true } : {}),
    })
    return autoRejected ? { ...result, unattended: true } : result
  }

  /** One rule per resource the call touched, or one for the whole tool when it touched none. It covers `userID` only. */
  async function save(input: AskInput, agentID: string | null, userID: string | undefined) {
    const existing = (await options.saved?.list()) ?? []
    const patterns = input.resources.length ? [...new Set(input.resources)] : ["*"]
    const missing = patterns.filter(
      (pattern) =>
        !existing.some(
          (rule) =>
            rule.agentID === agentID && rule.userID === userID && rule.tool === input.tool && rule.pattern === pattern,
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
    onAsk?: OnAsk,
  ): Gate {
    return {
      ...base,
      ask: (input, signal) => ask(input, ruleset, agentID, noRemember, signal, timeoutMs, userID, onAsk),
      askQuestion: (input, signal) => askQuestion(input, signal, timeoutMs, onAsk),
      reconfirm: (tool) =>
        scopedGate(
          base,
          PermissionPolicy.strictest(ruleset, { "*": "ask" }),
          agentID,
          [...new Set([...noRemember, tool])],
          timeoutMs,
          userID,
          onAsk,
        ),
    }
  }

  const gate: Gate = {
    ask: (input, signal) => ask(input, options.ruleset, null, [], signal),

    askQuestion: (input, signal) => askQuestion(input, signal, options.timeoutMs),

    /** The same gate (shared pending requests and grants) deciding by `ruleset`, for the agent's saved approvals. */
    scoped: (ruleset, agentID, noRemember, timeoutMs, userID, onAsk) =>
      scopedGate(gate, ruleset, agentID ?? null, noRemember ?? [], timeoutMs, userID, onAsk),

    reconfirm: (tool) =>
      scopedGate(gate, PermissionPolicy.strictest(options.ruleset, { "*": "ask" }), null, [tool], undefined, undefined),

    /** Returns false when no request with that ID is waiting. */
    reply(
      requestID: string,
      reply: PermissionContract.Reply,
      message?: string,
      remember?: boolean,
      edit?: PermissionContract.Edit,
    ) {
      const entry = pending.get(requestID)
      entry?.settle(reply, false, message, remember, edit)
      return entry !== undefined
    },

    /** Returns false when no question with that ID is waiting. */
    answerQuestion(requestID: string, answer: string) {
      const entry = pendingQuestions.get(requestID)
      entry?.settle(answer, false)
      return entry !== undefined
    },

    list(runID?: string) {
      return [...pending.values()].map((entry) => entry.request).filter((request) => !runID || request.runID === runID)
    },

    questions(runID?: string) {
      return [...pendingQuestions.values()]
        .map((entry) => entry.request)
        .filter((request) => !runID || request.runID === runID)
    },

    /** Ends a run: its pending requests count as rejected, its questions get no answer, and its grants are dropped. */
    release(runID: string) {
      ;[...pending.values()]
        .filter((entry) => entry.request.runID === runID)
        .forEach((entry) => entry.settle("reject", false))
      ;[...pendingQuestions.values()]
        .filter((entry) => entry.request.runID === runID)
        .forEach((entry) => entry.settle(null, false))
      always.delete(runID)
    },
  }
  return gate
}

export interface Gate {
  /** `signal` is the run's: once aborted, nobody is asked any more. */
  ask(input: AskInput, signal?: AbortSignal): Promise<Decision>
  /** Asks a person a question with the gate's timeout; resolves with no answer and `timedOut` when nobody replies. */
  askQuestion(input: QuestionInput, signal?: AbortSignal): Promise<QuestionResult>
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
    /** Set to `reject` for an unattended run: asks are answered immediately with feedback instead of waiting. */
    onAsk?: OnAsk,
  ): Gate
  /**
   * The same gate (shared pending requests and grants) for re-confirming a call that may already have run: asks
   * even where the policy would allow `tool`, while a `deny` in its ruleset still denies. Saved, remembered and
   * `always` approvals never cover it, and the gate's agent, timeout and user are kept.
   */
  reconfirm(tool: string): Gate
  /**
   * Returns false when no request with that ID is waiting. `remember` with `always` saves the grant for the run's
   * agent beyond this run. `edit` with `once` or `always` replaces the call's arguments before it runs.
   */
  reply(
    requestID: string,
    reply: PermissionContract.Reply,
    message?: string,
    remember?: boolean,
    edit?: PermissionContract.Edit,
  ): boolean
  /** Returns false when no question with that ID is waiting. */
  answerQuestion(requestID: string, answer: string): boolean
  list(runID?: string): PermissionContract.Request[]
  questions(runID?: string): PermissionContract.Question[]
  /** Ends a run: its pending requests count as rejected, its questions get no answer, and its `always` grants are dropped. */
  release(runID: string): void
}
