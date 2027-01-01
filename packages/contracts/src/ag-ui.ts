export * as AgUi from "./ag-ui"

import { z } from "zod"

import { Event } from "./event"
import type { Wait } from "./wait"

/** AG-UI 1.0 protocol version this producer speaks. */
export const PROTOCOL = "1.0"

/** First-party fact carried as CUSTOM so Chat and Studio can fold the same timeline the stored log describes. */
export const FACT = "yellowduck.fact"

/**
 * Why a run is waiting, in AG-UI interrupt reasons: the standard ones where they fit, namespaced ones for the rest.
 */
export const REASON = {
  approval: "tool_call",
  question: "input_required",
  review: "confirmation",
  connection: "yellowduck:connection",
  external: "yellowduck:external",
} as const satisfies Record<Wait.Kind, string>

/** Every tool Yellow Duck reports runs on the server: a client shows the call and must not run it. */
const SERVER_TOOL = { yellowduck: { executedBy: "server" } }

const metadata = z.record(z.string(), z.unknown()).optional()

const base = {
  timestamp: z.number().int().optional(),
  rawEvent: z.unknown().optional(),
  metadata,
  subagentRunId: z.string().optional(),
}

const interrupt = z.object({
  id: z.string(),
  reason: z.string(),
  message: z.string().optional(),
  toolCallId: z.string().optional(),
  responseSchema: z.record(z.string(), z.unknown()).optional(),
  expiresAt: z.string().optional(),
  metadata,
  subagentRunId: z.string().optional(),
})

const usage = z.object({
  provider: z.string().optional(),
  model: z.string().optional(),
  inputTokens: z.number().int().nonnegative().optional(),
  outputTokens: z.number().int().nonnegative().optional(),
  totalTokens: z.number().int().nonnegative().optional(),
  reasoningTokens: z.number().int().nonnegative().optional(),
  cachedInputTokens: z.number().int().nonnegative().optional(),
  cacheWriteInputTokens: z.number().int().nonnegative().optional(),
})

const outcome = z.discriminatedUnion("type", [
  z.object({ type: z.literal("success"), pendingToolCallIds: z.array(z.string()).optional() }),
  z.object({ type: z.literal("interrupt"), interrupts: z.array(interrupt).min(1) }),
  z.object({ type: z.literal("cancelled") }),
])

/**
 * AG-UI 1.0 events Yellow Duck emits, plus the other 1.0 types a consumer must accept. The SSE `data` payload is
 * exactly one of these objects. First-party reconnect uses the SSE `id` (expansion sequence), which a stock AG-UI
 * client ignores.
 */
