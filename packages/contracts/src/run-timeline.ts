export * as RunTimeline from "./run-timeline"

import type { Connection } from "./connection"
import type { Event } from "./event"
import type { Knowledge } from "./knowledge"
import type { Permission } from "./permission"
import type { Presentation } from "./presentation"
import type { Run } from "./run"
import type { TaskList } from "./task-list"
import type { ContextBudget } from "./context-budget"
import type { TokenUsage } from "./token-usage"
import type { Transform } from "./transform"
import type { Wait } from "./wait"

/**
 * How one run reads, from a stored snapshot plus its events in `seq` order. Both sites fold events through `apply`,
 * so a run watched live, after a reconnect and after a reload says the same things.
 */
export interface Info {
  runID: string
  task: string
  agent: string
  sessionID: string | null
  parentRunID: string | null
  /** The last event folded in: where to resume after a dropped connection. */
  lastSeq: number
  /** The event sequence that identifies the current server execution. */
  resumedAtSeq: number
  /** When the current activity began, by the server's clock. */
  since: string
  trace: Item[]
  /** Source passages the run's knowledge tools returned, shown with the answer. */
  citations?: Knowledge.Citation[]
  /** The validated structured result. */
  output?: unknown
  warnings?: string[]
  answer: string | null
  presentation?: Presentation.Info
  /** The model's text for the step in progress, from live deltas; replaced by `step.finished`. */
  typing: { step: number; text: string } | null
  /** The text of earlier parts of an answer that reached the output limit and is being continued. */
  partial?: string
  status: Run.Info["status"]
  /** The recorded reason the run ended. */
  stopReason?: Run.StopReason
  error: string | null
  steps: number
  toolCalls: number
  toolErrors: number
  usage: TokenUsage.Info | null
  /** The session's task list as this run last saved it. */
  tasks?: TaskList.Info
  /** What each step's request held and left out, when the model's context window is known. */
  context?: ContextBudget.Selection[]
}

