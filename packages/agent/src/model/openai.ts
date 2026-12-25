export * as OpenAIModel from "./openai"

import OpenAI from "openai"

import type { Provider } from "@xone/contracts/provider"
import { Run } from "@xone/contracts/run"

import { Model } from "../model"
import { ModelCapabilities } from "./capabilities"

export interface Options {
  apiKey: string
  /** Any Chat Completions endpoint: OpenAI, Azure, Ollama, OpenRouter... */
  baseURL?: string
  model: string
  maxTokens: number
  /** Retries done by the SDK itself. Default 0: wrap the model in `RetryModel.wrap` instead. */
  maxRetries?: number
  /** The model's capability record. Defaults to the safe one for an unknown model. */
  capabilities?: Provider.Capabilities
  /** Reasoning effort, sent only when the record lists it. */
  effort?: Provider.Effort
}

/** The real model: an OpenAI-compatible Chat Completions endpoint. */
export function create(options: Options): Model.Info {
  const client = new OpenAI({ apiKey: options.apiKey, baseURL: options.baseURL, maxRetries: options.maxRetries ?? 0 })
  const capabilities = options.capabilities ?? ModelCapabilities.resolve("openai-compatible", options.model)
  const vision = capabilities.vision
  const limits = {
    max_completion_tokens: Math.min(options.maxTokens, capabilities.maxOutputTokens ?? options.maxTokens),
    ...(options.effort && capabilities.efforts.includes(options.effort)
      ? // The SDK's effort type can lag behind what a provider accepts.
        { reasoning_effort: options.effort as OpenAI.ReasoningEffort }
      : {}),
  }
  return {
    id: options.model,
    async generate(request) {
      const messages = await Promise.all(request.messages.map((message) => toWire(message, request, vision)))
      const response = await client.chat.completions
        .create(
          {
            model: options.model,
            messages,
            ...limits,
            ...(request.tools?.length ? { tools: request.tools.map(toolToWire) } : {}),
          },
          { signal: request.signal },
        )
        .catch((cause: unknown) => {
          throw toModelError(cause)
        })
      const choice = response.choices[0]
      if (!choice) throw new Model.Error("provider", "The model returned no choices")
      const finishReason = Run.normalizeFinishReason(choice.finish_reason)
      const refusal = refusalOf(choice.message.refusal, finishReason)
      return {
        message: fromWire(choice.message),
        finishReason,
        usage: response.usage ? fromUsage(response.usage) : null,
        ...(refusal === undefined ? {} : { refusal }),
      }
    },
    async stream(request, onDelta) {
      const messages = await Promise.all(request.messages.map((message) => toWire(message, request, vision)))
      const content: string[] = []
      const refused: string[] = []
      const calls: { id: string; name: string; arguments: string; extraContent?: Record<string, unknown> }[] = []
      const extra: Record<string, unknown> = {}
      const state: { finishReason: Run.FinishReason | null; usage: Model.Usage | null } = {
        finishReason: null,
        usage: null,
      }
      await (async () => {
        const chunks = await client.chat.completions.create(
          {
            model: options.model,
            messages,
            ...limits,
            stream: true,
            stream_options: { include_usage: true },
            ...(request.tools?.length ? { tools: request.tools.map(toolToWire) } : {}),
          },
          { signal: request.signal },
        )
        for await (const chunk of chunks) {
          if (chunk.usage) state.usage = fromUsage(chunk.usage)
          const choice = chunk.choices[0]
          if (!choice) continue
          state.finishReason = Run.normalizeFinishReason(choice.finish_reason) ?? state.finishReason
          if (began(choice.delta)) request.onOutput?.()
          if (choice.delta.content) {
            content.push(choice.delta.content)
            onDelta(choice.delta.content)
          }
          if (choice.delta.refusal) refused.push(choice.delta.refusal)
          mergeExtra(extra, choice.delta)
          for (const part of choice.delta.tool_calls ?? []) {
            const matched = part.index ?? calls.findIndex((call) => part.id !== undefined && call.id === part.id)
            const index =
              matched >= 0 ? matched : part.id === undefined && calls.length > 0 ? calls.length - 1 : calls.length
            const call = (calls[index] ??= { id: "", name: "", arguments: "" })
            call.id = part.id ?? call.id
            call.name += part.function?.name ?? ""
            call.arguments += part.function?.arguments ?? ""
            const toolExtra = (part as { extra_content?: Record<string, unknown> }).extra_content
            if (toolExtra) call.extraContent = toolExtra
          }
        }
      })().catch((cause: unknown) => {
        throw toModelError(cause)
      })
      const text = content.join("")
      const done = calls.filter((call) => call.name)
      const refusal = refusalOf(refused.join(""), state.finishReason)
      return {
        message: {
          role: "assistant",
          content: text || (done.length ? null : ""),
          ...(done.length ? { toolCalls: done } : {}),
          ...(Object.keys(extra).length ? { extraContent: extra } : {}),
        },
        finishReason: state.finishReason,
        usage: state.usage,
        ...(refusal === undefined ? {} : { refusal }),
      }
    },
  }
}