export const Info = z.discriminatedUnion("type", [
  z.object({
    ...base,
    type: z.literal("TEXT_MESSAGE_START"),
    messageId: z.string(),
    role: z.string().optional(),
    name: z.string().optional(),
  }),
  z.object({ ...base, type: z.literal("TEXT_MESSAGE_CONTENT"), messageId: z.string(), delta: z.string() }),
  z.object({ ...base, type: z.literal("TEXT_MESSAGE_END"), messageId: z.string() }),
  z.object({
    ...base,
    type: z.literal("TEXT_MESSAGE_CHUNK"),
    messageId: z.string().optional(),
    role: z.string().optional(),
    delta: z.string().optional(),
    name: z.string().optional(),
  }),
  z.object({
    ...base,
    type: z.literal("TOOL_CALL_START"),
    toolCallId: z.string(),
    toolCallName: z.string(),
    parentMessageId: z.string().optional(),
  }),
  z.object({ ...base, type: z.literal("TOOL_CALL_ARGS"), toolCallId: z.string(), delta: z.string() }),
  z.object({ ...base, type: z.literal("TOOL_CALL_END"), toolCallId: z.string() }),
  z.object({
    ...base,
    type: z.literal("TOOL_CALL_CHUNK"),
    toolCallId: z.string().optional(),
    toolCallName: z.string().optional(),
    parentMessageId: z.string().optional(),
    delta: z.string().optional(),
  }),
  z.object({
    ...base,
    type: z.literal("TOOL_CALL_RESULT"),
    messageId: z.string(),
    toolCallId: z.string(),
    content: z.union([z.string(), z.array(z.unknown())]),
    role: z.literal("tool").optional(),
  }),
  z.object({ ...base, type: z.literal("STATE_SNAPSHOT"), snapshot: z.unknown() }),
  z.object({ ...base, type: z.literal("STATE_DELTA"), delta: z.array(z.unknown()) }),
  z.object({ ...base, type: z.literal("MESSAGES_SNAPSHOT"), messages: z.array(z.unknown()) }),
  z.object({
    ...base,
    type: z.literal("ACTIVITY_SNAPSHOT"),
    messageId: z.string(),
    activityType: z.string(),
    content: z.record(z.string(), z.unknown()),
    replace: z.boolean().optional(),
  }),
  z.object({
    ...base,
    type: z.literal("ACTIVITY_DELTA"),
    messageId: z.string(),
    activityType: z.string(),
    patch: z.array(z.unknown()),
  }),
  z.object({ ...base, type: z.literal("RAW"), event: z.unknown(), source: z.string().optional() }),
  z.object({ ...base, type: z.literal("CUSTOM"), name: z.string(), value: z.unknown() }),
  z.object({
    ...base,
    type: z.literal("RUN_STARTED"),
    threadId: z.string(),
    runId: z.string(),
    protocolVersion: z.string().optional(),
    parentRunId: z.string().optional(),
    input: z.unknown().optional(),
  }),
  z.object({
    ...base,
    type: z.literal("RUN_FINISHED"),
    threadId: z.string(),
    runId: z.string(),
    result: z.unknown().optional(),
    outcome: outcome.optional(),
    usage: z.array(usage).optional(),
  }),
  z.object({
    ...base,
    type: z.literal("RUN_ERROR"),
    message: z.string(),
    code: z.string().optional(),
    usage: z.array(usage).optional(),
  }),
  z.object({ ...base, type: z.literal("STEP_STARTED"), stepName: z.string() }),
  z.object({ ...base, type: z.literal("STEP_FINISHED"), stepName: z.string() }),
  z.object({ ...base, type: z.literal("REASONING_START"), messageId: z.string().optional() }),
  z.object({ ...base, type: z.literal("REASONING_MESSAGE_START"), messageId: z.string(), role: z.string().optional() }),
  z.object({ ...base, type: z.literal("REASONING_MESSAGE_CONTENT"), messageId: z.string(), delta: z.string() }),
  z.object({ ...base, type: z.literal("REASONING_MESSAGE_END"), messageId: z.string() }),
  z.object({
    ...base,
    type: z.literal("REASONING_MESSAGE_CHUNK"),
    messageId: z.string().optional(),
    delta: z.string().optional(),
  }),
  z.object({ ...base, type: z.literal("REASONING_END"), messageId: z.string().optional() }),
  z.object({
    ...base,
    type: z.literal("REASONING_ENCRYPTED_VALUE"),
    subtype: z.string().optional(),
    entityId: z.string().optional(),
    encryptedValue: z.string().optional(),
  }),
  z.object({
    ...base,
    type: z.literal("SUBAGENT_STARTED"),
    subagentRunId: z.string(),
    name: z.string(),
    description: z.string().optional(),
    parentSubagentRunId: z.string().optional(),
    parentToolCallId: z.string().optional(),
    parentMessageId: z.string().optional(),
  }),
  z.object({
    ...base,
    type: z.literal("SUBAGENT_FINISHED"),
    subagentRunId: z.string(),
    result: z.unknown().optional(),
    outcome: z
      .discriminatedUnion("type", [
        z.object({ type: z.literal("success") }),
        z.object({ type: z.literal("suspended"), interruptIds: z.array(z.string()).optional() }),
      ])
      .optional(),
  }),
  z.object({
    ...base,
    type: z.literal("SUBAGENT_ERROR"),
    subagentRunId: z.string(),
    message: z.string(),
    code: z.string().optional(),
  }),
])
export type Info = z.infer<typeof Info>

/** One AG-UI event on the first-party stream. `seq` is the expansion cursor; live-only frames omit it. */
export const Frame = z.object({
  seq: z.number().int().positive().optional(),
  event: Info,
})
export type Frame = z.infer<typeof Frame>

const clientID = z
  .string()
  .min(1)
  .max(200)
  // A NUL cannot be stored as text.
  .refine((value) => !value.includes("\u0000"), "Must not contain a NUL character")

