export * as Event from "./event"

import { z } from "zod"

import { Id } from "./id"

import { Completion } from "./completion"
import { Connection } from "./connection"
import { ContextBudget } from "./context-budget"
import { Knowledge } from "./knowledge"
import { Memory } from "./memory"
import { Permission } from "./permission"
import { Presentation } from "./presentation"
import { Run } from "./run"
import { Spend } from "./spend"
import { TaskList } from "./task-list"
import { TokenUsage } from "./token-usage"
import { Transform } from "./transform"
import { Toolbox } from "./toolbox"
import { Wait } from "./wait"

/** `seq` orders a run's events from 1; a client resumes a stream from the last `seq` it saw. */
const base = { runID: z.string(), seq: z.number().int().positive(), time: z.string() }

/**
 * Why a tool call never ran: the run was `cancelled` or otherwise `stopped` first, policy `denied` it, the ask was
 * `rejected` (by a person, a timeout or because nobody could be asked), its arguments were `invalid`, a guardrail
 * `blocked` it, or an identical write is `unresolved`.
 */
export const NotRun = z.enum(["cancelled", "stopped", "denied", "rejected", "invalid", "blocked", "unresolved"])
export type NotRun = z.infer<typeof NotRun>

/**
 * Everything a run reports, in order, and the stored record of it. Names are `<domain>.<fact>`.
 * Events record facts only; views are built by folding them.
 */
