export * as Cassette from "./cassette"

import { Model } from "../model"

/**
 * Record real model exchanges once, then replay them: tests and evals become deterministic, free and offline.
 * Replay checks each request against the recording, so a changed prompt or tool fails loudly instead of
 * silently replaying stale answers.
 */
export interface Data {
  model: string
  exchanges: { request: Shape[]; response: Model.Response }[]
}

/** What a request must match on replay: roles, prompts, tools asked for, which calls got answered. */
export type Shape = { role: string; content?: string; tools?: string[]; toolCallID?: string }

/** A streamed call is recorded as a normal exchange (the final response). Replay serves it through `generate` or `stream`. */
export function record(model: Model.Info) {
  const data: Data = { model: model.id, exchanges: [] }
  const keep = (request: Model.Request, response: Model.Response) => {
    data.exchanges.push({ request: shape(request.messages), response: structuredClone(response) })
    return response
  }
  return {
    data,
    model: {
      id: model.id,
      generate: async (request) => keep(request, await model.generate(request)),
      ...(model.stream
        ? { stream: async (request, onDelta) => keep(request, await model.stream!(request, onDelta)) }
        : {}),
    } satisfies Model.Info,
  }
}

/** Streamed replays emit the whole text as one delta. */
export function replay(data: Data): Model.Info {
  const state = { next: 0 }
  const answer = async (request: Model.Request) => {
    const index = state.next++
    const exchange = data.exchanges[index]
    if (!exchange) throw new Model.Error("cassette", `The cassette has no call ${index + 1}. Record it again.`)
    const expected = JSON.stringify(exchange.request)
    const actual = JSON.stringify(shape(request.messages))
    if (expected !== actual) {
      throw new Model.Error(
        "cassette",
        `Call ${index + 1} differs from the recording. Record it again.\n${diff(exchange.request, shape(request.messages))}`,
      )
    }
    return structuredClone(exchange.response)
  }
  return {
    id: data.model,
    generate: answer,
    async stream(request, onDelta) {
      const response = await answer(request)
      if (response.message.content) onDelta(response.message.content)
      return response
    },
  }
}

/** Tool outputs are left out on purpose: they hold times and other values that change between runs. */
export function shape(messages: Model.Message[]): Shape[] {
  return messages.map((message) => {
    if (message.role === "tool") return { role: "tool", toolCallID: message.callID }
    if (message.role === "assistant") {
      return {
        role: "assistant",
        tools: Model.toolCalls(message).map((call) => call.name),
      }
    }
    return { role: message.role, content: message.content }
  })
}

function diff(expected: Shape[], actual: Shape[]) {
  const index = expected.findIndex((item, i) => JSON.stringify(item) !== JSON.stringify(actual[i]))
  const at = index === -1 ? expected.length : index
  return `message ${at + 1}: expected ${JSON.stringify(expected[at])}, got ${JSON.stringify(actual[at])}`
}
