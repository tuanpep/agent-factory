export * as ScriptedModel from "./scripted"

import type { Run } from "@xone/contracts/run"

import { Model } from "../model"

export type Reply =
  | {
      text?: string
      calls?: { name: string; arguments: object }[]
      usage?: Model.Usage
      extraContent?: Record<string, unknown>
      /** The model declines to answer, saying this. */
      refusal?: string
      /** Why the reply ended. By default `tool_calls` when it has calls, else `stop`. */
      finishReason?: Run.FinishReason
      error?: undefined
    }
  | {
      error: Model.Error
      /** Text streamed before the failure. */
      text?: string
      /** A tool request had begun arriving when the call failed. */
      toolRequest?: true
    }

/**
 * A model that answers from a fixed script, one reply per call, and records every request.
 * For tests and demos of the loop without a provider. Runs out → a `Model.Error`.
 * `stream` answers the same way and splits the text into up to three deltas that join back to the text.
 */
export function create(script: Reply[]) {
  const requests: Model.Request[] = []
  const model: Model.Info = {
    id: "scripted",
    generate: (request) => answer(request),
    async stream(request, onDelta) {
      const next = script[0]
      if (next?.error) {
        if (next.text) onDelta(next.text)
        if (next.toolRequest) request.onOutput?.()
      }
      const response = await answer(request)
      split(response.message.content ?? "").forEach(onDelta)
      return response
    },
  }
  return { model, requests }

  async function answer(request: Model.Request): Promise<Model.Response> {
    requests.push({ ...request, messages: structuredClone(request.messages), signal: undefined })
    if (request.signal?.aborted) throw new Model.Error("aborted", "The request was cancelled")
    const reply = script.shift()
    if (!reply) throw new Model.Error("provider", "The script ran out of replies")
    if (reply.error) throw reply.error
    const toolCalls = reply.calls?.map((call, index) => ({
      id: `call_${requests.length}_${index}`,
      name: call.name,
      arguments: JSON.stringify(call.arguments),
    }))
    return {
      message: {
        role: "assistant" as const,
        content: reply.text ?? null,
        ...(toolCalls ? { toolCalls } : {}),
        ...(reply.extraContent ? { extraContent: reply.extraContent } : {}),
      },
      finishReason: reply.finishReason ?? (toolCalls ? "tool_calls" : "stop"),
      ...(reply.refusal === undefined ? {} : { refusal: reply.refusal }),
      usage: reply.usage ?? { input: 10, output: 5, total: 15 },
    }
  }
}

function split(text: string) {
  const size = Math.max(1, Math.ceil(text.length / 3))
  return Array.from({ length: Math.ceil(text.length / size) }, (_, i) => text.slice(i * size, (i + 1) * size))
}