export const Info = z.discriminatedUnion("type", [
  z.object({
    ...base,
    type: z.literal("run.started"),
    task: z.string(),
    agent: z.string(),
    model: z.string(),
    /** The caller's span, when the request that started the run named one. */
    traceLink: Run.TraceLink.optional(),
  }),
  z.object({
    ...base,
    type: z.literal("run.resumed"),
    /** The last step the checkpoint holds; the run continues after it. */
    fromStep: z.number().int().nonnegative(),
    /** Calls that were still running or waiting for approval when the process died. Each gets a `tool.finished`. */
    interruptedCalls: z.array(z.string()),
    /** True when the run was waiting for a reply as its process ended, so this resume does not count against it. */
    waiting: z.boolean().optional(),
    /** Interrupted calls that were still asking someone, so nothing of them was sent. */
    untouched: z.array(z.string()).optional(),
  }),
  z.object({
    ...base,
    type: z.literal("step.finished"),
    step: z.number().int(),
    /** The model's own text: its plan before tool calls, or the final answer. */
    text: z.string().nullable(),
    /** Provider stop reasons are normalized when parsed; older events may hold a provider's raw word. */
    finishReason: z
      .string()
      .nullable()
      .transform((reason) => Run.normalizeFinishReason(reason))
      .pipe(Run.FinishReason.nullable()),
    /** The reply reached the output limit and the next step carries its text on: both are parts of one answer. */
    continues: z.literal(true).optional(),
    usage: TokenUsage.Info.nullable(),
    /** The model that answered this step: a fallback when the selected one could not. Older events lack it. */
    model: z.string().optional(),
    /** The provider of that model, when known. */
    provider: z.string().optional(),
  }),
  z.object({
    ...base,
    type: z.literal("tool.called"),
    step: z.number().int(),
    callID: z.string(),
    tool: z.string(),
    arguments: z.string(),
    /** The resolved operation, when the arguments could be resolved: safe references, never the original values. */
    effect: z.enum(["read", "idempotent", "unsafe"]).optional(),
    resources: z.array(z.string()).optional(),
    pin: Toolbox.ToolPin.optional(),
    connections: z.array(Permission.ConnectionRef).optional(),
    /** Set when an MCP app asked for the call, not the model. */
    origin: z.literal("app").optional(),
  }),
  z.object({ ...base, type: z.literal("permission.asked"), request: Permission.Request }),
  z.object({ ...base, type: z.literal("connection.required"), request: Connection.Request }),
  z.object({
    ...base,
    type: z.literal("connection.resolved"),
    requestID: z.string(),
    callID: z.string(),
    outcome: Connection.Outcome,
    /** The connection that satisfied the ask, when the outcome is `connected`. */
    connectionID: z.string().optional(),
    /** The user who declined, when a person did and is known. */
    repliedBy: z.string().optional(),
    via: Wait.Via.optional(),
  }),
  z.object({
    ...base,
    type: z.literal("permission.replied"),
    requestID: z.string(),
    callID: z.string(),
    reply: Permission.Reply,
    /** True when nobody answered in time and the request was rejected for them. */
    timedOut: z.boolean(),
    /** True when the run is unattended and asked policy rejected immediately instead of waiting for a person. */
    unattended: z.boolean().optional(),
    /** The person's feedback on a `reject`, passed to the model. */
    message: z.string().optional(),
    /** True when an `always` was saved as a rule that outlives the run. */
    remembered: z.boolean().optional(),
    /** The user who answered, when a person did and is known. */
    repliedBy: z.string().optional(),
    via: Wait.Via.optional(),
    /** True when the edit changed the call, so this reply authorized nothing and the call is asked about again. */
    invalidated: z.boolean().optional(),
    /**
     * The original and replaced arguments when the person edited the call: on the reply that edited it, and on the
     * approval of the edited call.
     */
    edit: z.object({ original: z.string(), edited: z.string() }).optional(),
  }),
  z.object({ ...base, type: z.literal("input.requested"), request: Permission.Question }),
  /** A call that waits for a review or an outside reply before it is sent. */
  z.object({
    ...base,
    type: z.literal("wait.opened"),
    requestID: z.string(),
    callID: z.string(),
    kind: z.enum(["review", "external"]),
    prompt: z.string(),
    actions: z.array(z.string()),
    expiresAt: z.string(),
  }),
  z.object({
    ...base,
    type: z.literal("wait.closed"),
    requestID: z.string(),
    callID: z.string(),
    status: Wait.Status,
    action: z.string().optional(),
    /** The user who decided, when a person did. */
    repliedBy: z.string().optional(),
  }),
  z.object({
    ...base,
    type: z.literal("input.replied"),
    ...Permission.Answer.shape,
    repliedBy: z.string().optional(),
    via: Wait.Via.optional(),
  }),
  z.object({
    ...base,
    type: z.literal("tool.finished"),
    step: z.number().int(),
    callID: z.string(),
    tool: z.string(),
    output: z.string(),
    isError: z.boolean(),
    durationMs: z.number(),
    /** Source identity of the compiled tool, for audit and trace. */
    pin: Toolbox.ToolPin.optional(),
    /** Target resources the permission check saw. */
    resources: z.array(z.string()).optional(),
    /** Outcome of the permission gate for this call. */
    approval: z.enum(["allowed", "denied", "rejected", "none"]).optional(),
    /** Trust label of the tool that produced the output. Absent on events stored before trust labels. */
    trust: Toolbox.Trust.optional(),
    /**
     * Set only when the call never ran, with why. Absent when it ran, when it may have run (interrupted by a process
     * end), and on events stored before it was recorded. A value this client does not know reads as `stopped`.
     */
    notRun: NotRun.optional().catch("stopped"),
    /**
     * The stored record of a call that writes: the one it sent, or, for `notRun: "unresolved"`, the earlier one that
     * held it back. Absent for reads and on events stored before writes were recorded.
     */
    write: z
      .object({ effectID: z.string(), state: Run.WriteState, reconciliation: Run.Reconciliation.optional() })
      .optional(),
    /** Source passages a knowledge tool returned for this call. */
    citations: z.array(Knowledge.Citation).optional(),
    /** The tool's stored MCP app, when it has one that may be shown. Older clients ignore it and show the text. */
    app: z.object({ toolboxID: Id.Toolbox, resourceHash: z.string() }).optional(),
    /** The server's structured result, kept only when nothing screened or shortened the output. */
    structuredContent: z.unknown().optional(),
  }),
  z.object({
    ...base,
    type: z.literal("memory.saved"),
    id: z.string(),
    namespace: z.string(),
    text: z.string(),
    kind: Memory.Kind.optional(),
    status: Memory.Status.optional(),
  }),
  z.object({
    ...base,
    type: z.literal("memory.updated"),
    id: z.string(),
    namespace: z.string(),
    text: z.string(),
    kind: Memory.Kind.optional(),
    status: Memory.Status.optional(),
    revision: z.number().int().positive().optional(),
    topic: z.string().optional(),
    expiresAt: z.string().optional(),
  }),
  z.object({ ...base, type: z.literal("memory.forgotten"), id: z.string(), namespace: z.string() }),
  z.object({ ...base, type: z.literal("context.compacted"), removedMessages: z.number().int() }),
  /** A run saved its session's task list. The whole list as stored, after screening. */
  z.object({
    ...base,
    type: z.literal("tasks.updated"),
    step: z.number().int(),
    callID: z.string(),
    ...TaskList.Info.shape,
  }),
  /** What a step's request holds and what was left out, recorded when the model's context window is known. */
  z.object({
    ...base,
    type: z.literal("context.selected"),
    step: z.number().int(),
    windowTokens: z.number().int().positive(),
    entries: z.array(ContextBudget.Entry),
    overflow: z.literal(true).optional(),
  }),
  z.object({
    ...base,
    type: z.literal("model.retried"),
    step: z.number().int(),
    attempt: z.number().int().positive(),
    delayMs: z.number().int().nonnegative(),
    reason: z.string(),
    message: z.string(),
    /** The model and provider that failed, when known. */
    model: z.string().optional(),
    provider: z.string().optional(),
  }),
  z.object({
    ...base,
    type: z.literal("model.switched"),
    step: z.number().int(),
    /** The model that ran out of retries. */
    from: z.string(),
    /** The fallback model that is tried next. */
    to: z.string(),
    /** Why the previous model failed: rate_limit, network, provider or auth. */
    reason: z.string(),
    fromProvider: z.string().optional(),
    toProvider: z.string().optional(),
    /** An approved provider switch: the run stays on `to`, and may not switch again. */
    approved: z.literal(true).optional(),
  }),
  /** A model call of an agent with an approved switch failed for good. */
  z.object({
    ...base,
    type: z.literal("model.failed"),
    step: z.number().int(),
    model: z.string(),
    provider: z.string().optional(),
    reason: z.string(),
    /** Why no other provider took over, such as `output_started`, `budget` or `already_switched`. */
    kept: z.string(),
    /** Set when no request was sent. */
    unsent: z.literal(true).optional(),
  }),
  z.object({
    ...base,
    type: z.literal("subagent.started"),
    step: z.number().int(),
    callID: z.string(),
    childRunID: z.string(),
    agent: z.string(),
    /** Set when the delegating run did not wait for the child. */
    background: z.literal(true).optional(),
  }),
  z.object({
    ...base,
    type: z.literal("subagent.finished"),
    step: z.number().int(),
    callID: z.string(),
    childRunID: z.string(),
    status: Run.Status,
    usage: TokenUsage.Info,
  }),
  z.object({
    ...base,
    type: z.literal("subagent.delivered"),
    /** The step and call of the `task` call that started the child in the background. */
    step: z.number().int(),
    callID: z.string(),
    childRunID: z.string(),
    /** What the delegating model was given of the child's answer, after its checks. */
    output: z.string(),
    isError: z.boolean(),
  }),
  z.object({
    ...base,
    type: z.literal("budget.exceeded"),
    step: z.number().int(),
    limit: z.enum(["tokens", "cost", "quota"]),
    used: z.number(),
    max: z.number(),
    /** Which spending limit stopped the run, for a `quota`. */
    scope: Spend.Scope.optional(),
    window: Spend.Window.optional(),
  }),
  z.object({
    ...base,
    type: z.literal("loop.detected"),
    step: z.number().int(),
    /** How many identical steps in a row so far. */
    repeats: z.number().int().positive(),
    /** `nudged` told the model to change approach; `stopped` ended the run as `looped`. */
    action: z.enum(["nudged", "stopped"]),
  }),
  z.object({
    ...base,
    type: z.literal("guardrail.tripped"),
    stage: z.enum(["input", "tool.input", "tool.output", "output", "memory.write"]),
    guardrailID: z.string(),
    version: z.number().int().positive(),
    action: z.enum(["redact", "block", "trip"]),
    reason: z.string(),
    /** Set for tool-related stages. */
    callID: z.string().optional(),
  }),
  /** What one declared transform did to one value: its identity and outcome, never the value. */
  z.object({
    ...base,
    type: z.literal("transform.evaluated"),
    transformID: z.string(),
    transform: Transform.Type,
    stage: Transform.Stage,
    outcome: Transform.Outcome,
    /** Why it was skipped or stopped. */
    reason: Transform.Reason.optional(),
    /** Set for tool-related stages. */
    callID: z.string().optional(),
  }),
  /** One check of a candidate answer against the agent's completion rules. */
  z.object({
    ...base,
    type: z.literal("completion.evaluated"),
    step: z.number().int(),
    /** 1 for the first candidate answer of the run, counting up. */
    attempt: z.number().int().positive(),
    outcome: Completion.Outcome,
    /** `correct` gives the agent its one feedback turn; `publish` ends the run with this answer. */
    next: z.enum(["publish", "correct"]),
    /** Required evidence the run did not have. The judge is not called while any is missing. */
    missing: z.array(z.string()).optional(),
    rubricVersion: z.number().int().positive().optional(),
    threshold: z.number().optional(),
    score: z.number().optional(),
    /** The judge's words, screened like any other model text. */
    reason: z.string().optional(),
    unavailable: Completion.Unavailable.optional(),
    model: z.string().optional(),
    /** Absent when no judge call was made or its usage is unknown. */
    usage: TokenUsage.Info.optional(),
  }),
  z.object({ ...base, type: z.literal("run.failed"), message: z.string() }),
  z.object({
    ...base,
    type: z.literal("run.finished"),
    status: Run.Status,
    /** Absent on events stored before it was recorded. */
    stopReason: Run.StopReason.optional().catch(undefined),
    /** What an error that ended the run came from. Absent on events stored before it was recorded. */
    failure: Run.Failure.optional().catch(undefined),
    answer: z.string(),
    /** The validated structured result, when the run produced one. */
    output: z.unknown().optional(),
    /** Source passages the run's knowledge tools returned, oldest first, without duplicates. */
    citations: z.array(Knowledge.Citation).optional(),
    /** Declared output files still missing when the run ended. */
    warnings: z.array(z.string()).optional(),
    presentation: Presentation.Optional,
    steps: z.number().int(),
    toolCalls: z.number().int(),
    toolErrors: z.number().int(),
    usage: TokenUsage.Info,
  }),
])
export type Info = z.infer<typeof Info>
export type Type = Info["type"]
export type Of<T extends Type> = Extract<Info, { type: T }>

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never

