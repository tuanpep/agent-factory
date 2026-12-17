export * as OpenAIModel from "./openai"

import OpenAI from "openai"

import { Model } from "../model"

export interface Options {
  apiKey: string
  /** Any Chat Completions endpoint: OpenAI, Azure, Ollama, OpenRouter... */
  baseURL?: string
  model: string
  maxTokens: number
  /** Retries done by the SDK itself. Default 0: wrap the model in `RetryModel.wrap` instead. */
  maxRetries?: number
}

/** The real model: an OpenAI-compatible Chat Completions endpoint. */
export function create(options: Options): Model.Info {
  const client = new OpenAI({ apiKey: options.apiKey, baseURL: options.baseURL, maxRetries: options.maxRetries ?? 0 })
  return {
    id: options.model,
    async generate(request) {
      const response = await client.chat.completions
        .create(
          {
            model: options.model,
            messages: request.messages.map(toWire),
            max_completion_tokens: options.maxTokens,
            ...(request.tools?.length ? { tools: request.tools.map(toolToWire) } : {}),
          },
          { signal: request.signal },
        )
        .catch((cause: unknown) => {
          throw toModelError(cause)
        })
      const choice = response.choices[0]
      if (!choice) throw new Model.Error("provider", "The model returned no choices")
      return {
        message: fromWire(choice.message),
        finishReason: choice.finish_reason ?? null,
        usage: response.usage
          ? {
              input: response.usage.prompt_tokens,
              output: response.usage.completion_tokens,
              total: response.usage.total_tokens,
            }
          : null,
      }
    },
    async stream(request, onDelta) {
      const content: string[] = []
      const calls: { id: string; name: string; arguments: string; extraContent?: Record<string, unknown> }[] = []
      const state: { finishReason: string | null; usage: Model.Usage | null } = { finishReason: null, usage: null }
      await (async () => {
        const chunks = await client.chat.completions.create(
          {
            model: options.model,
            messages: request.messages.map(toWire),
            max_completion_tokens: options.maxTokens,
            stream: true,
            stream_options: { include_usage: true },
            ...(request.tools?.length ? { tools: request.tools.map(toolToWire) } : {}),
          },
          { signal: request.signal },
        )
        for await (const chunk of chunks) {
          if (chunk.usage) {
            state.usage = {
              input: chunk.usage.prompt_tokens,
              output: chunk.usage.completion_tokens,
              total: chunk.usage.total_tokens,
            }
          }
          const choice = chunk.choices[0]
          if (!choice) continue
          state.finishReason = choice.finish_reason ?? state.finishReason
          if (choice.delta.content) {
            content.push(choice.delta.content)
            onDelta(choice.delta.content)
          }
          for (const part of choice.delta.tool_calls ?? []) {
            const matched =
              part.index ?? calls.findIndex((call) => part.id !== undefined && call.id === part.id)
            const index =
              matched >= 0 ? matched : part.id === undefined && calls.length > 0 ? calls.length - 1 : calls.length
            const call = (calls[index] ??= { id: "", name: "", arguments: "" })
            call.id = part.id ?? call.id
            call.name += part.function?.name ?? ""
            call.arguments += part.function?.arguments ?? ""
            const extra = (part as { extra_content?: Record<string, unknown> }).extra_content
            if (extra) call.extraContent = extra
          }
        }
      })().catch((cause: unknown) => {
        throw toModelError(cause)
      })
      const text = content.join("")
      const done = calls.filter((call) => call.name)
      return {
        message: {
          role: "assistant",
          content: text || (done.length ? null : ""),
          ...(done.length ? { toolCalls: done } : {}),
        },
        finishReason: state.finishReason,
        usage: state.usage,
      }
    },
  }
}

function toWire(message: Model.Message): OpenAI.Chat.ChatCompletionMessageParam {
  if (message.role === "tool") return { role: "tool", tool_call_id: message.callID, content: message.content }
  if (message.role !== "assistant") return message
  return {
    role: "assistant",
    content: message.content,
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
  }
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
  return { role: "assistant", content: message.content, ...(calls.length ? { toolCalls: calls } : {}) }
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
