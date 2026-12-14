export * as Loop from "./loop"

import type { Event } from "@xone/contracts/event"
import type { Run } from "@xone/contracts/run"
import { TokenUsage } from "@xone/contracts/token-usage"

import type { Agent } from "./agent"
import { Compaction } from "./compaction"
import { Hooks } from "./hooks"
import { Model } from "./model"
import type { Permission } from "./permission"
import { Pricing } from "./pricing"
import { Prompts } from "./prompts"
import type { Store } from "./store"
import { Tool } from "./tool"

export interface Options {
  runID: string
  /** Name of the agent running, recorded on `run.started`. */
  agent: string
  task: string
  model: Model.Info
  tools: Tool.Registry
  permission: Permission.Gate
  /** Safety net: the model decides when it is done, this decides when it must stop. */
  maxSteps: number
  /** Compact the history once the last request used more than `triggerTokens` input tokens. Off when unset. */
  compaction?: { triggerTokens: number; keepRecent: number }
  /** Longest tool output the model sees, head and tail kept. Off when unset. */
  toolOutputMaxChars?: number
  /** Nudge the model after this many identical steps in a row, stop the run at twice that. Off when unset. */
  repeatLimit?: number
  systemPrompt?: string
  /** Engine hooks first, then the agent's. */
  hooks?: Hooks.Info[]
  output?: Agent.Output
  budget?: Agent.Budget
  /** Price of `model`, for `budget.maxCostUsd`. Without it the cost limit is ignored: only tokens are checked. */
  price?: Pricing.Price
  /** Earlier conversation (a session's previous run), without its system prompt. Goes before the task. */
  history?: Model.Message[]
  /** Continue an interrupted run from its last checkpoint instead of starting from the task. */
  resume?: Checkpoint
  /** Called after every step with what is needed to resume. */
  checkpoint?: (snapshot: Checkpoint) => void
  /** Live-only events (text deltas). Never stored. */
  publishEphemeral?: (input: Event.EphemeralInput) => void
  publish: (input: Event.Input) => void
  signal?: AbortSignal
}

/** Everything needed to continue a run after its process died. */
export interface Checkpoint {
  messages: Model.Message[]
  steps: number
  toolCalls: number
  toolErrors: number
  usage: TokenUsage.Info
}

export const REJECTED = "The user rejected this action."
export const INTERRUPTED =
  "Interrupted: the process restarted before this call finished. Call it again if it is still needed."
export const CANCELLED = "Cancelled: the run was cancelled before this call ran."
export const NOT_RUN = "Not run: the previous run ended before this call was answered."
/** Name of the tool that ends a run with a typed answer, when the agent has an `output`. */
export const FINISH = "finish"
/** How often `onStop` hooks may send the model back to work in one run. */
export const MAX_CONTINUES = 3

/**
 * The agent loop. Each step is one model call; every tool call it asks for is answered, matched by ID,
 * before the next step. Ends when the model stops calling tools, the step limit is hit, the run is
 * cancelled, the model repeats itself, a budget runs out or a model call fails. The caller records the outcome
 * and announces `run.finished`.
 *
 * Hooks (`options.hooks`, in order) run around the model call, each tool call and the final answer. A hook that
 * throws fails the run with `Hook <name> failed: ...` (fail closed).
 *
 * With `options.output` the model also gets a `finish` tool; the run completes when a call to it passes the
 * schema, with `answer` the JSON text and `output` the data.
 */
