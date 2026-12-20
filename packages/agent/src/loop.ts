export * as Loop from "./loop"

import { z } from "zod"

import type { Event } from "@xone/contracts/event"
import type { Knowledge } from "@xone/contracts/knowledge"
import { Presentation } from "@xone/contracts/presentation"
import type { Run } from "@xone/contracts/run"
import { TokenUsage } from "@xone/contracts/token-usage"

import type { Agent } from "./agent"
import { Compaction } from "./compaction"
import type { Connection } from "./connection"
import { Model } from "./model"
import { Output } from "./output"
import { Permission } from "./permission"
import { Prompts } from "./prompts"
import type { Store } from "./store"
import { Tool } from "./tool"

export interface Options {
  runID: string
  /** Name of the agent running, recorded on `run.started`. */
  agent: string
  /** ID of the running agent, for tools that scope by agent. */
  agentID?: string
  /** Signed-in user who started the run, when there is one. */
  userID?: string
  /** Effective long-term memory settings for the running agent. */
  memory?: { scope: "user" | "user_agent" | "none"; readOnly?: boolean }
  /** Knowledge base IDs the running agent's knowledge tools may search, when it has any. */
  knowledgeBases?: readonly string[]
  task: string
  /** Artifact IDs attached to the task, included in the first user message as content parts. */
  attachmentIDs?: readonly string[]
  /** Reads workspace attachments by artifact ID for content parts and adapters. */
  attachments?: Model.AttachmentSource
  model: Model.Info
  tools: Tool.Registry
  permission: Permission.Gate
  /** Connect asks pause a tool call like a permission ask. Without it, tools cannot ask for connections. */
  connection?: Connection.Gate
  /** Safety net: the model decides when it is done, this decides when it must stop. */
  maxSteps: number
  /** Compact the history once the last request used more than `triggerTokens` input tokens. Off when unset. */
  compaction?: { triggerTokens: number; keepRecent: number }
  /** Longest tool output the model sees, head and tail kept. Off when unset. */
  toolOutputMaxChars?: number
  /** Nudge the model after this many identical steps in a row, stop the run at twice that. Off when unset. */
  repeatLimit?: number
  systemPrompt?: string
  budget?: Agent.Budget
  /**
   * Usage of delegated child runs finished so far, which is folded into this run's recorded total. Budget checks add
   * it to the open run's own usage. Defaults to zero.
   */
  delegatedUsage?: () => TokenUsage.Info
  /** Platform cost quotas for this run's user and agent, checked at start and between steps. */
  quotas?: {
    user?: { daily?: number; monthly?: number }
    agent?: { daily?: number; monthly?: number }
  }
  /**
   * Recorded cost already spent for a scope since `since` (ISO), excluding the current run. The loop adds the open
   * run's own cost. Defaults to zero when unset.
   */
  quotaSpent?: (input: { scope: "user" | "agent"; since: string }) => Promise<number>
  /** Clock for quota day/month windows. Defaults to the current time. */
  now?: () => Date
  /** Earlier conversation (a session's previous run), without its system prompt. Goes before the task. */
  history?: Model.Message[]
  /** Continue an interrupted run from its last checkpoint instead of starting from the task. */
  resume?: Checkpoint
  /** Called, and awaited, with what is needed to resume: after the reply, each tool result and each step. */
  checkpoint?: (snapshot: Checkpoint) => unknown
  /** Live-only events (text deltas). Never stored. */
  publishEphemeral?: (input: Event.EphemeralInput) => void
  /** Awaited, so nothing happens before the record of what led to it is stored. */
  publish: (input: Event.Input) => unknown
  /** Follow-up messages queued for this run since the last step; taken and appended before the next step. */
  takeQueued?: () => string[]
  /** Declared output contract: structured result schema and/or expected workspace files. */
  output?: Agent.Info["output"]
  /** Files currently in the run's session workspace, for declared output file checks. */
  workspaceFiles?: () => Promise<readonly { filename: string; mediaType?: string }[]>
  /** Overrides a prepared tool's effect when the effect depends on the parsed input (such as `task`). */
  effectOf?: (prepared: Tool.Prepared) => Tool.Effect
  /** Continues an unanswered call from stored state on resume; undefined uses the default `INTERRUPTED` handling. */
  resumeCall?: (call: Model.ToolCall, step: number) => Promise<Tool.Outcome | undefined>
  /** The outcome of a tool call that handed the run off, ending the run after this reply's calls. */
  handoff?: (callID: string) => Handoff | undefined
  signal?: AbortSignal
}

/** What a `handoff` call replaces its run with: the child run's final status and answer. */
export type Handoff = { status: Run.Status; answer: string }

/** An `unsafe` call whose execution began before its result reached a checkpoint. */
export interface StartedCall {
  step: number
  callID: string
}

