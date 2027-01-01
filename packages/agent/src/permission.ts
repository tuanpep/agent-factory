export * as Permission from "./permission"

import type { Event } from "@xone/contracts/event"
import { Id } from "@xone/contracts/id"
import type { Permission as PermissionContract } from "@xone/contracts/permission"
import type { Wait as WaitContract } from "@xone/contracts/wait"

import { PermissionPolicy } from "./permission/policy"
import type { Wait } from "./wait"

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
  pin?: PermissionContract.Request["pin"]
  connections?: PermissionContract.ConnectionRef[]
  attempt?: number
  /**
   * What the request, its event and `list` carry in place of `arguments` and `resources`, which may hold secrets and
   * are only decided on.
   */
  shown?: { arguments: string; resources: string[] }
  /** Today's rules, when they may differ from the run's: the stricter of the two decides. */
  current?: PermissionContract.Ruleset
  /** Ask even where the rules, a saved approval or an `always` grant would allow. A `deny` still denies. */
  confirm?: boolean
  /** An MCP app asked for the call; recorded on the request. */
  origin?: "app"
  /** Judges an edit before it is recorded: whether it changes the call, and what of it may be stored. */
  review?: (edited: string) => Promise<{ changed: boolean; recorded: string }>
  /** The edit that made this request, recorded again when the edited call is approved. */
  priorEdit?: { original: string; edited: string }
  /** Called when nobody answered in time, before the rejection is returned. */
  expired?: () => void
  /** Called when a person allows the call. */
  approved?: (repliedBy: string | undefined) => void
  /** Stores the ask as a durable wait. Absent: it lives only in this process. */
  wait?: Wait.Binding
}

export interface QuestionInput {
  runID: string
  callID: string
  question: string
  choices?: string[]
  /** Stores the question as a durable wait. */
  wait?: Wait.Binding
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
  /** Stores asks and accepts one reply to each. Without it (tests of the gate alone) they are held in memory. */
  waits?: Wait.Waits
  /** Hides a run's known secrets in an answer before it is stored. */
  screen?: (runID: string, value: string) => string
  now?: () => number
  /** Approvals that outlive a run. Without it, `remember` is ignored. */
  saved?: {
    list(): Promise<PermissionContract.SavedRule[]>
    add(rule: PermissionContract.SavedRule): Promise<void>
  }
}

const LOST_EDIT =
  "The edited arguments held hidden values and could not be kept across a restart. Ask again if it is still needed."

/** JSON Schemas of the reply `data` each kind of ask accepts. */
export const APPROVAL_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    message: { type: "string", maxLength: 2000 },
    remember: { type: "boolean" },
    edit: {
      type: "object",
      additionalProperties: false,
      required: ["arguments"],
      properties: { arguments: { type: "string", maxLength: 100_000 } },
    },
  },
}
export const QUESTION_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["answer"],
  properties: { answer: { type: "string", minLength: 1, maxLength: 4000 } },
}

type Replied = {
  reply: PermissionContract.Reply
  timedOut: boolean
  message?: string
  remember: boolean
  edit?: PermissionContract.Edit
  repliedBy?: string
  via?: WaitContract.Via
  /** Set when the run ended or was cancelled, so nobody gave this reply. */
  cancelled?: boolean
}