export async function execute(options: Options): Promise<Store.Outcome> {
  const state: State = options.resume
    ? {
        messages: [...structuredClone(options.resume.messages), ...interrupted(options.resume.messages)],
        usage: options.resume.usage,
        steps: options.resume.steps,
        toolCalls: options.resume.toolCalls,
        toolErrors: options.resume.toolErrors,
      }
    : {
        messages: [
          { role: "system", content: options.systemPrompt ?? Prompts.DEFAULT_SYSTEM },
          ...history(options.history ?? []),
          { role: "user", content: options.task },
        ],
        usage: TokenUsage.empty(),
        steps: 0,
        toolCalls: 0,
        toolErrors: 0,
      }
  const memory: Memory = { repeats: 0, continues: 0 }
  if (!options.resume) {
    options.publish({ type: "run.started", task: options.task, agent: options.agent, model: options.model.id })
  }
  const end = (status: Run.Status, answer: string): Store.Outcome => ({ status, answer, ...state })

  while (state.steps < options.maxSteps) {
    if (options.signal?.aborted) return end("aborted", "The run was cancelled.")
    state.steps++
    const outcome = await step(options, state, memory)
    if (outcome.kind !== "failed") options.checkpoint?.(snapshot(state))
    if (outcome.kind === "done") return end("completed", lastText(state.messages))
    if (outcome.kind === "finished") return end("completed", outcome.answer)
    if (outcome.kind === "budget") return end("budget_exceeded", outcome.message)
    if (outcome.kind === "continue") continue
    if (outcome.kind === "looped") {
      return end(
        "looped",
        `Stopped after the model repeated the same tool calls ${memory.repeats} times in a row. Try rephrasing the task or give more detail.`,
      )
    }
    if (options.signal?.aborted) return end("aborted", "The run was cancelled.")
    options.publish({ type: "run.failed", message: outcome.message })
    return end("failed", `The run failed: ${outcome.message}`)
  }
  return end(
    "max_steps",
    `Stopped after ${options.maxSteps} steps without a final answer. Try a narrower task or raise maxSteps.`,
  )
}

/**
 * A session's earlier conversation, without system prompts. A run that ended mid-step (budget, failed hook) can
 * leave tool calls without results, which providers reject, so those get a result here.
 */
function history(messages: Model.Message[]): Model.Message[] {
  const kept = messages.filter((message) => message.role !== "system")
  return [...kept, ...interrupted(kept, NOT_RUN)]
}

/** Tool calls of the last assistant message that have no result: the process died while they ran. */
function interrupted(messages: Model.Message[], content = INTERRUPTED): Model.ToolMessage[] {
  const index = messages.findLastIndex((message) => message.role === "assistant")
  const last = messages[index]
  if (last?.role !== "assistant") return []
  const answered = new Set(
    messages.slice(index + 1).flatMap((message) => (message.role === "tool" ? [message.callID] : [])),
  )
  return Model.toolCalls(last)
    .filter((call) => !answered.has(call.id))
    .map((call) => ({ role: "tool", callID: call.id, content }))
}

function snapshot(state: State): Checkpoint {
  return structuredClone({
    messages: state.messages,
    steps: state.steps,
    toolCalls: state.toolCalls,
    toolErrors: state.toolErrors,
    usage: state.usage,
  })
}

type State = Omit<Store.Outcome, "status" | "answer">
/** What the loop remembers between steps that is not part of the recorded outcome. */
type Memory = {
  measured?: { tokens: number; messageCount: number }
  signature?: string
  repeats: number
  /** How many times an `onStop` hook has sent the model back to work. */
  continues: number
}
type StepOutcome =
  | { kind: "done" }
  | { kind: "finished"; answer: string }
  | { kind: "budget"; message: string }
  | { kind: "continue" }
  | { kind: "looped" }
  | { kind: "failed"; message: string }

async function step(options: Options, state: State, memory: Memory): Promise<StepOutcome> {
  return advance(options, state, memory).catch((cause: unknown): StepOutcome => ({
    kind: "failed",
    message: cause instanceof Error ? cause.message : String(cause),
  }))
}

async function advance(options: Options, state: State, memory: Memory): Promise<StepOutcome> {
  const reply = await generate(options, state, memory)
  const calls = Model.toolCalls(reply.message)
  // The budget only stops more work: a final answer or a valid `finish` always completes the run.
  if (calls.length === 0) {
    const stopped = await stop(options, state, memory, reply.message)
    return stopped.kind === "done" ? stopped : (overBudget(options, state) ?? stopped)
  }

  const finishes = options.output ? calls.filter((call) => call.name === FINISH) : []
  const others = calls.filter((call) => !finishes.includes(call))
  const exceeded = others.length ? overBudget(options, state) : undefined
  if (exceeded) return exceeded
  await answerCalls(options, state, others)
  const finished = await answerFinishes(options, state, finishes)
  if (finished) return finished
  return (others.length ? undefined : overBudget(options, state)) ?? guard(options, state, memory, calls)
}

const hooksOf = (options: Options) => options.hooks ?? []
const contextOf = (options: Options, step: number): Hooks.Context => ({
  runID: options.runID,
  agent: options.agent,
  step,
  signal: options.signal,
})

