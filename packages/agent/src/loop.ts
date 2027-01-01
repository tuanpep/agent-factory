export * as Loop from "./loop"

import { z } from "zod"

import { McpApp } from "@xone/contracts/mcp-app"
import type { ContextBudget } from "@xone/contracts/context-budget"
import type { Event } from "@xone/contracts/event"
import type { Knowledge } from "@xone/contracts/knowledge"
import type { Permission as PermissionContract } from "@xone/contracts/permission"
import { TOOL_NAMES } from "@xone/contracts/memory"
import { Presentation } from "@xone/contracts/presentation"
import type { Run } from "@xone/contracts/run"
import type { TaskList } from "@xone/contracts/task-list"
import type { Transform as TransformContract } from "@xone/contracts/transform"
import { Id } from "@xone/contracts/id"
import { Spend } from "@xone/contracts/spend"
import { TokenUsage } from "@xone/contracts/token-usage"

import type { Agent } from "./agent"
import { Compaction } from "./compaction"
import { Completion as Rules } from "./completion"
import { ContextSelect } from "./context-select"
import type { Connection } from "./connection"
import { Guard } from "./guard"
import { Guardrail } from "./guardrail"
import { Model } from "./model"
import { Output } from "./output"
import { Permission } from "./permission"
import { Prompts } from "./prompts"
import { Redact } from "./redact"
import { Screen } from "./screen"
import { Store } from "./store"
import { Tool } from "./tool"
import { Transform } from "./transform"
import { ResultTool } from "./tool/result"
import { TaskTool } from "./tool/task"
import { TasksTool } from "./tool/tasks"
import { Wait } from "./wait"
import type { Wait as WaitContract } from "@xone/contracts/wait"

/** The run's write records, bound to its owner and scope. See `Store.requestWrite` and the rest. */
export interface Writes {
  request(input: Omit<Store.WriteInput, "runID" | "scope">): Promise<Store.WriteClaim | undefined>
  move(id: string, from: readonly Run.WriteState[], to: Run.WriteState, detail?: string): Promise<Run.Write | undefined>
  dispatch(id: string): Promise<Store.WriteClaim | undefined>
  list(): Promise<Run.Write[]>
}

/** The run's stored tool results, bound to its owner. See `Store.saveResult` and the rest. */
export interface Results {
  save(input: Omit<Store.ResultInput, "runID">): Promise<{ kept: number; total: number } | undefined>
  read(id: string): Promise<Store.StoredResult | undefined>
  any(): Promise<boolean>
}

/** The session's task list, saved only while the run's owner holds it. */
export interface Tasks {
  get(): Promise<TaskList.Info | undefined>
  save(expectedRevision: number, value: TaskList.Value): Promise<Store.TaskListSave>
}

export interface Options {
  /**
   * The one tool call this run makes for an MCP app. The model is never called. `arguments` is unset on a resumed run,
   * which continues from its checkpoint.
   */
  direct?: { tool: string; arguments?: string }
  runID: string
  /** Name of the agent running, recorded on `run.started`. */
  agent: string
  /** ID of the running agent, for tools that scope by agent. */
  agentID?: string
  /** The caller's span, recorded on `run.started`. */
  traceLink?: Run.TraceLink
  /** Signed-in user who started the run, when there is one. */
  userID?: string
  /** Set when no person is there: tools read and write as this account, not as `userID`. */
  accountID?: string
  /** Effective long-term memory settings for the running agent. */
  memory?: {
    scope: "user" | "user_agent" | "none"
    readOnly?: boolean
    shared: { access: "none" | "read" | "read_write" }
  }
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
  /**
   * What the run may do now, read before a call is asked about and again right before it is sent. `refusal` stops the
   * call; `ruleset` is today's rules, which may only tighten the run's. `approvedBy` is who allowed the call.
   */
  authority?: (approvedBy?: string) => Promise<{ refusal?: string; ruleset?: PermissionContract.Ruleset }>
  /** The run's stored waits, read on resume to continue them. */
  storedWaits?: () => Promise<readonly WaitContract.Info[]>
  /** Cancels a wait that a continued call no longer needs. */
  closeWait?: (waitID: string) => Promise<unknown>
  /** Waits for the review or outside reply a tool declares. Without it, such a call is not sent. */
  hold?: (
    input: Pick<Wait.HoldInput, "callID" | "tool" | "kind" | "role" | "prompt" | "arguments" | "actions" | "schema">,
    binding: Wait.Binding,
  ) => Promise<WaitContract.Info>
  /** Connect asks pause a tool call like a permission ask. Without it, tools cannot ask for connections. */
  connection?: Connection.Gate
  /**
   * Records each call that writes before it is sent, and holds back what may already have been sent. Without it
   * (tests of the loop alone) nothing is recorded.
   */
  writes?: Writes
  /**
   * Keeps results too long for the model, or about to be cleared, and offers `read_result` once one is kept. Without
   * it a long result is only cut.
   */
  results?: Results
  /** Offers `update_tasks` and keeps the current list in the conversation. Unset for an agent without a task list. */
  tasks?: Tasks
  /** Safety net: the model decides when it is done, this decides when it must stop. */
  maxSteps: number
  /**
   * Compact the history once the last request used more than `triggerTokens` input tokens. Off when unset; without
   * `triggerTokens`, the trigger follows the model's context window (`Compaction.triggerFor`). `model` writes the
   * summary; when set, one is prepared from about 80% of the trigger.
   */
  compaction?: { triggerTokens?: number; keepRecent: number; model?: Model.Info }
  /**
   * The model's context window. When set, each request is chosen to fit it (see `ContextSelect`), the choice is
   * recorded, and the run stops before a call whose mandatory content cannot fit. Unset sends everything.
   */
  context?: ContextSelect.Window
  /** The recalled memories whose section `systemPrompt` holds, so they can be left out one by one. */
  preferences?: ContextSelect.Preference[]
  /** Parts of `systemPrompt` accounted apart from the other instructions. */
  promptSections?: Agent.Info["promptSections"]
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
  /** The spending limits this run is held to, checked at start and between steps. */
  limits?: () => Promise<readonly Spend.Limit[]>
  /** What the runs matching a limit spent since `since`, leaving this run out. */
  quotaSpent?: (input: Spend.Query & { since: string }) => Promise<number>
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
  /**
   * Follow-up messages waiting for this run, appended before the next step. `last` asks as the run is about to
   * complete: when nothing waits, no more are accepted. Those with an ID are asked for until a checkpoint lists them.
   */
  takeQueued?: (last?: boolean) => Store.QueuedMessage[] | Promise<Store.QueuedMessage[]>
  /** Declared output contract: structured result schema and/or expected workspace files. */
  output?: Agent.Info["output"]
  /** Rules the answer must meet before it is published. Unset, it is published once it is valid. */
  completion?: Rules.Rules
  /** True while every write must be refused: a run that delegated this one is correcting its answer. */
  writesOff?: () => boolean
  /** Files currently in the run's session workspace, for declared output file checks. */
  workspaceFiles?: () => Promise<readonly { filename: string; mediaType?: string }[]>
  /** Overrides a prepared tool's effect when the effect depends on the parsed input (such as `task`). */
  effectOf?: (prepared: Tool.Prepared) => Tool.Effect
  /** Continues an unanswered call from stored state on resume; undefined uses the default `INTERRUPTED` handling. */
  resumeCall?: (call: Model.ToolCall, step: number) => Promise<Tool.Outcome | undefined>
  /** Child runs this run started and did not wait for. */
  background?: Background
  /** What live background children may still use of this run's budget, which it may not spend itself. */
  reservedUsage?: () => TokenUsage.Info
  /** The outcome of a tool call that handed the run off, ending the run after this reply's calls. */
  handoff?: (callID: string) => Handoff | undefined
  /** Content guards for each stage. Evaluated in list order; see `Guard.evaluate` for the documented order. */
  guards?: readonly Guard.Guard[]
  /** The agent's declarative transforms. Guards see each value before them and again after (see `Transform`). */
  transforms?: readonly TransformContract.Info[]
  /** Known secret values redacted by the default memory-write guard when a memory is saved. */
  knownSecrets?: () => readonly string[]
  /** Turns a finished reply into a presentation and Markdown fallback. Unset keeps the reply as the text answer. */
  presentAnswer?: Agent.Info["presentAnswer"]
  /** Start already tainted, for input from an untrusted source such as a webhook body. */
  tainted?: boolean
  signal?: AbortSignal
}

/** A background child whose answer the run has not taken in yet, and the `task` call that started it. */
export interface BackgroundChild {
  childRunID: string
  agent: string
  callID: string
  step: number
}

export interface Background {
  /** The child this call of this step started in the background. */
  started(step: number, callID: string): BackgroundChild | undefined
  /** What the model reads of those among `children` that have ended. With `wait`, of all of them, once they have. */
  results(
    children: readonly BackgroundChild[],
    wait: boolean,
  ): Promise<{ child: BackgroundChild; outcome: Tool.Outcome }[]>
}

/** What a `handoff` call replaces its run with: the child run's final status and answer. */
export type Handoff = {
  status: Run.Status
  stopReason?: Run.StopReason
  answer: string
  /** True when `answer` is the child's validated result as JSON, which is then this run's result too. */
  structured?: boolean
  warnings?: string[]
}

/** The reason each status stands for. A budget stop has three limits, so the loop names which one. */
export function stopReasonOf(status: Exclude<Run.Status, "budget_exceeded">): Run.StopReason {
  return STOP_REASONS[status]
}

const STOP_REASONS = {
  completed: "completed",
  max_steps: "steps",
  looped: "loop",
  blocked: "guard",
  aborted: "cancelled",
  failed: "error",
  interrupted: "process_ended",
} as const satisfies Record<string, Run.StopReason>

/** An `unsafe` call whose execution began before its result reached a checkpoint. */
export interface StartedCall {
  step: number
  callID: string
  /** The arguments an edit put in place of the model's, as they may be stored. */
  arguments?: string
  /** True when values are hidden in the stored arguments, so they are not what was about to be sent. */
  hidden?: true
}

/** Everything needed to continue a run after its process died. */
/**
 * The newest checkpoint version this process continues. Raise it when an older process could not continue one
 * correctly: it then leaves the run for a newer one.
 */
export const CHECKPOINT_FORMAT = 6

/** How many times one answer or tool request that reached the output limit is asked for again. */
export const MAX_CONTINUATIONS = 2
export const CUT_OFF_WARNING = "The answer was cut off by the output limit and is incomplete."
const CUT_OFF = "The reply reached the output limit before anything could be finished."
const CONTINUE_ANSWER =
  "Your previous reply was cut off by the output limit. Continue exactly where it stopped. Do not repeat or introduce anything."
const RESEND_CALL =
  "Your previous reply was cut off by the output limit, so none of its tool calls ran. Send them again with shorter arguments, or in smaller parts."

export interface Checkpoint {
  /** `CHECKPOINT_FORMAT` of the process that stored it. Absent on ones stored before it was recorded. */
  format?: number
  messages: Model.Message[]
  steps: number
  toolCalls: number
  toolErrors: number
  usage: TokenUsage.Info
  visual?: Visual
  /** Calls asked about with arguments that hold hidden values, which cannot be rebuilt after a restart. */
  hidden?: string[]
  /** Unsafe calls whose side effect may already have happened without a recorded result. */
  started?: StartedCall[]
  /** True once the run has taken in untrusted content; memory writes after that wait for review and resumed runs stay tainted. */
  tainted?: boolean
  /** IDs of the queued messages this conversation holds, or a guard refused; storing this removes them. */
  taken?: number[]
  /** The validated structured result submitted with `submit_result`. */
  result?: { value: unknown }
  /** Invalid structured-result submissions so far; the run fails after the second. */
  invalidSubmissions?: number
  lastSubmissionError?: string
  /** Source passages returned by successful knowledge tool calls, oldest first, without duplicates. */
  citations?: Knowledge.Citation[]
  /** The model was already told it must call `submit_result` before finishing. */
  submissionNudged?: boolean
  /** `context.measured` of a run whose model has no recorded context window. */
  measured?: { tokens: number; messageCount: number }
  /** What budgeted requests are chosen from, kept so a resumed run chooses the same way. */
  context?: {
    /** Index of the current task in `messages`. */
    task: number
    preferences?: ContextSelect.Preference[]
    /** The provider's size of the last whole request, which compaction goes by. */
    measured?: { tokens: number; messageCount: number }
    /** Knowledge passages each call's result holds, by call ID. */
    passages?: Record<string, ContextBudget.Passage[]>
  }
  /** The model was already told a required declared output file is missing. */
  outputFilesNudged?: boolean
  /** Successful templated writes, so declared outputs still match the originally requested names. */
  outputFiles?: NonNullable<Tool.Prepared["outputFile"]>[]
  /** What the agent's completion rules have done. A process that does not know it would skip them. */
  completion?: Rules.Progress
  /**
   * Replies that reached the output limit, and the parts of the answer they held. `open` means the next reply continues
   * them; `incomplete` that the run gave up. A process that does not know it would report only the last part.
   */
  cut?: { replies: number; parts: string[]; open?: true; incomplete?: true }
  /**
   * Set once the run has asked for a background child, and holds those whose answer is not in `messages`. A process
   * that does not know it would finish without their answers.
   */
  background?: BackgroundChild[]
  /**
   * A summary written before the trigger, applied at the next step boundary if the messages it covers are unchanged.
   * A process that does not know it would summarize again with the agent's model.
   */
  preparedSummary?: Compaction.Prepared
}

type Submission = { findings: Guard.Finding[]; records?: Transform.Entry[] } & (
  | { valid: true; value: unknown }
  /** `broken` ends the run at once; `blocked` is the answer a guard stopped it with. */
  | { valid: false; error: string; broken?: true; blocked?: string }
)

/** One tool call of a reply. `call` is what the model sent and stays in memory; only `recorded` is stored or shown. */
type Pending = {
  call: Model.ToolCall
  recorded: Model.ToolCall
  /** The `tool.input` verdict, taken once so what is recorded is what runs. */
  input?: Screened
  submission?: Submission
  /** Stored waits of this call from before a restart. */
  prior?: readonly WaitContract.Info[]
}

/** A guard verdict together with what the agent's transforms then did to the value. */
type Screened = Guard.Outcome & {
  records?: Transform.Entry[]
  /** Why a transform refused the value, in place of a guardrail's reason. */
  refusal?: string
}

/** A run fails after this many invalid structured results. */
const MAX_INVALID = 2
const CORRECTING =
  "Not run: writes are disabled while the answer is being corrected. Do not repeat actions that were already carried out."
const BROKEN = "The structured result could not be recorded: redacting it broke the output schema."
const NOT_SUBMITTED = `[Withheld: a structured result is only accepted through '${Output.SUBMIT_RESULT}'.]`
type DeclaredFile = NonNullable<NonNullable<Agent.Info["output"]>["files"]>[number]
type Completion =
  { kind: "done"; presentation?: Presentation.Info; output?: unknown; warnings?: string[] } | { kind: "continue" }

/** A run may show a single result, never select an arbitrary winner among multiple results. */
type Visual = ({ kind: "single"; tool: string } & Tool.Visual) | { kind: "withheld" }

export const REJECTED = "The user rejected this action."
const EXPIRED = "The user rejected this action: nobody answered the approval request before it expired."
export const INTERRUPTED =
  "Interrupted: the process restarted before this call finished. Call it again if it is still needed."
export const CANCELLED = "Cancelled: the run was cancelled before this call ran."
export const NOT_RUN = "Not run: the previous run ended before this call was answered."
const UNKNOWN_ADVICE =
  "It may have happened. Do not call it again; tell the user that a person needs to check it in the service."
/** Thrown out of `execute` once another process holds the run. */
export const Superseded = Wait.Superseded
const REPEATABLE_ADVICE = "It may have happened. Sending it again has the same effect."
const HIDDEN_ARGUMENTS =
  "Not sent again: the stored arguments hold hidden values (***), so the original request cannot be rebuilt."

/** What the model reads about a write whose own result was lost with its process, or that was checked since. */
export function writeResult(write: Run.Write): { output: string; isError: boolean } {
  const found = write.reconciliation
  if (found?.outcome === "applied")
    return {
      output: `Confirmed afterwards: this was carried out (reference ${found.reference}${found.url ? `, ${found.url}` : ""}). The original response was not received.`,
      isError: false,
    }
  if (found) return { output: "Error: A reviewer found that this was not carried out.", isError: true }
  if (write.state === "succeeded")
    return { output: "This call succeeded before the process stopped. Its response was not kept.", isError: false }
  if (write.state === "failed")
    return { output: write.detail ?? "Error: This call failed before the process stopped.", isError: true }
  return {
    output: `Error: The process stopped after this call was sent, so its outcome is unknown (effect ${write.id}). ${adviceFor(write)}`,
    isError: true,
  }
}

function adviceFor(write: Run.Write) {
  return write.repeatable ? REPEATABLE_ADVICE : UNKNOWN_ADVICE
}

/** Why a call that would write again was not sent. */
function heldBack(write: Run.Write): string {
  const found = write.reconciliation
  if (found?.outcome === "applied")
    return `Not sent: an identical call was already confirmed to have been carried out (reference ${found.reference}, effect ${write.id}). Do not make it again.`
  if (write.state === "succeeded" || write.state === "failed")
    return `Not sent: this call was already sent (effect ${write.id}).`
  return `Not sent: an identical call was already sent and its outcome is unknown (effect ${write.id}). ${UNKNOWN_ADVICE}`
}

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
    trust: "trusted",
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
 * Runs the guards for one stage and returns the resulting content. The loop publishes each non-allow verdict as
 * `guardrail.tripped` through `announce`.
 */
async function evaluateGuards(
  options: Options,
  guards: readonly Guard.Guard[],
  stage: Guard.Stage,
  content: string,
  meta: Meta = {},
): Promise<Guard.Outcome> {
  if (!guards.length) return { action: "allow", content, findings: [] }
  return Screen.text(policyOf(options), guards, stage, content, contextOf(options, meta))
}

type Meta = { callID?: string; tool?: string }

function contextOf(options: Options, meta: Meta = {}): Screen.Context {
  return {
    runID: options.runID,
    ...(options.agentID === undefined ? {} : { agentID: options.agentID }),
    ...(options.userID === undefined ? {} : { userID: options.userID }),
    ...(meta.callID === undefined ? {} : { callID: meta.callID }),
    ...(meta.tool === undefined ? {} : { tool: meta.tool }),
  }
}