type StoredReply = { message?: string; remember?: boolean; edit?: { arguments: string } | { hidden: true } }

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
        repliedBy?: string,
        cancelled?: boolean,
      ) => void
    }
  >()
  const pendingQuestions = new Map<
    string,
    {
      request: PermissionContract.Question
      settle: (answer: string | null, timedOut: boolean, cancelled?: boolean) => void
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

  /** What the rules, saved approvals and this run's `always` grants say about a call right now. */
  async function decide(
    input: AskInput,
    ruleset: PermissionContract.Ruleset,
    agentID: string | null,
    locked: boolean,
    userID: string | undefined,
  ): Promise<PermissionContract.Action> {
    const saved = locked ? [] : ((await options.saved?.list()) ?? [])
    const under = (rules: PermissionContract.Ruleset) =>
      locked
        ? PermissionPolicy.evaluateAll(rules, input.tool, input.resources, input.effect)
        : PermissionPolicy.evaluateSaved(rules, saved, agentID, input.tool, input.resources, userID, input.effect)
    const action = input.current ? PermissionPolicy.stricter(under(ruleset), under(input.current)) : under(ruleset)
    return action === "ask" && !locked && granted(input) ? "allow" : action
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
    const action = await decide(input, ruleset, agentID, locked, userID)
    if (action === "deny") return { allowed: false, reason: "denied" }
    // A call asked about before a restart keeps that answer, even where the rules would now allow it unasked.
    const answeredBefore = input.wait?.prior?.some(
      (wait) => wait.kind === "approval" && wait.attempt === (input.attempt ?? 1),
    )
    if (action === "allow" && !input.confirm && !answeredBefore) return { allowed: true }
    // Cancelled while the rules were read: `release` has run already and would not find this request.
    if (signal?.aborted) return { allowed: false, reason: "rejected" }

    const { shown, current: _current, confirm: _confirm, review, priorEdit, approved, expired, wait, ...asked } = input
    const fresh: PermissionContract.Request = { id: Id.create("permission"), ...asked, ...shown }
    const limit = timeoutMs ?? options.timeoutMs
    const durable = wait && options.waits
    const stored = durable
      ? await options.waits!.open(
          {
            id: fresh.id,
            runID: input.runID,
            callID: input.callID,
            attempt: input.attempt ?? 1,
            kind: "approval",
            tool: input.tool,
            ...(userID ? { actor: userID } : {}),
            request: { ...fresh },
            schema: APPROVAL_SCHEMA,
            actions: ["once", "always", "reject"],
            timeoutMs: limit,
          },
          wait,
        )
      : undefined
    const request = stored ? (stored.request as PermissionContract.Request) : fresh
    const remaining = stored ? Date.parse(stored.expiresAt) - (options.now ?? Date.now)() : limit
    // Register before publishing: a listener may reply synchronously, inside publish.
    const local = new Promise<Replied>((resolve) => {
      const timer = setTimeout(() => settle("reject", true), Math.max(0, remaining))
      const settle = (
        reply: PermissionContract.Reply,
        timedOut: boolean,
        message?: string,
        remember?: boolean,
        edit?: PermissionContract.Edit,
        repliedBy?: string,
        cancelled?: boolean,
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
          ...(repliedBy ? { repliedBy } : {}),
          ...(cancelled ? { cancelled } : {}),
        })
      }
      pending.set(request.id, { request, settle })
    })
    const answer: Promise<Replied> = stored
      ? options.waits!.settle(stored, local.then(proposalOf)).then((closed) => {
          // Decided elsewhere: the local timer and entry go.
          pending.get(request.id)?.settle("reject", false)
          return storedReply(closed)
        })
      : local
    // Waited on below; a lost run must not surface as an unhandled rejection first.
    answer.catch(() => undefined)
    try {
      await options.publish(input.runID, { type: "permission.asked", request })
    } catch (cause) {
      // Nobody was asked, so nobody will answer: drop the request and its timer.
      pending.get(request.id)?.settle("reject", false, undefined, false, undefined, undefined, true)
      throw cause
    }
    // An unattended run cannot wait for a person: reject immediately with feedback for the model.
    const autoRejected = onAsk === "reject" && pending.has(request.id)
    if (autoRejected) pending.get(request.id)?.settle("reject", false, UNATTENDED_REJECTION)
    const { edit, cancelled: _cancelled, ...answered } = await answer
    const judged = edit
      ? ((await review?.(edit.arguments)) ?? {
          changed: !sameJson(input.arguments, edit.arguments),
          recorded: edit.arguments,
        })
      : undefined
    // An edit that changes the call replaces it, so this reply covers neither the old call nor the new one.
    const changed = judged?.changed === true
    // A locked tool asks every time: its `always` neither saves a rule nor covers the rest of the run.
    const { remember: wanted, ...result } = answered
    const remember = wanted && !locked && !changed
    const recorded = changed
      ? { original: request.arguments, edited: judged.recorded }
      : result.reply === "reject"
        ? undefined
        : priorEdit
    await options.publish(input.runID, {
      type: "permission.replied",
      requestID: request.id,
      callID: input.callID,
      ...result,
      ...(autoRejected ? { unattended: true } : {}),
      ...(remember ? { remembered: true } : {}),
      ...(changed && review ? { invalidated: true } : {}),
      ...(recorded ? { edit: recorded } : {}),
    })
    if (remember) await save(input, agentID, userID)
    if (result.reply === "always" && !locked && !changed) {
      const tools = always.get(input.runID) ?? new Map<string, Set<string>>()
      const approvedResources = tools.get(input.tool) ?? new Set<string>()
      input.resources.forEach((resource) => approvedResources.add(resource))
      always.set(input.runID, tools.set(input.tool, approvedResources))
    }
    if (result.timedOut) expired?.()
    if (result.reply === "reject")
      return { allowed: false, reason: "rejected", ...(result.message ? { message: result.message } : {}) }
    if (changed) return { allowed: true, arguments: edit!.arguments }
    approved?.(result.repliedBy)
    return { allowed: true }
  }

  async function askQuestion(
    input: QuestionInput,
    signal?: AbortSignal,
    timeoutMs?: number,
    onAsk?: OnAsk,
    userID?: string,
  ): Promise<QuestionResult> {
    if (signal?.aborted) return { answer: null, timedOut: false }
    const fresh: PermissionContract.Question = {
      id: Id.create("input"),
      runID: input.runID,
      callID: input.callID,
      question: input.question,
      ...(input.choices?.length ? { choices: input.choices } : {}),
    }
    const limit = timeoutMs ?? options.timeoutMs
    const stored =
      input.wait && options.waits
        ? await options.waits.open(
            {
              id: fresh.id,
              runID: input.runID,
              callID: input.callID,
              attempt: 1,
              kind: "question",
              tool: "ask_user",
              ...(userID ? { actor: userID } : {}),
              request: { ...fresh },
              schema: QUESTION_SCHEMA,
              actions: ["answer"],
              timeoutMs: limit,
            },
            input.wait,
          )
        : undefined
    const request = stored ? (stored.request as PermissionContract.Question) : fresh
    const remaining = stored ? Date.parse(stored.expiresAt) - (options.now ?? Date.now)() : limit
    // Register before publishing: a listener may answer synchronously, inside publish.
    const local = new Promise<QuestionResult & { cancelled?: boolean }>((resolve) => {
      const timer = setTimeout(() => settle(null, true), Math.max(0, remaining))
      const settle = (value: string | null, timedOut: boolean, cancelled?: boolean) => {
        clearTimeout(timer)
        pendingQuestions.delete(request.id)
        resolve({ answer: value, timedOut, ...(cancelled ? { cancelled } : {}) })
      }
      pendingQuestions.set(request.id, { request, settle })
    })
    /** Who answered a stored question, for its record only. */
    let answeredBy: { repliedBy?: string; via?: WaitContract.Via } = {}
    const answer: Promise<QuestionResult> = stored
      ? options
          .waits!.settle(
            stored,
            local.then(({ answer, timedOut, cancelled }) => ({
              status: timedOut
                ? ("expired" as const)
                : cancelled
                  ? ("cancelled" as const)
                  : answer === null
                    ? ("denied" as const)
                    : ("resolved" as const),
              ...(answer === null
                ? {}
                : { action: "answer", data: { answer: options.screen?.(input.runID, answer) ?? answer } }),
              ...(answer === null ? {} : { raw: { answer } }),
            })),
          )
          .then(({ wait, raw }) => {
            pendingQuestions.get(request.id)?.settle(null, false)
            const data = (raw ?? wait.decision?.data) as { answer?: string } | undefined
            const { by, via } = wait.decision ?? {}
            answeredBy = { ...(by ? { repliedBy: by } : {}), ...(via ? { via } : {}) }
            return {
              answer: wait.status === "resolved" ? (data?.answer ?? null) : null,
              timedOut: wait.status === "expired",
            }
          })
      : local.then(({ cancelled: _, ...result }) => result)
    answer.catch(() => undefined)
    try {
      await options.publish(input.runID, { type: "input.requested", request })
    } catch (cause) {
      pendingQuestions.get(request.id)?.settle(null, false, true)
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
      ...answeredBy,
      ...(autoRejected ? { unattended: true } : {}),
    })
    return autoRejected ? { ...result, unattended: true } : result
  }

  /** The stored form of a reply given in this process. An edit is kept only as a flag: it may hold secrets. */
  function proposalOf({ reply, timedOut, cancelled, message, remember, edit, repliedBy }: Replied): Wait.Proposal {
    return {
      status: timedOut ? "expired" : cancelled ? "cancelled" : reply === "reject" ? "denied" : "resolved",
      action: reply,
      data: {
        ...(message ? { message } : {}),
        ...(remember ? { remember: true } : {}),
        ...(edit ? { edit: { hidden: true } } : {}),
      },
      ...(repliedBy ? { by: repliedBy } : {}),
      raw: { ...(edit ? { edit } : {}), ...(message ? { message } : {}) },
    }
  }

  /** The reply a stored decision stands for. `raw` carries what this process still holds unscreened. */
  function storedReply({ wait, raw }: Wait.Closed): Replied {
    const rejected = (message?: string, timedOut = false): Replied => ({
      reply: "reject",
      timedOut,
      remember: false,
      ...(message ? { message } : {}),
      ...(wait.decision?.by ? { repliedBy: wait.decision.by } : {}),
      ...(wait.decision?.via ? { via: wait.decision.via } : {}),
    })
    if (wait.status === "expired") return rejected(undefined, true)
    const data = (wait.decision?.data ?? {}) as StoredReply
    const given = (raw ?? {}) as { message?: string; edit?: PermissionContract.Edit }
    const reply = wait.decision?.action
    if (wait.status !== "resolved" || (reply !== "once" && reply !== "always"))
      return rejected(given.message ?? data.message)
    const edit = given.edit ?? (data.edit && "arguments" in data.edit ? { arguments: data.edit.arguments } : undefined)
    // An edit that could not be kept must not turn into an approval of the call it replaced.
    if (data.edit && !edit) return rejected(LOST_EDIT)
    return {
      reply,
      timedOut: false,
      remember: reply === "always" && data.remember === true && options.saved !== undefined,
      ...(edit ? { edit } : {}),
      ...(wait.decision?.by ? { repliedBy: wait.decision.by } : {}),
      ...(wait.decision?.via ? { via: wait.decision.via } : {}),
    }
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
    onQuestion: OnAsk | undefined = onAsk,
  ): Gate {
    return {
      ...base,
      ask: (input, signal) => ask(input, ruleset, agentID, noRemember, signal, timeoutMs, userID, onAsk),
      standing: (input) => decide(input, ruleset, agentID, noRemember.includes(input.tool), userID),
      askQuestion: (input, signal) => askQuestion(input, signal, timeoutMs, onQuestion, userID),
      reconfirm: (tool) =>
        scopedGate(
          base,
          PermissionPolicy.strictest(ruleset, { "*": "ask" }),
          agentID,
          [...new Set([...noRemember, tool])],
          timeoutMs,
          userID,
          onAsk,
          onQuestion,
        ),
    }
  }

  const gate: Gate = {
    ask: (input, signal) => ask(input, options.ruleset, null, [], signal),

    standing: (input) => decide(input, options.ruleset, null, false, undefined),

    askQuestion: (input, signal) => askQuestion(input, signal, options.timeoutMs),

    /** The same gate (shared pending requests and grants) deciding by `ruleset`, for the agent's saved approvals. */
    scoped: (ruleset, agentID, noRemember, timeoutMs, userID, onAsk, onQuestion) =>
      scopedGate(gate, ruleset, agentID ?? null, noRemember ?? [], timeoutMs, userID, onAsk, onQuestion),

    reconfirm: (tool) =>
      scopedGate(gate, PermissionPolicy.strictest(options.ruleset, { "*": "ask" }), null, [tool], undefined, undefined),

    /** Returns false when no request with that ID is waiting. */
    reply(
      requestID: string,
      reply: PermissionContract.Reply,
      message?: string,
      remember?: boolean,
      edit?: PermissionContract.Edit,
      repliedBy?: string,
    ) {
      const entry = pending.get(requestID)
      entry?.settle(reply, false, message, remember, edit, repliedBy)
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
        .forEach((entry) => entry.settle("reject", false, undefined, false, undefined, undefined, true))
      ;[...pendingQuestions.values()]
        .filter((entry) => entry.request.runID === runID)
        .forEach((entry) => entry.settle(null, false, true))
      always.delete(runID)
    },
  }
  return gate
}