/** A reply without tool calls: the answer, unless the agent needs a `finish` call or a hook sends it back. */
async function stop(
  options: Options,
  state: State,
  memory: Memory,
  message: Model.AssistantMessage,
): Promise<StepOutcome> {
  if (options.output) {
    state.messages.push({
      role: "user",
      content: `Give your final answer by calling the \`${FINISH}\` tool. A plain text reply does not end the run.`,
    })
    return { kind: "continue" }
  }
  if (memory.continues >= MAX_CONTINUES) return { kind: "done" }
  const again = await Hooks.onStop(hooksOf(options), message.content ?? "", contextOf(options, state.steps))
  if (!again) return { kind: "done" }
  memory.continues++
  options.publish({
    type: "hook.applied",
    step: state.steps,
    hook: again.hook,
    action: "continued",
    message: again.text,
  })
  state.messages.push({ role: "user", content: again.text })
  return { kind: "continue" }
}

/** Ends the run when a limit in `options.budget` is passed. Cost is only checked when the model has a price. */
function overBudget(options: Options, state: State): StepOutcome | undefined {
  const budget = options.budget
  if (!budget) return undefined
  const tokens = state.usage.total
  if (budget.maxTokens !== undefined && tokens > budget.maxTokens) {
    options.publish({
      type: "budget.exceeded",
      step: state.steps,
      limit: "tokens",
      used: tokens,
      max: budget.maxTokens,
    })
    return {
      kind: "budget",
      message: `Stopped: the run used ${tokens} tokens, over its budget of ${budget.maxTokens}.`,
    }
  }
  const cost = Pricing.cost(state.usage, options.price)
  if (budget.maxCostUsd !== undefined && cost !== undefined && cost > budget.maxCostUsd) {
    options.publish({ type: "budget.exceeded", step: state.steps, limit: "cost", used: cost, max: budget.maxCostUsd })
    return {
      kind: "budget",
      message: `Stopped: the run cost $${cost.toFixed(4)}, over its budget of $${budget.maxCostUsd}.`,
    }
  }
  return undefined
}

function definitions(options: Options): Model.ToolDefinition[] {
  const output = options.output
  return [
    ...options.tools.definitions(),
    ...(output
      ? [
          {
            name: FINISH,
            description: output.description ?? "Call this with your final answer. It ends the run.",
            parameters: output.parameters,
            strict: true,
          },
        ]
      : []),
  ]
}

/**
 * Compacts if due, then makes the one model call of the step and records its reply. With `publishEphemeral` and a
 * model that has `stream`, the call streams and each text delta is published live (never stored).
 */
async function generate(options: Options, state: State, memory: Memory) {
  if (options.compaction) {
    const compacted = await Compaction.compact(state.messages, options.model, {
      ...options.compaction,
      measured: memory.measured,
      signal: options.signal,
    })
    if (compacted) {
      state.messages = compacted.messages
      memory.measured = undefined
      options.publish({ type: "context.compacted", removedMessages: compacted.removed })
    }
  }

  const sent = state.messages.length
  const request = await Hooks.beforeModel(
    hooksOf(options),
    {
      messages: state.messages,
      tools: definitions(options),
      signal: options.signal,
      onRetry: (retry) => options.publish({ type: "model.retried", step: state.steps, ...retry }),
    },
    contextOf(options, state.steps),
  )
  const model = options.model
  const response =
    options.publishEphemeral && model.stream
      ? await model.stream(request, (delta) =>
          options.publishEphemeral?.({ type: "text.delta", step: state.steps, delta }),
        )
      : await model.generate(request)
  if (response.usage) {
    state.usage = TokenUsage.add(state.usage, response.usage)
    memory.measured = { tokens: response.usage.input, messageCount: sent }
  }
  // Push the reply back unchanged, toolCalls included: the API rejects a tool result without its call.
  state.messages.push(response.message)
  options.publish({
    type: "step.finished",
    step: state.steps,
    text: response.message.content,
    finishReason: response.finishReason,
    usage: response.usage,
  })
  await Hooks.afterModel(hooksOf(options), response, contextOf(options, state.steps))
  return response
}

/**
 * Permission is asked one call at a time, in the order the model asked. Consecutive approved read-only calls
 * run together; anything else waits for them first. Results always enter the history in call order.
 */
