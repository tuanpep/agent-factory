export * as Model from "./model"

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
}

export type SystemMessage = { role: "system"; content: string }
export type UserMessage = { role: "user"; content: string }
export type AssistantMessage = { role: "assistant"; content: string | null; toolCalls?: ToolCall[] }
export type ToolMessage = { role: "tool"; callID: string; content: string }
export type Message = SystemMessage | UserMessage | AssistantMessage | ToolMessage

export interface Usage {
  input: number
  output: number
  total: number
}

/** One retry a retrying adapter is about to make, reported before it waits. */
export interface Retry {
  attempt: number
  delayMs: number
  reason: ErrorReason
  message: string
}

export interface Request {
  messages: Message[]
  tools?: ToolDefinition[]
  signal?: AbortSignal
  /** Called, and awaited, by a retrying adapter before each retry. Plain adapters ignore it. */
  onRetry?: (retry: Retry) => unknown
}

export interface Response {
  message: AssistantMessage
  finishReason: string | null
  usage: Usage | null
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
  generate(request: Request): Promise<Response>
  stream?(request: Request, onDelta: (delta: string) => void): Promise<Response>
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
