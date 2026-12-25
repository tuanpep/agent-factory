export * as AnthropicModel from "./anthropic"

import Anthropic from "@anthropic-ai/sdk"

import { Run } from "@xone/contracts/run"

import { Model } from "../model"

export interface Options {
  apiKey: string
  /** Any Messages endpoint: Anthropic or a compatible gateway. A trailing `/v1` is accepted. */
  baseURL?: string
  model: string
  maxTokens: number
  /** Retries done by the SDK itself. Default 0: wrap the model in `RetryModel.wrap` instead. */
  maxRetries?: number
  /** Extended-thinking budget in tokens. Thinking is off when unset. */
  thinking?: number
}

const CACHE = { type: "ephemeral" } as const

const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"])

/**
 * The SDK requests `/v1/messages` under its base URL, while OpenAI-style endpoints are configured with their `/v1`
 * root: accept both forms so one provider field works for every kind.
 */
function apiRoot(baseURL?: string): string | undefined {
  if (!baseURL) return undefined
  return baseURL.replace(/\/+$/, "").replace(/\/v1$/, "")
}

/** The real model: a native Anthropic Messages endpoint with prompt caching. */
export function create(options: Options): Model.Info {
  const client = new Anthropic({
    apiKey: options.apiKey,
    baseURL: apiRoot(options.baseURL),
    maxRetries: options.maxRetries ?? 0,
  })
  return {
    id: options.model,
    async generate(request) {
      const params = await toParams(request, options)
      const response = await client.messages.create(params, { signal: request.signal }).catch((cause: unknown) => {
        throw toModelError(cause)
      })
      return fromMessage(response)
    },
    async stream(request, onDelta) {
      const params = await toParams(request, options)
      const events = await client.messages
        .create({ ...params, stream: true }, { signal: request.signal })
        .catch((cause: unknown) => {
          throw toModelError(cause)
        })
      const state = streamState()
      await (async () => {
        for await (const event of events) {
          if (event.type === "content_block_start" || event.type === "content_block_delta") request.onOutput?.()
          state.event(event, onDelta)
        }
      })().catch((cause: unknown) => {
        throw toModelError(cause)
      })
      return state.response()
    },
  }
}

async function toParams(request: Model.Request, options: Options): Promise<Anthropic.MessageCreateParamsNonStreaming> {
  const system: string[] = []
  const messages: Anthropic.MessageParam[] = []
  for (const message of request.messages) {
    if (message.role === "system") {
      system.push(message.content)
      continue
    }
    const role = message.role === "assistant" ? "assistant" : "user"
    const blocks = await toBlocks(message, request)
    if (!blocks.length) continue
    const last = messages.at(-1)
    if (last?.role === role) last.content = [...asBlocks(last.content), ...blocks]
    else messages.push({ role, content: blocks })
  }
  // Prompt caching works on prefixes: system and tools first, then everything up to the newest message.
  const newest = messages.at(-1)
  if (newest) {
    const blocks = asBlocks(newest.content)
    const target = blocks.findLast(cacheable)
    if (target) target.cache_control = CACHE
    newest.content = blocks
  }
  const tools = request.tools?.map((tool, index) => toolToWire(tool, index === request.tools!.length - 1))
  return {
    model: options.model,
    max_tokens: options.maxTokens,
    messages,
    ...(system.length ? { system: [{ type: "text", text: system.join("\n\n"), cache_control: CACHE }] } : {}),
    ...(tools?.length ? { tools } : {}),
    ...(options.thinking === undefined ? {} : { thinking: { type: "enabled", budget_tokens: options.thinking } }),
  }
}

function asBlocks(content: Anthropic.MessageContentParam): Anthropic.ContentBlockParam[] {
  return typeof content === "string" ? [{ type: "text", text: content }] : content
}

type CacheableBlock = Exclude<
  Anthropic.ContentBlockParam,
  Anthropic.ThinkingBlockParam | Anthropic.RedactedThinkingBlockParam
>

function cacheable(block: Anthropic.ContentBlockParam): block is CacheableBlock {
  return block.type !== "thinking" && block.type !== "redacted_thinking"
}

async function toBlocks(message: Model.Message, request: Model.Request): Promise<Anthropic.ContentBlockParam[]> {
  if (message.role === "system") return []
  if (message.role === "tool") return [{ type: "tool_result", tool_use_id: message.callID, content: message.content }]
  if (message.role === "user") {
    if (typeof message.content === "string") return message.content ? [{ type: "text", text: message.content }] : []
    return Promise.all(message.content.map((part) => partToWire(part, request)))
  }
  const blocks = thinkingBack(message.extraContent)
  if (message.content) blocks.push({ type: "text", text: message.content })
  for (const call of message.toolCalls ?? [])
    blocks.push({ type: "tool_use", id: call.id, name: call.name, input: parseArguments(call.arguments) })
  return blocks
}