/**
 * The AG-UI `RunAgentInput` as Yellow Duck reads it (`POST /api/agents/:agentID/ag-ui`). The server's history is the
 * truth and its tools run on the server: only the last message, the new one from the user, is read; `tools`,
 * `context` and `state` must be empty; `forwardedProps`, `parentRunId` and `protocolVersion` are ignored.
 */
export const Input = z.object({
  threadId: clientID,
  runId: clientID,
  protocolVersion: z.string().optional(),
  parentRunId: z.string().optional(),
  state: z.unknown().optional(),
  messages: z.array(z.looseObject({ id: z.string(), role: z.string(), content: z.unknown().optional() })),
  tools: z.array(z.unknown()).optional(),
  context: z.array(z.unknown()).optional(),
  forwardedProps: z.unknown().optional(),
  resume: z
    .array(
      z.object({
        interruptId: z.string().min(1).max(200),
        status: z.enum(["resolved", "cancelled"]),
        payload: z.unknown().optional(),
        metadata,
      }),
    )
    .max(100)
    .optional(),
})
export type Input = z.infer<typeof Input>

/** The `payload` of a `resolved` resume entry, as the interrupt's `responseSchema` describes it. */
export const ResumePayload = z.strictObject({ action: z.string().min(1).max(40), data: z.unknown().optional() })

export type RunRef = {
  id: string
  task: string
  agent: string
  model: string
  sessionID: string | null
  parentRunID: string | null
}

/** Native run events Chat and Studio recover from a first-party AG-UI stream. */
export function fact(event: Info): Event.Streamed | undefined {
  if (event.type !== "CUSTOM" || event.name !== FACT) return undefined
  const parsed = Event.Streamed.safeParse(event.value)
  return parsed.success ? parsed.data : undefined
}

export function facts(events: readonly Info[]): Event.Streamed[] {
  return events.flatMap((event) => {
    const item = fact(event)
    return item ? [item] : []
  })
}

/** True when this AG-UI event ends the Yellow Duck run. An interrupt finish does not. */
export function terminal(event: Info) {
  if (event.type === "RUN_ERROR") return true
  if (event.type !== "RUN_FINISHED") return false
  return event.outcome?.type !== "interrupt"
}

type OpenMessage = { id: string; text: string }
type OpenTool = { id: string; name: string }
type Interrupt = z.infer<typeof interrupt>
type Call = {
  id: string
  type: "function"
  function: { name: string; arguments: string }
  metadata: typeof SERVER_TOOL
}
type Message =
  | { id: string; role: "user"; content: string }
  | { id: string; role: "assistant"; content?: string; toolCalls?: Call[] }
  | { id: string; role: "tool"; toolCallId: string; content: string }

/** The stored wait an event asks for, so its expiry and reply schema can be reported with the interrupt. */
export function waitID(event: Event.Streamed) {
  if (event.type === "wait.opened") return event.requestID
  if (event.type === "permission.asked" || event.type === "input.requested" || event.type === "connection.required")
    return event.request.id
  return undefined
}

/**
 * JSON Schema of what resumes an interrupt: one of the wait's actions and the data that goes with it, the body of
 * `POST /api/waits/:waitID/reply`.
 */
function responseSchema(wait: Wait.Info) {
  // References in the data schema point from the document root, so their definitions move up with it.
  const { $schema: _, $id: __, $defs, definitions, ...data } = wait.schema
  const refusable = wait.actions.some((action) => action === "reject" || action === "rejected")
  const required = !refusable && Array.isArray(data.required) && data.required.length > 0
  return {
    type: "object",
    additionalProperties: false,
    required: required ? ["action", "data"] : ["action"],
    properties: { action: { type: "string", enum: wait.actions }, data },
    ...($defs === undefined ? {} : { $defs }),
    ...(definitions === undefined ? {} : { definitions }),
  }
}

function interruptOf(event: Event.Streamed, wait: Wait.Info | undefined): Interrupt | undefined {
  const of = (
    kind: Wait.Kind,
    id: string,
    toolCallId: string,
    message: string,
    expiresAt = wait?.expiresAt,
    details: Record<string, unknown> = {},
  ): Interrupt => ({
    id,
    reason: REASON[kind],
    message,
    toolCallId,
    ...(wait ? { responseSchema: responseSchema(wait) } : {}),
    ...(expiresAt === undefined ? {} : { expiresAt }),
    metadata: { yellowduck: { kind, ...details } },
  })
  if (event.type === "permission.asked")
    return of("approval", event.request.id, event.request.callID, `Approve the call to ${event.request.tool}`)
  if (event.type === "input.requested")
    return of(
      "question",
      event.request.id,
      event.request.callID,
      event.request.question,
      wait?.expiresAt,
      event.request.choices ? { choices: event.request.choices } : {},
    )
  if (event.type === "connection.required")
    return of(
      "connection",
      event.request.id,
      event.request.callID,
      `Connect an account for ${event.request.toolbox} to use ${event.request.tool}`,
    )
  if (event.type === "wait.opened") return of(event.kind, event.requestID, event.callID, event.prompt, event.expiresAt)
  return undefined
}