/** Everything needed to continue a run after its process died. */
export interface Checkpoint {
  messages: Model.Message[]
  steps: number
  toolCalls: number
  toolErrors: number
  usage: TokenUsage.Info
  visual?: Visual
  /** Unsafe calls whose side effect may already have happened without a recorded result. */
  started?: StartedCall[]
  /** The validated structured result submitted with `submit_result`. */
  result?: { value: unknown }
  /** Invalid structured-result submissions so far; the run fails after the second. */
  invalidSubmissions?: number
  lastSubmissionError?: string
  /** Source passages returned by successful knowledge tool calls, oldest first, without duplicates. */
  citations?: Knowledge.Citation[]
  /** The model was already told it must call `submit_result` before finishing. */
  submissionNudged?: boolean
  /** The model was already told a required declared output file is missing. */
  outputFilesNudged?: boolean
}

type Submission = { valid: true; value: unknown } | { valid: false; error: string }
type DeclaredFile = NonNullable<NonNullable<Agent.Info["output"]>["files"]>[number]
type Completion =
  { kind: "done"; presentation?: Presentation.Info; output?: unknown; warnings?: string[] } | { kind: "continue" }

/** A run may show a single result, never select an arbitrary winner among multiple results. */
type Visual = ({ kind: "single"; tool: string } & Tool.Visual) | { kind: "withheld" }

export const REJECTED = "The user rejected this action."
export const INTERRUPTED =
  "Interrupted: the process restarted before this call finished. Call it again if it is still needed."
export const CANCELLED = "Cancelled: the run was cancelled before this call ran."
export const NOT_RUN = "Not run: the previous run ended before this call was answered."

export const ASK_USER = "ask_user"
export const AskUserInput = z.object({
  question: z.string().trim().min(1).max(2000).describe("The question to ask the person."),
  choices: z
    .array(z.string().trim().min(1))
    .max(20)
    .nullish()
    .describe("Optional short list of answers to choose from."),
})
const askUserDefinition = Tool.definition(
  Tool.define({
    name: ASK_USER,
    description:
      "Ask the person a question and wait for their answer. Use it when you need a decision or information you cannot get another way. Give choices when the answer is one of a few options.",
    input: AskUserInput,
    effect: "read",
    execute: async () => {
      throw new globalThis.Error("ask_user is answered by the loop")
    },
  }),
)

/**
 * The agent loop. Each step is one model call; every tool call it asks for is answered, matched by ID,
 * before the next step. Ends when the model stops calling tools, the step limit is hit, the run is
 * cancelled, the model repeats itself, a budget runs out or a model call fails. The caller records the outcome
 * and announces `run.finished`.
 */
export async function execute(options: Options): Promise<Store.Outcome> {
  const resumed = options.resume ? await resume(options, options.resume) : undefined
  const state: State = resumed
    ? resumed.state
    : {
        messages: [
          { role: "system", content: options.systemPrompt ?? Prompts.DEFAULT_SYSTEM },
          ...history(options.history ?? []),
          { role: "user", content: await taskContent(options) },
        ],
        usage: TokenUsage.empty(),
        steps: 0,
        toolCalls: 0,
        toolErrors: 0,
      }
  const memory: Memory = { repeats: 0 }
  if (!options.resume) {
    await options.publish({ type: "run.started", task: options.task, agent: options.agent, model: options.model.id })
  }
  const end = (
    status: Run.Status,
    answer: string,
    extra?: { presentation?: Presentation.Info; output?: unknown; warnings?: string[] },
  ): Store.Outcome => {
    const { visual, result, invalidSubmissions, lastSubmissionError, submissionNudged, outputFilesNudged, ...record } =
      state
    void result
    void invalidSubmissions
    void lastSubmissionError
    void submissionNudged
    void outputFilesNudged
    return {
      status,
      answer,
      ...record,
      ...(extra?.presentation && { presentation: extra.presentation }),
      ...(extra && "output" in extra ? { output: extra.output } : {}),
      ...(extra?.warnings?.length ? { warnings: extra.warnings } : {}),
    }
  }
  if (resumed?.handoff !== undefined) return end(resumed.handoff.status, resumed.handoff.answer)
  if (resumed?.state.result !== undefined) {
    const finished = await checkCompletion(options, state, undefined)
    if (finished.kind === "done") return end("completed", lastText(state.messages), finished)
  }

  while (state.steps < options.maxSteps) {
    if (options.signal?.aborted) return end("aborted", "The run was cancelled.")
    // Also covers the start of the run (step 0): no model call starts once a quota is already over.
    const quota = await overQuota(options, state)
    if (quota) return end("budget_exceeded", quota.message)
    await appendQueued(options, state)
    state.steps++
    const outcome = await step(options, state, memory)
    if (outcome.kind !== "failed") await options.checkpoint?.(snapshot(state))
    if (options.signal?.aborted) return end("aborted", "The run was cancelled.")
    if (outcome.kind === "done") {
      // A message that arrived while the model was finishing still gets a next step.
      if (await appendQueued(options, state)) continue
      const finished = await checkCompletion(options, state, outcome.presentation)
      if (finished.kind === "continue") continue
      return end("completed", lastText(state.messages), finished)
    }
    if (outcome.kind === "handoff") return end(outcome.status, outcome.answer)
    if (outcome.kind === "budget") return end("budget_exceeded", outcome.message)
    if (outcome.kind === "continue") continue
    if (outcome.kind === "looped") {
      return end(
        "looped",
        `Stopped after the model repeated the same tool calls ${memory.repeats} times in a row. Try rephrasing the task or give more detail.`,
      )
    }
    // The store may be what failed. The outcome still reaches the caller, which records it once the store is back.
    await Promise.resolve(options.publish({ type: "run.failed", message: outcome.message })).catch(() => undefined)
    return end("failed", `The run failed: ${outcome.message}`)
  }
  return end(
    "max_steps",
    `Stopped after ${options.maxSteps} steps without a final answer. Try a narrower task or raise maxSteps.`,
  )
}