function policyOf(options: Options): Screen.Policy {
  return { guards: options.guards ?? [], secrets: () => options.knownSecrets?.() ?? [] }
}

/** Text no guard stage covers, made safe to record. */
function scrub(options: Options, value: string, meta?: Meta) {
  return Screen.scrub(policyOf(options), value, contextOf(options, meta))
}

/** The text a run ends with when it is not one of the reply's own checked texts. */
async function answerText(options: Options, value: string): Promise<{ answer: string; blocked?: true }> {
  const guards = (options.guards ?? []).filter((guard) => guard.stages.includes("output") && !guard.answerOnly)
  const outcome = await evaluateGuards(options, guards, "output", value)
  await announce(options, outcome)
  return stopped(outcome.action)
    ? { answer: blockedMessage(outcome), blocked: true }
    : { answer: Redact.text(outcome.content, policyOf(options).secrets()) }
}

async function check(
  options: Options,
  stage: Guard.Stage,
  content: string,
  meta: { callID?: string; tool?: string } = {},
): Promise<Guard.Outcome> {
  const guards =
    stage === "memory.write"
      ? [...(options.guards ?? []), ...Guardrail.memoryDefaults(options.knownSecrets)]
      : (options.guards ?? [])
  return evaluateGuards(options, guards, stage, content, meta)
}

/** What one run keeps of its results. Unset for a run without a store, or with its own `read_result`. */
interface Keeper {
  /** Adds `read_result` to the run's tools. */
  offer(): void
  /** Takes where a finished `read_result` call reads from. */
  take(callID: string): ResultTool.Reading | undefined
}

const keepers = new WeakMap<Options, Keeper>()

function keeperFor(options: Options): Keeper | undefined {
  const results = options.results
  if (!results || options.tools.definitions().some((tool) => tool.name === ResultTool.NAME)) return undefined
  const readings = new Map<string, ResultTool.Reading>()
  let offered = false
  return {
    offer() {
      if (offered) return
      offered = true
      options.tools.add([
        ResultTool.create(
          (id) => results.read(id),
          (callID, reading) => readings.set(callID, reading),
        ),
      ])
    },
    take(callID) {
      const found = readings.get(callID)
      readings.delete(callID)
      return found
    },
  }
}

/** What each `update_tasks` call of a run asked to save, until its result is recorded. */
const taskCalls = new WeakMap<Options, Map<string, TasksTool.Input>>()

function offerTasks(options: Options) {
  if (!options.tasks || options.tools.definitions().some((tool) => tool.name === TasksTool.NAME)) return
  const asked = new Map<string, TasksTool.Input>()
  taskCalls.set(options, asked)
  options.tools.add([TasksTool.create((callID, input) => asked.set(callID, input))])
}

/** The revision of the list the model was last shown in this conversation. 0 while it was shown none. */
function shownRevision(state: State) {
  return state.messages.findLast(Model.isTaskList)?.taskList.revision ?? 0
}

/** `TasksTool.screen` under the run's guards, with what they reported published. */
async function screenTasks(options: Options, list: TasksTool.Input, stage: "input" | "output", meta: Meta = {}) {
  const screened = await TasksTool.screen(policyOf(options), list, stage, contextOf(options, meta))
  await announceFindings(options, screened.findings, meta.callID)
  return screened
}

/** Saves what an `update_tasks` call asked for, against the revision the model was shown. */
async function saveTasks(
  options: Options,
  state: State,
  callID: string,
  input: TasksTool.Input,
): Promise<{ outcome: Tool.Outcome; list?: TaskList.Info; blocked?: string }> {
  const screened = await screenTasks(options, input, "output", { callID, tool: TasksTool.NAME })
  if ("refusal" in screened)
    return { outcome: Tool.failure(screened.refusal), ...(screened.trip ? { blocked: screened.refusal } : {}) }
  const saved = await options.tasks!.save(shownRevision(state), {
    ...screened.value,
    by: "agent",
    tainted: state.tainted,
  })
  if (saved.kind === "lost") throw new Superseded()
  if (saved.kind === "conflict")
    return {
      outcome: Tool.failure(
        "Not saved: the task list changed since you last saw it. The current list follows. Apply your change to it.",
      ),
    }
  return { outcome: { output: `Saved as revision ${saved.list.revision}.`, isError: false }, list: saved.list }
}

/**
 * Appends the stored task list when the conversation does not hold its current revision: at the start of a run, after
 * a save by the agent or a person, and after compaction dropped the earlier notices.
 */
async function showTasks(options: Options, state: State) {
  const list = await options.tasks?.get()
  if (!list) return
  if (list.tainted) state.tainted = true
  if (list.revision === shownRevision(state)) return
  const screened = await screenTasks(options, list, list.by === "person" ? "input" : "output")
  if ("refusal" in screened) throw new Refused(screened.refusal)
  state.messages.push({ role: "system", content: "", taskList: { revision: list.revision, ...screened.value } })
}

/** Characters of a stored result one page holds. */
function pageChars(options: Options) {
  return Math.min(ResultTool.PAGE_CHARS, options.toolOutputMaxChars || ResultTool.PAGE_CHARS)
}

/** Whether a tool's result may be stored at all. */
function keepable(options: Options, name: string | undefined) {
  const tool = name === undefined || name === ResultTool.NAME ? undefined : options.tools.lookup(name)
  return tool !== undefined && tool.keepResult !== false
}

/** Stores a checked text of this run and answers its ID with how much was kept. */
async function store(options: Options, tool: string, trust: Tool.Trust, content: string) {
  const id = Id.create("result")
  const saved = await options.results!.save({ id, tool, trust, content: Screen.secrets(policyOf(options), content) })
  if (!saved) throw new Superseded()
  if (saved.kept) keepers.get(options)!.offer()
  return { id, ...saved }
}

/**
 * What takes the place of a result compaction clears: a marker naming the ID to read it by, after storing it. A result
 * that cannot be read back stays as it is: one of a tool that keeps none, such as a knowledge search, one with cited
 * passages, one past the run's limit, or one no longer than its marker.
 */
async function clearedResult(
  options: Options,
  message: Model.ToolMessage,
  name: string | undefined,
): Promise<Model.ToolMessage> {
  if (!keepers.get(options)) return message
  const marked = (id: string) => ({ ...message, content: Prompts.clearedResult(id), resultID: id })
  const shorter = (id: string) => Prompts.clearedResult(id).length < message.content.length
  // A conversation copied into another session names results that stayed behind.
  if (message.resultID)
    return shorter(message.resultID) && (await options.results!.read(message.resultID))
      ? marked(message.resultID)
      : message
  if (message.unkept || !keepable(options, name) || !shorter(Id.create("result"))) return message
  const [, inner] = Transform.ENVELOPE.exec(message.content) ?? []
  const saved = await store(options, name!, inner === undefined ? "trusted" : "untrusted", inner ?? message.content)
  return saved.kept === saved.total ? marked(saved.id) : message
}

/**
 * A cleared result as the model first had it, for the summarizer: read from the store, past every `tool.output` guard
 * again, and shortened as a result of this run is. Still its marker when it cannot be read or a guard blocks it.
 */
async function restoredResult(
  options: Options,
  message: Model.ToolMessage,
  name: string | undefined,
): Promise<Model.ToolMessage> {
  const found = await options.results?.read(message.resultID!)
  if (!found) return message
  const meta = { callID: message.callID, ...(name === undefined ? {} : { tool: name }) }
  const outcome = await check(options, "tool.output", found.content, meta)
  await announce(options, outcome, message.callID)
  if (outcome.action === "trip") throw new Refused(blockedMessage(outcome))
  if (outcome.action === "block") return message
  const text = Screen.secrets(policyOf(options), outcome.content)
  const short = options.toolOutputMaxChars ? Tool.truncate(text, options.toolOutputMaxChars) : text
  return {
    ...message,
    content: found.trust === "untrusted" ? Prompts.untrustedData(found.tool, message.callID, short) : short,
  }
}

async function announceFindings(options: Options, findings: readonly Guard.Finding[], callID?: string) {
  for (const finding of findings) {
    await options.publish({
      type: "guardrail.tripped",
      stage: finding.stage,
      guardrailID: finding.guardrailID,
      version: finding.version,
      action: finding.action,
      reason: finding.reason,
      ...(callID === undefined ? {} : { callID }),
    })
  }
}

async function announce(options: Options, outcome: Guard.Outcome, callID?: string) {
  await announceFindings(options, outcome.findings, callID)
}

function stopped(action: Guard.Outcome["action"]): boolean {
  return action === "block" || action === "trip"
}

function blockedMessage(outcome: Screened): string {
  return outcome.refusal ?? `Blocked by guardrail: ${outcome.findings.at(-1)?.reason ?? "Blocked by a guardrail."}`
}

/** True when a transform changed the value. */
function rewritten(records: readonly Transform.Entry[] | undefined) {
  return records?.some((record) => record.outcome === "applied") ?? false
}

async function announceTransforms(options: Options, records: readonly Transform.Entry[] = [], callID?: string) {
  for (const record of records)
    await options.publish({ type: "transform.evaluated", ...record, ...(callID === undefined ? {} : { callID }) })
}

/** The task or a follow-up message: platform policy first, then the agent's normalizers and policy again. */
async function screenInput(options: Options, content: string): Promise<Screened> {
  const first = await check(options, "input", content)
  const transforms = Transform.at(options.transforms, "input")
  if (!transforms.length || stopped(first.action)) return first
  const result = await Transform.run(transforms, first.content, {
    check: (next) => check(options, "input", next),
  })
  return transformed(first, result)
}

function transformed(first: Guard.Outcome, result: Transform.Result): Screened {
  return {
    action: result.stopped?.action ?? first.action,
    content: result.content,
    findings: [...first.findings, ...result.findings],
    records: result.records,
    ...(result.stopped ? { refusal: result.stopped.message } : {}),
  }
}

/**
 * The agent loop. Each step is one model call; every tool call it asks for is answered, matched by ID,
 * before the next step. Ends when the model stops calling tools, the step limit is hit, the run is
 * cancelled, the model repeats itself, a budget runs out, a guardrail stops it or a model call fails. The caller
 * records the outcome and announces `run.finished`.
 */
