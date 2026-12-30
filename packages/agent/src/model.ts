export * as Model from "./model"

import type { Run } from "@xone/contracts/run"
import type { TaskList } from "@xone/contracts/task-list"

/** Provider-neutral shapes. Each adapter in `model/` converts to and from its provider's wire format. */
export interface ToolCall {
  id: string
  name: string
  /** The model's arguments as a JSON string, not yet parsed. */
  arguments: string
  /** Provider-specific wire fields attached to this call (for example Gemini thought signatures) and echoed back. */
  extraContent?: Record<string, unknown>
}

export interface ToolDefinition {
  name: string
  description: string
  /** JSON Schema of the arguments. */
  parameters: Record<string, unknown>
  strict?: boolean
  /** Hidden until a tool result loads it (`ToolMessage.loadedTools`). */
  deferred?: boolean
}

/** A piece of a user message: plain text, or a workspace image or file referenced by artifact ID. */
export type Part =
  | { type: "text"; text: string }
  | { type: "image"; artifactID: string; filename?: string; mediaType?: string }
  | { type: "file"; artifactID: string; filename?: string; mediaType?: string }

/**
 * The first one is the run's instructions. A later one is a notice added to the conversation at that point: it stays
 * where it is, so the prefix before and after it never changes.
 *
 * One with a `taskList` is a task list notice. A model or a person wrote what is in it, so it never has system
 * authority: adapters send it as a user turn rendered from `taskList`, and `content` is not sent.
 */
export type SystemMessage = {
  role: "system"
  content: string
  taskList?: Pick<TaskList.Info, "revision" | "objective" | "items">
}
export type TaskListMessage = SystemMessage & Required<Pick<SystemMessage, "taskList">>
export type UserMessage = {
  role: "user"
  content: string | Part[]
  /** Set when no person wrote it: it holds a background child's answer. */
  from?: "background"
}
export type AssistantMessage = {
  role: "assistant"
  content: string | null
  toolCalls?: ToolCall[]
  /** Provider-specific wire fields attached to the reply (for example reasoning items) and echoed back. */
  extraContent?: Record<string, unknown>
}
export type ToolMessage = {
  role: "tool"
  callID: string
  content: string
  /** Deferred tools this result made callable. */
  loadedTools?: string[]
  /** The stored result `read_result` reads this one from, or the one this page came from. */
  resultID?: string
  /** Set when this result may never be stored, such as knowledge passages. */
  unkept?: true
}
export type Message = SystemMessage | UserMessage | AssistantMessage | ToolMessage

/** Metadata of one workspace attachment referenced by a content part. */
export interface AttachmentInfo {
  filename: string
  mediaType: string
}

/** The bytes of an attachment, plus extracted text for models that cannot read the original file. */
export interface Attachment extends AttachmentInfo {
  bytes: Uint8Array
  /** Extracted document text when available; absent for images or unreadable files. */
  text?: string
}

/** Resolves the artifact IDs in user content parts for one model call. */
export interface AttachmentReader {
  read(artifactID: string): Promise<Attachment | undefined>
}

/** Reads workspace attachments of a run: metadata while building the message, bytes when an adapter maps it. */
export interface AttachmentSource {
  info(runID: string, artifactID: string): Promise<AttachmentInfo | undefined>
  read(runID: string, artifactID: string): Promise<Attachment | undefined>
}

export interface Usage {
  input: number
  output: number
  total: number
  /** Prompt tokens served from the provider's cache; included in `input`. */
  cached?: number
  /** Prompt tokens written to the provider's cache; included in `input`. */
  cacheWrite?: number
  /** US-dollar cost when an adapter or wrapper knows it. */
  cost?: number
}

/** One retry a retrying adapter is about to make, reported before it waits. */
export interface Retry {
  attempt: number
  delayMs: number
  reason: ErrorReason
  message: string
  /** The model and provider that failed, when known. */
  model?: string
  provider?: string
}

/** One switch to the next fallback model, reported before it is called. */
export interface Switch {
  /** The model that ran out of retries. */
  from: string
  /** The fallback model tried next. */
  to: string
  reason: ErrorReason
  fromProvider?: string
  toProvider?: string
  /** An approved provider switch, which a run makes once and then keeps to. */
  approved?: true
}

/** One model and the provider that serves it. */
export interface Target {
  model: string
  provider?: string
}

/** A model call of an approved-switch chain that failed for good. */
export interface Stopped extends Target {
  reason: ErrorReason
  /** Why no other provider took over. */
  kept: string
  /** Set when no request was sent, so nothing can have been billed. */
  unsent?: true
}