export type Item =
  | {
      kind: "thought"
      step: number
      text: string
      usage: TokenUsage.Info | null
    }
  | {
      kind: "tool"
      step: number
      callID: string
      tool: string
      arguments: string
      /** What running it means for the world, when the server could tell. */
      effect?: Event.Of<"tool.called">["effect"]
      /** An MCP app asked for this call. */
      origin?: "app"
      /** The app the finished call may be shown with. */
      app?: Event.Of<"tool.finished">["app"]
      /** An ask can outlive its run without receiving a reply. */
      permission:
        | { state: "pending"; request: Permission.Request }
        | { state: "unanswered"; request: Permission.Request }
        | {
            state: Permission.Reply
            timedOut: boolean
            /** The run was unattended, so the ask was rejected without waiting for a person. */
            unattended?: true
            message?: string
            remembered?: true
            edit?: { original: string; edited: string }
          }
        | null
      /** A connect ask pauses the call like a permission ask and can outlive its run. */
      connection?:
        | { state: "pending"; request: Connection.Request }
        | { state: "unanswered"; request: Connection.Request }
        | {
            state: Connection.Outcome
            request: Connection.Request
            connectionID?: string
          }
        | null
      /** A review or outside reply the call waits for before it is sent. */
      wait?: {
        requestID: string
        kind: "review" | "external"
        prompt: string
        status: Wait.Status
        action?: string
      }
      /** A built-in `ask_user` question asked through this call. */
      input?:
        | { state: "pending"; request: Permission.Question }
        | {
            state: "answered"
            request: Permission.Question
            requestID: string
            answer: string | null
            timedOut: boolean
            /** The run was unattended, so the question ended without waiting for a person. */
            unattended?: true
          }
        | { state: "unanswered"; request: Permission.Question }
      output?: string
      isError?: boolean
      /** What the permission gate recorded on the result. */
      approval?: Event.Of<"tool.finished">["approval"]
      /** Why the call never ran, when it did not. */
      notRun?: Event.NotRun
      /** The stored record of a call that writes, with what was later learned about it. */
      write?: Event.Of<"tool.finished">["write"]
      durationMs?: number
      /** The run ended before a result arrived. */
      interrupted?: true
      /** The process died while this call was running or waiting, so its effect may already have happened. */
      uncertain?: true
      /** Set when this call delegated to a subagent (the `task` tool). */
      subagent?: {
        childRunID: string
        agent: string
        status?: Run.Status
        usage?: TokenUsage.Info
        /** The delegating run did not wait: the call's own output is only the child's run ID. */
        background?: true
        /** Once a background child's answer reached the delegating model: what it was given. */
        answer?: string
        failed?: boolean
      }
    }
  | { kind: "compacted"; removedMessages: number }
  /** The process running this died; the run continued after `step` in another one. */
  | { kind: "resumed"; step: number }
  | {
      kind: "retried"
      step: number
      attempt: number
      delayMs: number
      reason: string
      message: string
    }
  | {
      kind: "switched"
      step: number
      from: string
      to: string
      reason: string
    }
  /** A model call failed for good and no other provider took over; `kept` says why. */
  | { kind: "unswitched"; step: number; model: string; reason: string; kept: string }
  | {
      kind: "loop"
      step: number
      repeats: number
      action: "nudged" | "stopped"
    }
  | {
      kind: "guard"
      stage: "input" | "tool.input" | "tool.output" | "output" | "memory.write"
      guardrailID: string
      version: number
      action: "redact" | "block" | "trip"
      reason: string
      callID?: string
    }
  | ({ kind: "completion" } & Pick<
      Event.Of<"completion.evaluated">,
      "step" | "attempt" | "outcome" | "next" | "missing" | "score" | "threshold" | "reason" | "unavailable"
    >)
  | {
      kind: "transform"
      transformID: string
      stage: Transform.Stage
      outcome: Exclude<Transform.Outcome, "unchanged">
      reason?: Transform.Reason
      callID?: string
    }
  | {
      kind: "memory"
      action: "saved" | "updated" | "forgotten"
      id: string
      namespace: string
      text?: string
    }
  | {
      kind: "budget"
      step: number
      limit: "tokens" | "cost" | "quota"
      used: number
      max: number
    }

/** An empty view for a stored run; its events fill it in. */
export function fromInfo(info: Run.Info): Info {
  return update<Info>(
    {
      runID: info.id,
      task: info.task,
      agent: info.agent,
      sessionID: info.sessionID,
      parentRunID: info.parentRunID,
      lastSeq: 0,
      resumedAtSeq: 0,
      since: info.createdAt,
      trace: [],
      answer: null,
      typing: null,
      status: "running",
      error: null,
      steps: 0,
      toolCalls: 0,
      toolErrors: 0,
      usage: null,
    },
    info,
  )
}

/** Takes a finished run's snapshot; a running one says nothing its events do not. */
export function update<T extends Info>(run: T, info: Run.Info): T {
  if (info.status === "running" || run.status !== "running") return run
  return {
    ...run,
    status: info.status,
    ...(info.stopReason ? { stopReason: info.stopReason } : {}),
    answer: info.answer,
    presentation: info.status === "completed" ? info.presentation : undefined,
    steps: info.steps,
    toolCalls: info.toolCalls,
    toolErrors: info.toolErrors,
    usage: info.usage,
    ...(info.citations ? { citations: info.citations } : {}),
    ...(info.output === undefined ? {} : { output: info.output }),
    ...(info.warnings ? { warnings: info.warnings } : {}),
    typing: null,
  }
}

/** The view a reload builds: the snapshot, then whatever events are at hand. */
export function fold(info: Run.Info, events: readonly Event.Streamed[]): Info {
  return events.reduce<Info>(apply, fromInfo(info))
}

export type Call = Extract<Item, { kind: "tool" }>