export async function execute(options: Options): Promise<Store.Outcome> {
  // Before `read_result`, which a resumed run may offer sooner than the run it continues did: the order stays.
  offerTasks(options)
  const keeper = keeperFor(options)
  if (keeper) {
    keepers.set(options, keeper)
    // A resumed run, or a later run of a session, can still read what was stored before.
    if (await options.results!.any()) keeper.offer()
  }
  const resumed = options.resume ? await resume(options, options.resume) : undefined
  const input = resumed ? undefined : await screenInput(options, options.task)
  const task = input?.content ?? options.task
  const state: State = resumed
    ? resumed.state
    : {
        messages: [
          { role: "system", content: systemPrompt(options.systemPrompt ?? Prompts.DEFAULT_SYSTEM) },
          ...history(options.history ?? []),
          { role: "user", content: await taskContent(options, task) },
        ],
        usage: TokenUsage.empty(),
        steps: 0,
        toolCalls: 0,
        toolErrors: 0,
        tainted:
          options.tainted === true ||
          (options.attachmentIDs?.length ?? 0) > 0 ||
          (options.history ?? []).some(Prompts.hasUntrustedData),
      }
  // A conversation taken over from an earlier run keeps what it loaded.
  options.tools.load?.(Model.loadedTools(state.messages))
  if (options.completion) state.completion ??= { evaluations: 0, spent: 0 }
  if (options.context && !state.context)
    state.context = {
      task: resumed ? taskIndex(state.messages, task) : state.messages.length - 1,
      ...(!resumed && options.preferences?.length ? { preferences: options.preferences } : {}),
    }
  const memory: Memory = {
    repeats: 0,
    ...((state.context?.measured ?? state.measured) ? { measured: state.context?.measured ?? state.measured } : {}),
  }
  const end = (
    status: Run.Status,
    stopReason: Run.StopReason | undefined,
    answer: string,
    extra?: { presentation?: Presentation.Info; output?: unknown; warnings?: string[]; failure?: Run.Failure },
  ): Store.Outcome => {
    const {
      visual,
      tainted: _tainted,
      result,
      invalidSubmissions,
      lastSubmissionError,
      submissionNudged,
      outputFilesNudged,
      outputFiles,
      hidden: _hidden,
      context: _context,
      measured: _measured,
      cut: _cut,
      taken: _taken,
      background: _background,
      preparedSummary: _preparedSummary,
      completion,
      ...record
    } = state
    // A rejected draft was never published, so the conversation does not carry it on.
    record.messages = Rules.withoutRejected(record.messages, completion)
    void result
    void invalidSubmissions
    void lastSubmissionError
    void submissionNudged
    void outputFilesNudged
    void outputFiles
    return {
      status,
      ...(stopReason ? { stopReason } : {}),
      ...(extra?.failure ? { failure: extra.failure } : {}),
      answer,
      ...record,
      ...(extra?.presentation && { presentation: extra.presentation }),
      ...(extra && "output" in extra ? { output: extra.output } : {}),
      ...(extra?.warnings?.length ? { warnings: extra.warnings } : {}),
    }
  }
  const stop = (status: Exclude<Run.Status, "budget_exceeded">, answer: string, extra?: Parameters<typeof end>[3]) =>
    end(status, stopReasonOf(status), answer, extra)
  const cancel = () => stop("aborted", "The run was cancelled.")
  if (!options.resume) {
    await options.publish({
      type: "run.started",
      task,
      agent: options.agent,
      model: options.model.id,
      ...(options.traceLink ? { traceLink: options.traceLink } : {}),
    })
    if (input) await announce(options, input)
    await announceTransforms(options, input?.records)
    if (input && stopped(input.action)) return stop("blocked", blockedMessage(input))
  }
  if (resumed?.blocked !== undefined) return stop("blocked", resumed.blocked)
  // A child's answer becomes this run's, so this run's output guards apply to it too.
  const handoff = async ({ status, stopReason, answer, structured, warnings }: Handoff) => {
    const checked = await answerText(options, answer)
    if (checked.blocked) return stop("blocked", checked.answer)
    const schema = structured ? options.output?.schema : undefined
    if (!schema) return end(status, stopReason, checked.answer, { warnings })
    // This run's guards may have redacted the result, which must still fit what this run promises.
    const checker = checkerFor(schema)
    const result = "error" in checker ? undefined : checker.parse(parse(checked.answer))
    return result?.ok
      ? end(status, stopReason, checked.answer, { output: result.value, warnings })
      : stop("failed", BROKEN, { failure: { kind: "result" } })
  }
  if (resumed?.handoff !== undefined) return handoff(resumed.handoff)
  if (options.direct) {
    const { tool, arguments: args } = options.direct
    const called = state.messages.some((message) => message.role === "assistant" && message.toolCalls?.length)
    if (!called) {
      if (args === undefined) return stop("failed", "The app's call was lost.", { failure: { kind: "result" } })
      state.steps = 1
      const pending = await screenCall(options, { id: APP_CALL, name: tool, arguments: args })
      state.messages.push({ role: "assistant", content: "", toolCalls: [pending.recorded] })
      await options.checkpoint?.(snapshot(state))
      const answered = await answerCalls(options, state, [pending])
      if (answered.blocked !== undefined) return stop("blocked", answered.blocked)
    }
    if (options.signal?.aborted) return cancel()
    return stop("completed", "The app's tool call finished.")
  }
  /** A published answer that does not meet the rules, or could not be checked, never reads as plain success. */
  const flagged = (draft: Rules.Draft, note?: string) =>
    end("completed", Rules.stopReason(draft.verdict), draft.answer, {
      ...draft,
      warnings: [...(draft.warnings ?? []), Rules.warning(draft.verdict, note)],
    })
  /**
   * Publishes a candidate answer once it is valid and meets the completion rules. Undefined when the run goes on: to
   * write a missing file, to correct the answer, or to answer a message that arrived while it was being checked.
   */
  const conclude = async (presentation: Presentation.Info | undefined): Promise<Store.Outcome | undefined> => {
    // No answer is published while a background child runs: their answers get the model one more step.
    if (state.background?.length) {
      const arrived = await appendBackground(options, state, true)
      if (arrived.blocked !== undefined) return stop("blocked", arrived.blocked)
      return options.signal?.aborted ? cancel() : undefined
    }
    // The parts were checked one by one; what they make together is checked as one answer.
    const joined = state.cut?.parts.length ? await joinedAnswer(options, state.cut.parts) : undefined
    if (joined?.blocked !== undefined) return stop("blocked", joined.blocked)
    const shown = shownAnswer(options, joined?.answer ?? lastText(state.messages), presentation)
    const finished = await checkCompletion(options, state, shown.presentation)
    if (finished.kind === "continue") {
      delete state.completion?.candidate
      return undefined
    }
    const incomplete = state.cut?.incomplete === true
    const { kind: _, ...checked } = finished
    const valid = incomplete ? { ...checked, warnings: [...(checked.warnings ?? []), CUT_OFF_WARNING] } : checked
    const complete = (answer: string) =>
      incomplete ? end("completed", "output_limit", answer, valid) : stop("completed", answer, valid)
    const rules = options.completion
    if (!rules) return complete(shown.answer)
    const progress = state.completion!
    progress.candidate = {
      step: state.steps,
      ...(finished.presentation ? { presentation: finished.presentation } : {}),
    }
    const answer = shown.answer
    const limit = rules.maxCorrections ?? 1
    const used = Rules.corrections(progress)
    if (progress.verdict?.step !== state.steps) {
      // The judge is a model call too: a run stopped while its answer was written makes none.
      const held = await options.authority?.()
      if (held?.refusal !== undefined) return stop("blocked", held.refusal)
      const verdict = await evaluate(options, state, rules, {
        task,
        answer: "output" in valid ? JSON.stringify(valid.output) : answer,
      })
      if (options.signal?.aborted) return cancel()
      const correct =
        verdict.outcome === "unmet" &&
        used < limit &&
        !Rules.stalled(progress, verdict) &&
        (await roomToCorrect(options, state))
      progress.verdict = { ...verdict, next: correct ? "correct" : "publish" }
      progress.evaluations = verdict.attempt
      await options.checkpoint?.(snapshot(state))
    }
    const verdict = progress.verdict!
    // Published before it is acted on. After a restart it is reported again rather than checked again.
    await publishVerdict(options, rules, verdict)
    // A message that arrived meanwhile is answered first, and that answer is checked instead.
    const followUp = await appendQueued(options, state)
    if (followUp.blocked !== undefined) return stop("blocked", followUp.blocked)
    if (followUp.appended) return undefined
    if (verdict.outcome === "met") return complete(answer)
    const draft = { ...valid, answer, verdict }
    if (verdict.next === "publish") {
      // Turns that were left unused are explained.
      const unused = verdict.outcome === "unmet" && used < limit
      const why = Rules.stalled(progress, verdict)
        ? "The same evidence was still missing, so no further correction was given."
        : "The run had no budget left for a correction."
      return flagged(draft, unused ? why : undefined)
    }
    // One write of the checkpoint, so a turn is never granted twice.
    const note = Rules.feedback(verdict, state.result !== undefined, Output.SUBMIT_RESULT, limit - used)
    if (progress.correction) progress.earlier = [...(progress.earlier ?? []), progress.correction.feedback]
    progress.correction = { feedback: note, draft }
    delete progress.candidate
    delete progress.verdict
    delete state.result
    state.messages.push({ role: "user", content: note })
    await options.checkpoint?.(snapshot(state))
    return undefined
  }
  /** The last rejected answer, when the turn given to correct it produced none. */
  const uncorrected = (why: string) =>
    state.completion?.correction
      ? flagged(state.completion.correction.draft, `The correction did not finish: ${why}`)
      : undefined
  /** `conclude`, then one more read: a message accepted while the answer was being completed is answered too. */
  const completeRun = async (presentation: Presentation.Info | undefined) => {
    const published = await conclude(presentation)
    // With no step left, a message waits for the session's next run.
    if (published?.status !== "completed" || state.steps >= options.maxSteps) return published
    const late = await appendQueued(options, state, true)
    if (late.blocked !== undefined) return stop("blocked", late.blocked)
    return late.appended ? undefined : published
  }
  if (resumed && (resumed.state.result !== undefined || state.completion?.candidate?.step === state.steps)) {
    const published = await completeRun(state.completion?.candidate?.presentation)
    if (published) return published
  }

  while (state.steps < options.maxSteps) {
    if (options.signal?.aborted) return cancel()
    const held = await options.authority?.()
    if (held?.refusal !== undefined) return stop("blocked", held.refusal)
    // Also covers the start of the run (step 0): no model call starts once a quota is already over.
    const quota = await overQuota(options, state)
    if (quota) return uncorrected(quota.message) ?? end("budget_exceeded", quota.limit, quota.message)
    // A message that arrives while a cut-off reply is being continued waits for the whole answer.
    const queued = state.cut?.open ? { appended: false } : await appendQueued(options, state)
    if (queued.blocked !== undefined) return stop("blocked", queued.blocked)
    const arrived = state.cut?.open ? {} : await appendBackground(options, state)
    if (arrived.blocked !== undefined) return stop("blocked", arrived.blocked)
    state.steps++
    const outcome = await step(options, state, memory)
    // Nothing was asked of the model, so no step was taken.
    if (outcome.kind === "overflow") state.steps--
    if (outcome.kind !== "failed" && outcome.kind !== "overflow") await options.checkpoint?.(snapshot(state))
    if (options.signal?.aborted) return cancel()
    if (outcome.kind === "done") {
      // A message that arrived while the model was finishing still gets a next step.
      const followUp = await appendQueued(options, state)
      if (followUp.blocked !== undefined) return stop("blocked", followUp.blocked)
      if (followUp.appended) continue
      const published = await completeRun(outcome.presentation)
      if (published) return published
      continue
    }
    if (outcome.kind === "handoff") return handoff(outcome)
    if (outcome.kind === "truncated") return uncorrected(CUT_OFF) ?? end("failed", "output_limit", CUT_OFF)
    if (outcome.kind === "refused") return uncorrected(outcome.answer) ?? end("failed", "refusal", outcome.answer)
    // The nudge for a missing file is best effort: a decision already accepted is not lost when that step fails.
    if (
      (outcome.kind === "failed" || outcome.kind === "budget" || outcome.kind === "overflow") &&
      state.outputFilesNudged &&
      state.result
    ) {
      const published = await conclude(undefined)
      if (published) return published
    }
    if (outcome.kind === "budget")
      return uncorrected(outcome.message) ?? end("budget_exceeded", outcome.limit, outcome.message)
    if (outcome.kind === "continue") continue
    if (outcome.kind === "blocked") return stop("blocked", outcome.answer)
    if (outcome.kind === "looped") {
      const draft = uncorrected("the model repeated the same tool calls.")
      if (draft) return draft
      return stop(
        "looped",
        `Stopped after the model repeated the same tool calls ${memory.repeats} times in a row. Try rephrasing the task or give more detail.`,
      )
    }
    if (outcome.kind === "overflow") {
      const draft = uncorrected(outcome.message)
      if (draft) return draft
      await options.publish({ type: "run.failed", message: outcome.message })
      return end("failed", "context", outcome.message)
    }
    // The store may be what failed. The outcome still reaches the caller, which records it once the store is back.
    const draft = uncorrected(outcome.message)
    if (draft) return draft
    await Promise.resolve(options.publish({ type: "run.failed", message: outcome.message })).catch(() => undefined)
    return stop("failed", `The run failed: ${outcome.message}`, { failure: outcome.failure })
  }
  const draft = uncorrected("the run reached its step limit.")
  if (draft) return draft
  return stop(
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
  const missing = required.filter((file) => !satisfied(file, files, state.outputFiles ?? []))
  if (!missing.length)
    return {
      kind: "done",
      ...(presentation ? { presentation } : {}),
      ...(state.result === undefined ? {} : { output: state.result.value }),
    }
  if (!state.outputFilesNudged && state.steps < options.maxSteps && !spent(options, state)) {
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
    warnings: [...new Set(missing.map((file) => `Required output file '${file.name}' is missing.`))],
  }
}

/**
 * Checks one candidate answer: the required evidence first, then the judge when there is one. A judge call is stored as
 * sent before it is made, so a restart never makes it again.
 */
async function evaluate(
  options: Options,
  state: State,
  rules: Rules.Rules,
  candidate: { task: string; answer: string },
): Promise<Rules.Verdict> {
  const progress = state.completion!
  const base = { step: state.steps, attempt: progress.evaluations + 1 }
  const absent = Rules.missing(rules.evidence, {
    answer: candidate.answer,
    ...(state.citations ? { citations: state.citations } : {}),
    ...(progress.tools ? { tools: progress.tools } : {}),
  })
  if (absent.length) return { ...base, outcome: "unmet", missing: absent }
  const judge = rules.judge
  if (!judge) return { ...base, outcome: "met" }
  const unavailable = (reason: NonNullable<Rules.Verdict["unavailable"]>): Rules.Verdict => ({
    ...base,
    outcome: "unavailable",
    unavailable: reason,
  })
  if (progress.judging === state.steps) return unavailable("interrupted")
  const prepared = judge.prepare({
    ...candidate,
    messages: Rules.withoutRejected(state.messages, progress),
    secrets: [...policyOf(options).secrets()],
  })
  if ("unavailable" in prepared) return unavailable(prepared.unavailable)
  const { estimate, model } = prepared
  if (estimate.cost > judge.maxCost - progress.spent) return unavailable("cost_ceiling")
  const usage = TokenUsage.add(state.usage, options.delegatedUsage?.() ?? TokenUsage.empty())
  const { maxTokens, maxCost } = options.budget ?? {}
  if (
    (maxTokens !== undefined && usage.total + estimate.tokens > maxTokens) ||
    (maxCost !== undefined && usage.cost + estimate.cost > maxCost) ||
    (await overQuota(options, state))
  )
    return unavailable("budget")
  progress.judging = state.steps
  await options.checkpoint?.(snapshot(state))
  const timeout = AbortSignal.timeout(judge.timeoutMs)
  const signal = options.signal ? AbortSignal.any([timeout, options.signal]) : timeout
  const response = await Promise.race([
    model.generate({ messages: prepared.messages, outputSchema: prepared.outputSchema, signal }),
    // For an adapter that ignores the signal.
    new Promise<never>((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true })),
  ]).catch(() => undefined)
  const reported = response?.usage
  const cost = reported ? (reported.cost ?? prepared.price(reported)) : estimate.cost
  progress.spent += cost
  // A call that never settled, or reported nothing, is charged at the most it may have cost.
  const spent = reported ? TokenUsage.of({ ...reported, cost }) : undefined
  state.usage = TokenUsage.add(state.usage, spent ?? { ...TokenUsage.empty(), cost })
  const called = { model: response?.model ?? model.id, ...(spent ? { usage: spent } : {}) }
  if (!response) return { ...unavailable(timeout.aborted ? "timeout" : "judge_error"), ...called }
  // A cut-off verdict may still parse, but it is not what the judge would have said.
  const verdict = response.finishReason === "length" ? undefined : judge.verdict(response.message.content ?? "")
  if (!verdict) return { ...unavailable("unreadable_verdict"), ...called }
  return {
    ...base,
    outcome: verdict.value >= judge.threshold ? "met" : "unmet",
    score: verdict.value,
    // PostgreSQL JSON refuses NUL, which a model can reply with.
    reason: (await scrub(options, verdict.reason.slice(0, 2000))).replaceAll("\u0000", ""),
    ...called,
  }
}

async function publishVerdict(options: Options, rules: Rules.Rules, verdict: NonNullable<Rules.Progress["verdict"]>) {
  const judge = rules.judge
  await options.publish({
    type: "completion.evaluated",
    ...verdict,
    ...(judge ? { rubricVersion: judge.rubricVersion, threshold: judge.threshold } : {}),
  })
}

/** Whether the run's limits leave room for one more turn. */
async function roomToCorrect(options: Options, state: State): Promise<boolean> {
  const usage = TokenUsage.add(state.usage, options.delegatedUsage?.() ?? TokenUsage.empty())
  const { maxTokens, maxCost } = options.budget ?? {}
  if (state.steps >= options.maxSteps) return false
  if (maxTokens !== undefined && usage.total >= maxTokens) return false
  if (maxCost !== undefined && usage.cost >= maxCost) return false
  return !(await overQuota(options, state))
}

/** True when a token or cost budget is already passed, so no further work should be asked for. */
function spent(options: Options, state: State) {
  const usage = TokenUsage.add(state.usage, options.delegatedUsage?.() ?? TokenUsage.empty())
  const { maxTokens, maxCost } = options.budget ?? {}
  return (maxTokens !== undefined && usage.total > maxTokens) || (maxCost !== undefined && usage.cost > maxCost)
}

function satisfied(
  file: DeclaredFile,
  files: readonly { filename: string; mediaType?: string }[],
  generated: NonNullable<Checkpoint["outputFiles"]>,
) {
  return files.some(
    (candidate) =>
      (!file.mediaType || mediaTypeBase(candidate.mediaType ?? "") === mediaTypeBase(file.mediaType)) &&
      (candidate.filename === file.name ||
        generated.some(({ name, filename }) => name === file.name && filename === candidate.filename)),
  )
}

function mediaTypeBase(value: string) {
  return value.split(";", 1)[0]!.trim().toLowerCase()
}

function describeRequired(file: DeclaredFile) {
  return file.mediaType ? `'${file.name}' (${file.mediaType})` : `'${file.name}'`
}

/**
 * Appends follow-up messages queued since the last step, each through the `input` stage, and checkpoints
 * them before the next model call.
 */
async function appendQueued(
  options: Options,
  state: State,
  last?: boolean,
): Promise<{ appended: boolean; blocked?: string }> {
  const queued = ((await options.takeQueued?.(last)) ?? []).filter(
    (message) => message.id === undefined || !state.taken?.includes(message.id),
  )
  if (!queued.length) return { appended: false }
  let appended = false
  for (const message of queued) {
    const input = await screenInput(options, message.text)
    await announce(options, input)
    await announceTransforms(options, input.records)
    if (message.id !== undefined) (state.taken ??= []).push(message.id)
    if (stopped(input.action)) {
      await options.checkpoint?.(snapshot(state))
      return { appended, blocked: blockedMessage(input) }
    }
    state.messages.push({ role: "user", content: input.content })
    if (message.tainted) state.tainted = true
    appended = true
  }
  // The answer the new message followed is no longer the one to check.
  if (appended) delete state.completion?.candidate
  if (appended) await options.checkpoint?.(snapshot(state))
  return { appended }
}

/** Takes in the answers of background children, each checked like the result of a call just made. */
async function appendBackground(options: Options, state: State, wait = false): Promise<{ blocked?: string }> {
  if (!state.background?.length || !options.background) return {}
  for (const { child, outcome } of await options.background.results(state.background, wait)) {
    if (options.signal?.aborted) return {}
    // Gone in the same checkpoint that holds its answer, so a restart neither loses nor repeats it.
    state.background = state.background.filter((entry) => entry.childRunID !== child.childRunID)
    delete state.completion?.candidate
    const blocked = await finish(options, state, {
      call: { id: child.callID, name: TaskTool.NAME, arguments: "{}" },
      started: performance.now(),
      outcome: Promise.resolve(outcome),
      parallel: false,
      effect: "read",
      guardOutput: true,
      audit: { resources: [], approval: "allowed" },
      delivery: child,
    })
    if (blocked !== undefined) return { blocked }
  }
  return {}
}