export interface EmbedderOptions {
  apiKey: string
  /** Any OpenAI-compatible embeddings endpoint: OpenAI, Ollama, OpenRouter... */
  baseURL?: string
  model: string
}

/** The real embedder: an OpenAI-compatible `/embeddings` endpoint, used for hybrid knowledge search. */
export function createEmbedder(options: EmbedderOptions): Model.Embedder {
  const client = new OpenAI({ apiKey: options.apiKey, baseURL: options.baseURL, maxRetries: 0 })
  return {
    id: options.model,
    async embed(texts) {
      if (!texts.length) return []
      const response = await client.embeddings
        .create({ model: options.model, input: [...texts] })
        .catch((cause: unknown) => {
          throw toModelError(cause)
        })
      const ordered = response.data.toSorted((left, right) => left.index - right.index)
      if (ordered.length !== texts.length)
        throw new Model.Error(
          "provider",
          `The embedding model returned ${ordered.length} vectors for ${texts.length} inputs`,
        )
      return ordered.map((item) => item.embedding)
    },
  }
}

/** Whether a chunk carries any of the reply: a role alone, or an empty string, is not output. */
function began(delta: object) {
  return Object.entries(delta).some(
    ([key, value]) => key !== "role" && value !== null && value !== "" && !(Array.isArray(value) && !value.length),
  )
}

/** A refusal comes as its own field, or as the provider's content filter withholding the reply. */
function refusalOf(refusal: string | null | undefined, finishReason: Run.FinishReason | null) {
  if (refusal) return refusal
  return finishReason === "content_filter" ? "" : undefined
}

const EXTRA_FIELDS = ["extra_content", "reasoning_content", "reasoning", "reasoning_details"] as const
const RESERVED_FIELDS = new Set(["role", "content", "tool_calls", "tool_call_id", "name"])

async function toWire(
  message: Model.Message,
  request: Model.Request,
  vision: boolean,
): Promise<OpenAI.Chat.ChatCompletionMessageParam> {
  if (message.role === "system") return { role: "system", content: message.content }
  if (message.role === "tool") return { role: "tool", tool_call_id: message.callID, content: message.content }
  if (message.role === "user")
    return {
      role: "user",
      content:
        typeof message.content === "string" ? message.content : await partsToWire(message.content, request, vision),
    }
  return {
    role: "assistant",
    content: message.content,
    ...wireExtra(message.extraContent),
    ...(message.toolCalls?.length
      ? {
          tool_calls: message.toolCalls.map((call) => ({
            id: call.id,
            type: "function" as const,
            function: { name: call.name, arguments: call.arguments },
            ...(call.extraContent ? { extra_content: call.extraContent } : {}),
          })),
        }
      : {}),
  } as OpenAI.Chat.ChatCompletionMessageParam
}

async function partsToWire(
  parts: Model.Part[],
  request: Model.Request,
  vision: boolean,
): Promise<OpenAI.Chat.ChatCompletionContentPart[]> {
  return Promise.all(
    parts.map(async (part): Promise<OpenAI.Chat.ChatCompletionContentPart> => {
      if (part.type === "text") return { type: "text", text: part.text }
      const attachment = await request.attachments?.read(part.artifactID)
      if (!attachment)
        throw new Model.Error("bad_request", `Attachment '${part.artifactID}' is unavailable in this workspace.`)
      if (part.type === "image") {
        if (vision) return { type: "image_url", image_url: { url: dataURL(attachment) } }
        return { type: "text", text: extractedText(attachment, "Image") }
      }
      if (vision) return { type: "file", file: { filename: attachment.filename, file_data: dataURL(attachment) } }
      return { type: "text", text: extractedText(attachment, "File") }
    }),
  )
}