/**
 * The end-of-run checks: declared output files and the structured result. A missing required file is reported to the
 * model once before the run is allowed to complete with a warning.
 */
async function checkCompletion(
  options: Options,
  state: State,
  presentation: Presentation.Info | undefined,
): Promise<Completion> {
  const declared = options.output?.files ?? []
  const required = declared.filter((file) => file.required)
  if (!required.length)
    return {
      kind: "done",
      ...(presentation ? { presentation } : {}),
      ...(state.result === undefined ? {} : { output: state.result.value }),
    }
  const files = (await options.workspaceFiles?.().catch(() => [])) ?? []
  const missing = required.filter((file) => !satisfied(file, files))
  if (!missing.length)
    return {
      kind: "done",
      ...(presentation ? { presentation } : {}),
      ...(state.result === undefined ? {} : { output: state.result.value }),
    }
  if (!state.outputFilesNudged) {
    state.outputFilesNudged = true
    state.messages.push({
      role: "user",
      content:
        `This run is still missing required output file(s): ${missing.map(describeRequired).join("; ")}. ` +
        "Write them with write_file, then finish.",
    })
    return { kind: "continue" }
  }
  return {
    kind: "done",
    ...(presentation ? { presentation } : {}),
    ...(state.result === undefined ? {} : { output: state.result.value }),
    warnings: missing.map((file) => `Required output file '${file.name}' is missing.`),
  }
}

function satisfied(file: DeclaredFile, files: readonly { filename: string; mediaType?: string }[]) {
  const found = files.find((candidate) => candidate.filename === file.name)
  if (!found) return false
  if (!file.mediaType) return true
  return mediaTypeBase(found.mediaType ?? "") === mediaTypeBase(file.mediaType)
}

function mediaTypeBase(value: string) {
  return value.split(";", 1)[0]!.trim().toLowerCase()
}

function describeRequired(file: DeclaredFile) {
  return file.mediaType ? `'${file.name}' (${file.mediaType})` : `'${file.name}'`
}

/** Appends follow-up messages queued since the last step and checkpoints them before the next model call. */
async function appendQueued(options: Options, state: State): Promise<boolean> {
  const queued = options.takeQueued?.() ?? []
  if (!queued.length) return false
  for (const content of queued) state.messages.push({ role: "user", content })
  await options.checkpoint?.(snapshot(state))
  return true
}

/** The task as plain text, or text followed by image and file parts when the run carries attachments. */
async function taskContent(options: Options): Promise<Model.UserMessage["content"]> {
  if (!options.attachmentIDs?.length) return options.task
  const parts: Model.Part[] = [{ type: "text", text: options.task }]
  for (const artifactID of options.attachmentIDs) {
    const info = await options.attachments?.info(options.runID, artifactID)
    if (!info) throw new Error(`Attachment '${artifactID}' was not found in this session workspace.`)
    parts.push(
      info.mediaType.startsWith("image/")
        ? { type: "image", artifactID, filename: info.filename, mediaType: info.mediaType }
        : { type: "file", artifactID, filename: info.filename, mediaType: info.mediaType },
    )
  }
  return parts
}

/**
 * A session's earlier conversation, without system prompts. A run that ended mid-step (budget, failure) can
 * leave tool calls without results, which providers reject, so those get a result here.
 */
function history(messages: Model.Message[]): Model.Message[] {
  const kept = messages.filter((message) => message.role !== "system")
  return [...kept, ...interrupted(kept, NOT_RUN)]
}

/** Results for the tool calls of the last assistant message that have none: the run ended while they ran. */
function interrupted(messages: Model.Message[], content = INTERRUPTED): Model.ToolMessage[] {
  return unanswered(messages).map((call) => ({ role: "tool", callID: call.id, content }))
}