/**
 * Expands Yellow Duck run events into AG-UI 1.0 events. Deterministic for a given run and event order, so a
 * reconnect can rebuild the expansion sequence from the stored log.
 */
export function translator(run: RunRef, client?: { threadId: string; runId: string }) {
  // A client that started the run over AG-UI knows it by its own IDs.
  const threadId = client?.threadId ?? run.sessionID ?? run.id
  const runId = client?.runId ?? run.id
  const emitted: Info[] = []
  let started = false
  let stepOpen: string | undefined
  let message: OpenMessage | undefined
  let continued: string | undefined
  const tools = new Map<string, OpenTool>()
  const endedTools = new Set<string>()
  let failure: string | undefined
  /** Waits still open, by ID. While there is one, each AG-UI run ends by reporting all of them. */
  const open = new Map<string, { callID: string; interrupt: Interrupt }>()
  const asked = new Set<string>()
  const messages = new Map<string, Message>()
  let paused = false
  let finished = false

  const push = (event: Info) => {
    emitted.push(event)
    return event
  }

  const stepName = (step: number) => `step-${step}`

  const openStep = (step: number) => {
    const name = stepName(step)
    if (stepOpen === name) return
    if (stepOpen) push({ type: "STEP_FINISHED", stepName: stepOpen })
    stepOpen = name
    push({ type: "STEP_STARTED", stepName: name })
  }

  const closeMessage = () => {
    if (!message) return
    push({ type: "TEXT_MESSAGE_END", messageId: message.id })
    message = undefined
  }

  const closeTools = () => {
    for (const tool of tools.values()) {
      if (endedTools.has(tool.id)) continue
      push({ type: "TOOL_CALL_END", toolCallId: tool.id })
      endedTools.add(tool.id)
    }
  }

  const closeStep = () => {
    if (!stepOpen) return
    push({ type: "STEP_FINISHED", stepName: stepOpen })
    stepOpen = undefined
  }

  const closeOpen = () => {
    closeMessage()
    closeTools()
    closeStep()
  }

  const start = () =>
    push({
      type: "RUN_STARTED",
      threadId,
      runId,
      protocolVersion: PROTOCOL,
      ...(run.parentRunID ? { parentRunId: run.parentRunID } : {}),
    })

  const ensureStarted = () => {
    if (started) return
    started = true
    start()
  }

  const messageId = (step: number) => continued ?? `${run.id}:step:${step}`

  const writeText = (step: number, delta: string) => {
    if (!delta) return
    openStep(step)
    const id = messageId(step)
    if (!message || message.id !== id) {
      closeMessage()
      message = { id, text: "" }
      push({ type: "TEXT_MESSAGE_START", messageId: id, role: "assistant" })
    }
    message.text += delta
    push({ type: "TEXT_MESSAGE_CONTENT", messageId: id, delta })
  }

  const usageOf = (info: Event.Of<"run.finished">) => [
    {
      model: run.model,
      inputTokens: info.usage.input,
      outputTokens: info.usage.output,
      totalTokens: info.usage.total,
      ...(info.usage.cached ? { cachedInputTokens: info.usage.cached } : {}),
    },
  ]

  function pushFact(event: Event.Streamed) {
    push({ type: "CUSTOM", name: FACT, value: event })
  }

  const assistant = (id: string) => {
    const found = messages.get(id)
    if (found?.role === "assistant") return found
    const created: Message = { id, role: "assistant" }
    messages.set(id, created)
    return created
  }

  const recordCall = (step: number, callID: string, name: string, args: string) => {
    const message = assistant(messageId(step))
    const call: Call = { id: callID, type: "function", function: { name, arguments: args }, metadata: SERVER_TOOL }
    message.toolCalls = [...(message.toolCalls ?? []).filter((item) => item.id !== callID), call]
  }

  const startCall = (step: number, callID: string, name: string) =>
    push({
      type: "TOOL_CALL_START",
      toolCallId: callID,
      toolCallName: name,
      parentMessageId: messageId(step),
      metadata: SERVER_TOOL,
    })

  /** Ends the AG-UI run on every open wait, after the state and messages a client resumes from. */
  const pause = () => {
    closeOpen()
    // Yellow Duck shares no state with its client.
    push({ type: "STATE_SNAPSHOT", snapshot: {} })
    push({ type: "MESSAGES_SNAPSHOT", messages: structuredClone([...messages.values()]) })
    push({
      type: "RUN_FINISHED",
      threadId,
      runId,
      outcome: { type: "interrupt", interrupts: [...open.values()].map((item) => item.interrupt) },
    })
    paused = true
  }

  /** Forgets the waits an event ends. */
  const settle = (event: Event.Streamed) => {
    if (
      event.type === "permission.replied" ||
      event.type === "input.replied" ||
      event.type === "connection.resolved" ||
      event.type === "wait.closed"
    )
      open.delete(event.requestID)
    if (event.type === "tool.finished") open.forEach((item, id) => item.callID === event.callID && open.delete(id))
    // A resumed run asks again, and a run that is ending waits for nothing.
    if (event.type === "run.resumed" || event.type === "run.failed" || event.type === "run.finished") open.clear()
  }

  const translate = (event: Event.Streamed, wait: Wait.Info | undefined) => {
    if (event.type === "text.delta") {
      writeText(event.step, event.delta)
      return pushFact(event)
    }
    if (event.type === "run.started") {
      messages.set(`${run.id}:task`, { id: `${run.id}:task`, role: "user", content: event.task })
      return pushFact(event)
    }
    if (event.type === "run.resumed") return pushFact(event)
    if (event.type === "run.failed") {
      failure = event.message
      return pushFact(event)
    }
    if (event.type === "step.finished") {
      openStep(event.step)
      if (event.text) {
        const id = messageId(event.step)
        const recorded = assistant(id)
        recorded.content = (recorded.content ?? "") + event.text
        if (!message || message.id !== id) writeText(event.step, event.text)
        else if (event.text.startsWith(message.text) && event.text.length > message.text.length)
          writeText(event.step, event.text.slice(message.text.length))
      }
      continued = event.continues ? message?.id : undefined
      closeMessage()
      closeStep()
      return pushFact(event)
    }
    if (event.type === "tool.called") {
      // A resumed run can report a call it had started before: the client already has its start.
      if (tools.has(event.callID)) return pushFact(event)
      openStep(event.step)
      closeMessage()
      tools.set(event.callID, { id: event.callID, name: event.tool })
      recordCall(event.step, event.callID, event.tool, event.arguments)
      startCall(event.step, event.callID, event.tool)
      push({ type: "TOOL_CALL_ARGS", toolCallId: event.callID, delta: event.arguments })
      push({ type: "TOOL_CALL_END", toolCallId: event.callID })
      endedTools.add(event.callID)
      return pushFact(event)
    }
    if (event.type === "tool.finished") {
      if (!endedTools.has(event.callID)) {
        recordCall(event.step, event.callID, event.tool, "")
        startCall(event.step, event.callID, event.tool)
        push({ type: "TOOL_CALL_END", toolCallId: event.callID })
        endedTools.add(event.callID)
      }
      const id = `${run.id}:tool:${event.callID}`
      messages.set(id, { id, role: "tool", toolCallId: event.callID, content: event.output })
      push({ type: "TOOL_CALL_RESULT", messageId: id, toolCallId: event.callID, content: event.output })
      tools.delete(event.callID)
      return pushFact(event)
    }
    if (event.type === "subagent.started") {
      push({
        type: "SUBAGENT_STARTED",
        subagentRunId: event.childRunID,
        name: event.agent,
        parentToolCallId: event.callID,
      })
      return pushFact(event)
    }
    if (event.type === "subagent.finished") {
      if (event.status === "failed")
        push({ type: "SUBAGENT_ERROR", subagentRunId: event.childRunID, message: event.status })
      else push({ type: "SUBAGENT_FINISHED", subagentRunId: event.childRunID })
      return pushFact(event)
    }
    if (
      event.type === "permission.asked" ||
      event.type === "input.requested" ||
      event.type === "connection.required" ||
      event.type === "wait.opened"
    ) {
      const item = interruptOf(event, wait)!
      open.set(item.id, { callID: item.toolCallId!, interrupt: item })
      asked.add(item.id)
      return pushFact(event)
    }
    if (event.type === "run.finished") {
      pushFact(event)
      closeOpen()
      if (event.status === "failed") {
        push({
          type: "RUN_ERROR",
          message: failure ?? event.answer ?? "The run failed",
          usage: usageOf(event),
        })
      } else if (event.status === "completed") {
        push({
          type: "RUN_FINISHED",
          threadId,
          runId,
          ...(event.output === undefined || event.output === null ? {} : { result: event.output }),
          outcome: { type: "success" },
          usage: usageOf(event),
        })
      } else {
        push({
          type: "RUN_FINISHED",
          threadId,
          runId,
          outcome: { type: "cancelled" },
          usage: usageOf(event),
        })
      }
      finished = true
      return
    }
    if ("step" in event && typeof event.step === "number") openStep(event.step)
    pushFact(event)
  }

  return {
    /** The latest AG-UI run ended on an interrupt. */
    get waiting() {
      return paused
    },
    get closed() {
      return paused || finished
    },
    /** Whether this wait has been asked in the events so far. */
    asked(id: string) {
      return asked.has(id)
    },
    /** Events produced by the latest `push`. */
    take() {
      const next = emitted.splice(0, emitted.length)
      return next
    },
    /** `wait` is the stored wait that `waitID(event)` names, when there is one. */
    push(event: Event.Streamed, wait?: Wait.Info) {
      ensureStarted()
      // An interrupt ends the AG-UI run, but the Yellow Duck run can still publish facts: they go in a new AG-UI run,
      // which ends on whatever is still open. A live-only delta must not add frames that a replay would not.
      if ((finished && event.type !== "run.resumed") || (paused && event.type === "text.delta")) {
        pushFact(event)
        return this.take()
      }
      if (paused || finished) start()
      paused = false
      finished = false
      settle(event)
      translate(event, wait)
      if (open.size) pause()
      return this.take()
    },
  }
}