/** True when two argument strings are the same JSON value, whatever their spacing and key order. */
function sameJson(a: string, b: string): boolean {
  const canonical = (raw: string) => {
    try {
      return JSON.stringify(JSON.parse(raw), (_, value) =>
        value && typeof value === "object" && !Array.isArray(value)
          ? Object.fromEntries(Object.entries(value).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)))
          : value,
      )
    } catch {
      return raw
    }
  }
  return canonical(a) === canonical(b)
}

export interface Gate {
  /**
   * What would be decided without asking anyone, for checking again that a call may still be sent. `allow` includes
   * this run's `always` grants.
   */
  standing(input: AskInput): Promise<PermissionContract.Action>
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
    /** The same for questions, when a caller may answer those but approve nothing. Defaults to `onAsk`. */
    onQuestion?: OnAsk,
  ): Gate
  /**
   * The same gate (shared pending requests and grants) for re-confirming a call that may already have run: asks
   * even where the policy would allow `tool`, while a `deny` in its ruleset still denies. Saved, remembered and
   * `always` approvals never cover it, and the gate's agent, timeout and user are kept.
   */
  reconfirm(tool: string): Gate
  /**
   * Returns false when no request with that ID is waiting. `remember` with `always` saves the grant for the run's
   * agent beyond this run. An `edit` that changes the arguments grants nothing: `ask` resolves with them, and the
   * caller checks and asks about the edited call. `repliedBy` is the user answering.
   */
  reply(
    requestID: string,
    reply: PermissionContract.Reply,
    message?: string,
    remember?: boolean,
    edit?: PermissionContract.Edit,
    repliedBy?: string,
  ): boolean
  /** Returns false when no question with that ID is waiting. */
  answerQuestion(requestID: string, answer: string): boolean
  list(runID?: string): PermissionContract.Request[]
  questions(runID?: string): PermissionContract.Question[]
  /** Ends a run: its pending requests count as rejected, its questions get no answer, and its `always` grants are dropped. */
  release(runID: string): void
}