async function answerCalls(options: Options, state: State, calls: Model.ToolCall[]) {
  const batch: Running[] = []
  const flush = async () => {
    for (const running of batch.splice(0)) await finish(options, state, running)
  }

  for (const call of calls) {
    if (options.signal?.aborted) {
      await flush()
      await finish(options, state, cancelled(options, state.steps, call))
      continue
    }
    const approved = await begin(options, state.steps, call)
    if (approved.parallel) {
      batch.push(start(approved))
      continue
    }
    // Anything that may change things starts only once the read-only calls before it have finished.
    await flush()
    await finish(options, state, start(approved))
  }
  await flush()
}

type Running = {
  call: Model.ToolCall
  started: number
  outcome: Promise<Tool.Outcome>
  parallel: boolean
  /** False for calls cancelled before they started: `afterTool` hooks never saw the call. */
  hooked: boolean
}

/** A call that passed hooks, parsing and permission (or was refused), not yet started. */
type Approved = Omit<Running, "outcome" | "started"> & { run: () => Promise<Tool.Outcome> }

function start(approved: Approved): Running {
  const { run, ...rest } = approved
  return { ...rest, started: performance.now(), outcome: run() }
}

/**
 * Publishes `tool.called`, runs `beforeTool` hooks, parses, asks permission, and starts the tool unless it was
 * refused. Hooks see the call first, so a rewrite is what gets parsed, checked and run.
 */
async function begin(options: Options, step: number, original: Model.ToolCall): Promise<Approved> {
  const call = original
  options.publish({
    type: "tool.called",
    step,
    callID: call.id,
    tool: call.name,
    arguments: call.arguments,
  })
  const hooked = await Hooks.beforeTool(hooksOf(options), call, contextOf(options, step))
  hooked.rewrote.forEach((hook) =>
    options.publish({ type: "hook.applied", step, hook, action: "rewrote", callID: call.id }),
  )
  const refused = (outcome: Tool.Outcome): Approved => ({
    call: hooked.call,
    run: () => Promise.resolve(outcome),
    parallel: false,
    hooked: true,
  })
  if (hooked.denied) {
    const { hook, message } = hooked.denied
    options.publish({ type: "hook.applied", step, hook, action: "denied", callID: call.id, message })
    return refused({ output: `Denied by ${hook}: ${message}`, isError: true })
  }

  const prepared = options.tools.prepare(hooked.call.name, hooked.call.arguments)
  if ("error" in prepared) return refused(Tool.failure(prepared.error))
  const decision = await options.permission.ask({
    runID: options.runID,
    callID: call.id,
    tool: prepared.tool.name,
    resources: prepared.resources,
    arguments: hooked.call.arguments,
  })
  if (!decision.allowed && decision.reason === "denied") {
    return refused(
      Tool.failure(
        `The permission policy does not allow ${prepared.tool.name} on ${prepared.resources.join(", ") || "this input"}.`,
      ),
    )
  }
  if (!decision.allowed) {
    return refused({
      output: decision.message ? `The user rejected this action: ${decision.message}` : REJECTED,
      isError: false,
    })
  }
  const run = () =>
    options.tools.execute(prepared, {
      runID: options.runID,
      callID: call.id,
      signal: options.signal,
      agent: options.agent,
      step,
      progress: (message) => options.publishEphemeral?.({ type: "tool.progress", step, callID: call.id, message }),
    })
  return { call: hooked.call, run, parallel: prepared.tool.readOnly === true, hooked: true }
}

function cancelled(options: Options, step: number, call: Model.ToolCall): Running {
  options.publish({
    type: "tool.called",
    step,
    callID: call.id,
    tool: call.name,
    arguments: call.arguments,
  })
  return {
    call,
    started: performance.now(),
    outcome: Promise.resolve({ output: CANCELLED, isError: false }),
    parallel: false,
    hooked: false,
  }
}