function unanswered(messages: Model.Message[]): Model.ToolCall[] {
  const index = messages.findLastIndex((message) => message.role === "assistant")
  const last = messages[index]
  if (last?.role !== "assistant") return []
  const answered = new Set(
    messages.slice(index + 1).flatMap((message) => (message.role === "tool" ? [message.callID] : [])),
  )
  return Model.toolCalls(last).filter((call) => !answered.has(call.id))
}

/**
 * The state to continue from after the process died. Checkpoints are taken after the model's reply and after each
 * tool result, so only the calls that were running or waiting for approval at the crash lack a result. Each one is
 * answered with `INTERRUPTED` and reported, so the trace does not show it running forever, except an `unsafe` call
 * with a started marker (its side effect may already have happened, so it asks permission again before running), a
 * child run the engine can continue from its checkpoint, or a call whose output ended in a handoff.
 */
async function resume(options: Options, checkpoint: Checkpoint): Promise<{ state: State; handoff?: Handoff }> {
  const calls = unanswered(checkpoint.messages)
  await options.publish({
    type: "run.resumed",
    fromStep: checkpoint.steps,
    interruptedCalls: calls.map((call) => call.id),
  })
  const state = structuredClone(checkpoint)
  let handoff: Handoff | undefined
  const mark = (callID: string) => {
    const ended = options.handoff?.(callID)
    if (ended !== undefined) handoff = ended
  }
  for (const call of calls) {
    if (call.name === ASK_USER) {
      await finish(options, state, askUserRunning(options, checkpoint.steps, call))
      continue
    }
    const continued = await options.resumeCall?.(call, checkpoint.steps)
    if (continued) {
      await finish(options, state, resumedRunning(options, call, continued))
      mark(call.id)
      continue
    }
    if (isStarted(state, checkpoint.steps, call.id) && (await retryUnsafe(options, state, checkpoint.steps, call))) {
      mark(call.id)
      continue
    }
    await options.publish({
      type: "tool.finished",
      step: checkpoint.steps,
      callID: call.id,
      tool: call.name,
      output: INTERRUPTED,
      isError: true,
      durationMs: 0,
    })
    state.toolCalls++
    state.toolErrors++
    selectVisual(state, call.name)
    state.messages.push({ role: "tool", callID: call.id, content: INTERRUPTED })
    clearStarted(state, checkpoint.steps, call.id)
  }
  return handoff === undefined ? { state } : { state, handoff }
}

/**
 * Retries an unsafe call that may have run before the crash. It always asks a person, even when the policy or a
 * saved approval would allow the tool, because repeating an effect is the decision being made. Returns false when
 * the tool can no longer be prepared, so the caller falls back to `INTERRUPTED`.
 */
async function retryUnsafe(options: Options, state: State, step: number, call: Model.ToolCall): Promise<boolean> {
  const prepared = options.tools.prepare(call.name, call.arguments)
  if ("error" in prepared) return false
  // A reconfirming gate asks even when the policy allows, keeps any deny in the governing ruleset, and ignores
  // saved, remembered and `always` approvals.
  const gate = options.permission.reconfirm(prepared.tool.name)
  const decision = await gate.ask(
    {
      runID: options.runID,
      callID: call.id,
      tool: prepared.tool.name,
      resources: prepared.resources,
      arguments: call.arguments,
      effect: options.effectOf?.(prepared) ?? Tool.effectOf(prepared.tool),
    },
    options.signal,
  )
  const approval: Approval = decision.allowed ? "allowed" : decision.reason === "denied" ? "denied" : "rejected"
  const edited = decision.allowed ? withEdit(options, prepared, decision) : prepared
  const invalid = "error" in edited
  const audit: Audit = {
    pin: invalid ? prepared.tool.pin : edited.tool.pin,
    resources: invalid ? prepared.resources : edited.resources,
    approval,
  }
  const running: Running = {
    call,
    started: performance.now(),
    parallel: false,
    effect: invalid ? Tool.effectOf(prepared.tool) : (options.effectOf?.(edited) ?? Tool.effectOf(edited.tool)),
    audit,
    outcome: decision.allowed
      ? invalid
        ? Promise.resolve(Tool.failure(`Edited arguments are invalid: ${edited.error}`))
        : options.tools.execute(edited, {
            runID: options.runID,
            callID: call.id,
            idempotencyKey: `${options.runID}:${call.id}`,
            step,
            signal: options.signal,
          })
      : Promise.resolve(
          decision.reason === "denied"
            ? Tool.failure(
                `The permission policy does not allow ${prepared.tool.name} on ${prepared.resources.join(", ") || "this input"}.`,
              )
            : {
                output: decision.message ? `The user rejected this action: ${decision.message}` : REJECTED,
                isError: false,
              },
        ),
  }
  await finish(options, state, running)
  return true
}

/** Re-parses a call when the person edited its arguments before allowing it. */
function withEdit(
  options: Options,
  prepared: Tool.Prepared,
  decision: { allowed: true; arguments?: string },
): Tool.Prepared | { error: string } {
  if (decision.arguments === undefined) return prepared
  return options.tools.prepare(prepared.tool.name, decision.arguments)
}

