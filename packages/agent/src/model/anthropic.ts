export * as AnthropicModel from "./anthropic"

import Anthropic from "@anthropic-ai/sdk"

import type { Provider } from "@xone/contracts/provider"
import { Run } from "@xone/contracts/run"

import { Model } from "../model"
import { Prompts } from "../prompts"
import { ModelCapabilities } from "./capabilities"

export interface Options {
  apiKey: string
  /** Any Messages endpoint: Anthropic or a compatible gateway. A trailing `/v1` is accepted. */
  baseURL?: string
  model: string
  maxTokens: number
  /** Retries done by the SDK itself. Default 0: wrap the model in `RetryModel.wrap` instead. */
  maxRetries?: number
  /**
   * Asks for extended thinking; the number is the token budget of a model that takes one. A model that decides for
   * itself how much is asked by this or by an effort. Unset leaves the model's default, and a model without thinking
   * is never asked.
   */
  thinking?: number
  /** Reasoning effort, sent only when the record lists it. */
  effort?: Provider.Effort
  /** The model's capability record. Defaults to what is built in for its ID. */
  capabilities?: Provider.Capabilities
}

const CACHE = { type: "ephemeral" } as const

/** Above this the SDK refuses a request that is not streamed, as it could outlast its timeout. */
const MAX_UNSTREAMED_TOKENS = 16_000