/** The task as plain text, or text followed by image and file parts when the run carries attachments. */
async function taskContent(options: Options, task: string): Promise<Model.UserMessage["content"]> {
  if (!options.attachmentIDs?.length) return task
  const parts: Model.Part[] = [{ type: "text", text: task }]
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
async function resume(
  options: Options,
  checkpoint: Checkpoint,
): Promise<{ state: State; handoff?: Handoff; blocked?: string }> {
  const calls = unanswered(checkpoint.messages)
  const waits = (await options.storedWaits?.())?.filter((wait) => wait.step === checkpoint.steps) ?? []
  const priorOf = (call: Model.ToolCall) => waits.filter((wait) => wait.callID === call.id)
  // Someone was still asked, or said no, so nothing of these calls was sent.
  const untouched = calls
    .filter((call) => !isStarted(checkpoint, checkpoint.steps, call.id))
    .filter((call) => priorOf(call).some((wait) => wait.status !== "resolved" && wait.status !== "cancelled"))
    .map((call) => call.id)
  await options.publish({
    type: "run.resumed",
    fromStep: checkpoint.steps,
    interruptedCalls: calls.map((call) => call.id),
    ...(calls.some((call) => priorOf(call).some((wait) => wait.status === "pending")) ? { waiting: true } : {}),
    ...(untouched.length ? { untouched } : {}),
  })
  // Before any call is continued, one of them may be a tool loaded earlier.
  options.tools.load?.(Model.loadedTools(checkpoint.messages))
  const { format: _, ...cloned } = structuredClone(checkpoint)
  const state: State = {
    ...cloned,
    tainted: cloned.tainted === true || cloned.messages.some(Prompts.hasUntrustedData),
  }
  let handoff: Handoff | undefined
  let blocked: string | undefined
  const mark = (callID: string) => {
    const ended = options.handoff?.(callID)
    if (ended !== undefined) handoff = ended
  }
  // A handoff answered just before the crash still ends the run.
  checkpoint.messages.findLast((message) => message.role === "assistant")?.toolCalls?.forEach((call) => mark(call.id))
  // A trip on what a call returned ends the run here as it would have without the restart.
  const record = async (running: Running) => {
    const trip = await finish(options, state, running)
    blocked ??= trip
  }
  const resumeOne = async (call: Model.ToolCall) => {
    const prior = priorOf(call)
    if (blocked !== undefined) return void (await finish(options, state, resumedStopped(options, call, blocked)))
    if (call.name === ASK_USER)
      return void (await finish(options, state, askUserRunning(options, call, bindingFor(state, prior))))
    const continued = await options.resumeCall?.(call, checkpoint.steps)
    if (continued) {
      await record(resumedRunning(options, call, continued))
      return mark(call.id)
    }
    const records = (await options.writes?.list())?.filter(
      (write) => write.step === checkpoint.steps && write.callID === call.id,
    )
    const sent =
      records?.findLast((write) => !Store.UNSENT.includes(write.state)) ??
      (records?.length ? undefined : await adoptStarted(options, state, checkpoint.steps, call))
    // Sent once already: whatever a person would now answer, it is not sent again.
    if (sent) {
      await record(await resumedSent(options, call, sent))
      return mark(call.id)
    }
    if (isStarted(state, checkpoint.steps, call.id)) {
      // An answer given before the restart covered the attempt that may have been made, so only an open ask is kept.
      const open = prior.filter((wait) => wait.status === "pending")
      const retried = await retryUnsafe(options, state, checkpoint.steps, call, records?.at(-1), open)
      if (retried.retried) {
        mark(call.id)
        if (retried.blocked !== undefined) blocked = retried.blocked
        return
      }
    }
    // Nothing was sent and someone was asked: continue the call from the stored waits.
    else if (prior.length) {
      const continued = await continueCall(options, state, call, prior, records?.at(-1))
      if (continued.retried) {
        mark(call.id)
        if (continued.blocked !== undefined) blocked = continued.blocked
        return
      }
    }
    const unsent = records?.at(-1)
    if (unsent) await options.writes!.move(unsent.id, ["requested", "authorized"], "not_sent")
    await options.publish({
      type: "tool.finished",
      step: checkpoint.steps,
      callID: call.id,
      tool: call.name,
      ...(unsent ? { write: { effectID: unsent.id, state: "not_sent" as const }, notRun: "stopped" as const } : {}),
      output: INTERRUPTED,
      isError: true,
      durationMs: 0,
      trust: trustOf(options, call.name),
    })
    state.toolCalls++
    state.toolErrors++
    selectVisual(state, call.name)
    state.messages.push({ role: "tool", callID: call.id, content: INTERRUPTED })
    clearStarted(state, checkpoint.steps, call.id)
  }
  for (const call of calls) {
    await resumeOne(call)
    // What is still open now asks for something the continued call does not need.
    for (const wait of priorOf(call)) if (wait.status === "pending") await options.closeWait?.(wait.id)
  }

  return {
    state,
    ...(handoff === undefined ? {} : { handoff }),
    ...(blocked === undefined ? {} : { blocked }),
  }
}

/**
 * Retries an unsafe call that may have run before the crash. It always asks a person, even when the policy or a
 * saved approval would allow the tool, because repeating an effect is the decision being made. The stored
 * arguments, or the ones an edit put in their place, pass the same checks as a fresh call. Returns `retried: false`
 * when the tool can no longer be prepared, so the caller falls back to `INTERRUPTED`.
 */
async function retryUnsafe(
  options: Options,
  state: State,
  step: number,
  call: Model.ToolCall,
  /** Its record, which shows it was never sent. Absent for calls that are not recorded, such as `task`. */
  record?: Run.Write,
  /** Asks of this call still open from before the restart. */
  prior?: readonly WaitContract.Info[],
): Promise<{ retried: boolean; blocked?: string }> {
  const started = state.started?.find((entry) => entry.step === step && entry.callID === call.id)
  const stored = started?.arguments === undefined ? call : { ...call, arguments: started.arguments }
  if (started?.hidden) {
    if (record) await options.writes!.move(record.id, ["requested", "authorized"], "not_sent")
    const refused: Running = {
      call,
      started: performance.now(),
      outcome: Promise.resolve(Tool.failure(HIDDEN_ARGUMENTS)),
      parallel: false,
      audit: lookedUpAudit(options, call, true),
      ...(record ? { notRun: "invalid" as const, write: { id: record.id, sent: false, known: true } } : {}),
    }
    await finish(options, state, refused)
    return { retried: true }
  }
  const context = prepareContext(options, state, stored)
  if ("error" in options.tools.prepare(call.name, stored.arguments, context)) return { retried: false }
  const input = await screenToolInput(options, stored, stored.arguments)
  await announceFindings(options, input.findings, call.id)
  await announceTransforms(options, input.records, call.id)
  // A reconfirming gate asks even when the policy allows, keeps any deny in the governing ruleset, and ignores
  // saved, remembered and `always` approvals.
  const approved = await recheck(
    options,
    state,
    await admit(
      options,
      state,
      { call: stored, recorded: stored, input, ...(prior ? { prior } : {}) },
      options.permission.reconfirm(call.name),
    ),
  )
  // Cancelled while asking. The first attempt may have happened, so this is not reported as never run.
  const cancelled = approved.effect === undefined && options.signal?.aborted
  if (approved.effect === "unsafe")
    await markStarted(options, state, step, call.id, approved.edited ?? started?.arguments, approved.hidden)
  const running: Running = {
    ...start(approved, options.signal),
    call,
    // Without a record, the first attempt may have run.
    ...(record ? {} : { notRun: undefined }),
    ...(cancelled ? { outcome: Promise.resolve(Tool.failure(INTERRUPTED)) } : {}),
  }
  const blocked = (await finish(options, state, running)) ?? approved.blocked
  return blocked === undefined ? { retried: true } : { retried: true, blocked }
}

/**
 * Continues a call that was waiting when the process ended, from what was stored of it: the same parse, guards,
 * permission and connection checks, each answered by its stored wait where there is one. `tool.called` is already
 * recorded. Not retried when the call can no longer be prepared.
 */
async function continueCall(
  options: Options,
  state: State,
  call: Model.ToolCall,
  prior: readonly WaitContract.Info[],
  record: Run.Write | undefined,
): Promise<{ retried: boolean; blocked?: string }> {
  if (state.hidden?.includes(call.id)) {
    if (record) await options.writes!.move(record.id, ["requested", "authorized"], "not_sent")
    await finish(options, state, {
      call,
      started: performance.now(),
      outcome: Promise.resolve(Tool.failure(HIDDEN_ARGUMENTS)),
      parallel: false,
      audit: lookedUpAudit(options, call, true),
      notRun: "invalid",
    })
    return { retried: true }
  }
  if ("error" in options.tools.prepare(call.name, call.arguments, prepareContext(options, state, call)))
    return { retried: false }
  const input = await screenToolInput(options, call, call.arguments)
  await announceFindings(options, input.findings, call.id)
  await announceTransforms(options, input.records, call.id)
  const approved = await admit(options, state, { call, recorded: call, input, prior }, options.permission)
  const { trip } = await runAlone(options, state, approved)
  const blocked = trip ?? approved.blocked
  return { retried: true, ...(blocked === undefined ? {} : { blocked }) }
}

/** Records that an `unsafe` call is about to be sent, so a crash from here on asks before sending it again. */
async function markStarted(
  options: Options,
  state: State,
  step: number,
  callID: string,
  edited?: string,
  hidden?: boolean,
) {
  state.started = [
    ...(state.started ?? []).filter((entry) => entry.step !== step || entry.callID !== callID),
    {
      step,
      callID,
      ...(edited === undefined ? {} : { arguments: edited }),
      ...(hidden ? { hidden: true as const } : {}),
    },
  ]
  await options.checkpoint?.(snapshot(state))
}

/** Guard the effective arguments without applying the filename template again after redaction. */
async function guardPrepared(
  options: Options,
  call: Model.ToolCall,
  prepared: Tool.Prepared,
  raw: string,
): Promise<{ prepared: Tool.Prepared; arguments: string } | { error: string; blocked?: string }> {
  if (!prepared.outputFile) return { prepared, arguments: raw }
  const serialized = JSON.stringify(prepared.input)
  const input = await checkToolInput(options, call, serialized)
  if ("error" in input) return input
  if (input.arguments === serialized) return { prepared, arguments: serialized }
  const redacted = options.tools.prepare(call.name, input.arguments)
  if ("error" in redacted) return { error: `Invalid arguments after guardrail redaction: ${redacted.error}` }
  // The file tool declares its effective filename as its single resource.
  const [filename] = redacted.resources
  if (filename === undefined) return { error: "The generated filename is missing after guardrail redaction." }
  return { prepared: { ...redacted, outputFile: { ...prepared.outputFile, filename } }, arguments: input.arguments }
}

/**
 * The arguments a call would run with: the `tool.input` guards, then the agent's transforms, then the guards again.
 * Everything that records, asks about or sends a call starts from this, so what is approved is what is sent.
 */
async function screenToolInput(options: Options, call: Model.ToolCall, raw: string): Promise<Screened> {
  const guards = (options.guards ?? []).filter((guard) => guard.stages.includes("tool.input"))
  const meta = { callID: call.id, tool: call.name }
  const guarded = async (content: string): Promise<Guard.Outcome> =>
    guards.length
      ? Screen.json(policyOf(options), guards, "tool.input", content, contextOf(options, meta))
      : { action: "allow", content, findings: [] }
  const first = await guarded(raw)
  const transforms = Transform.at(options.transforms, "tool.input", call.name)
  // Arguments that are not JSON are refused by the tool's own parse, which says why.
  if (!transforms.length || stopped(first.action) || typeof parse(first.content) !== "object") return first
  return transformed(first, await Transform.run(transforms, first.content, { check: guarded }))
}

async function checkToolInput(
  options: Options,
  call: Model.ToolCall,
  raw: string,
): Promise<{ arguments: string } | { error: string; blocked?: string }> {
  const input = await screenToolInput(options, call, raw)
  await announce(options, input, call.id)
  await announceTransforms(options, input.records, call.id)
  if (!stopped(input.action)) return { arguments: input.content }
  const error = blockedMessage(input)
  return { error, ...(input.action === "trip" ? { blocked: error } : {}) }
}

/** An edit after the checks every call passes. Nothing of it is published or run by judging it. */
type Judged = {
  /** False when the parsed arguments are the ones already asked about. */
  changed: boolean
  /** The edit as it may be stored and shown. */
  recorded: string
  findings: Guard.Finding[]
  records?: Transform.Entry[]
} & ({ target: Target } | { error: string; blocked?: string })

/** A call resolved to what would be sent: the parsed input and the arguments it came from. */
type Target = { prepared: Tool.Prepared; arguments: string }

async function judgeEdit(
  options: Options,
  call: Model.ToolCall,
  current: Target,
  shown: string,
  raw: string,
  context: Tool.PrepareContext | undefined,
  /** True when the rules deny the edit as it was written, whatever transforms then make of it. */
  denied: (written: Tool.Prepared) => Promise<boolean>,
): Promise<Judged> {
  const unhidden = unhide(raw, shown, current.arguments)
  const input = await screenToolInput(options, call, unhidden.arguments)
  const findings = input.findings
  const records = input.records
  if (stopped(input.action)) {
    const error = blockedMessage(input)
    const blocked = input.action === "trip" ? { blocked: error } : {}
    return { changed: true, recorded: Screen.WITHHELD, findings, records, error, ...blocked }
  }
  const recorded = Screen.secrets(policyOf(options), input.content)
  const refused = (error: string, blocked?: string): Judged => ({
    changed: true,
    recorded,
    findings,
    records,
    error,
    ...(blocked === undefined ? {} : { blocked }),
  })
  if (unhidden.hidden) return refused("A hidden value (***) cannot be moved or partly changed. Leave it as it was.")
  const parsed = options.tools.prepare(call.name, input.content)
  const outputFile = current.prepared.outputFile
  const judged = (target: Target): Judged => ({
    changed: canonical(target.prepared.input) !== canonical(current.prepared.input),
    recorded,
    findings,
    records,
    target,
  })
  if (rewritten(records)) {
    const written = options.tools.prepare(call.name, unhidden.arguments)
    if (!("error" in written) && (await denied(written))) return refused("The permission policy does not allow it.")
  }
  if ("error" in parsed) return refused(parsed.error)
  if (!outputFile) return judged({ prepared: parsed, arguments: input.content })
  // An editor may send the proposed effective arguments or the original, pre-template arguments.
  if (parsed.resources[0] === outputFile.filename)
    return judged({ prepared: { ...parsed, outputFile }, arguments: input.content })
  const templated = options.tools.prepare(call.name, input.content, context)
  if ("error" in templated) return refused(templated.error)
  const effective = await guardPrepared(options, call, templated, input.content)
  if ("error" in effective) return refused(effective.error, effective.blocked)
  if (outputFile.filename !== effective.prepared.outputFile?.filename)
    return refused("The edit changes the approved generated filename. Request a new write to change it.")
  return judged({ prepared: { ...effective.prepared, outputFile }, arguments: effective.arguments })
}

const HIDDEN = "***"

/**
 * An editor was shown `***` for each known secret. A value sent back as it was shown means the real one; a `***`
 * anywhere else cannot be told from a hidden value, so it is refused.
 */
function unhide(edited: string, shown: string, real: string): { arguments: string; hidden?: true } {
  const values = [parse(edited), parse(shown), parse(real)] as const
  if (shown === real || values.some((value) => typeof value !== "object")) return { arguments: edited }
  const restore = (value: unknown, seen: unknown, actual: unknown): unknown => {
    if (canonical(value) === canonical(seen)) return actual
    if (Array.isArray(value) && Array.isArray(seen) && Array.isArray(actual))
      return value.map((item, index) => (index < seen.length ? restore(item, seen[index], actual[index]) : item))
    if (!isRecord(value) || !isRecord(seen) || !isRecord(actual)) return value
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, key in seen ? restore(item, seen[key], actual[key]) : item]),
    )
  }
  const restored = JSON.stringify(restore(values[0], values[1], values[2]))
  const leftover = strings(parse(restored)).some((part) => part.includes(HIDDEN) && !real.includes(part))
  return { arguments: restored, ...(leftover ? { hidden: true as const } : {}) }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

function strings(value: unknown): string[] {
  if (typeof value === "string") return [value]
  return value !== null && typeof value === "object" ? Object.values(value).flatMap(strings) : []
}

function prepareContext(options: Options, state: State, call: Model.ToolCall): Tool.PrepareContext | undefined {
  const filenameTemplate = options.output?.filenameTemplate
  if (filenameTemplate === undefined || !options.tools.lookup(call.name)?.prepareInput) return undefined
  // Use the original reply, not the remaining unanswered calls, so this index survives a restart mid-reply.
  const reply = state.messages.findLast((message) => message.role === "assistant")
  const position = reply?.toolCalls?.findIndex(({ id }) => id === call.id) ?? -1
  return { runID: options.runID, index: `${state.steps}-${position + 1}`, filenameTemplate }
}

function isStarted(state: Checkpoint, step: number, callID: string): boolean {
  return (state.started ?? []).some((entry) => entry.step === step && entry.callID === callID)
}

function clearStarted(state: State, step: number, callID: string) {
  if (!state.started?.length) return
  const remaining = state.started.filter((entry) => entry.step !== step || entry.callID !== callID)
  if (remaining.length) state.started = remaining
  else delete state.started
}

/** Whether a call asks for a child that runs beside this run. */
function asksBackground(call: Model.ToolCall): boolean {
  const input = call.name === TaskTool.NAME ? parse(call.arguments) : undefined
  return isRecord(input) && input.mode === "background"
}

function snapshot(state: State): Checkpoint {
  // Only what a run holds decides which processes may continue it: more than one correction, a cut-off reply, rules.
  const format =
    state.background || state.preparedSummary
      ? CHECKPOINT_FORMAT
      : state.completion?.earlier
        ? 4
        : state.cut
          ? 3
          : state.completion
            ? 2
            : 1
  return { ...structuredClone(state), format }
}

type State = Checkpoint & { tainted: boolean }
/** A token, cost or quota limit that was passed. */
type Exceeded = { kind: "budget"; limit: "tokens" | "cost" | "quota"; message: string }
/** What the loop remembers between steps that is not part of the recorded outcome. */
type Memory = {
  measured?: { tokens: number; messageCount: number }
  /** Estimated size of each attached file's content, read once. */
  attachments?: Map<string, number>
  /** The verdict on each text a trimmer shortened. */
  trimmed?: Map<string, Guard.Outcome>
  signature?: string
  repeats: number
  /** A summary being written ahead of the trigger. */
  preparing?: Promise<Compaction.Prepared | undefined>
}
type StepOutcome =
  | { kind: "done"; presentation?: Presentation.Info }
  | ({ kind: "handoff" } & Handoff)
  | Exceeded
  | { kind: "blocked"; answer: string }
  | { kind: "continue" }
  | { kind: "looped" }
  | { kind: "truncated" }
  | { kind: "refused"; answer: string }
  | { kind: "failed"; message: string; failure: Run.Failure }
  | { kind: "overflow"; message: string }

/** The mandatory content of a request does not fit the context window. Thrown before the provider call. */
class Overflow extends Error {}

/** Policy refused what would have been sent to the model. Thrown before the provider call. */
class Refused extends Error {}

async function step(options: Options, state: State, memory: Memory): Promise<StepOutcome> {
  // A provider may quote the request back in its error.
  return advance(options, state, memory).catch(async (cause: unknown): Promise<StepOutcome> => {
    if (cause instanceof Superseded) throw cause
    if (cause instanceof Overflow) return { kind: "overflow", message: cause.message }
    if (cause instanceof Refused) return { kind: "blocked", answer: cause.message }
    return {
      kind: "failed",
      message: await scrub(options, cause instanceof Error ? cause.message : String(cause)),
      failure:
        cause instanceof Model.Error
          ? { kind: "model", step: state.steps, reason: cause.reason }
          : { kind: "internal", step: state.steps },
    }
  })
}

async function advance(options: Options, state: State, memory: Memory): Promise<StepOutcome> {
  if (!state.cut?.open) delete state.cut
  const { response, pending, presentation, blocked, refused, cut } = await generate(options, state, memory)
  if (blocked !== undefined) return { kind: "blocked", answer: blocked }
  if (refused !== undefined) return { kind: "refused", answer: refused }
  if (cut) return cutOff(options, state, cut, presentation)
  const calls = Model.toolCalls(response.message)
  // The budget only stops more work: a final answer always completes the run.
  if (calls.length === 0) {
    if (options.output?.schema && state.result === undefined) {
      if (!state.submissionNudged) {
        const exceeded = (await overBudget(options, state)) ?? (await overQuota(options, state))
        if (exceeded) return exceeded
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
        failure: { kind: "result", step: state.steps },
      }
    }
    return candidate(state, presentation)
  }
  // Marked before such a child exists, so no checkpoint of it can be continued by a process that would not know.
  if (calls.some(asksBackground)) state.background ??= []
  // A crash from here on resumes with this reply instead of asking the model again.
  await options.checkpoint?.(snapshot(state))
  const exceeded = (await overBudget(options, state)) ?? (await overQuota(options, state))
  if (exceeded) return exceeded
  const answered = await answerCalls(options, state, pending)
  if (answered.blocked !== undefined) return { kind: "blocked", answer: answered.blocked }
  if (answered.handoff !== undefined) return { kind: "handoff", ...answered.handoff }
  if (state.result !== undefined) return candidate(state, presentation)
  if (options.output?.schema && (state.invalidSubmissions ?? 0) >= MAX_INVALID)
    return {
      kind: "failed",
      failure: { kind: "result", step: state.steps },
      message:
        state.lastSubmissionError === BROKEN
          ? BROKEN
          : `The model did not submit a valid structured result: ${state.lastSubmissionError ?? "validation failed"}`,
    }
  return guard(options, state, memory, calls)
}

/**
 * A reply that reached the output limit is never taken as finished. It is asked to continue a bounded number of times,
 * and what there is of the answer is then recorded as incomplete. Its tool calls are dropped unrun, since the last may
 * hold only part of its arguments.
 */
async function cutOff(
  options: Options,
  state: State,
  cut: { calls: boolean; continues: boolean },
  presentation: Presentation.Info | undefined,
): Promise<StepOutcome> {
  const owed = Boolean(options.output?.schema) && state.result === undefined
  const answered = Boolean(state.cut!.parts.join("").trim())
  if (cut.continues) {
    const exceeded = (await overBudget(options, state)) ?? (await overQuota(options, state))
    if (!exceeded) {
      state.messages.push({
        role: "user",
        content: owed
          ? `Your previous reply was cut off by the output limit. Call '${Output.SUBMIT_RESULT}' with a shorter result.`
          : cut.calls
            ? RESEND_CALL
            : CONTINUE_ANSWER,
      })
      return { kind: "continue" }
    }
    // Text already written is an answer to keep; without any there is nothing but the limit to report.
    if (!answered) return exceeded
  }
  delete state.cut!.open
  state.cut!.incomplete = true
  return state.result !== undefined || (!owed && answered) ? candidate(state, presentation) : { kind: "truncated" }
}

/** The whole answer of a continued reply, through every output guard. */
async function joinedAnswer(options: Options, parts: readonly string[]): Promise<{ answer: string; blocked?: string }> {
  const guards = (options.guards ?? []).filter((guard) => guard.stages.includes("output"))
  const outcome = await evaluateGuards(options, guards, "output", parts.join(""))
  await announceFindings(options, outcome.findings)
  if (stopped(outcome.action)) return { answer: "", blocked: blockedMessage(outcome) }
  return { answer: Redact.text(outcome.content, policyOf(options).secrets()) }
}