/**
 * Why a call must not be read as having succeeded. `failed`, `noResult` and `interrupted` leave open whether it took
 * effect: events do not say whether a failure was a timeout. `readFailed` certainly had none: a read, or a write whose record
 * says so. `heldBack` was not sent because an identical write already was.
 */
export type Problem =
  "declined" | "blocked" | "notConnected" | "notRun" | "heldBack" | "readFailed" | "failed" | "noResult" | "interrupted"

/** Where a call's effect stands. Only `confirmed` happened; `denied`, `notRun` and `none` certainly did not. */
export type Effect = "proposed" | "confirmed" | "denied" | "notRun" | "none" | "unknown"

// Events stored before `notRun` record a call that never ran as a successful result; only its text says otherwise.
const NOT_RUN = [
  "Cancelled: the run was cancelled before this call ran.",
  "Not run: the previous run ended before this call was answered.",
]

/** Null when the events do not say the call went wrong. `ended` marks a run that will report nothing more. */
export function problem(call: Call, ended: boolean): Problem | null {
  const over = ended || call.interrupted === true
  // A refused call is recorded without `isError`, so a plain result proves success only if nobody refused it.
  const succeeded =
    call.output !== undefined &&
    !call.isError &&
    !call.notRun &&
    !NOT_RUN.includes(call.output) &&
    call.approval !== "denied" &&
    call.approval !== "rejected" &&
    call.permission?.state !== "reject"
  // A refusal to run it again says nothing about the attempt the dead process made.
  // Its record settles it when that shows nothing took effect: not sent, refused by the service, or found not applied.
  const none = call.write?.state === "failed" || call.write?.reconciliation?.outcome === "not_applied"
  if (call.uncertain && !succeeded && call.write?.state !== "not_sent" && !none)
    return call.output === undefined && !over ? null : "interrupted"
  if (call.approval === "denied") return "blocked"
  // Outranks a `reject`: cancelling a run answers its pending ask, and nobody declined anything.
  if (call.notRun === "cancelled" || call.notRun === "stopped") return "notRun"
  if (call.permission?.state === "reject" || call.approval === "rejected") return "declined"
  const connection = call.connection?.state
  if (connection === "rejected" || connection === "timed_out" || connection === "cancelled") return "notConnected"
  if (call.notRun === "blocked" || call.notRun === "denied") return "blocked"
  if (call.notRun === "rejected") return "declined"
  if (call.notRun === "unresolved") return "heldBack"
  if (call.notRun) return "notRun"
  if (call.output === undefined) return over ? "noResult" : null
  if (NOT_RUN.includes(call.output)) return "notRun"
  if (!call.isError) return null
  return call.effect === "read" || none ? "readFailed" : "failed"
}

export function effect(call: Call, ended: boolean): Effect {
  switch (problem(call, ended)) {
    case "declined":
    case "blocked":
    case "notConnected":
      return "denied"
    case "notRun":
    case "heldBack":
      return "notRun"
    case "readFailed":
      return "none"
    case "failed":
    case "noResult":
    case "interrupted":
      return "unknown"
    case null:
      return call.output === undefined ? "proposed" : "confirmed"
  }
}

/** Where one tool call stands. A rejection outranks the error result that follows it. */
export type ToolState = "running" | "waiting" | "done" | "failed" | "unknown" | "notRun" | "rejected"

export function toolState(call: Call, ended = false): ToolState {
  if (!ended && !call.interrupted && waitingOn(call)) return "waiting"
  const found = effect(call, ended)
  if (found === "proposed") return "running"
  if (found === "none") return "failed"
  return found === "confirmed" ? "done" : found === "denied" ? "rejected" : found
}

function waitingOn(call: Call) {
  if (call.permission?.state === "pending") return "approval" as const
  if (call.input?.state === "pending") return "question" as const
  if (call.connection?.state === "pending") return "connection" as const
  if (call.wait?.status === "pending") return call.wait.kind
}

