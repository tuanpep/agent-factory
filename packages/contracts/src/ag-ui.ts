export * as AgUi from "./ag-ui"

import { z } from "zod"

import { Event } from "./event"

/** AG-UI 1.0 protocol version this producer speaks. */
export const PROTOCOL = "1.0"

/** First-party fact carried as CUSTOM so Chat and Studio can fold the same timeline the stored log describes. */
export const FACT = "yellowduck.fact"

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

/**
 * Expands Yellow Duck run events into AG-UI 1.0 events. Deterministic for a given run and event order, so a
 * reconnect can rebuild the expansion sequence from the stored log.
 */
export function translator(run: RunRef) {
  const threadId = run.sessionID ?? run.id
  const emitted: Info[] = []
  let started = false
  let stepOpen: string | undefined
  let message: OpenMessage | undefined
  let continued: string | undefined
  const tools = new Map<string, OpenTool>()
  const endedTools = new Set<string>()
  let failure: string | undefined
  let waiting = false
  let closed = false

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

  const ensureStarted = () => {
    if (started) return
    started = true
    push({
      type: "RUN_STARTED",
      threadId,
      runId: run.id,
      protocolVersion: PROTOCOL,
      ...(run.parentRunID ? { parentRunId: run.parentRunID } : {}),
    })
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

  const interruptOf = (event: Event.Info): z.infer<typeof interrupt> | undefined => {
    if (event.type === "permission.asked")
      return {
        id: event.request.id,
        reason: "approval",
        message: event.request.tool,
        toolCallId: event.request.callID,
      }
    if (event.type === "input.requested")
      return {
        id: event.request.id,
        reason: "question",
        message: event.request.question,
        toolCallId: event.request.callID,
      }
    if (event.type === "connection.required")
      return {
        id: event.request.id,
        reason: "connection",
        message: event.request.tool,
        toolCallId: event.request.callID,
      }
    if (event.type === "wait.opened")
      return {
        id: event.requestID,
        reason: event.kind,
        message: event.prompt,
        toolCallId: event.callID,
        expiresAt: event.expiresAt,
      }
    return undefined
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

  return {
    get waiting() {
      return waiting
    },
    get closed() {
      return closed
    },
    /** Events produced by the latest `push`. */
    take() {
      const next = emitted.splice(0, emitted.length)
      return next
    },
    push(event: Event.Streamed) {
      const reply =
        event.type === "permission.replied" ||
        event.type === "input.replied" ||
        event.type === "connection.resolved" ||
        event.type === "wait.closed"
      // An interrupt ends the AG-UI run, but the Yellow Duck run can still publish facts: a recovery `run.resumed`
      // reopens Stop, and the reply or finish that follows has to reach Chat and Studio.
      if (event.type === "run.resumed") {
        ensureStarted()
        waiting = false
        closed = false
        pushFact(event)
        return this.take()
      }
      if (closed && !reply && event.type !== "run.finished" && event.type !== "run.failed") {
        ensureStarted()
        pushFact(event)
        return this.take()
      }
      ensureStarted()
      if (event.type === "text.delta") {
        writeText(event.step, event.delta)
        pushFact(event)
        return this.take()
      }
      if (event.type === "run.started") {
        pushFact(event)
        return this.take()
      }
      if (event.type === "run.failed") {
        failure = event.message
        pushFact(event)
        return this.take()
      }
      if (event.type === "step.finished") {
        openStep(event.step)
        if (event.text) {
          const id = messageId(event.step)
          if (!message || message.id !== id) writeText(event.step, event.text)
          else if (event.text.startsWith(message.text) && event.text.length > message.text.length)
            writeText(event.step, event.text.slice(message.text.length))
        }
        continued = event.continues ? message?.id : undefined
        closeMessage()
        closeStep()
        pushFact(event)
        return this.take()
      }
      if (event.type === "tool.called") {
        openStep(event.step)
        closeMessage()
        tools.set(event.callID, { id: event.callID, name: event.tool })
        push({ type: "TOOL_CALL_START", toolCallId: event.callID, toolCallName: event.tool })
        push({ type: "TOOL_CALL_ARGS", toolCallId: event.callID, delta: event.arguments })
        push({ type: "TOOL_CALL_END", toolCallId: event.callID })
        endedTools.add(event.callID)
        pushFact(event)
        return this.take()
      }
      if (event.type === "tool.finished") {
        if (!endedTools.has(event.callID)) {
          push({ type: "TOOL_CALL_START", toolCallId: event.callID, toolCallName: event.tool })
          push({ type: "TOOL_CALL_END", toolCallId: event.callID })
          endedTools.add(event.callID)
        }
        push({
          type: "TOOL_CALL_RESULT",
          messageId: `${run.id}:tool:${event.callID}`,
          toolCallId: event.callID,
          content: event.output,
        })
        tools.delete(event.callID)
        pushFact(event)
        return this.take()
      }
      if (event.type === "subagent.started") {
        push({
          type: "SUBAGENT_STARTED",
          subagentRunId: event.childRunID,
          name: event.agent,
          parentToolCallId: event.callID,
        })
        pushFact(event)
        return this.take()
      }
      if (event.type === "subagent.finished") {
        if (event.status === "failed")
          push({ type: "SUBAGENT_ERROR", subagentRunId: event.childRunID, message: event.status })
        else push({ type: "SUBAGENT_FINISHED", subagentRunId: event.childRunID })
        pushFact(event)
        return this.take()
      }
      const interrupt = interruptOf(event)
      if (interrupt) {
        pushFact(event)
        closeOpen()
        push({
          type: "RUN_FINISHED",
          threadId,
          runId: run.id,
          outcome: { type: "interrupt", interrupts: [interrupt] },
        })
        waiting = true
        closed = true
        return this.take()
      }
      if (
        event.type === "permission.replied" ||
        event.type === "input.replied" ||
        event.type === "connection.resolved" ||
        event.type === "wait.closed"
      ) {
        waiting = false
        closed = false
        pushFact(event)
        return this.take()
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
            runId: run.id,
            ...(event.output === undefined || event.output === null ? {} : { result: event.output }),
            usage: usageOf(event),
          })
        } else {
          push({
            type: "RUN_FINISHED",
            threadId,
            runId: run.id,
            outcome: { type: "cancelled" },
            usage: usageOf(event),
          })
        }
        waiting = false
        closed = true
        return this.take()
      }
      if ("step" in event && typeof event.step === "number") openStep(event.step)
      pushFact(event)
      return this.take()
    },
  }
}

/** Expand a stored or live sequence from the start. Used by tests and mocked Chat streams. */
export function expand(run: RunRef, events: readonly Event.Streamed[]) {
  const next = translator(run)
  const frames: Frame[] = []
  let seq = 0
  for (const event of events) {
    for (const item of next.push(event)) {
      if ("seq" in event) frames.push({ seq: ++seq, event: item })
      else frames.push({ event: item })
    }
  }
  return frames
}