/** The thinking blocks a previous reply carried in `extraContent`, in their original order. */
function thinkingBack(extra?: Record<string, unknown>): Anthropic.ContentBlockParam[] {
  const stored = extra?.thinking
  if (!Array.isArray(stored)) return []
  return stored.flatMap((block): Anthropic.ContentBlockParam[] => {
    if (!isRecord(block)) return []
    if (block.type === "thinking" && typeof block.thinking === "string" && typeof block.signature === "string")
      return [{ type: "thinking", thinking: block.thinking, signature: block.signature }]
    if (block.type === "redacted_thinking" && typeof block.data === "string")
      return [{ type: "redacted_thinking", data: block.data }]
    return []
  })
}

function parseArguments(arguments_: string): unknown {
  try {
    return JSON.parse(arguments_)
  } catch {
    return {}
  }
}

async function partToWire(part: Model.Part, request: Model.Request): Promise<Anthropic.ContentBlockParam> {
  if (part.type === "text") return { type: "text", text: part.text }
  const attachment = await request.attachments?.read(part.artifactID)
  if (!attachment)
    throw new Model.Error("bad_request", `Attachment '${part.artifactID}' is unavailable in this workspace.`)
  const data = Buffer.from(attachment.bytes).toString("base64")
  if (part.type === "image" && IMAGE_TYPES.has(attachment.mediaType))
    return {
      type: "image",
      source: {
        type: "base64",
        media_type: attachment.mediaType as Anthropic.Base64ImageSource["media_type"],
        data,
      },
    }
  if (part.type === "file" && attachment.mediaType === "application/pdf")
    return {
      type: "document",
      source: { type: "base64", media_type: "application/pdf", data },
      title: attachment.filename,
    }
  return { type: "text", text: extractedText(attachment, part.type === "image" ? "Image" : "File") }
}

function extractedText(attachment: Model.Attachment, kind: "Image" | "File") {
  const label = `[${kind}: ${attachment.filename} (${attachment.mediaType})]`
  const text = attachment.text?.trim()
  return text ? `${label}\n${text}` : `${label}\nNo text could be extracted.`
}

function toolToWire(tool: Model.ToolDefinition, cache: boolean): Anthropic.ToolUnion {
  const { name, description, parameters, strict } = tool
  return {
    name,
    description,
    input_schema: parameters as { type: "object"; [key: string]: unknown },
    ...(strict ? { strict: true } : {}),
    ...(cache ? { cache_control: CACHE } : {}),
  }
}

function fromMessage(message: Anthropic.Message): Model.Response {
  const text = message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("")
  const calls = message.content.flatMap((block) =>
    block.type === "tool_use" ? [{ id: block.id, name: block.name, arguments: JSON.stringify(block.input ?? {}) }] : [],
  )
  const thinking = message.content.flatMap(thinkingBlock)
  const finishReason = Run.normalizeFinishReason(message.stop_reason)
  return {
    message: {
      role: "assistant",
      content: text || (calls.length ? null : ""),
      ...(calls.length ? { toolCalls: calls } : {}),
      ...(thinking.length ? { extraContent: { thinking } } : {}),
    },
    finishReason,
    usage: fromUsage(message.usage),
    ...(finishReason === "refusal" || finishReason === "content_filter" ? { refusal: text } : {}),
  }
}

function thinkingBlock(block: Anthropic.ContentBlock): Record<string, unknown>[] {
  if (block.type === "thinking") return [{ type: "thinking", thinking: block.thinking, signature: block.signature }]
  if (block.type === "redacted_thinking") return [{ type: "redacted_thinking", data: block.data }]
  return []
}

interface WireUsage {
  input_tokens?: number | null
  output_tokens?: number | null
  cache_read_input_tokens?: number | null
  cache_creation_input_tokens?: number | null
}

/** The provider counts cache reads and writes apart from `input_tokens`; `input` is their sum. */
function fromUsage(usage: WireUsage | null | undefined): Model.Usage | null {
  if (!usage) return null
  const cached = usage.cache_read_input_tokens ?? 0
  const cacheWrite = usage.cache_creation_input_tokens ?? 0
  const input = (usage.input_tokens ?? 0) + cached + cacheWrite
  const output = usage.output_tokens ?? 0
  return { input, output, total: input + output, cached, cacheWrite }
}

function mergeUsage(target: WireUsage, usage: WireUsage) {
  if (typeof usage.input_tokens === "number") target.input_tokens = usage.input_tokens
  if (typeof usage.output_tokens === "number") target.output_tokens = usage.output_tokens
  if (typeof usage.cache_read_input_tokens === "number") target.cache_read_input_tokens = usage.cache_read_input_tokens
  if (typeof usage.cache_creation_input_tokens === "number")
    target.cache_creation_input_tokens = usage.cache_creation_input_tokens
}

interface StreamBlock {
  type: "text" | "thinking" | "redacted_thinking" | "tool_use" | "other"
  text: string
  thinking: string
  signature: string
  data: string
  id: string
  name: string
  arguments: string
  input: unknown
}