function isStarted(state: State, step: number, callID: string): boolean {
  return (state.started ?? []).some((entry) => entry.step === step && entry.callID === callID)
}

function clearStarted(state: State, step: number, callID: string) {
  if (!state.started?.length) return
  const remaining = state.started.filter((entry) => entry.step !== step || entry.callID !== callID)
  if (remaining.length) state.started = remaining
  else delete state.started
}

function snapshot(state: State): Checkpoint {
  return structuredClone(state)
}

type State = Checkpoint
/** What the loop remembers between steps that is not part of the recorded outcome. */
type Memory = {
  measured?: { tokens: number; messageCount: number }
  signature?: string
  repeats: number
}
type StepOutcome =
  | { kind: "done"; presentation?: Presentation.Info }
  | ({ kind: "handoff" } & Handoff)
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
  const { response, presentation } = await generate(options, state, memory)
  const calls = Model.toolCalls(response.message)
  // The budget only stops more work: a final answer always completes the run.
  if (calls.length === 0) {
    if (options.output?.schema && state.result === undefined) {
      if (!state.submissionNudged) {
        state.submissionNudged = true
        state.messages.push({
          role: "user",
          content:
            `This run requires a structured result. Call the '${Output.SUBMIT_RESULT}' tool with a JSON object ` +
            "matching the declared output schema before finishing.",
        })
        return { kind: "continue" }
      }
      return {
        kind: "failed",
        message: `The model finished without calling '${Output.SUBMIT_RESULT}' with a valid result.`,
      }
    }
    return { kind: "done", presentation }
  }
  // A crash from here on resumes with this reply instead of asking the model again.
  await options.checkpoint?.(snapshot(state))
  const exceeded = (await overBudget(options, state)) ?? (await overQuota(options, state))
  if (exceeded) return exceeded
  const handoff = await answerCalls(options, state, calls)
  if (handoff !== undefined) return { kind: "handoff", ...handoff }
  if (state.result !== undefined) return { kind: "done", presentation }
  if (options.output?.schema && (state.invalidSubmissions ?? 0) >= 2)
    return {
      kind: "failed",
      message: `The model did not submit a valid structured result: ${state.lastSubmissionError ?? "validation failed"}`,
    }
  return guard(options, state, memory, calls)
}

