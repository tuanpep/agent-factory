export * as AnthropicModel from "./anthropic"

import Anthropic from "@anthropic-ai/sdk"

import { Model } from "../model"

export interface Options {
  apiKey: string
  /** Any Messages API endpoint. */
  baseURL?: string
  model: string
  maxTokens: number
  /** Retries done by the SDK itself. Default 0: wrap the model in `RetryModel.wrap` instead. */
  maxRetries?: number
}

/** The real model: Anthropic's Messages API. */
export function create(options: Options): Model.Info {
  const client = new Anthropic({
    apiKey: options.apiKey,
    baseURL: options.baseURL,
    maxRetries: options.maxRetries ?? 0,
  })
  const params = (request: Model.Request) => {
    const system = request.messages
      .flatMap((message) => (message.role === "system" ? [message.content] : []))
      .join("\n\n")
    return {
      model: options.model,
      max_tokens: options.maxTokens,
      messages: toWire(request.messages),
      ...(system ? { system } : {}),
      ...(request.tools?.length ? { tools: request.tools.map(toolToWire) } : {}),
    }
  }
  return {
    id: options.model,
    async generate(request) {
      const response = await client.messages
        .create(params(request), { signal: request.signal })
        .catch((cause: unknown) => {
          throw toModelError(cause)
        })
      const text = response.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("")
      const calls = response.content.flatMap((block) =>
        block.type === "tool_use" ? [{ id: block.id, name: block.name, arguments: JSON.stringify(block.input) }] : [],
      )
      return reply(text, calls, response.stop_reason, response.usage.output_tokens, response.usage)
    },
    async stream(request, onDelta) {
      const text: string[] = []
      const blocks: { id: string; name: string; json: string }[] = []
      const state: { stopReason: string | null; output: number; input?: Anthropic.Usage } = {
        stopReason: null,
        output: 0,
      }
      await (async () => {
        const events = await client.messages.create({ ...params(request), stream: true }, { signal: request.signal })
        for await (const event of events) {
          if (event.type === "message_start") {
            state.input = event.message.usage
            state.output = event.message.usage.output_tokens
          } else if (event.type === "content_block_start" && event.content_block.type === "tool_use") {
            blocks[event.index] = { id: event.content_block.id, name: event.content_block.name, json: "" }
          } else if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
            text.push(event.delta.text)
            onDelta(event.delta.text)
          } else if (event.type === "content_block_delta" && event.delta.type === "input_json_delta") {
            const block = blocks[event.index]
            if (block) block.json += event.delta.partial_json
          } else if (event.type === "message_delta") {
            state.stopReason = event.delta.stop_reason ?? state.stopReason
            state.output = event.usage.output_tokens
          }
        }
      })().catch((cause: unknown) => {
        throw toModelError(cause)
      })
      const calls = blocks.flatMap((block) => [{ id: block.id, name: block.name, arguments: block.json || "{}" }])
      return reply(text.join(""), calls, state.stopReason, state.output, state.input)
    },
  }
}

/** Input tokens include cached reads and writes, so `usage.input` is the whole prompt. */
function reply(
  text: string,
  calls: Model.ToolCall[],
  stopReason: string | null,
  output: number,
  usage?: {
    input_tokens: number
    cache_read_input_tokens?: number | null
    cache_creation_input_tokens?: number | null
  },
): Model.Response {
  const input = usage
    ? usage.input_tokens + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0)
    : 0
  return {
    message: {
      role: "assistant",
      content: text || (calls.length ? null : ""),
      ...(calls.length ? { toolCalls: calls } : {}),
    },
    finishReason: stopReason,
    usage: { input, output, total: input + output },
  }
}

/** System messages are sent separately. Consecutive tool results become one user message, as the API requires. */
function toWire(messages: Model.Message[]): Anthropic.MessageParam[] {
  return messages.reduce<Anthropic.MessageParam[]>((result, message) => {
    if (message.role === "system") return result
    if (message.role === "user") return [...result, { role: "user", content: message.content }]
    if (message.role === "assistant") {
      const blocks: Anthropic.ContentBlockParam[] = [
        ...(message.content ? [{ type: "text" as const, text: message.content }] : []),
        ...Model.toolCalls(message).map((call) => ({
          type: "tool_use" as const,
          id: call.id,
          name: call.name,
          input: parseInput(call.arguments),
        })),
      ]
      return blocks.length ? [...result, { role: "assistant", content: blocks }] : result
    }
    const block: Anthropic.ToolResultBlockParam = {
      type: "tool_result",
      tool_use_id: message.callID,
      content: message.content,
    }
    const last = result.at(-1)
    if (last?.role === "user" && Array.isArray(last.content) && last.content.every((b) => b.type === "tool_result")) {
      return [...result.slice(0, -1), { role: "user", content: [...last.content, block] }]
    }
    return [...result, { role: "user", content: [block] }]
  }, [])
}

function toolToWire(tool: Model.ToolDefinition): Anthropic.Tool {
  return {
    name: tool.name,
    description: tool.description,
    input_schema: { type: "object", ...tool.parameters },
  }
}

function parseInput(raw: string): Record<string, unknown> {
  const value: unknown = (() => {
    try {
      return JSON.parse(raw)
    } catch {
      return undefined
    }
  })()
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function toModelError(cause: unknown) {
  if (cause instanceof Anthropic.APIUserAbortError) return new Model.Error("aborted", "The request was cancelled")
  if (cause instanceof Anthropic.APIConnectionError)
    return new Model.Error("network", "Could not reach the model provider")
  if (cause instanceof Anthropic.AuthenticationError || cause instanceof Anthropic.PermissionDeniedError)
    return new Model.Error("auth", "The API key was rejected", cause.status)
  if (cause instanceof Anthropic.RateLimitError)
    return new Model.Error("rate_limit", "The provider is rate limiting", 429, retryAfterMs(cause))
  if (cause instanceof Anthropic.BadRequestError) return new Model.Error("bad_request", cause.message, 400)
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