/**
 * Makes the events answering one `RunAgentInput` a single AG-UI run, which the reference client requires to be
 * consistent in itself. An interrupt is held until `flush`: more events mean the run went on, and then nobody is told
 * it stopped. No messages snapshot is sent, because a client replaces its whole conversation with one, and the events
 * already give it every message. Nothing is sent before the run has started.
 */
export function single(send: (event: Info) => void) {
  let started = false
  let held: Info[] = []
  /** Subagents this AG-UI run has started and not finished: it may not finish others, or end with one active. */
  const active = new Set<string>()
  return {
    push(event: Info) {
      if (event.type === "RUN_STARTED") {
        held = []
        if (started) return
        started = true
        return send(event)
      }
      if (!started || event.type === "MESSAGES_SNAPSHOT") return
      if (event.type === "STATE_SNAPSHOT") return void (held = [event])
      if (event.type === "RUN_FINISHED" && event.outcome?.type === "interrupt") return void held.push(event)
      if (event.type === "SUBAGENT_STARTED") active.add(event.subagentRunId)
      if (event.type === "SUBAGENT_FINISHED" || event.type === "SUBAGENT_ERROR") {
        if (!active.delete(event.subagentRunId)) return
      }
      send(event)
    },
    /** Ends the run on the interrupt held, if any. */
    flush() {
      if (!held.length) return
      active.forEach((subagentRunId) =>
        send({ type: "SUBAGENT_FINISHED", subagentRunId, outcome: { type: "suspended" } }),
      )
      active.clear()
      held.splice(0).forEach(send)
    },
  }
}

/** Expand a stored or live sequence from the start. Used by tests and mocked Chat streams. */
export function expand(run: RunRef, events: readonly Event.Streamed[], waits: readonly Wait.Info[] = []) {
  const next = translator(run)
  const frames: Frame[] = []
  let seq = 0
  for (const event of events) {
    const id = waitID(event)
    for (const item of next.push(
      event,
      waits.find((wait) => wait.id === id),
    )) {
      if ("seq" in event) frames.push({ seq: ++seq, event: item })
      else frames.push({ event: item })
    }
  }
  return frames
}