async function finish(options: Options, state: State, running: Running) {
  const executed = await running.outcome
  const replaced = running.hooked
    ? await Hooks.afterTool(hooksOf(options), running.call, executed, contextOf(options, state.steps))
    : { outcome: executed, replacedBy: [] }
  replaced.replacedBy.forEach((hook) =>
    options.publish({ type: "hook.applied", step: state.steps, hook, action: "replaced", callID: running.call.id }),
  )
  const settled = replaced.outcome
  const outcome = options.toolOutputMaxChars
    ? { ...settled, output: Tool.truncate(settled.output, options.toolOutputMaxChars) }
    : settled
  options.publish({
    type: "tool.finished",
    step: state.steps,
    callID: running.call.id,
    tool: running.call.name,
    output: outcome.output,
    isError: outcome.isError,
    durationMs: Math.round(performance.now() - running.started),
  })
  state.toolCalls++
  if (outcome.isError) state.toolErrors++
  state.messages.push({ role: "tool", callID: running.call.id, content: outcome.output })
}

/**
 * Answers the `finish` calls of a reply, after its other calls. The first one that passes the schema ends the run;
 * later ones are told the run is over. An invalid one is a tool error the model can fix. Not subject to permission
 * or tool hooks: it changes nothing outside the run.
 */
async function answerFinishes(
  options: Options,
  state: State,
  calls: Model.ToolCall[],
): Promise<StepOutcome | undefined> {
  const output = options.output
  if (!output) return undefined
  let accepted: { data: unknown } | undefined
  for (const call of calls) {
    const started = performance.now()
    options.publish({
      type: "tool.called",
      step: state.steps,
      callID: call.id,
      tool: call.name,
      arguments: call.arguments,
    })
    const outcome = await settleFinish(options, output, call, accepted !== undefined)
    if ("data" in outcome && !accepted) accepted = { data: outcome.data }
    const result = "data" in outcome ? { output: "Finished.", isError: false } : outcome
    options.publish({
      type: "tool.finished",
      step: state.steps,
      callID: call.id,
      tool: call.name,
      output: result.output,
      isError: result.isError,
      durationMs: Math.round(performance.now() - started),
    })
    state.toolCalls++
    if (result.isError) state.toolErrors++
    state.messages.push({ role: "tool", callID: call.id, content: result.output })
  }
  if (!accepted) return undefined
  state.output = accepted.data
  return { kind: "finished", answer: JSON.stringify(accepted.data) }
}

async function settleFinish(
  options: Options,
  output: Agent.Output,
  call: Model.ToolCall,
  alreadyFinished: boolean,
): Promise<Tool.Outcome | { data: unknown }> {
  if (alreadyFinished) return { output: "Ignored: the run already finished with an earlier call.", isError: false }
  if (options.signal?.aborted) return { output: CANCELLED, isError: false }
  const json = parse(call.arguments)
  if (typeof json === "string") return Tool.failure(`Arguments for '${FINISH}' are not valid JSON.`)
  const parsed = output.schema.safeParse(json)
  if (parsed.success) return { data: parsed.data }
  const details = parsed.error.issues.map((issue) => `${issue.path.join(".") || "input"}: ${issue.message}`)
  return Tool.failure(`Invalid arguments for '${FINISH}': ${details.join("; ")}.`)
}

/** Counts identical steps in a row: a nudge at the limit, a stop at twice the limit. */
function guard(options: Options, state: State, memory: Memory, calls: Model.ToolCall[]): StepOutcome {
  if (!options.repeatLimit) return { kind: "continue" }
  const signature = signatureOf(calls)
  memory.repeats = signature === memory.signature ? memory.repeats + 1 : 1
  memory.signature = signature

  if (memory.repeats >= options.repeatLimit * 2) {
    options.publish({ type: "loop.detected", step: state.steps, repeats: memory.repeats, action: "stopped" })
    return { kind: "looped" }
  }
  if (memory.repeats === options.repeatLimit) {
    options.publish({ type: "loop.detected", step: state.steps, repeats: memory.repeats, action: "nudged" })
    state.messages.push({
      role: "user",
      content: `You have made the same tool calls ${memory.repeats} times in a row with the same arguments. Change your approach, or give your final answer now.`,
    })
  }
  return { kind: "continue" }
}

function signatureOf(calls: Model.ToolCall[]) {
  return calls
    .map((call) => `${call.name}${canonical(parse(call.arguments))}`)
    .sort()
    .join("\n")
}

function parse(raw: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    return raw
  }
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "undefined"
  const entries = Object.entries(value)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`)
  return `{${entries.join(",")}}`
}

function lastText(messages: Model.Message[]) {
  const last = messages.at(-1)
  return last?.content ?? ""
}