function dataURL(attachment: Model.Attachment) {
  return `data:${attachment.mediaType || "application/octet-stream"};base64,${Buffer.from(attachment.bytes).toString("base64")}`
}

function extractedText(attachment: Model.Attachment, kind: "Image" | "File") {
  const label = `[${kind}: ${attachment.filename} (${attachment.mediaType})]`
  const text = attachment.text?.trim()
  return text ? `${label}\n${text}` : `${label}\nNo text could be extracted.`
}

function wireExtra(extra?: Record<string, unknown>) {
  if (!extra) return {}
  return Object.fromEntries(Object.entries(extra).filter(([key]) => !RESERVED_FIELDS.has(key)))
}

function extraFields(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object") return undefined
  const record = value as Record<string, unknown>
  const extra = Object.fromEntries(
    EXTRA_FIELDS.flatMap((field) =>
      record[field] === undefined || record[field] === null ? [] : [[field, record[field]]],
    ),
  )
  return Object.keys(extra).length ? extra : undefined
}

function mergeExtra(target: Record<string, unknown>, source: unknown) {
  const extra = extraFields(source)
  if (!extra) return
  for (const [field, value] of Object.entries(extra)) {
    const current = target[field]
    if (typeof value === "string" && typeof current === "string") target[field] = current + value
    else if (Array.isArray(value) && Array.isArray(current)) target[field] = [...current, ...value]
    else if (isRecord(value) && isRecord(current)) target[field] = { ...current, ...value }
    else target[field] = value
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

function toolToWire(tool: Model.ToolDefinition): OpenAI.Chat.ChatCompletionFunctionTool {
  const { name, description, parameters, strict } = tool
  return { type: "function", function: { name, description, parameters, strict } }
}

/** Function calls only: other tool call kinds are dropped. */
function fromWire(message: OpenAI.Chat.ChatCompletionMessage): Model.AssistantMessage {
  const calls = (message.tool_calls ?? []).flatMap((call) => {
    if (call.type !== "function") return []
    const extra = (call as { extra_content?: Record<string, unknown> }).extra_content
    return [
      {
        id: call.id,
        name: call.function.name,
        arguments: call.function.arguments,
        ...(extra ? { extraContent: extra } : {}),
      },
    ]
  })
  const extra = extraFields(message)
  return {
    role: "assistant",
    content: message.content,
    ...(calls.length ? { toolCalls: calls } : {}),
    ...(extra ? { extraContent: extra } : {}),
  }
}

function fromUsage(usage: {
  prompt_tokens: number
  completion_tokens: number
  total_tokens: number
  prompt_tokens_details?: { cached_tokens?: number | null } | null
}): Model.Usage {
  const cached = usage.prompt_tokens_details?.cached_tokens
  return {
    input: usage.prompt_tokens,
    output: usage.completion_tokens,
    total: usage.total_tokens,
    cached: typeof cached === "number" && cached >= 0 ? cached : 0,
  }
}

function toModelError(cause: unknown) {
  if (cause instanceof OpenAI.APIUserAbortError) return new Model.Error("aborted", "The request was cancelled")
  if (cause instanceof OpenAI.APIConnectionError)
    return new Model.Error("network", "Could not reach the model provider")
  if (cause instanceof OpenAI.AuthenticationError) return new Model.Error("auth", "The API key was rejected", 401)
  if (cause instanceof OpenAI.RateLimitError)
    return new Model.Error("rate_limit", "The provider is rate limiting", 429, retryAfterMs(cause))
  if (cause instanceof OpenAI.BadRequestError) return new Model.Error("bad_request", cause.message, 400)
  if (cause instanceof OpenAI.APIError)
    return new Model.Error("provider", cause.message, cause.status, retryAfterMs(cause))
  return new Model.Error("provider", cause instanceof globalThis.Error ? cause.message : String(cause))
}

/** `retry-after-ms`, or `retry-after` as seconds or an HTTP date, from the error response. */
function retryAfterMs(cause: InstanceType<typeof OpenAI.APIError>) {
  const ms = Number(cause.headers?.get("retry-after-ms"))
  if (Number.isFinite(ms) && ms >= 0 && cause.headers?.get("retry-after-ms")) return ms
  const value = cause.headers?.get("retry-after")
  if (!value) return undefined
  const seconds = Number(value)
  if (Number.isFinite(seconds)) return seconds >= 0 ? seconds * 1000 : undefined
  const date = Date.parse(value)
  return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now())
}