/** Marks the reply as the answer to check, so a restart checks it instead of asking the model again. */
function candidate(state: State, presentation: Presentation.Info | undefined): StepOutcome {
  if (state.completion) state.completion.candidate = { step: state.steps, ...(presentation ? { presentation } : {}) }
  return { kind: "done", presentation }
}

/** Ends the run when a limit in `options.budget` is passed. */
async function overBudget(options: Options, state: State): Promise<Exceeded | undefined> {
  const budget = options.budget
  if (!budget) return undefined
  const usage = TokenUsage.add(
    TokenUsage.add(state.usage, options.delegatedUsage?.() ?? TokenUsage.empty()),
    options.reservedUsage?.() ?? TokenUsage.empty(),
  )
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
      limit: "tokens",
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
      limit: "cost",
      message: `Stopped: the run cost $${cost.toFixed(4)}, over its budget of $${budget.maxCost}.`,
    }
  }
  return undefined
}

/** Ends the run when a spending limit is passed. The one with the least left, the strictest, is the one named. */
async function overQuota(options: Options, state: State): Promise<Exceeded | undefined> {
  const limits = await options.limits?.()
  if (!limits?.length) return undefined
  const now = options.now?.() ?? new Date()
  let strictest: { limit: Spend.Limit; window: Spend.Window; used: number; max: number } | undefined
  for (const limit of limits) {
    for (const window of Spend.WINDOWS) {
      const max = Spend.maxOf(limit, window)
      if (max === undefined) continue
      const since = Spend.windowStart(window, now)
      const prior = options.quotaSpent ? await options.quotaSpent({ ...limit.query, since }) : 0
      const used = prior + state.usage.cost
      if (used > max && (!strictest || max - used < strictest.max - strictest.used))
        strictest = { limit, window, used, max }
    }
  }
  if (!strictest) return undefined
  const { limit, window, used, max } = strictest
  await options.publish({
    type: "budget.exceeded",
    step: state.steps,
    limit: "quota",
    used,
    max,
    scope: limit.scope,
    window,
  })
  return {
    kind: "budget",
    limit: "quota",
    message: `Stopped: ${spender(limit, options.agentID)} has spent $${used.toFixed(4)} this ${window}, over its quota of $${max}.`,
  }
}

/** Who a limit is on, as the refusal names them. */
function spender(limit: Spend.Limit, agentID: string | undefined) {
  if (limit.scope === "company") return "the company"
  if (limit.scope === "team") return `the team '${limit.name}'`
  if (limit.scope === "user") return "the user"
  return limit.id === agentID ? "the agent" : `the delegating agent '${limit.name ?? limit.id}'`
}

/**
 * Compacts if due, then makes the one model call of the step and records its reply. With `publishEphemeral` and a
 * model that has `stream`, the call streams and each text delta is published live (never stored).
 */