/** Ends the run when a limit in `options.budget` is passed. */
async function overBudget(options: Options, state: State): Promise<StepOutcome | undefined> {
  const budget = options.budget
  if (!budget) return undefined
  const usage = TokenUsage.add(state.usage, options.delegatedUsage?.() ?? TokenUsage.empty())
  const tokens = usage.total
  if (budget.maxTokens !== undefined && tokens > budget.maxTokens) {
    await options.publish({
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
  const cost = usage.cost
  if (budget.maxCost !== undefined && cost > budget.maxCost) {
    await options.publish({
      type: "budget.exceeded",
      step: state.steps,
      limit: "cost",
      used: cost,
      max: budget.maxCost,
    })
    return {
      kind: "budget",
      message: `Stopped: the run cost $${cost.toFixed(4)}, over its budget of $${budget.maxCost}.`,
    }
  }
  return undefined
}

/** Ends the run when the user's or the agent's daily/monthly cost quota is passed. */
async function overQuota(options: Options, state: State): Promise<{ kind: "budget"; message: string } | undefined> {
  if (!options.quotas) return undefined
  const now = options.now?.() ?? new Date()
  for (const scope of ["user", "agent"] as const) {
    if (scope === "user" && options.userID === undefined) continue
    const limits = options.quotas[scope]
    if (!limits) continue
    for (const window of ["day", "month"] as const) {
      const max = window === "day" ? limits.daily : limits.monthly
      if (max === undefined) continue
      const since = windowStart(window, now)
      const prior = options.quotaSpent ? await options.quotaSpent({ scope, since }) : 0
      const used = prior + state.usage.cost
      if (used > max) {
        await options.publish({
          type: "budget.exceeded",
          step: state.steps,
          limit: "quota",
          used,
          max,
        })
        return {
          kind: "budget",
          message: `Stopped: the ${scope} has spent $${used.toFixed(4)} this ${window}, over its quota of $${max}.`,
        }
      }
    }
  }
  return undefined
}

function windowStart(window: "day" | "month", now: Date): string {
  return window === "day"
    ? new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString()
    : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString()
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
      await options.publish({ type: "context.compacted", removedMessages: compacted.removed })
    }
  }

  const sent = state.messages.length
  const visual = state.visual?.kind === "single" && state.visual.fallback ? state.visual : undefined
  const definitions = options.tools.definitions()
  if (!options.tools.lookup(ASK_USER)) definitions.push(askUserDefinition)
  if (options.output?.schema && !options.tools.lookup(Output.SUBMIT_RESULT))
    definitions.push(Output.definition(options.output.schema))
  const request: Model.Request = {
    messages: visual
      ? [
          {
            role: "system",
            content: `The last usable visual result is from ${visual.tool}. If that result alone fully answers the user's request, reply with exactly ${Presentation.USE} and nothing else. If you need to ask a question, give a caveat, or include anything the card does not cover, reply in plain text without that marker.`,
          },
          ...state.messages,
        ]
      : state.messages,
    tools: definitions,
    signal: options.signal,
    ...(options.attachments
      ? {
          attachments: {
            read: (artifactID: string) => options.attachments!.read(options.runID, artifactID),
          },
        }
      : {}),
    onRetry: (retry) => options.publish({ type: "model.retried", step: state.steps, ...retry }),
  }
  const model = options.model
  // Buffer only the possible control reply. Ordinary text streams as soon as it differs.
  let prefix: string | undefined = ""
  const publishDelta = (delta: string) => options.publishEphemeral?.({ type: "text.delta", step: state.steps, delta })
  const response =
    options.publishEphemeral && model.stream
      ? await model.stream(request, (delta) => {
          if (prefix === undefined) return publishDelta(delta)
          prefix += delta
          if (Presentation.USE.startsWith(prefix)) return
          publishDelta(prefix)
          prefix = undefined
        })
      : await model.generate(request)
  const usage = response.usage ? TokenUsage.of(response.usage) : null
  if (usage) {
    state.usage = TokenUsage.add(state.usage, usage)
    memory.measured = { tokens: usage.input, messageCount: sent }
  }
  const { message } = response
  const control = message.content === Presentation.USE
  const final = Model.toolCalls(message).length === 0
  const selected = control && final && response.finishReason === "stop" ? visual : undefined
  const content = control
    ? final
      ? (selected?.fallback ?? "No single visual answer is available. Please try again.")
      : null
    : message.content
  if (prefix && !control) publishDelta(prefix)
  // Keep toolCalls intact, but never store the control reply as conversational text.
  state.messages.push({ ...message, content })
  await options.publish({
    type: "step.finished",
    step: state.steps,
    text: content,
    finishReason: response.finishReason,
    usage,
  })
  return { response, presentation: selected?.presentation }
}

/**
 * Permission is asked one call at a time, in the order the model asked. Consecutive approved read-only calls
 * run together; anything else waits for them first. Results always enter the history in call order.
 */
async function answerCalls(options: Options, state: State, calls: Model.ToolCall[]): Promise<Handoff | undefined> {
  const batch: Running[] = []
  let handoff: Handoff | undefined
  const record = (running: Running) => {
    const ended = options.handoff?.(running.call.id)
    if (ended !== undefined) handoff = ended
  }
  const flush = async () => {
    for (const running of batch.splice(0)) {
      await finish(options, state, running)
      record(running)
    }
  }

  for (const call of calls) {
    if (options.signal?.aborted) {
      await flush()
      await finish(options, state, await cancelled(options, state.steps, call))
      continue
    }
    const approved = await begin(options, state.steps, call)
    if (approved.parallel) {
      batch.push(start(approved))
      continue
    }
    // Anything that may change things starts only once the read-only calls before it have finished.
    await flush()
    if (approved.effect === "unsafe") {
      state.started = [...(state.started ?? []), { step: state.steps, callID: call.id }]
      await options.checkpoint?.(snapshot(state))
    }
    const running = start(approved)
    await finish(options, state, running)
    record(running)
  }
  await flush()
  return handoff
}

type Approval = "allowed" | "denied" | "rejected" | "none"
type Audit = { pin?: Tool.Info["pin"]; resources: string[]; approval: Approval }

type Running = {
  call: Model.ToolCall
  started: number
  outcome: Promise<Tool.Outcome>
  parallel: boolean
  /** Set only for a call that may execute; undefined for one refused before running. */
  effect?: Tool.Effect
  audit: Audit
  /** Set for a built-in `submit_result` call, applied to run state when the call finishes. */
  submission?: Submission
}

/** A call that passed parsing and permission (or was refused), not yet started. */
type Approved = Omit<Running, "outcome" | "started"> & { run: () => Promise<Tool.Outcome> }

function start(approved: Approved): Running {
  const { run, ...rest } = approved
  return { ...rest, started: performance.now(), outcome: run() }
}

/** Publishes `tool.called`, parses, asks permission, and starts the tool unless it was refused. */
async function begin(options: Options, step: number, call: Model.ToolCall): Promise<Approved> {
  await options.publish({
    type: "tool.called",
    step,
    callID: call.id,
    tool: call.name,
    arguments: call.arguments,
  })
  const refused = (outcome: Tool.Outcome, audit: Audit = { resources: [], approval: "none" }): Approved => ({
    call,
    run: () => Promise.resolve(outcome),
    parallel: false,
    audit,
  })
  if (call.name === ASK_USER) {
    return {
      call,
      run: () => askUserOutcome(options, call),
      parallel: false,
      audit: { resources: [], approval: "none" },
    }
  }
  if (call.name === Output.SUBMIT_RESULT && options.output?.schema) {
    const { outcome, submission } = submitOutcome(options.output.schema, call.arguments)
    return {
      call,
      run: () => Promise.resolve(outcome),
      parallel: false,
      audit: { resources: [], approval: "none" },
      submission,
    }
  }
  const prepared = options.tools.prepare(call.name, call.arguments)
  if ("error" in prepared) return refused(Tool.failure(prepared.error), lookedUpAudit(options, call, false))
  const audit = { pin: prepared.tool.pin, resources: prepared.resources, approval: "none" as Approval }
  const decision = await options.permission.ask(
    {
      runID: options.runID,
      callID: call.id,
      tool: prepared.tool.name,
      resources: prepared.resources,
      arguments: call.arguments,
      effect: options.effectOf?.(prepared) ?? Tool.effectOf(prepared.tool),
    },
    options.signal,
  )
  if (!decision.allowed && decision.reason === "denied") {
    return refused(
      Tool.failure(
        `The permission policy does not allow ${prepared.tool.name} on ${prepared.resources.join(", ") || "this input"}.`,
      ),
      { ...audit, approval: "denied" },
    )
  }
  if (!decision.allowed) {
    return refused(
      {
        output: decision.message ? `The user rejected this action: ${decision.message}` : REJECTED,
        isError: false,
      },
      { ...audit, approval: "rejected" },
    )
  }
  const edited = withEdit(options, prepared, decision)
  if ("error" in edited)
    return refused(Tool.failure(`Edited arguments are invalid: ${edited.error}`), { ...audit, approval: "allowed" })
  const run = () =>
    options.tools.execute(edited, {
      runID: options.runID,
      callID: call.id,
      idempotencyKey: `${options.runID}:${call.id}`,
      step,
      ...(options.agentID === undefined ? {} : { agentID: options.agentID }),
      ...(options.userID === undefined ? {} : { userID: options.userID }),
      ...(options.memory === undefined ? {} : { memory: options.memory }),
      ...(options.knowledgeBases === undefined ? {} : { knowledgeBases: options.knowledgeBases }),
      publish: (event) => options.publish(event),
      signal: options.signal,
      ...(options.connection
        ? {
            connection: (need, signal) =>
              options.connection!.ask(
                {
                  runID: options.runID,
                  callID: call.id,
                  tool: prepared.tool.name,
                  arguments: call.arguments,
                  ...need,
                },
                signal ?? options.signal,
              ),
          }
        : {}),
    })
  const effect = options.effectOf?.(edited) ?? Tool.effectOf(edited.tool)
  return {
    call,
    run,
    parallel: effect === "read",
    effect,
    audit: { ...audit, resources: edited.resources, approval: "allowed" },
  }
}

const checkers = new WeakMap<object, ReturnType<typeof Output.compile>>()

function checkerFor(schema: Record<string, unknown>) {
  const cached = checkers.get(schema)
  if (cached) return cached
  const compiled = Output.compile(schema)
  checkers.set(schema, compiled)
  return compiled
}

/** A built-in `submit_result` call: validates its arguments against the declared output schema. */
function submitOutcome(
  schema: Record<string, unknown>,
  raw: string,
): { outcome: Tool.Outcome; submission: Submission } {
  const checker = checkerFor(schema)
  if ("error" in checker) {
    const error = `Output schema is invalid: ${checker.error}`
    return { outcome: Tool.failure(error), submission: { valid: false, error } }
  }
  const value = parse(raw)
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    const error = "Result must be a JSON object."
    return { outcome: Tool.failure(Output.invalid(error)), submission: { valid: false, error } }
  }
  const parsed = checker.parse(value)
  if (parsed.ok)
    return {
      outcome: { output: "Result submitted.", isError: false },
      submission: { valid: true, value: parsed.value },
    }
  const error = Output.invalid(parsed.error)
  return { outcome: Tool.failure(error), submission: { valid: false, error } }
}