/** An event before the store stamps it with its run, sequence number and time. */
export type Input = DistributiveOmit<Info, "runID" | "seq" | "time">

/**
 * Live-only events: pushed to listeners as they happen, never stored and without a `seq`. A client that
 * reconnects does not get them back; the stored `step.finished` that follows carries the final text.
 */
export const Ephemeral = z.discriminatedUnion("type", [
  z.object({ runID: z.string(), type: z.literal("text.delta"), step: z.number().int(), delta: z.string() }),
])
export type Ephemeral = z.infer<typeof Ephemeral>
export type EphemeralInput = DistributiveOmit<Ephemeral, "runID">

/** A person or an account connection the run is waiting for. */
export interface Waiting {
  kind: "approval" | "question" | "connection" | "review" | "external"
  requestID: string
  callID: string
}

/** Folds one stored event, in `seq` order, into what the run is waiting for. */
export function applyWaiting(waiting: readonly Waiting[], event: Info): readonly Waiting[] {
  const asked = (kind: Waiting["kind"], request: { id: string; callID: string }) => [
    ...waiting,
    { kind, requestID: request.id, callID: request.callID },
  ]
  const without = (matches: (item: Waiting) => boolean) =>
    waiting.some(matches) ? waiting.filter((item) => !matches(item)) : waiting
  switch (event.type) {
    case "permission.asked":
      return asked("approval", event.request)
    case "input.requested":
      return asked("question", event.request)
    case "connection.required":
      return asked("connection", event.request)
    case "wait.opened":
      return asked(event.kind, { id: event.requestID, callID: event.callID })
    case "wait.closed":
    case "permission.replied":
    case "input.replied":
    case "connection.resolved":
      return without((item) => item.requestID === event.requestID)
    case "tool.finished":
      return without((item) => item.callID === event.callID)
    // A resumed run asks again: nothing the dead process asked can be answered. A finished run waits for nothing.
    case "run.resumed":
    case "run.finished":
      return waiting.length ? [] : waiting
    default:
      return waiting
  }
}

/** Where a run is in its lifecycle. */
export type Phase = "accepted" | "running" | "waiting" | "terminal"

/** The phase from the run's stored status and events, so a reload says what a live view said. */
export function phase(status: Run.Info["status"], events: readonly Info[]): Phase {
  if (status !== "running" || events.some((event) => event.type === "run.finished")) return "terminal"
  if (events.reduce(applyWaiting, []).length) return "waiting"
  return events.length ? "running" : "accepted"
}

/** What a run's event stream carries: stored events (with `seq`) and live-only ones. */
export const Streamed = z.union([Info, Ephemeral])
export type Streamed = z.infer<typeof Streamed>