async function generate(
  options: Options,
  state: State,
  memory: Memory,
): Promise<{
  response: Model.Response
  pending: Pending[]
  presentation?: Presentation.Info
  blocked?: string
  refused?: string
  /** Set when the reply reached the output limit: whether it asked for tools, and whether it is to be continued. */
  cut?: { calls: boolean; continues: boolean }
}> {
  const visual = state.visual?.kind === "single" && state.visual.fallback ? state.visual : undefined
  // Added at the end and kept, so the request before it stays a prefix of this one.
  // A task list notice is neither a visual note nor what decides whether one can follow.
  const standing = state.messages.findLast(
    (message, index) => index > 0 && message.role === "system" && !Model.isTaskList(message),
  )
  const notice = visual
    ? Prompts.visualNotice(visual.tool, Presentation.USE)
    : standing && standing.content !== Prompts.VISUAL_NOTICE_WITHDRAWN
      ? Prompts.VISUAL_NOTICE_WITHDRAWN
      : undefined
  const last = state.messages.findLast((message) => !Model.isTaskList(message))
  if (notice && (last?.role === "tool" || last?.role === "user"))
    state.messages.push({ role: "system", content: notice })
  let definitions = definitionsOf(options)
  // What the model can see of them: a deferred tool counts once it is loaded.
  const visible = () => Model.visibleTools(definitions, state.messages)
  const budget = options.context
  // Compaction leaves `read_result` out: a resumed run may offer it sooner, and must choose as this one does.
  const counted = budget ? visible().filter((tool) => !keepers.get(options) || tool.name !== ResultTool.NAME) : []
  const tools = budget ? Math.ceil(JSON.stringify(counted).length / 4) : 0
  // Trimmers shorten what a request is chosen from, so selection counts exactly what is sent.
  const conversation = () => trimmed(options, state, memory)
  const choose = async (messages: readonly Model.Message[]) =>
    ContextSelect.select({
      window: budget!,
      messages,
      task: state.context!.task,
      tools: visible(),
      ...(state.context!.preferences ? { preferences: state.context!.preferences } : {}),
      ...(options.promptSections ? { sections: options.promptSections } : {}),
      attachments: await attachmentSizes(options, state, memory),
      ...(state.context!.passages ? { passages: state.context!.passages } : {}),
    })
  const report = (selection: ContextSelect.Output) =>
    options.publish({
      type: "context.selected",
      step: state.steps,
      windowTokens: budget!.windowTokens,
      entries: selection.entries,
      ...(selection.overflow ? { overflow: true as const } : {}),
    })
  const refuse = async (selection: ContextSelect.Output): Promise<never> => {
    await report(selection)
    throw new Overflow(
      `Stopped: the instructions, the task and the room for a reply need about ${selection.required} tokens, but the model's context holds ${budget!.windowTokens}. Shorten the task or choose a model with a larger context.`,
    )
  }
  // Checked before compaction, which calls the model too.
  if (budget) {
    const selection = await choose((await conversation()).messages)
    if (selection.overflow) await refuse(selection)
  }
  if (options.compaction) {
    const room = budget ? budget.windowTokens - budget.responseTokens : undefined
    const trigger = Compaction.triggerFor(options.compaction.triggerTokens, room)
    const compactAt = room === undefined ? trigger : Math.min(trigger, room - (memory.measured ? 0 : tools))
    const compactOptions = {
      triggerTokens: compactAt,
      keepRecent: options.compaction.keepRecent,
      // A window smaller than the trigger compacts sooner. A measured size already counts the tool definitions.
      ...(room === undefined
        ? {}
        : {
            keep: state.context!.task,
            maxRequestTokens: room,
          }),
      measured: memory.measured,
      signal: options.signal,
      clear: (message: Model.ToolMessage, tool: string | undefined) => clearedResult(options, message, tool),
      restore: (message: Model.ToolMessage, tool: string | undefined) => restoredResult(options, message, tool),
      screen: (summary: string) => scrub(options, summary),
    }
    const summaryModel = options.compaction.model ? counting(options.compaction.model, state) : options.model
    const size = Compaction.estimate(state.messages, memory.measured)
    if (options.compaction.model)
      await readySummary(options, state, memory, compactOptions, summaryModel, compactAt, size)
    const compacted = await Compaction.compact(state.messages, summaryModel, {
      ...compactOptions,
      ...(state.preparedSummary ? { prepared: state.preparedSummary } : {}),
    })
    if (size > compactAt) delete state.preparedSummary
    // Clearing may have stored the first result, which brings `read_result` with it.
    definitions = definitionsOf(options)
    if (compacted) {
      // The summary is new model text.
      state.messages = await Promise.all(
        compacted.messages.map(async (message) =>
          compacted.removed && message.role === "user" && typeof message.content === "string"
            ? { ...message, content: await scrub(options, message.content) }
            : message,
        ),
      )
      memory.measured = undefined
      delete state.measured
      if (state.context) delete state.context.measured
      if (compacted.kept !== undefined) state.context!.task = compacted.kept
      // Kept at once, so a run resumed from here on goes on with this choice instead of making its own. The step this
      // call belongs to is not yet taken.
      await options.checkpoint?.(snapshot({ ...state, steps: state.steps - 1 }))
      await options.publish({ type: "context.compacted", removedMessages: compacted.removed })
    }
  }

  await showTasks(options, state)
  const view = await conversation()
  await announceTransforms(options, view.records)
  const selection = budget ? await choose(view.messages) : undefined
  if (selection?.overflow) await refuse(selection)
  if (selection) await report(selection)
  // A measured size only describes what compaction counts when the whole conversation was sent.
  const complete =
    view.messages.every((message, index) => message === state.messages[index]) &&
    (!selection || selection.entries.every((entry) => entry.included))
  const sent = state.messages.length
  const messages = Compaction.withoutStaleReasoning(state.messages, selection?.messages ?? view.messages)
  const request: Model.Request = {
    messages,
    tools: definitions,
    signal: options.signal,
    ...(options.attachments
      ? {
          attachments: {
            read: (artifactID: string) => options.attachments!.read(options.runID, artifactID),
          },
        }
      : {}),
    onRetry: async (retry) =>
      options.publish({
        type: "model.retried",
        step: state.steps,
        ...retry,
        message: await scrub(options, retry.message),
      }),
    onSwitch: (switched) => options.publish({ type: "model.switched", step: state.steps, ...switched }),
    onStop: (stopped) => options.publish({ type: "model.failed", step: state.steps, ...stopped }),
  }
  const model = options.model
  const outputGuards = (options.guards ?? []).filter((guard) => guard.stages.includes("output"))
  // Only the leading deterministic guards can process deltas as they arrive: a classifier or full-answer guard
  // must see the whole answer before any later guard changes it, preserving the documented list order.
  const firstFull = outputGuards.findIndex((guard) => guard.stream === undefined)
  const streamedGuards =
    firstFull === -1
      ? outputGuards.filter(
          (guard): guard is Guard.Guard & { stream: () => Guard.Stream } => guard.stream !== undefined,
        )
      : outputGuards
          .slice(0, firstFull)
          .filter((guard): guard is Guard.Guard & { stream: () => Guard.Stream } => guard.stream !== undefined)
  const remainingOutputGuards = outputGuards.slice(streamedGuards.length)
  const streamActive = Boolean(options.publishEphemeral) && model.stream !== undefined && streamedGuards.length > 0
  // A run that owes a structured result also holds text back: it may be an attempt at the result, which only counts
  // once it has been checked.
  const owed = Boolean(options.output?.schema) && state.result === undefined
  // Text written around an unprojected result may repeat what the projection leaves out, so none of it is kept.
  const projected = owed && Transform.at(options.transforms, "output").length > 0
  // With completion rules, no text is shown before it is known not to be an answer still to be checked.
  const correcting = state.completion?.correction !== undefined
  const ruled = options.completion !== undefined
  const buffering =
    Boolean(options.publishEphemeral) &&
    (ruled || owed || (streamActive ? remainingOutputGuards.length > 0 : outputGuards.length > 0))
  // Buffer only the possible control reply. Ordinary text streams as soon as it differs. Deterministic output
  // guards redact deltas as they arrive; classifier and other full-answer guards hold the stream back until they
  // see the whole final answer.
  let prefix: string | undefined = ""
  const publishDelta = (delta: string) => options.publishEphemeral?.({ type: "text.delta", step: state.steps, delta })
  const buffered: string[] = []
  const openStreams = streamActive ? streamedGuards.map((guard) => ({ guard, stream: guard.stream() })) : []
  const parts: string[] = []
  const streamFindings: Guard.Finding[] = []
  const streamReported = new Set<string>()
  let streamTerminal: { action: "block" | "trip" } | undefined
  const recordChunk = (guard: Guard.Guard, chunk: Guard.Chunk): string => {
    if (chunk.verdict && chunk.verdict.action !== "allow") {
      if (chunk.verdict.action === "redact" && streamReported.has(guard.id)) return chunk.content
      const finding = Guard.finding(guard, "output", chunk.verdict)
      if (finding) streamFindings.push(finding)
      if (chunk.verdict.action === "redact") streamReported.add(guard.id)
      else if (!streamTerminal) streamTerminal = { action: chunk.verdict.action }
    }
    return chunk.content
  }
  const output = (text: string) => {
    if (!text) return
    parts.push(text)
    if (buffering) buffered.push(text)
    else publishDelta(text)
  }
  const processDelta = (delta: string): string => {
    if (!streamActive || streamTerminal) return streamTerminal ? "" : delta
    let content = delta
    for (const { guard, stream } of openStreams) {
      if (!content) break
      content = recordChunk(guard, stream.push(content))
      if (streamTerminal) return ""
    }
    return content
  }
  const emit = (delta: string) => {
    if (!streamActive) {
      if (buffering) buffered.push(delta)
      else publishDelta(delta)
      return
    }
    const processed = processDelta(delta)
    if (processed) output(processed)
  }
  const flushStreams = () => {
    if (!streamActive) return
    for (let index = 0; index < openStreams.length; index += 1) {
      if (streamTerminal) break
      const current = openStreams[index]!
      let content = recordChunk(current.guard, current.stream.end())
      if (streamTerminal) break
      for (let next = index + 1; next < openStreams.length && content; next += 1) {
        const downstream = openStreams[next]!
        content = recordChunk(downstream.guard, downstream.stream.push(content))
        if (streamTerminal) {
          content = ""
          break
        }
      }
      if (content) output(content)
    }
  }
  let heard = false
  const response =
    options.publishEphemeral && model.stream
      ? await model.stream(request, (delta) => {
          heard = true
          if (prefix === undefined) return emit(delta)
          prefix += delta
          if (Presentation.USE.startsWith(prefix)) return
          emit(prefix)
          prefix = undefined
        })
      : await model.generate(request)
  const usage = response.usage ? TokenUsage.of(response.usage) : null
  if (usage) {
    state.usage = TokenUsage.add(state.usage, usage)
    memory.measured = complete ? { tokens: usage.input, messageCount: sent } : undefined
    // Kept with the checkpoint, so a resumed run compacts, and so selects, as this one would have.
    if (state.context) state.context.measured = memory.measured
    else state.measured = memory.measured
  }
  const { message } = response
  const refusal =
    response.refusal ??
    (response.finishReason === "refusal" || response.finishReason === "content_filter"
      ? (message.content ?? "")
      : undefined)
  const refused = refusal !== undefined
  const truncated = !refused && response.finishReason === "length"
  // None of a cut-off reply's calls is kept or run: any may hold only part of its arguments.
  const calls = truncated ? [] : Model.toolCalls(message)
  const asked = truncated && Model.toolCalls(message).length > 0
  // Part of an answer: cut off itself, or the end of one that was.
  const fragment = truncated || state.cut?.open === true
  const replies = (state.cut?.replies ?? 0) + (truncated ? 1 : 0)
  const continues = truncated && replies <= MAX_CONTINUATIONS && state.steps < options.maxSteps
  const control = !refused && message.content === Presentation.USE
  const final = refused || calls.length === 0
  const selected = control && final && response.finishReason === "stop" ? visual : undefined
  const content = refused
    ? refusal || message.content || null
    : control
      ? final
        ? (selected?.fallback ?? "No single visual answer is available. Please try again.")
        : null
      : message.content
  if (prefix && !control) emit(prefix)
  const streamed = streamActive && !control
  // A provider may answer a streamed request without a single delta: the guards then read the reply's own text.
  if (streamed && !heard && !refused && content) emit(content)
  if (streamed) flushStreams()
  const streamedText = parts.join("")
  const reasoning =
    !projected &&
    // Reasoning alone is nothing to continue from.
    !(truncated && !message.content) &&
    message.extraContent &&
    !(await Screen.sensitive(policyOf(options), message.extraContent, contextOf(options)))
      ? message.extraContent
      : undefined
  let part = false
  /** Stores the reply as it may be seen, never as it came: calls, text and provider reasoning are all screened. */
  const record = async (text: string | null, recorded: Model.ToolCall[], step: string | null = text) => {
    state.messages.push({
      role: "assistant",
      content: text,
      ...(recorded.length ? { toolCalls: recorded } : {}),
      ...(reasoning ? { extraContent: reasoning } : {}),
    })
    await options.publish({
      type: "step.finished",
      step: state.steps,
      text: step,
      finishReason: refused ? "refusal" : response.finishReason,
      ...(part && continues && step !== null ? { continues: true as const } : {}),
      usage,
      model: response.model ?? model.id,
      ...((response.provider ?? model.provider) ? { provider: response.provider ?? model.provider } : {}),
    })
  }
  const block = async (outcome: Guard.Outcome) => {
    await record(null, [])
    return { response, pending: [], blocked: blockedMessage(outcome) }
  }
  if (streamed && streamTerminal) {
    await announceFindings(options, streamFindings)
    return block({ action: streamTerminal.action, content: "", findings: streamFindings })
  }

  // A streamed reply has passed the leading guards; the rest see all of it, final answer or not.
  const answering = final && !refused
  const text = content === null ? null : streamed && !refused ? streamedText : content
  const guards = (streamed && !refused ? remainingOutputGuards : outputGuards).filter(
    // A guard on the answer as a whole judges the joined parts, not one of them.
    (guard) => (answering && !fragment) || !guard.answerOnly,
  )
  let checked = text
  let action: Guard.Outcome["action"] = "allow"
  // Text that was emptied or withheld by a streaming guard was still redacted.
  const findings = streamed && !refused ? streamFindings : []
  if (text !== null && (text !== "" || answering)) {
    const outcome = await evaluateGuards(options, guards, "output", text)
    action = outcome.action === "allow" && findings.length ? "redact" : outcome.action
    checked = Redact.text(outcome.content, policyOf(options).secrets())
    await announceFindings(options, [...findings, ...outcome.findings])
    if (stopped(action)) return block({ action, content: "", findings: [...findings, ...outcome.findings] })
  } else await announceFindings(options, findings)

  if (refused) {
    const said = checked?.trim()
    await record(said ? said : "[The model refused.]", [], said ? said : null)
    return {
      response,
      pending: [],
      refused: said ? `The model refused to answer: ${said}` : "The model refused to answer.",
    }
  }
  // A reply that looks like the result but was not submitted is an attempt that nothing has validated.
  const unsubmitted = owed && final && (projected || /^\s*(\{|\[|```)/.test(checked ?? ""))
  if (unsubmitted) {
    await record(NOT_SUBMITTED, [], null)
    if (truncated) state.cut = { replies, parts: [], ...(continues ? { open: true as const } : {}) }
    return { response, pending: [], ...(truncated ? { cut: { calls: asked, continues } } : {}) }
  }
  if (projected) checked = null
  // The text of an answer, kept to be joined with what follows. A run that owes a result has no such text.
  part = fragment && !asked && !owed && calls.length === 0
  if (fragment) {
    const parts = part ? [...(state.cut?.parts ?? []), checked ?? ""] : []
    if (truncated) state.cut = { replies, parts, ...(continues ? { open: true as const } : {}) }
    else if (calls.length) delete state.cut
    else state.cut = { replies: state.cut!.replies, parts }
  }
  // The answer, or in a correction anything that may restate it: only `run.finished` shows it.
  const withheld =
    (ruled && (correcting || final || calls.some((call) => call.name === Output.SUBMIT_RESULT))) ||
    // Not shown before the guards on the whole answer have seen it.
    (fragment && outputGuards.some((guard) => guard.answerOnly))
  if (buffering && !control && !projected && !withheld) {
    if (checked === text) for (const delta of buffered) publishDelta(delta)
    else if (checked) publishDelta(checked)
  }
  const pending: Pending[] = []
  for (const call of calls) pending.push(await screenCall(options, call))
  // Keep every tool call, but never store the control reply as conversational text.
  await record(
    checked,
    // Provider data on a call may hold the text of its arguments, as they were before projection.
    pending.map(({ recorded: { extraContent, ...call } }) =>
      projected || !extraContent ? call : { ...call, extraContent },
    ),
    withheld ? null : checked,
  )
  return {
    response,
    pending,
    presentation: action === "allow" ? selected?.presentation : undefined,
    ...(truncated ? { cut: { calls: asked, continues } } : {}),
  }
}

/** The conversation as the agent's context trimmers leave it, each shortened text checked again. */
async function trimmed(options: Options, state: State, memory: Memory) {
  const transforms = Transform.at(options.transforms, "context")
  if (!transforms.length) return { messages: state.messages, records: [] }
  // A shortened text is the same on every later request, so it is judged and reported once.
  const checked = (memory.trimmed ??= new Map<string, Guard.Outcome>())
  const result = await Transform.trim(transforms, state.messages, async (role, content) => {
    const key = `${role}:${content}`
    const known = checked.get(key)
    if (known) return { ...known, findings: [] }
    const stage = role === "tool" ? "tool.output" : "output"
    const guards = (options.guards ?? []).filter((guard) => guard.stages.includes(stage) && !guard.answerOnly)
    const outcome = await evaluateGuards(options, guards, stage, content)
    checked.set(key, outcome)
    return outcome
  })
  await announceFindings(options, result.findings)
  if (result.stopped) {
    await announceTransforms(options, result.records)
    throw new Refused(result.stopped.message)
  }
  // Shortened steps rewrite the prefix their provider reasoning was produced with.
  return { ...result, messages: Compaction.withoutStaleReasoning(state.messages, result.messages) }
}

/** What the model may call: the run's tools, `ask_user` and, with an output schema, `submit_result`. */
function definitionsOf(options: Pick<Options, "tools" | "output">): Model.ToolDefinition[] {
  const definitions = options.tools.definitions()
  if (!options.tools.lookup(ASK_USER)) definitions.push(askUserDefinition)
  if (options.output?.schema && !options.tools.lookup(Output.SUBMIT_RESULT))
    definitions.push(Output.definition(options.output.schema))
  return definitions
}

/** Whether a run's mandatory content fits its window, known before anything is asked of a model. */
export function fits(
  options: Pick<Options, "tools" | "output" | "task" | "systemPrompt"> & { context: ContextSelect.Window },
): boolean {
  return !ContextSelect.select({
    window: options.context,
    messages: [
      { role: "system", content: systemPrompt(options.systemPrompt ?? Prompts.DEFAULT_SYSTEM) },
      { role: "user", content: options.task },
    ],
    task: 1,
    tools: Model.visibleTools(definitionsOf(options), []),
  }).overflow
}

/** Where the current task is in a checkpoint stored before its index was recorded. */
function taskIndex(messages: Model.Message[], task: string) {
  const found = messages.findLastIndex((message) => message.role === "user" && message.content === task)
  return found === -1 ? Math.min(1, messages.length - 1) : found
}

/** The call ID of the only call a run for an MCP app makes. */
export const APP_CALL = "call_app"

/** Estimated tokens of each attached file's content: its text, a flat figure for an image, else its bytes. */
async function attachmentSizes(options: Options, state: State, memory: Memory) {
  const sizes = (memory.attachments ??= new Map<string, number>())
  for (const message of state.messages) {
    if (message.role !== "user" || typeof message.content === "string") continue
    for (const part of message.content) {
      if (part.type === "text" || sizes.has(part.artifactID)) continue
      const file = await options.attachments?.read(options.runID, part.artifactID)
      if (!file) continue
      sizes.set(
        part.artifactID,
        part.type === "image" ? IMAGE_TOKENS : Math.ceil((file.text?.length ?? file.bytes.length) / 4),
      )
    }
  }
  return sizes
}

/** A rough size of one image to a vision model; providers count by resolution, which is not known here. */
const IMAGE_TOKENS = 1600

/** Decides what of a call may be recorded, before the reply that holds it is stored. */
async function screenCall(options: Options, call: Model.ToolCall): Promise<Pending> {
  const policy = policyOf(options)
  const extra =
    call.extraContent && !(await Screen.sensitive(policy, call.extraContent, contextOf(options)))
      ? call.extraContent
      : undefined
  const recorded = (args: string): Model.ToolCall => ({
    id: call.id,
    name: call.name,
    arguments: args,
    ...(extra ? { extraContent: extra } : {}),
  })
  if (call.name === Output.SUBMIT_RESULT && options.output?.schema) {
    const submission = await screenResult(options, options.output.schema, call)
    // Only a result that passed every check is recorded. A failed attempt leaves its error behind, not its content.
    return {
      call,
      recorded: recorded(submission.valid ? JSON.stringify(submission.value) : Screen.WITHHELD),
      submission,
    }
  }
  const input = await screenToolInput(options, call, call.arguments)
  return {
    call,
    recorded: recorded(stopped(input.action) ? Screen.WITHHELD : Screen.secrets(policy, input.content)),
    input,
  }
}

/**
 * The one path to a structured result: schema, the run's output guards (engine-wide first), known secrets, then the
 * schema again, since a redaction can break it.
 */
async function screenResult(
  options: Options,
  schema: Record<string, unknown>,
  call: Model.ToolCall,
): Promise<Submission> {
  const invalid = (error: string): Submission => ({ valid: false, error, findings: [] })
  const checker = checkerFor(schema)
  if ("error" in checker) return invalid(`Output schema is invalid: ${checker.error}`)
  const value = parse(call.arguments)
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return invalid(Output.invalid("Result must be a JSON object."))
  const submitted = checker.parse(value)
  if (!submitted.ok) return invalid(Output.invalid(submitted.error))
  const policy = policyOf(options)
  const guards = policy.guards.filter((guard) => guard.stages.includes("output"))
  const outcome = await Screen.json(
    policy,
    guards,
    "output",
    JSON.stringify(submitted.value),
    contextOf(options, { callID: call.id, tool: call.name }),
  )
  const { findings } = outcome
  if (stopped(outcome.action))
    return { valid: false, error: blockedMessage(outcome), blocked: blockedMessage(outcome), findings }
  // A redaction that leaves no JSON (a number replaced, say) fails this check like any other.
  const safe = checker.parse(parse(Screen.secrets(policy, outcome.content)))
  if (!safe.ok) return { valid: false, error: BROKEN, broken: true, findings }
  const transforms = Transform.at(options.transforms, "output")
  if (!transforms.length) return { valid: true, value: safe.value, findings }
  const meta = contextOf(options, { callID: call.id, tool: call.name })
  // The projected result takes the same path again: guards, known secrets and the schema.
  const result = await Transform.run(transforms, JSON.stringify(safe.value), {
    check: async (next) => {
      const checked = await Screen.json(policy, guards, "output", next, meta)
      return { ...checked, content: Screen.secrets(policy, checked.content) }
    },
    valid: (next) => checker.parse(parse(next)).ok,
  })
  const all = [...findings, ...result.findings]
  if (result.stopped)
    return {
      valid: false,
      error: result.stopped.message,
      blocked: result.stopped.message,
      findings: all,
      records: result.records,
    }
  const projected = checker.parse(parse(result.content))
  return projected.ok
    ? { valid: true, value: projected.value, findings: all, records: result.records }
    : { valid: false, error: BROKEN, broken: true, findings: all, records: result.records }
}

/**
 * Permission is asked one call at a time, in the order the model asked. Consecutive approved read-only calls
 * run together; anything else waits for them first. Results always enter the history in call order.
 */
async function answerCalls(
  options: Options,
  state: State,
  calls: Pending[],
): Promise<{ handoff?: Handoff; blocked?: string }> {
  const batch: Running[] = []
  let handoff: Handoff | undefined
  let blocked: string | undefined
  const record = (running: Running) => {
    const ended = options.handoff?.(running.call.id)
    if (ended !== undefined) handoff = ended
  }
  const flush = async () => {
    for (const running of batch.splice(0)) {
      const trip = await finish(options, state, running)
      if (trip !== undefined && blocked === undefined) blocked = trip
      record(running)
    }
  }

  for (const entry of calls) {
    const { recorded } = entry
    if (blocked !== undefined) {
      await finish(options, state, await stoppedRunning(options, state.steps, recorded, blocked))
      continue
    }
    if (options.signal?.aborted) {
      await flush()
      await finish(options, state, await cancelled(options, state.steps, recorded))
      continue
    }
    const approved = await begin(options, state, entry)
    if (approved.blocked !== undefined && blocked === undefined) blocked = approved.blocked
    if (approved.parallel && approved.blocked === undefined) {
      batch.push(start(await recheck(options, state, approved), options.signal))
      continue
    }
    // Anything that may change things starts only once the read-only calls before it have finished.
    await flush()
    const { running, trip } = await runAlone(options, state, approved)
    if (trip !== undefined && blocked === undefined) blocked = trip
    record(running)
  }
  await flush()
  return {
    ...(handoff === undefined ? {} : { handoff }),
    ...(blocked === undefined ? {} : { blocked }),
  }
}

/** Sends one admitted call by itself and records its result. */
async function runAlone(options: Options, state: State, approved: Approved) {
  if (approved.effect === "unsafe" && approved.blocked === undefined && !options.signal?.aborted)
    await markStarted(options, state, state.steps, approved.call.id, approved.edited, approved.hidden)
  const running = start(await recheck(options, state, approved), options.signal)
  return { running, trip: await finish(options, state, running) }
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
  /** True when `outcome` came from executing the tool, so `tool.output` guards apply. */
  guardOutput?: boolean
  /** Set when a trip ended the run; the call is still answered so history stays matched. */
  blocked?: string
  /** Why the call never ran, when it did not. */
  notRun?: Event.NotRun
  audit: Audit
  outputFile?: Tool.Prepared["outputFile"]
  /** Set for a built-in `submit_result` call, applied to run state when the call finishes. */
  submission?: Submission
  write?: Sending
  /** Set for the answer of a background child, which answers no open call and reaches the model as a message. */
  delivery?: BackgroundChild
}

/**
 * The record of a call that writes, updated while it runs. `sent` means it was marked `dispatched`; `known` that
 * `tool.finished` should name the record although this process did not send it.
 */
type Sending = {
  id: string
  sent: boolean
  known?: boolean
  /** Set when an identical write stood in the way. */
  heldBy?: Run.Write
}

/** A call that passed parsing and permission (or was refused), not yet started. */
type Approved = Omit<Running, "outcome" | "started"> & {
  run: () => Promise<Tool.Outcome>
  /** Why the call may no longer be sent, asked right before it is. */
  recheck?: () => Promise<string | undefined>
  /** The stored form of the arguments an edit put in place of the model's. */
  edited?: string
  /** True when values are hidden in the stored arguments. */
  hidden?: boolean
}

function start(approved: Approved, signal?: AbortSignal): Running {
  // Permission, earlier reads or the unsafe checkpoint may have yielded since the batch checked cancellation.
  if (signal?.aborted && approved.effect !== undefined)
    return { ...cancelledResult(approved.call, approved.audit), ...(approved.write ? { write: approved.write } : {}) }
  const { run, recheck: _recheck, edited: _edited, hidden: _hidden, ...rest } = approved
  return { ...rest, started: performance.now(), outcome: run() }
}

/**
 * Publishes `tool.called` with the resolved operation, then admits the call. Order: parse, `tool.input`, permission,
 * `memory.write`, execute (after authority is checked again), `tool.output` (applied when the outcome is recorded).
 */
async function begin(options: Options, state: State, entry: Pending): Promise<Approved> {
  const { call, recorded, input, submission } = entry
  await options.publish({
    type: "tool.called",
    step: state.steps,
    callID: call.id,
    tool: call.name,
    // A structured result still to be checked against the completion rules is not shown yet.
    arguments: submission && options.completion ? Screen.WITHHELD : recorded.arguments,
    ...(options.direct ? { origin: "app" as const } : {}),
    ...(submission || call.name === ASK_USER ? {} : await operationOf(options, state, entry)),
  })
  await announceFindings(options, input?.findings ?? submission?.findings ?? [], call.id)
  await announceTransforms(options, input?.records ?? submission?.records, call.id)
  return admit(options, state, entry, options.permission)
}

/** What a call would do, as safe references: nothing here repeats an argument that a guard or secret covers. */
async function operationOf(options: Options, state: State, { call, input }: Pending) {
  if (!input || stopped(input.action)) return {}
  const prepared = options.tools.prepare(call.name, input.content, prepareContext(options, state, call))
  if ("error" in prepared) return {}
  const connections = await connectionsOf(options, prepared)
  return {
    effect: options.effectOf?.(prepared) ?? Tool.effectOf(prepared.tool),
    resources: await shownResources(options, call, prepared.resources),
    ...(prepared.tool.pin ? { pin: prepared.tool.pin } : {}),
    ...(connections.length ? { connections: connections.map(reference) } : {}),
  }
}

async function connectionsOf(options: Options, prepared: Tool.Prepared): Promise<Tool.Target[]> {
  const run = { runID: options.runID, ...(options.userID === undefined ? {} : { userID: options.userID }) }
  return (await prepared.tool.connections?.(run)) ?? []
}

function reference({ state: _state, connect: _connect, ...connection }: Tool.Target): PermissionContract.ConnectionRef {
  return connection
}

function shownResources(options: Options, call: Model.ToolCall, resources: string[]) {
  const meta = { callID: call.id, tool: call.name }
  return Promise.all(resources.map((resource) => scrub(options, resource, meta)))
}

/** Parses, runs `tool.input` guards and asks permission for one call, and builds what would run it. */
async function admit(options: Options, state: State, entry: Pending, gate: Permission.Gate): Promise<Approved> {
  const { call, recorded, input, submission } = entry
  const step = state.steps
  /** The record of the call as it is being asked about. */
  let pending: Sending | undefined
  const refused = (
    notRun: Event.NotRun,
    outcome: Tool.Outcome,
    audit: Audit = { resources: [], approval: "none" },
    blocked?: string,
  ): Approved => ({
    call,
    run: () => Promise.resolve(outcome),
    parallel: false,
    notRun,
    audit,
    ...(blocked === undefined ? {} : { blocked }),
    ...(pending ? { write: pending } : {}),
  })
  if (submission) {
    const outcome = submission.valid ? { output: "Result submitted.", isError: false } : Tool.failure(submission.error)
    if (!submission.valid && submission.blocked !== undefined)
      return refused("blocked", outcome, undefined, submission.blocked)
    return {
      call: recorded,
      run: () => Promise.resolve(outcome),
      parallel: false,
      audit: { resources: [], approval: "none" },
      submission,
    }
  }
  const guardInput = (): string | Approved => {
    if (!stopped(input!.action)) return input!.content
    const error = blockedMessage(input!)
    return refused(
      "blocked",
      Tool.failure(error),
      lookedUpAudit(options, call, false),
      input!.action === "trip" ? error : undefined,
    )
  }
  const writesOff = state.completion?.correction !== undefined || options.writesOff?.() === true
  if (call.name === ASK_USER) {
    // A question could carry the unpublished answer to the person.
    if (writesOff) return refused("denied", Tool.failure(CORRECTING))
    const guarded = guardInput()
    if (typeof guarded !== "string") return guarded
    const effective = guarded === call.arguments ? call : { ...call, arguments: guarded }
    const binding = bindingFor(state, entry.prior)
    return {
      call: effective,
      run: () => askUserOutcome(options, effective, binding),
      parallel: false,
      audit: { resources: [], approval: "none" },
    }
  }
  const context = prepareContext(options, state, call)
  const prepared = options.tools.prepare(call.name, call.arguments, context)
  if ("error" in prepared) return refused("invalid", Tool.failure(prepared.error), lookedUpAudit(options, call, false))
  const guarded = guardInput()
  if (typeof guarded !== "string") return guarded
  const guardedPrepared = guarded === call.arguments ? prepared : options.tools.prepare(call.name, guarded, context)
  if ("error" in guardedPrepared)
    return refused(
      "invalid",
      Tool.failure(
        `Invalid arguments after ${rewritten(input!.records) ? "transforms" : "guardrail redaction"}: ${guardedPrepared.error}`,
      ),
      lookedUpAudit(options, call, false),
    )
  const effective = await guardPrepared(options, call, guardedPrepared, guarded)
  if ("error" in effective)
    return refused("blocked", Tool.failure(effective.error), lookedUpAudit(options, call, false), effective.blocked)
  const { prepared: parsed, arguments: permissionArguments } = effective
  // It shows the run only what the run was already given, so no rule or person is asked.
  if (call.name === ResultTool.NAME && keepers.has(options)) {
    const authority = await options.authority?.()
    if (authority?.refusal !== undefined)
      return refused("denied", Tool.failure(authority.refusal), { resources: [], approval: "denied" })
    return {
      call,
      run: () => options.tools.execute(parsed, { runID: options.runID, callID: call.id, step, signal: options.signal }),
      parallel: true,
      effect: "read",
      guardOutput: true,
      audit: { resources: [], approval: "none" },
    }
  }
  // It changes only the session's own list, which opting in grants: nobody is asked, but a rule may still deny it.
  if (call.name === TasksTool.NAME && taskCalls.has(options)) {
    // A list is shown to people, so it could carry the unpublished answer.
    if (writesOff) return refused("denied", Tool.failure(CORRECTING))
    const authority = await options.authority?.()
    if (authority?.refusal !== undefined)
      return refused("denied", Tool.failure(authority.refusal), { resources: [], approval: "denied" })
    if (await denies(parsed))
      return refused("denied", Tool.failure(`The permission policy does not allow ${TasksTool.NAME}.`), {
        resources: [],
        approval: "denied",
      })
    return {
      call,
      run: () => options.tools.execute(parsed, { runID: options.runID, callID: call.id, step, signal: options.signal }),
      parallel: false,
      effect: "read",
      audit: { resources: [], approval: "none" },
    }
  }
  // A transform must not turn a call the rules refuse as written into one they accept.
  if (rewritten(input!.records) && (await denies(prepared)))
    return refused(
      "denied",
      Tool.failure(
        `The permission policy does not allow ${prepared.tool.name} on ${prepared.resources.join(", ") || "this input"}.`,
      ),
      { pin: prepared.tool.pin, resources: parsed.resources, approval: "denied" },
    )
  // Every ask binds one request ID, held by the server, to this run, call, operation, target and arguments.
  let target: Target = { prepared: parsed, arguments: permissionArguments }
  let priorEdit: { original: string; edited: string } | undefined
  let original: string | undefined
  for (let attempt = 1; ; attempt++) {
    const tool = target.prepared.tool
    const audit = { pin: tool.pin, resources: target.prepared.resources, approval: "none" as Approval }
    const authority = await options.authority?.()
    if (authority?.refusal !== undefined)
      return refused("denied", Tool.failure(authority.refusal), { ...audit, approval: "denied" })
    const connections = await connectionsOf(options, target.prepared)
    const shown = {
      arguments: Screen.secrets(policyOf(options), target.arguments),
      resources: await shownResources(options, call, target.prepared.resources),
    }
    original ??= shown.arguments
    const effect = options.effectOf?.(target.prepared) ?? Tool.effectOf(tool)
    if (writesOff && effect !== "read")
      return refused("denied", Tool.failure(CORRECTING), { ...audit, approval: "denied" })
    // Delegation writes nothing itself: the child records its own writes.
    const claim =
      options.writes && effect !== "read" && tool.name !== TaskTool.NAME
        ? await options.writes.request({
            id: Id.create("effect"),
            step,
            callID: call.id,
            tool: tool.name,
            arguments: canonical(Redact.value(target.prepared.input, policyOf(options).secrets())),
            repeatable: effect === "idempotent",
          })
        : undefined
    if (options.writes && effect !== "read" && tool.name !== TaskTool.NAME) {
      if (!claim) throw new Superseded()
      if (claim.kind === "refused") {
        pending = { id: claim.write.id, sent: false, heldBy: claim.write }
        return refused("unresolved", Tool.failure(heldBack(claim.write)), audit)
      }
      pending = { id: claim.write.id, sent: false }
    }
    // While another write of this tool is unresolved, a person decides even where the rules allow it.
    // An app is hostile input: whatever it asks to change is put to the person, and the answer is not remembered.
    const appWrite = options.direct !== undefined && effect !== "read"
    const asker = appWrite || (claim?.kind === "ready" && claim.related) ? gate.reconfirm(tool.name) : gate
    const asking: Permission.AskInput = {
      runID: options.runID,
      callID: call.id,
      tool: tool.name,
      resources: target.prepared.resources,
      arguments: target.arguments,
      shown,
      tainted: state.tainted,
      effect,
      ...(tool.pin ? { pin: tool.pin } : {}),
      ...(connections.length ? { connections: connections.map(reference) } : {}),
      attempt,
      ...(appWrite ? { confirm: true } : {}),
      ...(options.direct ? { origin: "app" as const } : {}),
      ...(authority?.ruleset ? { current: authority.ruleset } : {}),
      wait: bindingFor(state, entry.prior),
    }
    // Stored with the wait's checkpoint: these arguments could not be rebuilt after a restart.
    if (shown.arguments !== target.arguments) state.hidden = [...new Set([...(state.hidden ?? []), call.id])]
    let judged: Judged | undefined
    let person: { repliedBy?: string } | undefined
    let expired = false
    const asked = target
    const decision = await asker.ask(
      {
        ...asking,
        // An edited call is asked about even where the rules would allow it.
        ...(attempt > 1 ? { confirm: true } : {}),
        ...(priorEdit ? { priorEdit } : {}),
        expired: () => {
          expired = true
        },
        approved: (repliedBy) => {
          person = repliedBy === undefined ? {} : { repliedBy }
        },
        review: async (raw) => {
          judged = await judgeEdit(options, call, asked, shown.arguments, raw, context, (written) => denies(written))
          return { changed: judged.changed, recorded: judged.recorded }
        },
      },
      options.signal,
    )
    // Cancelling answers a pending ask with a rejection nobody gave.
    if (!decision.allowed && decision.reason === "rejected" && options.signal?.aborted)
      return refused("cancelled", { output: CANCELLED, isError: false }, audit)
    if (!decision.allowed && decision.reason === "denied") {
      return refused(
        "denied",
        Tool.failure(
          `The permission policy does not allow ${tool.name} on ${target.prepared.resources.join(", ") || "this input"}.`,
        ),
        { ...audit, approval: "denied" },
      )
    }
    if (!decision.allowed) {
      return refused(
        "rejected",
        {
          output: decision.message
            ? `The user rejected this action: ${decision.message}`
            : expired
              ? EXPIRED
              : REJECTED,
          isError: false,
        },
        { ...audit, approval: "rejected" },
      )
    }
    if (decision.arguments === undefined || !judged)
      return dispatch(target.prepared, connections, asking, person, asker)
    await announceFindings(options, judged.findings, call.id)
    await announceTransforms(options, judged.records, call.id)
    if ("error" in judged)
      return refused(
        judged.blocked !== undefined || judged.recorded === Screen.WITHHELD ? "blocked" : "invalid",
        Tool.failure(`Edited arguments are invalid: ${judged.error}`),
        audit,
        judged.blocked,
      )
    // The edit is another intent, so it gets another record.
    if (pending && canonical(judged.target.prepared.input) !== canonical(target.prepared.input)) {
      await options.writes!.move(pending.id, ["requested"], "not_sent")
      pending = undefined
    }
    target = judged.target
    priorEdit = { original, edited: judged.recorded }
  }

  async function denies(written: Tool.Prepared) {
    const authority = await options.authority?.()
    const standing = await gate.standing({
      runID: options.runID,
      callID: call.id,
      tool: written.tool.name,
      resources: written.resources,
      arguments: call.arguments,
      effect: options.effectOf?.(written) ?? Tool.effectOf(written.tool),
      ...(authority?.ruleset ? { current: authority.ruleset } : {}),
    })
    return standing === "deny"
  }

  /** `approvedConnections` are the ones the approval named, read before anyone was asked. */
  async function dispatch(
    approved: Tool.Prepared,
    approvedConnections: Tool.Target[],
    asking: Permission.AskInput,
    person: { repliedBy?: string } | undefined,
    asker: Permission.Gate,
  ): Promise<Approved> {
    let edited = approved
    const audit = { pin: edited.tool.pin, resources: edited.resources, approval: "allowed" as Approval }
    if (edited.tool.name === TOOL_NAMES.save) {
      const input = edited.input as { text?: unknown }
      if (typeof input.text === "string") {
        const write = await check(options, "memory.write", input.text, { callID: call.id, tool: edited.tool.name })
        await announce(options, write, call.id)
        if (stopped(write.action)) {
          const trip = write.action === "trip" ? blockedMessage(write) : undefined
          return refused("blocked", Tool.failure(blockedMessage(write)), audit, trip)
        }
        if (write.action === "redact") {
          const rewritten = options.tools.prepare(edited.tool.name, JSON.stringify({ ...input, text: write.content }))
          if ("error" in rewritten)
            return refused(
              "invalid",
              Tool.failure(`Invalid memory input after guardrail redaction: ${rewritten.error}`),
              audit,
            )
          edited = rewritten
        }
      }
    }
    /** Why the call may no longer be sent. A connection the run's user is still to add is not a change. */
    const revoked = async (): Promise<string | undefined> => {
      const authority = await options.authority?.(person?.repliedBy)
      if (authority?.refusal !== undefined) return authority.refusal
      const standing = await asker.standing({
        ...asking,
        ...(authority?.ruleset ? { current: authority.ruleset } : {}),
      })
      if (standing === "deny" || (standing === "ask" && !person))
        return `The permission rules no longer allow ${edited.tool.name} on ${edited.resources.join(", ") || "this input"}.`
      return undefined
    }
    const recheck = async () => {
      const refusal = await revoked()
      if (refusal !== undefined) return refusal
      const now = await connectionsOf(options, edited)
      const lost = approvedConnections
        .filter((before) => before.state === "connected")
        .map((before) => ({
          before,
          after: now.find(
            (entry) => entry.toolboxID === before.toolboxID && entry.authSchemeID === before.authSchemeID,
          ),
        }))
        .find(({ before, after }) => after?.state !== "connected" || after.connectionID !== before.connectionID)
      if (!lost) return undefined
      return lost.after?.state === "disabled"
        ? `Connection '${lost.before.connectionID}' for auth scheme '${lost.before.authSchemeID}' is disabled`
        : `The connection for auth scheme '${lost.before.authSchemeID}' changed since this call was approved. Call it again if it is still needed.`
    }
    // Asked after the approval and before the write is marked as sent: waiting for a person is not a call in flight,
    // and the tool's time limit does not cover it. `recheck` then confirms the call is still allowed.
    const connectionBinding = bindingFor(
      state,
      // A connection that was saved is looked at again, not taken from an old wait.
      entry.prior?.filter((wait) => wait.status !== "resolved"),
    )
    const gaveUp = await connectMissing(options, call, edited, asking.shown!.arguments, connectionBinding)
    if (gaveUp) return refused(gaveUp.notRun, gaveUp.outcome, audit)
    const held = await holdFor(options, call, edited, asking.shown!.arguments, bindingFor(state, entry.prior))
    if (held && "gaveUp" in held) return refused(held.gaveUp.notRun, held.gaveUp.outcome, audit)
    const write = pending
    const execute = () =>
      options.tools.execute(edited, {
        runID: options.runID,
        callID: call.id,
        idempotencyKey: write?.id ?? `${options.runID}:${call.id}`,
        step,
        ...(options.agentID === undefined ? {} : { agentID: options.agentID }),
        ...(options.userID === undefined ? {} : { userID: options.userID }),
        // The account a run acts alone as is what its tools read with, never the person on record.
        ...(options.accountID === undefined ? {} : { userID: options.accountID }),
        ...(options.memory === undefined ? {} : { memory: options.memory }),
        ...(state.tainted ? { tainted: true } : {}),
        ...(held ? { reply: held.reply } : {}),
        ...(options.knowledgeBases === undefined ? {} : { knowledgeBases: options.knowledgeBases }),
        ...(options.toolOutputMaxChars ? { maxOutputChars: options.toolOutputMaxChars } : {}),
        publish: (event) => options.publish(event),
        signal: options.signal,
        ...(options.connection
          ? {
              connection: async (need, signal) => {
                const connected = await options.connection!.ask(
                  {
                    runID: options.runID,
                    callID: call.id,
                    tool: edited.tool.name,
                    arguments: asking.shown!.arguments,
                    ...need,
                    wait: connectionBinding,
                  },
                  signal ?? options.signal,
                )
                // The wait for a person may have been long: what allowed the call must still hold.
                if (!connected.connected || (await revoked()) === undefined) return connected
                return { connected: false, outcome: "cancelled" }
              },
            }
          : {}),
      })
    /** `dispatched` is stored before anything is sent, and only one caller gets it. */
    const run = async (): Promise<Tool.Outcome> => {
      if (!write) return execute()
      const claim = await options.writes!.dispatch(write.id)
      if (!claim) throw new Superseded()
      if (claim.kind === "refused") {
        write.heldBy = claim.write
        return Tool.failure(heldBack(claim.write))
      }
      if (!options.signal?.aborted) {
        write.sent = true
        return execute()
      }
      await options.writes!.move(write.id, ["dispatched"], "not_sent")
      return { output: CANCELLED, isError: false }
    }
    const effect = options.effectOf?.(edited) ?? Tool.effectOf(edited.tool)
    return {
      call,
      run,
      hidden: asking.shown!.arguments !== asking.arguments,
      ...(write ? { write } : {}),
      recheck,
      parallel: effect === "read",
      effect,
      guardOutput: true,
      audit: { ...audit, resources: edited.resources },
      ...(edited.outputFile ? { outputFile: edited.outputFile } : {}),
      ...(priorEdit ? { edited: priorEdit.edited } : {}),
    }
  }
}

/**
 * Waits for the run's user to connect each account the call needs and they can add. Returns why the call is not run,
 * or nothing once it may go on.
 */
async function connectMissing(
  options: Options,
  call: Model.ToolCall,
  prepared: Tool.Prepared,
  shown: string,
  binding: Wait.Binding,
) {
  if (!options.connection) return undefined
  const missing = (await connectionsOf(options, prepared)).filter((target) => target.connect)
  for (const { toolboxID, authSchemeID, connect } of missing) {
    const decision = await options.connection.ask(
      {
        runID: options.runID,
        callID: call.id,
        tool: prepared.tool.name,
        arguments: shown,
        toolboxID,
        authSchemeID,
        ...connect!,
        wait: binding,
      },
      options.signal,
      async () =>
        (await connectionsOf(options, prepared)).find(
          (now) => now.toolboxID === toolboxID && now.authSchemeID === authSchemeID && now.state === "connected",
        )?.connectionID,
    )
    if (options.signal?.aborted) return { notRun: "cancelled" as const, outcome: { output: CANCELLED, isError: false } }
    if (!decision.connected)
      return {
        notRun: "rejected" as const,
        outcome: Tool.failure(
          `Nothing was sent: the user's ${connect!.toolbox} account is not connected.${
            decision.outcome === "rejected"
              ? " The request to connect it was refused."
              : decision.outcome === "timed_out"
                ? " Nobody connected it before the request expired."
                : ""
          } Ask them to connect it, then try again.`,
        ),
      }
  }
  return undefined
}

function bindingFor(state: State, prior?: readonly WaitContract.Info[]): Wait.Binding {
  return { step: state.steps, checkpoint: () => snapshot(state), ...(prior?.length ? { prior } : {}) }
}

/**
 * Waits for the review or outside reply a tool declares, before anything is sent. Nothing when it needs none, why the
 * call is not run when the wait did not end in a yes, else the accepted reply.
 */
async function holdFor(
  options: Options,
  call: Model.ToolCall,
  prepared: Tool.Prepared,
  shown: string,
  binding: Wait.Binding,
) {
  const spec = prepared.tool.wait?.(prepared.input)
  if (!spec) return undefined
  const gaveUp = (output: string, notRun: "rejected" | "cancelled" = "rejected") => ({
    gaveUp: { notRun, outcome: notRun === "cancelled" ? { output, isError: false } : Tool.failure(output) },
  })
  if (!options.hold) return gaveUp(`Nothing was sent: ${prepared.tool.name} needs a reply that nobody can give here.`)
  const wait = await options.hold(
    {
      callID: call.id,
      tool: prepared.tool.name,
      kind: spec.kind,
      ...(spec.role ? { role: spec.role } : {}),
      prompt: await scrub(options, spec.prompt, { callID: call.id, tool: prepared.tool.name }),
      arguments: shown,
      actions: spec.actions ?? (spec.kind === "review" ? ["approve", "reject"] : ["reply", "reject"]),
      schema: spec.schema ?? { type: "object" },
    },
    binding,
  )
  if (options.signal?.aborted) return gaveUp(CANCELLED, "cancelled")
  if (wait.status !== "resolved" || !wait.decision?.action)
    return gaveUp(
      `Nothing was sent: the ${spec.kind === "review" ? "review" : "reply"} ${wait.status === "expired" ? "did not arrive in time" : "was refused"}.`,
    )
  // Whoever answered must still be allowed to when the call goes out.
  const refusal = (await options.authority?.(wait.decision.by))?.refusal
  if (refusal !== undefined) return gaveUp(refusal)
  const { action, data, by } = wait.decision
  return { reply: { action, data, ...(by ? { by } : {}) } }
}

/** Right before a call is sent: authority and its connection must still be what they were when it was allowed. */
async function recheck(options: Options, state: State, approved: Approved): Promise<Approved> {
  if (approved.effect === undefined || options.signal?.aborted) return approved
  const refusal = await approved.recheck?.()
  if (refusal === undefined) {
    // Should this not hold, `dispatch` refuses the call.
    if (approved.write) await options.writes!.move(approved.write.id, ["requested"], "authorized")
    return approved
  }
  return {
    ...(approved.write ? { write: approved.write } : {}),
    call: approved.call,
    run: () => Promise.resolve(Tool.failure(refusal)),
    parallel: false,
    notRun: "denied",
    audit: { ...approved.audit, approval: "denied" },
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

/** A built-in `ask_user` call: waits for the person's answer through the gate, with the gate's timeout. */
function askUserOutcome(options: Options, call: Model.ToolCall, binding: Wait.Binding): Promise<Tool.Outcome> {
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
        wait: binding,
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
function askUserRunning(options: Options, call: Model.ToolCall, binding: Wait.Binding): Running {
  return {
    call,
    started: performance.now(),
    outcome: askUserOutcome(options, call, binding),
    parallel: false,
    audit: { resources: [], approval: "none" },
  }
}

/**
 * Finishes an unanswered call resumed from stored state, such as a child run continued from its checkpoint. What it
 * returned has not reached this run yet, so it passes the same checks as the result of a call just made.
 */
function resumedRunning(options: Options, call: Model.ToolCall, outcome: Tool.Outcome): Running {
  const tool = options.tools.lookup(call.name)
  return {
    call,
    started: performance.now(),
    outcome: Promise.resolve(outcome),
    parallel: false,
    effect: tool ? Tool.effectOf(tool) : "unsafe",
    guardOutput: true,
    audit: { ...lookedUpAudit(options, call, true), approval: "allowed" },
  }
}

/** Answers a call left unanswered on resume after a guardrail trip ended the run, keeping calls matched by ID. */
function resumedStopped(options: Options, call: Model.ToolCall, blocked: string): Running {
  return {
    call,
    started: performance.now(),
    outcome: Promise.resolve(Tool.failure(blocked)),
    parallel: false,
    // The call was in flight when the process died, so it may have run: no `notRun` here.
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
  return cancelledResult(call, lookedUpAudit(options, call, true))
}

function cancelledResult(call: Model.ToolCall, audit: Audit): Running {
  return {
    call,
    started: performance.now(),
    outcome: Promise.resolve({ output: CANCELLED, isError: false }),
    parallel: false,
    notRun: "cancelled",
    audit,
  }
}

/** Answers a call left in a reply after a guardrail trip ended the run, keeping calls matched by ID. */
async function stoppedRunning(options: Options, step: number, call: Model.ToolCall, blocked: string): Promise<Running> {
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
    outcome: Promise.resolve(Tool.failure(blocked)),
    parallel: false,
    notRun: "stopped",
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

/** Records one call's result. Returns the blocked answer when a `tool.output` trip ended the run. */
async function finish(options: Options, state: State, running: Running): Promise<string | undefined> {
  const ran = await running.outcome
  const meta = { callID: running.call.id, tool: running.call.name }
  const asked = taskCalls.get(options)?.get(running.call.id)
  taskCalls.get(options)?.delete(running.call.id)
  const tasks = asked && !ran.isError ? await saveTasks(options, state, running.call.id, asked) : undefined
  const settled: Tool.Outcome = tasks?.outcome ?? ran
  const shorten = (output: string) =>
    options.toolOutputMaxChars ? Tool.truncate(output, options.toolOutputMaxChars) : output
  const keeper = keepers.get(options)
  const taken = keeper?.take(running.call.id)
  // Set for a page of a stored result: `settled` then holds the whole of it, and the page is cut after the redactors.
  const reading = running.call.name === ResultTool.NAME && !settled.isError ? taken : undefined
  let footer = ""
  const view = (output: string) => {
    if (!reading) return shorten(output)
    const page = ResultTool.page(Screen.secrets(policyOf(options), output), reading, pageChars(options))
    footer = page.footer
    return page.text
  }
  let outcome = settled
  let blocked: string | undefined = tasks?.blocked
  let redacted = false
  const { advice, ...recorded } = await settleWrite(options, running, settled, meta)
  // Only what a tool really returned is projected; an error is a message, not its result.
  const projection =
    running.guardOutput && !settled.isError && !reading ? await projectOutput(options, settled.output, meta) : undefined
  const source = projection?.content ?? settled.output
  // The whole text as the guards and projectors leave it, which alone may be stored. Unset when none of it may be.
  let checked = running.guardOutput && !projection?.stopped ? source : undefined
  if (projection && source !== settled.output) {
    // A card or a cited passage may hold what was left out.
    redacted = true
    outcome = { output: source, isError: false }
  }
  if (projection?.stopped) {
    redacted = true
    outcome = { output: projection.stopped.message, isError: true }
    if (projection.stopped.action === "trip") blocked = projection.stopped.message
  } else if (running.guardOutput && options.guards?.length) {
    const guards = options.guards.filter((guard) => guard.stages.includes("tool.output"))
    // Redactors see the whole output first: shortening could cut a match in two and keep half of it.
    const whole = await evaluateGuards(
      options,
      guards.filter((guard) => guard.perValue),
      "tool.output",
      source,
      meta,
    )
    // A stop on the whole output stands: the guards listed after it have not seen any of it.
    const output = stopped(whole.action)
      ? whole
      : await evaluateGuards(options, guards, "tool.output", view(whole.content), meta)
    const early = whole.findings.filter(
      (finding) => finding.action === "redact" && !output.findings.some((f) => f.guardrailID === finding.guardrailID),
    )
    await announceFindings(options, [...early, ...output.findings], running.call.id)
    redacted ||= whole.action === "redact" || output.action === "redact" || stopped(output.action)
    if (stopped(output.action)) {
      checked = undefined
      outcome = { output: blockedMessage(output), isError: true }
      if (output.action === "trip") blocked = blockedMessage(output)
    } else {
      // A redaction that only the shortened text got cannot be applied to the whole.
      checked = output.action === "redact" && output.content !== view(whole.content) ? undefined : whole.content
      // Drop a visual result with the text: the card may carry what the guard redacted.
      if (reading || whole.action === "redact" || output.action === "redact")
        outcome = { output: output.content, isError: outcome.isError }
    }
  } else if (reading) outcome = { output: view(outcome.output), isError: false }
  // A failed call's words are shown to people, and a refusal may quote the arguments it refused.
  if (outcome.isError) {
    outcome = { ...outcome, output: await scrub(options, outcome.output, meta) }
    if (checked !== undefined) checked = await scrub(options, checked, meta)
  }
  // A page is already cut to size.
  if (!reading) outcome = { ...outcome, output: shorten(outcome.output) }
  else if (!outcome.isError) outcome = { ...outcome, output: `${outcome.output}\n\n${footer}` }
  const trust = reading?.trust ?? trustOf(options, running.call.name)
  const { delivery } = running
  // Passages are searched again, so a revoked source stays revoked.
  const keeps =
    keeper !== undefined &&
    running.guardOutput === true &&
    !settled.citations?.length &&
    keepable(options, running.call.name)
  const long = options.toolOutputMaxChars !== undefined && (checked?.length ?? 0) > options.toolOutputMaxChars
  const saved = keeps && long ? await store(options, running.call.name, trust, checked!) : undefined
  // Said after shortening, so it is never cut off.
  if (saved)
    outcome = { ...outcome, output: `${outcome.output}\n${Prompts.cutResult(saved.id, saved.kept, saved.total)}` }
  const resultID = reading?.id ?? (saved?.kept ? saved.id : undefined)
  const unkept =
    keeper !== undefined &&
    running.guardOutput === true &&
    resultID === undefined &&
    (!keeps || checked === undefined || saved?.kept === 0)
  // Said after shortening, so it is never cut off.
  if (advice) outcome = { ...outcome, output: `${outcome.output}\n${advice}` }
  // A passage of a redacted result may hold what was redacted.
  const citations = redacted ? undefined : settled.citations
  if (citations?.length) state.citations = mergeCitations(state.citations, citations)
  if (citations?.length && state.context)
    (state.context.passages ??= {})[running.call.id] = [
      // Some providers reuse call IDs, so every passage seen under one is kept: more is checked, never less.
      ...(state.context.passages[running.call.id] ?? []),
      ...citations.map(({ knowledgeBaseID, documentID, chunkIndex, revision }) => ({
        knowledgeBaseID,
        documentID,
        chunkIndex,
        ...(revision === undefined ? {} : { revision }),
      })),
    ]
  // A refused call never took in tool output, so it neither taints the run nor needs spotlighting.
  const tookIn = running.effect !== undefined && trust === "untrusted"
  if (tookIn) state.tainted = true
  const content = tookIn ? Prompts.untrustedData(running.call.name, running.call.id, outcome.output) : outcome.output
  if (delivery) {
    // It arrives as a user turn, which carries more weight than a tool result, so it is always marked as data.
    state.tainted = true
    await options.publish({
      type: "subagent.delivered",
      step: delivery.step,
      callID: delivery.callID,
      childRunID: delivery.childRunID,
      output: outcome.output,
      isError: outcome.isError,
    })
    if (!settled.isError && state.completion && !state.completion.tools?.includes(TaskTool.NAME))
      (state.completion.tools ??= []).push(TaskTool.NAME)
    state.messages.push({
      role: "user",
      from: "background",
      content: Prompts.backgroundAnswer(
        delivery.agent,
        delivery.childRunID,
        Prompts.untrustedData(running.call.name, running.call.id, outcome.output),
      ),
    })
    await options.checkpoint?.(snapshot(state))
    return blocked
  }
  if (tasks?.list)
    await options.publish({ type: "tasks.updated", step: state.steps, callID: running.call.id, ...tasks.list })
  await options.publish({
    type: "tool.finished",
    step: state.steps,
    callID: running.call.id,
    tool: running.call.name,
    output: outcome.output,
    isError: outcome.isError,
    durationMs: Math.round(performance.now() - running.started),
    trust,
    ...recorded,
    ...(running.audit.pin ? { pin: running.audit.pin } : {}),
    resources: running.audit.resources,
    approval: running.audit.approval,
    ...(citations?.length ? { citations } : {}),
    ...appOf(options, running, settled, outcome, redacted || blocked !== undefined),
  })
  state.toolCalls++
  const child = options.background?.started(state.steps, running.call.id)
  if (child) (state.background ??= []).push(child)
  // A child only started has not done its work yet: it counts once its answer arrives.
  const succeeded = !settled.isError && !running.notRun && !child
  if (succeeded && state.completion && !state.completion.tools?.includes(running.call.name))
    (state.completion.tools ??= []).push(running.call.name)
  if (!settled.isError && running.outputFile) (state.outputFiles ??= []).push(running.outputFile)
  if (outcome.isError) state.toolErrors++
  if (running.submission) {
    if (running.submission.valid) state.result = { value: running.submission.value }
    else {
      state.invalidSubmissions = running.submission.broken ? MAX_INVALID : (state.invalidSubmissions ?? 0) + 1
      state.lastSubmissionError = running.submission.error
    }
  }
  selectVisual(state, running.call.name, outcome.visual)
  const loaded = options.tools.takeLoaded?.(running.call.id)
  state.messages.push({
    role: "tool",
    callID: running.call.id,
    content,
    ...(loaded && !outcome.isError ? { loadedTools: loaded } : {}),
    ...(resultID ? { resultID } : {}),
    ...(unkept ? { unkept: true as const } : {}),
  })
  clearStarted(state, state.steps, running.call.id)
  // A crash after this keeps the result: the call does not run again on resume.
  await options.checkpoint?.(snapshot(state))
  return blocked
}

/**
 * What `tool.finished` says about the call's MCP app. The app is later given the recorded output, so structured
 * content is kept only when that output is exactly what the tool returned and holds no known secret.
 */
function appOf(
  options: Options,
  running: Running,
  settled: Tool.Outcome,
  outcome: Tool.Outcome,
  screened: boolean,
): { app?: { toolboxID: string; resourceHash: string }; structuredContent?: unknown } {
  const tool = options.tools.lookup(running.call.name)
  if (!tool?.ui?.hash || !running.audit.pin?.toolboxID || outcome.isError || running.notRun) return {}
  const app = { toolboxID: running.audit.pin.toolboxID, resourceHash: tool.ui.hash }
  const json = settled.structured === undefined ? undefined : JSON.stringify(settled.structured)
  const kept =
    json !== undefined &&
    !screened &&
    outcome.output === settled.output &&
    Buffer.byteLength(json) <= McpApp.MAX_STRUCTURED_BYTES &&
    Screen.secrets(policyOf(options), json) === json
  return { app, ...(kept ? { structuredContent: settled.structured } : {}) }
}

/**
 * The agent's projectors over one tool result. The guards see the whole result first, so nothing a projector drops
 * escapes them, and each projected value again. Undefined when the agent projects nothing of this tool.
 */
async function projectOutput(
  options: Options,
  output: string,
  meta: Required<Meta>,
): Promise<{ content: string; stopped?: Transform.Result["stopped"] } | undefined> {
  const transforms = Transform.at(options.transforms, "tool.output", meta.tool)
  if (!transforms.length) return undefined
  const first = await check(options, "tool.output", output, meta)
  await announce(options, first, meta.callID)
  if (first.action === "block" || first.action === "trip")
    return { content: first.content, stopped: { action: first.action, message: blockedMessage(first) } }
  const result = await Transform.run(transforms, first.content, {
    check: (next) => check(options, "tool.output", next, meta),
  })
  await announceFindings(options, result.findings, meta.callID)
  await announceTransforms(options, result.records, meta.callID)
  if (!result.stopped) return { content: result.content }
  // The call itself ran, so the model must not make it again to get at the result.
  const message = `${result.stopped.message} The call ran; do not repeat it to get its result.`
  return { content: result.content, stopped: { ...result.stopped, message } }
}

/**
 * Stores what became of a call that writes, before its result is published, and says what `tool.finished` should
 * carry about it.
 */
async function settleWrite(
  options: Options,
  running: Running,
  settled: Tool.Outcome,
  meta: Meta,
): Promise<Pick<Event.Of<"tool.finished">, "write" | "notRun"> & { advice?: string }> {
  const { write, notRun } = running
  const plain = notRun ? { notRun } : {}
  if (!write) return plain
  if (write.heldBy)
    return {
      notRun: "unresolved",
      write: {
        effectID: write.heldBy.id,
        state: write.heldBy.state,
        ...(write.heldBy.reconciliation ? { reconciliation: write.heldBy.reconciliation } : {}),
      },
    }
  if (write.known) return { ...plain, write: { effectID: write.id, ...(await storedState(options, write.id)) } }
  if (!write.sent) {
    await options.writes!.move(write.id, ["requested", "authorized"], "not_sent")
    return plain
  }
  const state = !settled.isError ? "succeeded" : settled.unknown ? "unknown" : "failed"
  const detail = settled.isError ? (await scrub(options, settled.output, meta)).slice(0, 500) : undefined
  // Refused when another process took the run over: the record stays for that one to settle.
  const moved = await options.writes!.move(write.id, ["dispatched"], state, detail)
  if (!moved) throw new Superseded()
  return {
    ...plain,
    write: { effectID: write.id, state },
    ...(state === "unknown" ? { advice: `Outcome unknown (effect ${write.id}). ${adviceFor(moved)}` } : {}),
  }
}

async function storedState(options: Options, id: string) {
  const found = (await options.writes!.list()).find((write) => write.id === id)!
  return { state: found.state, ...(found.reconciliation ? { reconciliation: found.reconciliation } : {}) }
}

/** A call marked as starting that has no record was stored before writes were recorded, so it may have been sent. */
async function adoptStarted(options: Options, state: State, step: number, call: Model.ToolCall) {
  const started = state.started?.find((entry) => entry.step === step && entry.callID === call.id)
  if (!options.writes || !started || call.name === TaskTool.NAME) return undefined
  const claim = await options.writes.request({
    id: Id.create("effect"),
    step,
    callID: call.id,
    tool: call.name,
    arguments: canonical(parse(started.arguments ?? call.arguments)),
    repeatable: false,
  })
  if (claim?.kind !== "ready") return claim?.write
  return options.writes.move(claim.write.id, ["requested"], "unknown")
}

/** Answers a call whose write was sent before the process died, from its record. */
async function resumedSent(options: Options, call: Model.ToolCall, found: Run.Write): Promise<Running> {
  const write =
    found.state === "dispatched" ? ((await options.writes!.move(found.id, ["dispatched"], "unknown")) ?? found) : found
  const result = writeResult(write)
  // A service's answer or a tool's own error is outside content; the other results are fixed words of ours.
  const outside =
    write.reconciliation?.outcome === "applied" ||
    (!write.reconciliation && write.state === "failed" && write.detail !== undefined)
  return {
    call,
    started: performance.now(),
    outcome: Promise.resolve(result),
    parallel: false,
    // What a service told us is outside content, like the answer that was lost.
    ...(write.reconciliation || outside ? { effect: "unsafe" as const } : {}),
    ...(outside ? { guardOutput: true } : {}),
    audit: { ...lookedUpAudit(options, call, true), approval: "allowed" },
    write: { id: write.id, sent: false, known: true },
  }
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

/** The trust label of a call's tool: built-in ask_user is trusted; an unknown tool name defaults to untrusted. */
function trustOf(options: Options, name: string): Tool.Trust {
  if (name === ASK_USER) return "trusted"
  return options.tools.lookup(name)?.trust ?? "untrusted"
}

/** Adds the fixed untrusted-data line once to the run's system prompt. */
function systemPrompt(prompt: string): string {
  if (prompt.includes(Prompts.UNTRUSTED_DATA)) return prompt
  const trimmed = prompt.trimEnd()
  return trimmed ? `${trimmed}\n${Prompts.UNTRUSTED_DATA}` : Prompts.UNTRUSTED_DATA
}

function lastText(messages: Model.Message[]) {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    if (message?.role === "assistant") return message.content ?? ""
  }
  return ""
}

/** Tool presentations already replaced the reply with their fallback. Otherwise a presenter may store OpenUI Lang. */
function shownAnswer(
  options: Options,
  raw: string,
  presentation: Presentation.Info | undefined,
): { answer: string; presentation?: Presentation.Info } {
  if (presentation || !options.presentAnswer) return { answer: raw, ...(presentation ? { presentation } : {}) }
  try {
    const shown = options.presentAnswer(raw)
    if (!shown?.answer.trim()) return { answer: raw }
    const parsed = Presentation.Info.safeParse(shown.presentation)
    return parsed.success ? { answer: shown.answer, presentation: parsed.data } : { answer: raw }
  } catch {
    return { answer: raw }
  }
}

/** Counts a compaction model's usage toward the run, so a cheaper summary still spends the budget. */
function counting(model: Model.Info, state: State): Model.Info {
  const take = (response: Model.Response) => {
    if (response.usage) state.usage = TokenUsage.add(state.usage, TokenUsage.of(response.usage))
    return response
  }
  return {
    ...model,
    generate: async (request) => take(await model.generate(request)),
    ...(model.stream ? { stream: async (request, onDelta) => take(await model.stream!(request, onDelta)) } : {}),
  }
}

/**
 * At a step boundary: wait for a summary already being prepared when the trigger is reached, or start preparing once
 * the prompt is about 80% of the way there. The agent step that follows does not wait.
 */
async function readySummary(
  options: Options,
  state: State,
  memory: Memory,
  compactOptions: {
    keepRecent: number
    keep?: number
    maxRequestTokens?: number
    signal?: AbortSignal
    restore?: (message: Model.ToolMessage, tool: string | undefined) => Promise<Model.ToolMessage>
    screen?: (summary: string) => Promise<string>
  },
  model: Model.Info,
  compactAt: number,
  size: number,
) {
  if (size > compactAt) {
    if (memory.preparing) {
      state.preparedSummary = (await memory.preparing) ?? state.preparedSummary
      delete memory.preparing
    }
    return
  }
  if (size < Compaction.prepareAt(compactAt)) return
  const covered = await Compaction.covered(state.messages, compactOptions)
  if (!covered || state.preparedSummary?.covered === covered || memory.preparing) return
  memory.preparing = Compaction.prepare(state.messages, model, compactOptions).catch(() => undefined)
  void memory.preparing.then((prepared) => {
    if (prepared) state.preparedSummary = prepared
  })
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