/** A built-in `ask_user` call: waits for the person's answer through the gate, with the gate's timeout. */
function askUserOutcome(options: Options, call: Model.ToolCall): Promise<Tool.Outcome> {
  const parsed = AskUserInput.safeParse(parse(call.arguments))
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => `${issue.path.join(".") || "input"}: ${issue.message}`)
    return Promise.resolve(Tool.failure(`Invalid arguments for '${ASK_USER}': ${details.join("; ")}.`))
  }
  return options.permission
    .askQuestion(
      {
        runID: options.runID,
        callID: call.id,
        question: parsed.data.question,
        ...(parsed.data.choices?.length ? { choices: parsed.data.choices } : {}),
      },
      options.signal,
    )
    .then((result) => ({
      output:
        result.answer !== null
          ? result.answer
          : result.unattended
            ? Permission.UNATTENDED_ANSWER
            : result.timedOut
              ? "No answer: the user did not respond in time."
              : "No answer: the question was cancelled.",
      isError: false,
    }))
}

/** Re-asks an unanswered `ask_user` call during resume instead of closing it as interrupted. */
function askUserRunning(options: Options, step: number, call: Model.ToolCall): Running {
  return {
    call,
    started: performance.now(),
    outcome: askUserOutcome(options, call),
    parallel: false,
    audit: { resources: [], approval: "none" },
  }
}

