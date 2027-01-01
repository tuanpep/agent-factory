export * as OpenAIModel from "./openai"

import OpenAI from "openai"

import type { Provider } from "@xone/contracts/provider"
import { Run } from "@xone/contracts/run"

import { Model } from "../model"
import { Prompts } from "../prompts"
import { ModelCapabilities } from "./capabilities"

export interface Options {
  apiKey: string
  /** Any OpenAI-compatible endpoint: OpenAI, Azure, Ollama, OpenRouter... */
  baseURL?: string
  /** The wire API to call. Default Chat Completions, which compatible gateways serve. */
  api?: Provider.Api
  model: string
  maxTokens: number
  /** Retries done by the SDK itself. Default 0: wrap the model in `RetryModel.wrap` instead. */
  maxRetries?: number
  /** The model's capability record. Defaults to the safe one for an unknown model. */
  capabilities?: Provider.Capabilities
  /** Reasoning effort, sent only when the record lists it. */
  effort?: Provider.Effort
}

/** The real model: an OpenAI-compatible endpoint, on Chat Completions or the Responses API. */
export function create(options: Options): Model.Info {
  const client = new OpenAI({ apiKey: options.apiKey, baseURL: options.baseURL, maxRetries: options.maxRetries ?? 0 })
  const capabilities = options.capabilities ?? ModelCapabilities.resolve("openai-compatible", options.model)
  const vision = capabilities.vision
  if (options.api === "responses") return responses(client, options, capabilities)
  const limits = {
    max_completion_tokens: Math.min(options.maxTokens, capabilities.maxOutputTokens ?? options.maxTokens),
    ...(options.effort && capabilities.efforts.includes(options.effort)
      ? // The SDK's effort type can lag behind what a provider accepts.
        { reasoning_effort: options.effort as OpenAI.ReasoningEffort }
      : {}),
  }
  const format = (request: Model.Request) =>
    request.outputSchema && capabilities.structuredOutput
      ? { response_format: { type: "json_schema" as const, json_schema: { ...request.outputSchema, strict: true } } }
      : {}
  return {
    id: options.model,
    async generate(request) {
      const messages = await chatMessages(request, vision)
      const response = await client.chat.completions
        .create(
          {
            model: options.model,
            messages,
            ...limits,
            ...chatTools(request),
            ...format(request),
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
      const messages = await chatMessages(request, vision)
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
            ...chatTools(request),
            ...format(request),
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

/**
 * The Responses API, stateless: `store: false`, so nothing is kept at the provider and each call carries the whole
 * conversation, encrypted reasoning items included.
 */
function responses(client: OpenAI, options: Options, capabilities: Provider.Capabilities): Model.Info {
  // Encrypted reasoning can only be read by the model and endpoint that wrote it.
  const origin = `${options.baseURL ?? ""}|${options.model}`
  const params = async (request: Model.Request): Promise<OpenAI.Responses.ResponseCreateParamsNonStreaming> => ({
    model: options.model,
    input: (
      await Promise.all(request.messages.map((item) => toItems(item, request, capabilities.vision, origin)))
    ).flat(),
    store: false,
    include: ["reasoning.encrypted_content"],
    max_output_tokens: Math.min(options.maxTokens, capabilities.maxOutputTokens ?? options.maxTokens),
    ...(options.effort && capabilities.efforts.includes(options.effort)
      ? { reasoning: { effort: options.effort as OpenAI.ReasoningEffort } }
      : {}),
    ...(request.outputSchema && capabilities.structuredOutput
      ? { text: { format: { type: "json_schema" as const, ...request.outputSchema, strict: true } } }
      : {}),
    // Responses is strict unless told otherwise; an unmarked tool stays non-strict, as on Chat Completions.
    ...(request.tools?.length
      ? {
          tools: Model.visibleTools(request.tools, request.messages).map(
            ({ name, description, parameters, strict }) => ({
              type: "function" as const,
              name,
              description,
              parameters,
              strict: strict ?? false,
            }),
          ),
        }
      : {}),
  })
  return {
    id: options.model,
    async generate(request) {
      const body = await params(request)
      const response = await client.responses.create(body, { signal: request.signal }).catch((cause: unknown) => {
        throw toModelError(cause)
      })
      return fromResponse(response, response.output, origin)
    },
    async stream(request, onDelta) {
      const body = await params(request)
      const done: OpenAI.Responses.ResponseOutputItem[] = []
      return (async () => {
        const events = await client.responses.create({ ...body, stream: true }, { signal: request.signal })
        for await (const event of events) {
          if (event.type === "response.output_item.added") request.onOutput?.()
          if (event.type === "response.output_item.done") done[event.output_index] = event.item
          if (event.type === "response.output_text.delta") onDelta(event.delta)
          if (event.type === "error") throw responseError(event.code, event.message)
          if (
            event.type === "response.completed" ||
            event.type === "response.incomplete" ||
            event.type === "response.failed"
          ) {
            // A finished item carries the whole encrypted reasoning; an unfinished one is only in the final reply.
            const final = event.response.output ?? []
            const output = final.length ? final.map((item, index) => done[index] ?? item) : done.filter(Boolean)
            return fromResponse(event.response, output, origin)
          }
        }
        // The SDK ends an aborted stream quietly.
        if (request.signal?.aborted) throw new Model.Error("aborted", "The request was cancelled")
        throw new Model.Error("network", "The model stream ended before the reply finished")
      })().catch((cause: unknown) => {
        throw cause instanceof Model.Error ? cause : toModelError(cause)
      })
    },
  }
}

/** Where a reply's reasoning items are kept in `extraContent`. Never sent on Chat Completions. */
const RESPONSES_FIELD = "openai_responses"

interface Replay {
  origin: string
  /** Each reasoning item with what came after it: a call's ID, or the reply text. */
  reasoning: { next: string; item: OpenAI.Responses.ResponseReasoningItem }[]
  phase?: "commentary" | "final_answer"
}

async function toItems(
  message: Model.Message,
  request: Model.Request,
  vision: boolean,
  origin: string,
): Promise<OpenAI.Responses.ResponseInputItem[]> {
  if (Model.isTaskList(message)) return [{ role: "user", content: Prompts.taskList(message.taskList) }]
  if (message.role === "system") return [{ role: "system", content: message.content }]
  if (message.role === "tool")
    return [{ type: "function_call_output", call_id: message.callID, output: message.content }]
  if (message.role === "user")
    return [
      {
        role: "user",
        content:
          typeof message.content === "string" ? message.content : await partsToInput(message.content, request, vision),
      },
    ]
  // Only this adapter writes the field.
  const replay = message.extraContent?.[RESPONSES_FIELD] as Replay | undefined
  // A reasoning item is valid only ahead of what it led to, so one whose follower is gone is left out.
  const before = (next: string) =>
    replay?.origin === origin ? replay.reasoning.flatMap((entry) => (entry.next === next ? [entry.item] : [])) : []
  return [
    ...(message.content
      ? [
          ...before("message"),
          { role: "assistant" as const, content: message.content, ...(replay?.phase ? { phase: replay.phase } : {}) },
        ]
      : []),
    ...(message.toolCalls ?? []).flatMap((call): OpenAI.Responses.ResponseInputItem[] => [
      ...before(call.id),
      { type: "function_call", call_id: call.id, name: call.name, arguments: call.arguments },
    ]),
  ]
}

async function partsToInput(
  parts: Model.Part[],
  request: Model.Request,
  vision: boolean,
): Promise<OpenAI.Responses.ResponseInputContent[]> {
  return Promise.all(
    parts.map(async (part): Promise<OpenAI.Responses.ResponseInputContent> => {
      if (part.type === "text") return { type: "input_text", text: part.text }
      const attachment = await readAttachment(request, part.artifactID)
      if (!vision)
        return { type: "input_text", text: extractedText(attachment, part.type === "image" ? "Image" : "File") }
      if (part.type === "image") return { type: "input_image", image_url: dataURL(attachment), detail: "auto" }
      return { type: "input_file", filename: attachment.filename, file_data: dataURL(attachment) }
    }),
  )
}

function fromResponse(
  response: OpenAI.Responses.Response,
  output: OpenAI.Responses.ResponseOutputItem[] | undefined,
  origin: string,
): Model.Response {
  if (response.status === "failed") throw responseError(response.error?.code, response.error?.message)
  if (!output) throw new Model.Error("provider", "The model returned no output")
  const messages = output.filter((item) => item.type === "message")
  const parts = messages.flatMap((item) => item.content)
  const text = parts.flatMap((part) => (part.type === "output_text" ? [part.text] : [])).join("")
  const refused = parts.flatMap((part) => (part.type === "refusal" ? [part.refusal] : [])).join("")
  const calls = output.flatMap((item) =>
    item.type === "function_call" ? [{ id: item.call_id, name: item.name, arguments: item.arguments }] : [],
  )
  const reasoning = output.flatMap((item, index) => {
    // Without its encrypted content an unstored item cannot be replayed.
    if (item.type !== "reasoning" || !item.encrypted_content) return []
    const follower = output.slice(index + 1).find((next) => next.type === "message" || next.type === "function_call")
    if (!follower) return []
    const { type, id, summary, content, encrypted_content } = item
    return [
      {
        next: follower.type === "function_call" ? follower.call_id : "message",
        item: { type, id, summary, encrypted_content, ...(content ? { content } : {}) },
      },
    ]
  })
  const phase = messages.at(-1)?.phase
  const replay: Replay = { origin, reasoning, ...(phase ? { phase } : {}) }
  const reason = response.incomplete_details?.reason
  const finishReason: Run.FinishReason | null =
    response.status === "incomplete"
      ? Run.normalizeFinishReason(reason === "max_output_tokens" ? "length" : (reason ?? "other"))
      : response.status === "completed"
        ? calls.length
          ? "tool_calls"
          : "stop"
        : null
  const refusal = refusalOf(refused, finishReason)
  return {
    message: {
      role: "assistant",
      content: text || (calls.length ? null : ""),
      ...(calls.length ? { toolCalls: calls } : {}),
      ...(reasoning.length || phase ? { extraContent: { [RESPONSES_FIELD]: replay } } : {}),
    },
    finishReason,
    usage: response.usage
      ? fromUsage({
          prompt_tokens: response.usage.input_tokens,
          completion_tokens: response.usage.output_tokens,
          total_tokens: response.usage.total_tokens,
          prompt_tokens_details: response.usage.input_tokens_details,
        })
      : null,
    ...(refusal === undefined ? {} : { refusal }),
  }
}

/** A failure reported inside a reply or a stream, where there is no HTTP status to go by. */
function responseError(code: string | null | undefined, message: string | undefined) {
  const text = message ?? "The model request failed"
  if (code === "rate_limit_exceeded") return new Model.Error("rate_limit", "The provider is rate limiting")
  if (code === "invalid_prompt" || code?.includes("image")) return new Model.Error("bad_request", text)
  return new Model.Error("provider", text)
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
const RESERVED_FIELDS = new Set(["role", "content", "tool_calls", "tool_call_id", "name", "openai_responses"])

/**
 * Compatible endpoints often take a system message only at the start, so a later one goes as a marked user turn, in
 * its place.
 */
function chatMessages(request: Model.Request, vision: boolean) {
  const start = request.messages.findIndex((message) => message.role !== "system")
  return Promise.all(
    request.messages.map((message, index) =>
      toWire(
        message.role === "system" && !Model.isTaskList(message) && start !== -1 && index > start
          ? { role: "user", content: Prompts.systemNotice(message.content) }
          : message,
        request,
        vision,
      ),
    ),
  )
}

/** Loaded tools go after the others: this API has no way here to add one without changing the list. */
function chatTools(request: Model.Request) {
  return request.tools?.length ? { tools: Model.visibleTools(request.tools, request.messages).map(toolToWire) } : {}
}

async function toWire(
  message: Model.Message,
  request: Model.Request,
  vision: boolean,
): Promise<OpenAI.Chat.ChatCompletionMessageParam> {
  if (Model.isTaskList(message)) return { role: "user", content: Prompts.taskList(message.taskList) }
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
      const attachment = await readAttachment(request, part.artifactID)
      if (part.type === "image") {
        if (vision) return { type: "image_url", image_url: { url: dataURL(attachment) } }
        return { type: "text", text: extractedText(attachment, "Image") }
      }
      if (vision) return { type: "file", file: { filename: attachment.filename, file_data: dataURL(attachment) } }
      return { type: "text", text: extractedText(attachment, "File") }
    }),
  )
}

async function readAttachment(request: Model.Request, artifactID: string) {
  const attachment = await request.attachments?.read(artifactID)
  if (!attachment) throw new Model.Error("bad_request", `Attachment '${artifactID}' is unavailable in this workspace.`)
  return attachment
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