const DETAIL_LENGTH = 200

/** The calls that did not succeed, so an answer that claims otherwise is not read alone. */
export function problems(run: Info) {
  const ended = run.status !== "running"
  return run.trace.flatMap((item) => {
    if (item.kind !== "tool") return []
    const found = problem(item, ended)
    if (!found) return []
    // A failure's own words matter: they may be all that says what happened.
    const detail = found === "failed" || found === "readFailed" ? item.output?.slice(0, DETAIL_LENGTH) : undefined
    return [{ id: `${item.step}:${item.callID}`, tool: item.tool, problem: found, ...(detail ? { detail } : {}) }]
  })
}

/**
 * Names the run's own writes whose outcome the service never gave, and changes when there is another. Empty without
 * any. What was learned since is in the write records, not in the events.
 */
export function unknownWrites(run: Info): string {
  return run.trace
    .flatMap((item) =>
      item.kind === "tool" && item.write?.state === "unknown" && item.notRun !== "unresolved"
        ? [item.write.effectID]
        : [],
    )
    .join(",")
}

/**
 * The answer text to show beside a structured result. Text that is itself JSON only restates the validated
 * object, or contradicts it, so the object is shown instead.
 */
export function visibleAnswer(answer: string | null, output: unknown) {
  if (answer === null || output === undefined) return answer
  const text = answer.trim().replace(/^```\w*\s*|\s*```$/g, "")
  return text === "" || /^[[{]/.test(text) ? null : answer
}

/** The one answer to show: the recorded one, or until it arrives the text of the step in progress. */
export function answerText(run: Info): string | null {
  return run.answer === null ? (run.typing?.text ?? null) : visibleAnswer(run.answer, run.output)
}

/** What a running run waits for first, if anything. A finished run waits for nothing. */
export function waiting(run: Info) {
  if (run.status !== "running") return undefined
  for (const item of run.trace) {
    const kind = item.kind === "tool" ? waitingOn(item) : undefined
    if (kind) return kind
  }
}

/** How many tool calls in this run wait for a person to approve them or answer a question. */
export function pendingApprovals(run: Info): number {
  if (run.status !== "running") return 0
  return run.trace.filter(
    (item) => item.kind === "tool" && (item.permission?.state === "pending" || item.input?.state === "pending"),
  ).length
}

/** How many tool calls in this run wait for a person to connect an account. */
export function pendingConnections(run: Info): number {
  if (run.status !== "running") return 0
  return run.trace.filter((item) => item.kind === "tool" && item.connection?.state === "pending").length
}

/** A call that delegated to a child run. */
export type Delegation = Call & { subagent: NonNullable<Call["subagent"]> }

/** The calls whose child agent has not reported an end. A run that has ended waits for none. */
export function runningChildren(run: Info): Delegation[] {
  if (run.status !== "running") return []
  return run.trace.filter(
    (item): item is Delegation =>
      item.kind === "tool" &&
      item.subagent !== undefined &&
      !item.subagent.status &&
      // A background call has its output, the run ID, while its child runs.
      (item.output === undefined || item.subagent.background === true),
  )
}

/** What the agent said it would do in the step in progress. It stays in the reply until the next step speaks. */
export function currentPlan(run: Info) {
  if (run.status !== "running" || run.typing) return undefined
  return run.trace.findLast(
    (item): item is Extract<Item, { kind: "thought" }> => item.kind === "thought" && item.step === run.steps,
  )
}

export interface QuestionExchange {
  item: Call
  request: Permission.Question
  state: "answered" | "unanswered"
  answer: string | null
  timedOut: boolean
  /** The model's text from the step that asked the question, shown above the question in the transcript. */
  text?: string
}

/** Answered and unanswered ask_user questions, with the text written beside each question. */
export function questions(run: Info): QuestionExchange[] {
  return run.trace.flatMap((item) => {
    if (item.kind !== "tool" || !item.input || item.input.state === "pending") return []
    const text = run.trace.find(
      (entry): entry is Extract<Item, { kind: "thought" }> => entry.kind === "thought" && entry.step === item.step,
    )?.text
    const answered = item.input.state === "answered" ? item.input : undefined
    return [
      {
        item,
        request: item.input.request,
        state: item.input.state,
        answer: answered?.answer ?? null,
        timedOut: answered?.timedOut ?? false,
        ...(text ? { text } : {}),
      },
    ]
  })
}

/**
 * The run's steps as a timeline. Text the reply already shows is left out: the current plan, the text beside a
 * question, and text beside the last call that is also the answer.
 */
export function steps(run: Info): Item[] {
  const plan = currentPlan(run)
  const asked = new Set(questions(run).map((exchange) => exchange.item.step))
  return run.trace.filter(
    (item) =>
      item.kind !== "thought" ||
      (item !== plan && !asked.has(item.step) && !(item.step === run.steps && item.text === run.answer)),
  )
}

function patchTool(trace: Item[], matches: (item: Call) => boolean, patch: (item: Call) => Partial<Call>): Item[] {
  return trace.map((item) => (item.kind === "tool" && matches(item) ? { ...item, ...patch(item) } : item))
}

function sameCall({ step, callID }: Pick<Call, "step" | "callID">) {
  return (item: Call) => item.step === step && item.callID === callID
}

/** Whether an event is stored (has a `seq`) rather than live-only. */
export function isStored(event: Event.Streamed): event is Event.Info {
  return "seq" in event
}

/** Calls still at work: they have no result and nobody is being asked about them. */
export function runningCalls(trace: readonly Item[]) {
  return trace.filter((item): item is Call => item.kind === "tool" && toolState(item) === "running")
}

/** Folds one server event into the run's view. Pure, so it is easy to test. */
export function apply<T extends Info>(run: T, event: Event.Streamed): T {
  // Live-only events have no seq: they never move `lastSeq` and a reconnect does not replay them.
  if (!isStored(event)) return applyLive(run, event)
  // A replay after a reconnect may repeat events already folded in.
  if (event.seq <= run.lastSeq) return run
  const next = { ...run, lastSeq: event.seq, since: event.time }
  switch (event.type) {
    case "run.started":
      return next
    case "run.resumed": {
      // Approvals asked by the dead process can no longer be answered: show them like an ask that timed out.
      const interrupted = new Set(event.interruptedCalls)
      const untouched = new Set(event.untouched)
      return {
        ...next,
        resumedAtSeq: event.seq,
        trace: [
          ...next.trace.map((item) => {
            if (item.kind !== "tool" || item.step !== event.fromStep || !interrupted.has(item.callID)) return item
            const permission =
              item.permission?.state === "pending" ? { state: "reject" as const, timedOut: true } : item.permission
            const connection =
              item.connection?.state === "pending"
                ? {
                    state: "unanswered" as const,
                    request: item.connection.request,
                  }
                : item.connection
            const input =
              item.input?.state === "pending"
                ? { state: "unanswered" as const, request: item.input.request }
                : item.input
            const wait = item.wait?.status === "pending" ? { ...item.wait, status: "cancelled" as const } : item.wait
            return {
              ...item,
              ...(untouched.has(item.callID) ? {} : { uncertain: true as const }),
              permission,
              ...(connection === undefined ? {} : { connection }),
              ...(input === undefined ? {} : { input }),
              ...(wait === undefined ? {} : { wait }),
            }
          }),
          { kind: "resumed", step: event.fromStep },
        ],
      }
    }
    case "step.finished": {
      const text = (run.partial ?? "") + (event.text ?? "")
      return {
        ...next,
        partial: event.continues ? text : undefined,
        // The step's recorded text replaces its live deltas, which a reconnect may have left incomplete. An answer
        // stays on screen until run.finished carries it.
        typing:
          run.status === "running" && event.finishReason !== "tool_calls" && text ? { step: event.step, text } : null,
        steps: event.step,
        // Text beside tool calls is the model's plan. Text without them is the answer, which run.finished carries.
        trace:
          event.text && event.finishReason === "tool_calls"
            ? [
                ...next.trace,
                {
                  kind: "thought",
                  step: event.step,
                  text: event.text,
                  usage: event.usage,
                },
              ]
            : next.trace,
      }
    }
    case "tool.called":
      return {
        ...next,
        typing: null,
        trace: [
          ...next.trace,
          {
            kind: "tool",
            step: event.step,
            callID: event.callID,
            tool: event.tool,
            arguments: event.arguments,
            ...(event.effect ? { effect: event.effect } : {}),
            ...(event.origin ? { origin: event.origin } : {}),
            permission: null,
          },
        ],
      }
    case "permission.asked": {
      // The engine publishes an ask just after recording its call. Older events have no step.
      const call = next.trace.findLast((item) => item.kind === "tool" && item.callID === event.request.callID)
      if (!call) return next
      return {
        ...next,
        trace: patchTool(
          next.trace,
          (item) => item === call,
          () => ({
            permission: { state: "pending", request: event.request },
          }),
        ),
      }
    }
    case "permission.replied":
      return {
        ...next,
        trace: patchTool(
          next.trace,
          (item) => item.permission?.state === "pending" && item.permission.request.id === event.requestID,
          () => ({
            // An edit that changed the call approved nothing: the edited call is asked about next.
            permission: event.invalidated
              ? null
              : {
                  state: event.reply,
                  timedOut: event.timedOut,
                  ...(event.unattended ? { unattended: true } : {}),
                  ...(event.message ? { message: event.message } : {}),
                  ...(event.remembered ? { remembered: true } : {}),
                  ...(event.edit ? { edit: event.edit } : {}),
                },
          }),
        ),
      }
    case "input.requested": {
      return {
        ...next,
        trace: patchTool(
          next.trace,
          (item) => item.callID === event.request.callID,
          () => ({
            input: { state: "pending", request: event.request },
          }),
        ),
      }
    }
    case "input.replied":
      return {
        ...next,
        trace: patchTool(
          next.trace,
          (item) => item.input?.state === "pending" && item.input.request.id === event.requestID,
          (item) => {
            if (item.input?.state !== "pending") return {}
            return {
              input: {
                state: "answered",
                request: item.input.request,
                requestID: event.requestID,
                answer: event.answer,
                timedOut: event.timedOut,
                ...(event.unattended ? { unattended: true } : {}),
              },
            }
          },
        ),
      }
    case "connection.required": {
      // The engine publishes a connect ask just after recording its call.
      const call = next.trace.findLast((item) => item.kind === "tool" && item.callID === event.request.callID)
      if (!call) return next
      return {
        ...next,
        trace: patchTool(
          next.trace,
          (item) => item === call,
          () => ({
            connection: { state: "pending", request: event.request },
          }),
        ),
      }
    }
    case "wait.opened":
      return {
        ...next,
        trace: patchTool(
          next.trace,
          (item) => item === next.trace.findLast((entry) => entry.kind === "tool" && entry.callID === event.callID),
          () => ({
            wait: { requestID: event.requestID, kind: event.kind, prompt: event.prompt, status: "pending" },
          }),
        ),
      }
    case "wait.closed":
      return {
        ...next,
        trace: patchTool(
          next.trace,
          (item) => item.wait?.status === "pending" && item.wait.requestID === event.requestID,
          (item) => ({
            wait: {
              ...item.wait!,
              status: event.status,
              ...(event.action ? { action: event.action } : {}),
            },
          }),
        ),
      }
    case "connection.resolved":
      return {
        ...next,
        trace: next.trace.map((item) =>
          item.kind === "tool" && item.connection?.state === "pending" && item.connection.request.id === event.requestID
            ? {
                ...item,
                connection: {
                  state: event.outcome,
                  request: item.connection.request,
                  ...(event.connectionID ? { connectionID: event.connectionID } : {}),
                },
              }
            : item,
        ),
      }
    case "tool.finished": {
      const trace = patchTool(next.trace, sameCall(event), (item) => ({
        ...(event.notRun ? { notRun: event.notRun } : {}),
        // Cancelling answered the ask with a `reject` nobody gave, so it is not shown as a decision.
        ...(event.notRun === "cancelled" && item.permission?.state === "reject" ? { permission: null } : {}),
        output: event.output,
        isError: event.isError,
        durationMs: event.durationMs,
        ...(event.approval ? { approval: event.approval } : {}),
        ...(event.write ? { write: event.write } : {}),
        ...(event.app ? { app: event.app } : {}),
      }))
      return {
        ...next,
        // Calls that ran beside this one are still the same activity.
        since: runningCalls(trace).length > 0 ? run.since : event.time,
        trace,
      }
    }
    case "memory.saved":
      return {
        ...next,
        trace: [
          ...next.trace,
          {
            kind: "memory",
            action: "saved",
            id: event.id,
            namespace: event.namespace,
            text: event.text,
          },
        ],
      }
    case "memory.updated":
      return {
        ...next,
        trace: [
          ...next.trace,
          {
            kind: "memory",
            action: "updated",
            id: event.id,
            namespace: event.namespace,
            text: event.text,
          },
        ],
      }
    case "memory.forgotten":
      return {
        ...next,
        trace: [
          ...next.trace,
          {
            kind: "memory",
            action: "forgotten",
            id: event.id,
            namespace: event.namespace,
          },
        ],
      }
    case "context.compacted":
      return {
        ...next,
        trace: [...next.trace, { kind: "compacted", removedMessages: event.removedMessages }],
      }
    case "tasks.updated": {
      const { revision, objective, items, by, tainted } = event
      return { ...next, tasks: { revision, objective, items, by, tainted } }
    }
    case "context.selected":
      return {
        ...next,
        context: [
          ...(next.context ?? []),
          {
            step: event.step,
            windowTokens: event.windowTokens,
            entries: event.entries,
            ...(event.overflow ? { overflow: event.overflow } : {}),
          },
        ],
      }
    case "model.retried":
      return {
        ...next,
        // The retry streams the step again from its start.
        typing: null,
        trace: [
          ...next.trace,
          {
            kind: "retried",
            step: event.step,
            attempt: event.attempt,
            delayMs: event.delayMs,
            reason: event.reason,
            message: event.message,
          },
        ],
      }
    case "model.switched":
      return {
        ...next,
        typing: null,
        trace: [
          ...next.trace,
          {
            kind: "switched",
            step: event.step,
            from: event.from,
            to: event.to,
            reason: event.reason,
          },
        ],
      }
    case "model.failed":
      return {
        ...next,
        typing: null,
        trace: [
          ...next.trace,
          { kind: "unswitched", step: event.step, model: event.model, reason: event.reason, kept: event.kept },
        ],
      }
    case "loop.detected":
      return {
        ...next,
        trace: [
          ...next.trace,
          {
            kind: "loop",
            step: event.step,
            repeats: event.repeats,
            action: event.action,
          },
        ],
      }
    case "transform.evaluated":
      // A transform that changed nothing is on record, not in the story of the run.
      if (event.outcome === "unchanged") return next
      return {
        ...next,
        trace: [
          ...next.trace,
          {
            kind: "transform",
            transformID: event.transformID,
            stage: event.stage,
            outcome: event.outcome,
            ...(event.reason ? { reason: event.reason } : {}),
            ...(event.callID ? { callID: event.callID } : {}),
          },
        ],
      }
    case "completion.evaluated": {
      const { runID: _, seq: __, time: ___, type: ____, rubricVersion: _v, model: _m, usage: _u, ...checked } = event
      // A restart may report the same check again.
      return {
        ...next,
        trace: [
          ...next.trace.filter(
            (item) => item.kind !== "completion" || item.step !== event.step || item.attempt !== event.attempt,
          ),
          { kind: "completion", ...checked },
        ],
      }
    }
    case "guardrail.tripped":
      return {
        ...next,
        trace: [
          ...next.trace,
          {
            kind: "guard",
            stage: event.stage,
            guardrailID: event.guardrailID,
            version: event.version,
            action: event.action,
            reason: event.reason,
            ...(event.callID ? { callID: event.callID } : {}),
          },
        ],
      }
    case "subagent.started":
      return {
        ...next,
        trace: patchTool(next.trace, sameCall(event), () => ({
          subagent: {
            childRunID: event.childRunID,
            agent: event.agent,
            ...(event.background ? { background: true as const } : {}),
          },
        })),
      }
    case "subagent.finished":
      return {
        ...next,
        trace: patchTool(next.trace, sameCall(event), (item) => ({
          subagent: {
            ...item.subagent,
            agent: item.subagent?.agent ?? "",
            childRunID: event.childRunID,
            status: event.status,
            usage: event.usage,
          },
        })),
      }
    case "subagent.delivered":
      return {
        ...next,
        trace: patchTool(next.trace, sameCall(event), (item) => ({
          subagent: item.subagent && { ...item.subagent, answer: event.output, failed: event.isError },
        })),
      }
    case "budget.exceeded":
      return {
        ...next,
        trace: [
          ...next.trace,
          {
            kind: "budget",
            step: event.step,
            limit: event.limit,
            used: event.used,
            max: event.max,
          },
        ],
      }
    case "run.failed":
      return { ...next, error: event.message }
    case "run.finished":
      return {
        ...next,
        trace: next.trace.map((item) => {
          if (item.kind !== "tool") return item
          const { permission, connection, input, wait } = item
          if (
            item.output !== undefined &&
            permission?.state !== "pending" &&
            connection?.state !== "pending" &&
            input?.state !== "pending" &&
            wait?.status !== "pending"
          )
            return item
          return {
            ...item,
            ...(item.output === undefined ? { interrupted: true } : {}),
            permission:
              permission?.state === "pending" ? { state: "unanswered", request: permission.request } : permission,
            ...(connection?.state === "pending"
              ? {
                  connection: {
                    state: "unanswered",
                    request: connection.request,
                  },
                }
              : {}),
            input: input?.state === "pending" ? { state: "unanswered", request: input.request } : input,
            ...(wait?.status === "pending" ? { wait: { ...wait, status: "cancelled" as const } } : {}),
          }
        }),
        typing: null,
        partial: undefined,
        status: event.status,
        ...(event.stopReason ? { stopReason: event.stopReason } : {}),
        // The failure message is already in `error`; do not show it again as the answer.
        answer: event.status === "failed" && next.error !== null ? null : event.answer,
        ...(event.output === undefined ? {} : { output: event.output }),
        ...(event.warnings ? { warnings: event.warnings } : {}),
        presentation: event.status === "completed" ? event.presentation : undefined,
        ...(event.citations ? { citations: event.citations } : next.citations ? { citations: next.citations } : {}),
        steps: event.steps,
        toolCalls: event.toolCalls,
        toolErrors: event.toolErrors,
        usage: event.usage,
      }
  }
}

function applyLive<T extends Info>(run: T, event: Event.Ephemeral): T {
  // A late delta must not bring text back after the final content replaced it.
  // Nor for a step whose recorded text already replaced its deltas.
  if (run.status !== "running" || event.step <= run.steps) return run
  return {
    ...run,
    typing: {
      step: event.step,
      text: (run.typing?.step === event.step ? run.typing.text : (run.partial ?? "")) + event.delta,
    },
  }
}