/** The smallest thinking budget the API takes. */
const MIN_THINKING_BUDGET = 1024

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
export function create(input: Options): Model.Info {
  const options = { ...input, capabilities: input.capabilities ?? ModelCapabilities.resolve("anthropic", input.model) }
  const client = new Anthropic({
    apiKey: options.apiKey,
    baseURL: apiRoot(options.baseURL),
    maxRetries: options.maxRetries ?? 0,
  })
  const model: Model.Info = {
    id: options.model,
    async generate(request) {
      const { params, prefix } = await toParams(request, options)
      if (params.max_tokens > MAX_UNSTREAMED_TOKENS) return model.stream!(request, () => {})
      const response = await client.messages.create(params, { signal: request.signal }).catch((cause: unknown) => {
        throw toModelError(cause)
      })
      return fromMessage(response, prefix)
    },
    async stream(request, onDelta) {
      const { params, prefix } = await toParams(request, options)
      const events = await client.messages
        .create({ ...params, stream: true }, { signal: request.signal })
        .catch((cause: unknown) => {
          throw toModelError(cause)
        })
      const state = streamState(prefix)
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
  return model
}

/**
 * The wire request, and the fingerprint of what a reply to it is bound to. Models with preserved thinking reject a
 * thinking block whose `system`, `tools` or earlier messages changed since it was produced, so each block carries the
 * fingerprint of its request and is sent back only while the same prefix still precedes it. Compaction, context
 * selection, trimming and changed instructions or tools all end that.
 *
 * Additions are appended where the model allows it. A deferred tool is sent from the start with `defer_loading`, out
 * of the prefix, and the result that loads it refers to it; other models get loaded tools at the end of the list.
 * A later system message stays in its place; where it cannot, it is a marked text block of the user turn. A task list
 * notice is always such a block, after the turn's tool results.
 */
async function toParams(
  request: Model.Request,
  options: Options & { capabilities: Provider.Capabilities },
): Promise<{ params: Anthropic.MessageCreateParamsNonStreaming; prefix: string }> {
  const appendOnly = ModelCapabilities.appendOnly(options.model)
  // A task list notice is never part of the system prompt, wherever it is.
  const start = request.messages.findIndex((message) => message.role !== "system" || Model.isTaskList(message))
  const conversation = start === -1 ? [] : request.messages.slice(start)
  const system = request.messages
    .slice(0, start === -1 ? undefined : start)
    .flatMap((message) => (message.role === "system" ? [message.content] : []))
    .join("\n\n")
  const offered = appendOnly.toolReferences
    ? (request.tools ?? [])
    : Model.visibleTools(request.tools ?? [], request.messages)
  const tools = offered.map((tool) => toolToWire(tool, appendOnly.toolReferences && tool.deferred === true))
  const deferred = new Map(tools.flatMap((tool) => (tool.defer_loading ? [[tool.name, tool] as const] : [])))
  const messages: Anthropic.MessageParam[] = []
  // Covers all but the last wire message, which may still take more blocks.
  let sealed = fingerprint("", { system, tools: tools.filter((tool) => !tool.defer_loading) })
  const through = () => {
    const last = messages.at(-1)
    if (!last) return sealed
    // A referenced definition is part of the prompt from the reference on.
    const referenced = referencedTools(last).flatMap((name) => deferred.get(name) ?? [])
    return fingerprint(sealed, referenced.length ? [last, referenced] : last)
  }
  const append = (role: Anthropic.MessageParam["role"], blocks: Anthropic.ContentBlockParam[]) => {
    if (!blocks.length) return
    const last = messages.at(-1)
    if (last?.role === role) last.content = [...asBlocks(last.content), ...blocks]
    else {
      sealed = through()
      messages.push({ role, content: blocks } as Anthropic.MessageParam)
    }
  }
  for (const [index, message] of conversation.entries()) {
    if (Model.isTaskList(message)) {
      append("user", [{ type: "text", text: Prompts.taskList(message.taskList) }])
      continue
    }
    if (message.role === "system") {
      // The API takes one only after a user turn, and only at the end or ahead of a reply.
      const next = conversation.slice(index + 1).find((later) => later.role !== "system" || Model.isTaskList(later))
      const placed =
        appendOnly.systemMessages &&
        messages.at(-1)?.role !== "assistant" &&
        messages.length > 0 &&
        (!next || (next.role === "assistant" && Boolean(next.content || next.toolCalls?.length)))
      append(placed ? "system" : "user", [
        { type: "text", text: placed ? message.content : Prompts.systemNotice(message.content) },
      ])
      continue
    }
    const role = message.role === "assistant" ? "assistant" : "user"
    const prefix = role === "assistant" ? through() : ""
    append(role, await toBlocks(message, request, prefix, options.capabilities.vision, deferred))
  }
  // Taken before the cache markers, which are not content and move from request to request.
  const prefix = through()
  // Prompt caching works on prefixes: system and tools first, then everything up to the newest message.
  const newest = messages.at(-1)
  if (newest) {
    const blocks = asBlocks(newest.content)
    const target = blocks.findLast(cacheable)
    if (target) target.cache_control = CACHE
    newest.content = blocks
  }
  // A deferred definition cannot carry a marker.
  const lastTool = tools.findLast((tool) => !tool.defer_loading)
  if (lastTool) lastTool.cache_control = CACHE
  const maxTokens = Math.min(options.maxTokens, options.capabilities.maxOutputTokens ?? options.maxTokens)
  const effort = options.effort && options.capabilities.efforts.includes(options.effort) ? options.effort : undefined
  const format =
    request.outputSchema && options.capabilities.structuredOutput
      ? { type: "json_schema" as const, schema: request.outputSchema.schema }
      : undefined
  const params: Anthropic.MessageCreateParamsNonStreaming = {
    model: options.model,
    max_tokens: maxTokens,
    messages,
    ...(system ? { system: [{ type: "text", text: system, cache_control: CACHE }] } : {}),
    ...(tools.length ? { tools } : {}),
    ...thinkingParam(options.capabilities.thinking, maxTokens, options.thinking, effort),
    ...(effort || format ? { output_config: { ...(effort ? { effort } : {}), ...(format ? { format } : {}) } } : {}),
  }
  return { params, prefix }
}

function thinkingParam(
  style: Provider.ThinkingStyle,
  maxTokens: number,
  budget?: number,
  effort?: Provider.Effort,
): { thinking?: Anthropic.ThinkingConfigParam } {
  if (style === "adaptive") return budget === undefined && !effort ? {} : { thinking: { type: "adaptive" } }
  if (style === "none" || budget === undefined) return {}
  // The budget has to leave room for the reply.
  const fitted = Math.min(budget, maxTokens - 1)
  return fitted < MIN_THINKING_BUDGET ? {} : { thinking: { type: "enabled", budget_tokens: fitted } }
}

function fingerprint(previous: string, value: unknown): string {
  return new Bun.CryptoHasher("sha256").update(previous).update(JSON.stringify(value)).digest("hex")
}

/** The tools a wire message's results refer to. */
function referencedTools(message: Anthropic.MessageParam): string[] {
  return asBlocks(message.content).flatMap((block) =>
    block.type === "tool_result" && Array.isArray(block.content)
      ? block.content.flatMap((part) => (part.type === "tool_reference" ? [part.tool_name] : []))
      : [],
  )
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

async function toBlocks(
  message: Model.Message,
  request: Model.Request,
  prefix: string,
  vision: boolean,
  deferred: ReadonlyMap<string, unknown>,
): Promise<Anthropic.ContentBlockParam[]> {
  if (message.role === "system") return []
  if (message.role === "tool") {
    // References stand for the result's text: the definitions say what the text listed.
    const references = (message.loadedTools ?? [])
      .filter((name) => deferred.has(name))
      .map((name) => ({ type: "tool_reference" as const, tool_name: name }))
    return [
      {
        type: "tool_result",
        tool_use_id: message.callID,
        content: references.length ? references : message.content,
      },
    ]
  }
  if (message.role === "user") {
    if (typeof message.content === "string") return message.content ? [{ type: "text", text: message.content }] : []
    return Promise.all(message.content.map((part) => partToWire(part, request, vision)))
  }
  const blocks = thinkingBack(prefix, message.extraContent)
  if (message.content) blocks.push({ type: "text", text: message.content })
  for (const call of message.toolCalls ?? [])
    blocks.push({ type: "tool_use", id: call.id, name: call.name, input: parseArguments(call.arguments) })
  return blocks
}

/**
 * The thinking blocks a previous reply carried in `extraContent`, in their original order. Those produced after
 * another prefix, or with none recorded, are left out: all of a reply's blocks share one, so none is split off.
 */
function thinkingBack(prefix: string, extra?: Record<string, unknown>): Anthropic.ContentBlockParam[] {
  const stored = extra?.thinking
  if (!Array.isArray(stored)) return []
  return stored.flatMap((block): Anthropic.ContentBlockParam[] => {
    if (!isRecord(block) || block.prefix !== prefix) return []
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

async function partToWire(
  part: Model.Part,
  request: Model.Request,
  vision: boolean,
): Promise<Anthropic.ContentBlockParam> {
  if (part.type === "text") return { type: "text", text: part.text }
  const attachment = await request.attachments?.read(part.artifactID)
  if (!attachment)
    throw new Model.Error("bad_request", `Attachment '${part.artifactID}' is unavailable in this workspace.`)
  const data = Buffer.from(attachment.bytes).toString("base64")
  if (vision && part.type === "image" && IMAGE_TYPES.has(attachment.mediaType))
    return {
      type: "image",
      source: {
        type: "base64",
        media_type: attachment.mediaType as Anthropic.Base64ImageSource["media_type"],
        data,
      },
    }
  if (vision && part.type === "file" && attachment.mediaType === "application/pdf")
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

/** A deferred tool is not strict: every strict schema counts against a per-request limit, loaded or not. */
function toolToWire(tool: Model.ToolDefinition, defer: boolean): Anthropic.Tool {
  const { name, description, parameters, strict } = tool
  return {
    name,
    description,
    input_schema: parameters as { type: "object"; [key: string]: unknown },
    ...(defer ? { defer_loading: true } : strict ? { strict: true } : {}),
  }
}

function fromMessage(message: Anthropic.Message, prefix: string): Model.Response {
  // Text that never matched the schema asked for is not an answer.
  const unmatched = (message.stop_reason as string) === "schema_enforcement_failed"
  const text = unmatched ? "" : message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("")
  const calls = message.content.flatMap((block) =>
    block.type === "tool_use" ? [{ id: block.id, name: block.name, arguments: JSON.stringify(block.input ?? {}) }] : [],
  )
  const thinking = message.content.flatMap(thinkingBlock).map((block) => ({ ...block, prefix }))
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
function streamState(prefix: string) {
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
          return [{ type: "thinking", thinking: block.thinking, signature: block.signature, prefix }]
        if (block.type === "redacted_thinking") return [{ type: "redacted_thinking", data: block.data, prefix }]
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