/** Finishes an unanswered call resumed from stored state, such as a child run continued from its checkpoint. */
function resumedRunning(options: Options, call: Model.ToolCall, outcome: Tool.Outcome): Running {
  return {
    call,
    started: performance.now(),
    outcome: Promise.resolve(outcome),
    parallel: false,
    audit: lookedUpAudit(options, call, true),
  }
}

async function cancelled(options: Options, step: number, call: Model.ToolCall): Promise<Running> {
  await options.publish({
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
    audit: lookedUpAudit(options, call, true),
  }
}

function lookedUpAudit(options: Options, call: Model.ToolCall, includeResources: boolean): Audit {
  const tool = options.tools.lookup(call.name)
  if (!tool) return { resources: [], approval: "none" }
  if (!includeResources) return { ...(tool.pin ? { pin: tool.pin } : {}), resources: [], approval: "none" }
  const parsed = tool.input.safeParse(parse(call.arguments))
  const resources = parsed.success ? (tool.resources?.(parsed.data) ?? []) : []
  return { ...(tool.pin ? { pin: tool.pin } : {}), resources, approval: "none" }
}

async function finish(options: Options, state: State, running: Running) {
  const settled = await running.outcome
  const outcome = options.toolOutputMaxChars
    ? { ...settled, output: Tool.truncate(settled.output, options.toolOutputMaxChars) }
    : settled
  if (outcome.citations?.length) state.citations = mergeCitations(state.citations, outcome.citations)
  await options.publish({
    type: "tool.finished",
    step: state.steps,
    callID: running.call.id,
    tool: running.call.name,
    output: outcome.output,
    isError: outcome.isError,
    durationMs: Math.round(performance.now() - running.started),
    ...(running.audit.pin ? { pin: running.audit.pin } : {}),
    resources: running.audit.resources,
    approval: running.audit.approval,
    ...(outcome.citations?.length ? { citations: outcome.citations } : {}),
  })
  state.toolCalls++
  if (outcome.isError) state.toolErrors++
  if (running.submission) {
    if (running.submission.valid) state.result = { value: running.submission.value }
    else {
      state.invalidSubmissions = (state.invalidSubmissions ?? 0) + 1
      state.lastSubmissionError = running.submission.error
    }
  }
  selectVisual(state, running.call.name, outcome.visual)
  state.messages.push({ role: "tool", callID: running.call.id, content: outcome.output })
  clearStarted(state, state.steps, running.call.id)
  // A crash after this keeps the result: the call does not run again on resume.
  await options.checkpoint?.(snapshot(state))
}

function selectVisual(state: State, tool: string, visual?: Tool.Visual) {
  if (visual) {
    state.visual = state.visual ? { kind: "withheld" } : { kind: "single", tool, ...visual }
  } else if (state.visual?.kind === "single" && state.visual.tool === tool) {
    // A failed, interrupted or non-visual follow-up from the same producer supersedes its earlier result.
    state.visual = { kind: "withheld" }
  }
}

/** Counts identical steps in a row: a nudge at the limit, a stop at twice the limit. */
async function guard(options: Options, state: State, memory: Memory, calls: Model.ToolCall[]): Promise<StepOutcome> {
  if (!options.repeatLimit) return { kind: "continue" }
  const signature = signatureOf(calls)
  memory.repeats = signature === memory.signature ? memory.repeats + 1 : 1
  memory.signature = signature

  if (memory.repeats >= options.repeatLimit * 2) {
    await options.publish({ type: "loop.detected", step: state.steps, repeats: memory.repeats, action: "stopped" })
    return { kind: "looped" }
  }
  if (memory.repeats === options.repeatLimit) {
    await options.publish({ type: "loop.detected", step: state.steps, repeats: memory.repeats, action: "nudged" })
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
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    if (message?.role === "assistant") return message.content ?? ""
  }
  return ""
}

/** Adds citations not already recorded for the same document passage, keeping first-seen order. */
function mergeCitations(
  existing: readonly Knowledge.Citation[] | undefined,
  incoming: readonly Knowledge.Citation[],
): Knowledge.Citation[] {
  const merged = [...(existing ?? [])]
  const seen = new Set(merged.map((citation) => `${citation.documentID}:${citation.chunkIndex}`))
  for (const citation of incoming) {
    const key = `${citation.documentID}:${citation.chunkIndex}`
    if (seen.has(key)) continue
    seen.add(key)
    merged.push(citation)
  }
  return merged
}
