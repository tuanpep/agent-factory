export * as Event from "./event"

import { z } from "zod"

import { Permission } from "./permission"
import { Run } from "./run"
import { TokenUsage } from "./token-usage"

/** `seq` orders a run's events from 1; a client resumes a stream from the last `seq` it saw. */
const base = { runID: z.string(), seq: z.number().int().positive(), time: z.string() }

/**
 * Everything a run reports, in order, and the stored record of it. Names are `<domain>.<fact>`.
 * Events record facts only; views are built by folding them.
 */
export const Info = z.discriminatedUnion("type", [
  z.object({ ...base, type: z.literal("run.started"), task: z.string(), agent: z.string(), model: z.string() }),
  z.object({
    ...base,
    type: z.literal("step.finished"),
    step: z.number().int(),
    /** The model's own text: its plan before tool calls, or the final answer. */
    text: z.string().nullable(),
    finishReason: z.string().nullable(),
    usage: TokenUsage.Info.nullable(),
  }),
  z.object({
    ...base,
    type: z.literal("tool.called"),
    step: z.number().int(),
    callID: z.string(),
    tool: z.string(),
    arguments: z.string(),
  }),
  z.object({ ...base, type: z.literal("permission.asked"), request: Permission.Request }),
  z.object({
    ...base,
    type: z.literal("permission.replied"),
    requestID: z.string(),
    callID: z.string(),
    reply: Permission.Reply,
    /** True when nobody answered in time and the request was rejected for them. */
    timedOut: z.boolean(),
    /** The person's feedback on a `reject`, passed to the model. */
    message: z.string().optional(),
    /** True when an `always` was saved as a rule that outlives the run. */
    remembered: z.boolean().optional(),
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
  }),
  z.object({ ...base, type: z.literal("context.compacted"), removedMessages: z.number().int() }),
  z.object({
    ...base,
    type: z.literal("model.retried"),
    step: z.number().int(),
    attempt: z.number().int().positive(),
    delayMs: z.number().int().nonnegative(),
    reason: z.string(),
    message: z.string(),
  }),
  z.object({
    ...base,
    type: z.literal("hook.applied"),
    step: z.number().int(),
    hook: z.string(),
    /** What the hook changed: `denied` a tool call, `rewrote` its arguments, `replaced` its output, `continued` a stop. */
    action: z.enum(["denied", "rewrote", "replaced", "continued"]),
    callID: z.string().optional(),
    message: z.string().optional(),
  }),
  z.object({
    ...base,
    type: z.literal("subagent.started"),
    step: z.number().int(),
    callID: z.string(),
    childRunID: z.string(),
    agent: z.string(),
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
    type: z.literal("budget.exceeded"),
    step: z.number().int(),
    limit: z.enum(["tokens", "cost"]),
    used: z.number(),
    max: z.number(),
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
  z.object({ ...base, type: z.literal("run.failed"), message: z.string() }),
  z.object({
    ...base,
    type: z.literal("run.finished"),
    status: Run.Status,
    answer: z.string(),
    output: z.unknown().optional(),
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
 * reconnects does not get them back; the stored events that follow (`step.finished`, `tool.finished`) carry the
 * final values.
 */
export const Ephemeral = z.discriminatedUnion("type", [
  z.object({ runID: z.string(), type: z.literal("text.delta"), step: z.number().int(), delta: z.string() }),
  z.object({
    runID: z.string(),
    type: z.literal("tool.progress"),
    step: z.number().int(),
    callID: z.string(),
    message: z.string(),
  }),
])
export type Ephemeral = z.infer<typeof Ephemeral>
export type EphemeralInput = DistributiveOmit<Ephemeral, "runID">

/** What a run's event stream carries: stored events (with `seq`) and live-only ones. */
export const Streamed = z.union([Info, Ephemeral])
export type Streamed = z.infer<typeof Streamed>