/** A run's say over one approved provider switch. Without it an approved-switch chain never switches. */
export interface Switching {
  /** The target the run already switched to: it alone may be called. */
  held(): Promise<Target | undefined>
  /** Why this target may not take over from a failed call now; undefined approves it. */
  refuse(target: Target, request: Request): Promise<string | undefined>
  /** Why the held target may no longer be used. */
  revoked(target: Target, request: Request): Promise<string | undefined>
}

/** A JSON schema for the reply text: every property required and no others allowed, which every provider takes. */
export interface OutputSchema {
  name: string
  schema: Record<string, unknown>
}

export interface Request {
  messages: Message[]
  tools?: ToolDefinition[]
  /** Holds the reply to a schema where the model's record says it can; elsewhere it is ignored, so check the reply. */
  outputSchema?: OutputSchema
  signal?: AbortSignal
  /** Resolves artifact IDs in user content parts. Adapters that inline attachments call it. */
  attachments?: AttachmentReader
  /** Called, and awaited, by a retrying adapter before each retry. Plain adapters ignore it. */
  onRetry?: (retry: Retry) => unknown
  /** Called, and awaited, by a fallback adapter before it switches models. Plain adapters ignore it. */
  onSwitch?: (switched: Switch) => unknown
  /**
   * Called by an adapter once the provider has begun to reply: text, a tool request, a refusal or reasoning. After
   * that a fallback adapter never asks another model.
   */
  onOutput?: () => void
  /** True while this call must not move to another model, such as while a write's outcome is unknown. */
  blockSwitch?: () => Promise<boolean>
  switching?: Switching
  onStop?: (stopped: Stopped) => unknown
}

export interface Response {
  message: AssistantMessage
  finishReason: Run.FinishReason | null
  usage: Usage | null
  /** The model that answered, when a fallback adapter can have switched. Absent means the requested model. */
  model?: string
  /** The provider that answered, when known. */
  provider?: string
  /** Set when the model declined to answer: what it said about it, empty when it said nothing. */
  refusal?: string
}

/**
 * The model port: exactly one call per `generate`. Adapters live in `model/`.
 *
 * `stream` is the same single call, but it reports the reply text as it arrives through `onDelta` (in order, each
 * delta once) and resolves with the same `Response` `generate` would return, tool calls and usage included.
 * Adapters without it are called through `generate`. A failure after the first delta cannot be retried
 * without repeating text a listener already saw: see `RetryModel`.
 */
export interface Info {
  readonly id: string
  /** The provider this model is called at, when a host knows it. */
  readonly provider?: string
  generate(request: Request): Promise<Response>
  stream?(request: Request, onDelta: (delta: string) => void): Promise<Response>
}

/**
 * The embedding model port: turns a batch of texts into one numeric vector per text, in the same order. Adapters
 * live in `model/`; `id` names the model and provider so vectors from different models are never compared.
 */
export interface Embedder {
  readonly id: string
  embed(texts: readonly string[]): Promise<number[][]>
}

export type ErrorReason = "auth" | "rate_limit" | "bad_request" | "network" | "aborted" | "provider"

/** Every failure from a model call, with one reason per failure kind. */
export class Error extends globalThis.Error {
  override name = "ModelError"
  constructor(
    readonly reason: ErrorReason,
    message: string,
    readonly status?: number,
    /** Delay the provider asked for (Retry-After), in milliseconds. */
    readonly retryAfterMs?: number,
  ) {
    super(message)
  }
}

export function toolCalls(message: AssistantMessage): ToolCall[] {
  return message.toolCalls ?? []
}

export function isTaskList(message: Message): message is TaskListMessage {
  return message.role === "system" && message.taskList !== undefined
}

/** The deferred tools a conversation has loaded, in the order it loaded them. */
export function loadedTools(messages: readonly Message[]): string[] {
  return [...new Set(messages.flatMap((message) => (message.role === "tool" ? (message.loadedTools ?? []) : [])))]
}

/**
 * The definitions to offer a provider that cannot defer a tool itself: the others as given, then the loaded ones at
 * the end, so loading changes only the tail of the tool list.
 */
export function visibleTools(tools: readonly ToolDefinition[], messages: readonly Message[]): ToolDefinition[] {
  const deferred = new Map(tools.flatMap((tool) => (tool.deferred ? [[tool.name, tool] as const] : [])))
  return [
    ...tools.filter((tool) => !tool.deferred),
    ...loadedTools(messages).flatMap((name) => deferred.get(name) ?? []),
  ]
}