function startBlock(block: Anthropic.ContentBlock): StreamBlock {
  const empty: StreamBlock = {
    type: "other",
    text: "",
    thinking: "",
    signature: "",
    data: "",
    id: "",
    name: "",
    arguments: "",
    input: undefined,
  }
  if (block.type === "text") return { ...empty, type: "text", text: block.text ?? "" }
  // The Messages API omits `signature` (and often `thinking`) on the opening event; they arrive as deltas.
  if (block.type === "thinking")
    return {
      ...empty,
      type: "thinking",
      thinking: typeof block.thinking === "string" ? block.thinking : "",
      signature: typeof block.signature === "string" ? block.signature : "",
    }
  if (block.type === "redacted_thinking")
    return { ...empty, type: "redacted_thinking", data: typeof block.data === "string" ? block.data : "" }
  if (block.type === "tool_use")
    return {
      ...empty,
      type: "tool_use",
      id: block.id ?? "",
      name: block.name ?? "",
      input: block.input ?? {},
    }
  return empty
}

/** Assembles the raw event stream into the same reply `generate` returns, reporting text deltas as they come. */
function streamState() {
  const blocks = new Map<number, StreamBlock>()
  const usage: WireUsage = {}
  let finishReason: Run.FinishReason | null = null
  return {
    event(event: Anthropic.RawMessageStreamEvent, onDelta: (delta: string) => void) {
      if (event.type === "message_start") {
        finishReason = Run.normalizeFinishReason(event.message.stop_reason) ?? finishReason
        mergeUsage(usage, event.message.usage)
        return
      }
      if (event.type === "message_delta") {
        finishReason = Run.normalizeFinishReason(event.delta.stop_reason) ?? finishReason
        mergeUsage(usage, event.usage)
        return
      }
      if (event.type === "content_block_start") {
        blocks.set(event.index, startBlock(event.content_block))
        return
      }
      if (event.type !== "content_block_delta") return
      const block = blocks.get(event.index)
      if (!block) return
      const delta = event.delta
      if (delta.type === "text_delta") {
        block.text += delta.text
        onDelta(delta.text)
      } else if (delta.type === "thinking_delta") block.thinking += delta.thinking
      else if (delta.type === "signature_delta") block.signature += delta.signature
      else if (delta.type === "input_json_delta") block.arguments += delta.partial_json
    },
    response(): Model.Response {
      const ordered = [...blocks.entries()].sort(([a], [b]) => a - b).map(([, block]) => block)
      const text = ordered.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("")
      const calls = ordered.flatMap((block) =>
        block.type === "tool_use"
          ? [{ id: block.id, name: block.name, arguments: block.arguments || JSON.stringify(block.input ?? {}) }]
          : [],
      )
      const thinking = ordered.flatMap((block): Record<string, unknown>[] => {
        if (block.type === "thinking" && block.signature)
          return [{ type: "thinking", thinking: block.thinking, signature: block.signature }]
        if (block.type === "redacted_thinking") return [{ type: "redacted_thinking", data: block.data }]
        return []
      })
      return {
        message: {
          role: "assistant",
          content: text || (calls.length ? null : ""),
          ...(calls.length ? { toolCalls: calls } : {}),
          ...(thinking.length ? { extraContent: { thinking } } : {}),
        },
        finishReason,
        usage: Object.keys(usage).length ? fromUsage(usage) : null,
        ...(finishReason === "refusal" || finishReason === "content_filter" ? { refusal: text } : {}),
      }
    },
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

function toModelError(cause: unknown) {
  if (cause instanceof Anthropic.APIUserAbortError) return new Model.Error("aborted", "The request was cancelled")
  if (cause instanceof Anthropic.APIConnectionError)
    return new Model.Error("network", "Could not reach the model provider")
  if (cause instanceof Anthropic.AuthenticationError) return new Model.Error("auth", "The API key was rejected", 401)
  if (cause instanceof Anthropic.PermissionDeniedError)
    return new Model.Error("auth", "The API key is not allowed to use this model", 403)
  if (cause instanceof Anthropic.RateLimitError)
    return new Model.Error("rate_limit", "The provider is rate limiting", 429, retryAfterMs(cause))
  if (cause instanceof Anthropic.BadRequestError) return new Model.Error("bad_request", cause.message, 400)
  if (cause instanceof Anthropic.NotFoundError) return new Model.Error("bad_request", cause.message, 404)
  if (cause instanceof Anthropic.APIError)
    return new Model.Error("provider", cause.message, cause.status, retryAfterMs(cause))
  return new Model.Error("provider", cause instanceof globalThis.Error ? cause.message : String(cause))
}

/** `retry-after-ms`, or `retry-after` as seconds or an HTTP date, from the error response. */
function retryAfterMs(cause: InstanceType<typeof Anthropic.APIError>) {
  const ms = Number(cause.headers?.get("retry-after-ms"))
  if (Number.isFinite(ms) && ms >= 0 && cause.headers?.get("retry-after-ms")) return ms
  const value = cause.headers?.get("retry-after")
  if (!value) return undefined
  const seconds = Number(value)
  if (Number.isFinite(seconds)) return seconds >= 0 ? seconds * 1000 : undefined
  const date = Date.parse(value)
  return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now())
}
