import { afterAll, describe, expect, test } from "bun:test"

import { Model } from "../src/model"
import { AnthropicModel } from "../src/model/anthropic"

type Body = {
  model: string
  max_tokens: number
  system?: string
  messages: { role: string; content: unknown }[]
  tools?: unknown[]
}

describe("AnthropicModel", () => {
  // A real local HTTP server that answers like the Messages API: the SDK and the wire format run for real.
  const seen: { body?: Body } = {}
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      const body = (await req.json()) as Body
      seen.body = body
      if (body.model === "bad-key")
        return Response.json(
          { type: "error", error: { type: "authentication_error", message: "bad" } },
          { status: 401 },
        )
      if (body.model === "forbidden")
        return Response.json({ type: "error", error: { type: "permission_error", message: "no" } }, { status: 403 })
      if (body.model === "bad-request")
        return Response.json(
          { type: "error", error: { type: "invalid_request_error", message: "nope" } },
          { status: 400 },
        )
      if (body.model === "boom")
        return Response.json({ type: "error", error: { type: "api_error", message: "down" } }, { status: 500 })
      if (body.model === "slow") {
        return Response.json(
          { type: "error", error: { type: "rate_limit_error", message: "slow" } },
          { status: 429, headers: { "retry-after": "2" } },
        )
      }
      return Response.json({
        id: "msg_1",
        type: "message",
        role: "assistant",
        model: body.model,
        content: [
          { type: "text", text: "Let me " },
          { type: "text", text: "check." },
          { type: "tool_use", id: "toolu_9", name: "add", input: { a: 1, b: 2 } },
        ],
        stop_reason: "tool_use",
        stop_sequence: null,
        usage: { input_tokens: 10, output_tokens: 4, cache_read_input_tokens: 5, cache_creation_input_tokens: 3 },
      })
    },
  })
  afterAll(() => server.stop(true))
  const model = (id: string) =>
    AnthropicModel.create({ apiKey: "k", baseURL: server.url.origin, model: id, maxTokens: 16 })
  const user: Model.Message[] = [{ role: "user", content: "hi" }]

  test("converts the conversation to the Messages API shape", async () => {
    await model("m").generate({
      messages: [
        { role: "system", content: "be brief" },
        { role: "system", content: "be kind" },
        { role: "user", content: "add things" },
        {
          role: "assistant",
          content: "ok",
          toolCalls: [
            { id: "c1", name: "add", arguments: '{"a":1}' },
            { id: "c2", name: "add", arguments: "not json" },
          ],
        },
        { role: "tool", callID: "c1", content: "1" },
        { role: "tool", callID: "c2", content: "Error: bad" },
        { role: "user", content: "thanks" },
      ],
      tools: [{ name: "add", description: "adds", parameters: { type: "object", properties: {} }, strict: true }],
    })
    expect(seen.body).toMatchObject({
      model: "m",
      max_tokens: 16,
      system: "be brief\n\nbe kind",
      tools: [{ name: "add", description: "adds", input_schema: { type: "object", properties: {} } }],
    })
    expect(seen.body?.messages).toEqual([
      { role: "user", content: "add things" },
      {
        role: "assistant",
        content: [
          { type: "text", text: "ok" },
          { type: "tool_use", id: "c1", name: "add", input: { a: 1 } },
          { type: "tool_use", id: "c2", name: "add", input: {} },
        ],
      },
      {
        role: "user",
        content: [
          { type: "tool_result", tool_use_id: "c1", content: "1" },
          { type: "tool_result", tool_use_id: "c2", content: "Error: bad" },
        ],
      },
      { role: "user", content: "thanks" },
    ])
  })

  test("omits system and tools when there are none", async () => {
    await model("m").generate({ messages: user })
    expect(seen.body).not.toHaveProperty("system")
    expect(seen.body).not.toHaveProperty("tools")
  })

  test("parses text and tool_use blocks, the stop reason and usage", async () => {
    const response = await model("m").generate({ messages: user })
    expect(response).toEqual({
      message: {
        role: "assistant",
        content: "Let me check.",
        toolCalls: [{ id: "toolu_9", name: "add", arguments: '{"a":1,"b":2}' }],
      },
      finishReason: "tool_use",
      usage: { input: 18, output: 4, total: 22 },
    })
  })

  const failure = async (id: string) => {
    const error = await model(id)
      .generate({ messages: user })
      .catch((cause: unknown) => cause)
    expect(error).toBeInstanceOf(Model.Error)
    return error as Model.Error
  }

  test("maps errors to reasons", async () => {
    expect(await failure("bad-key")).toMatchObject({ reason: "auth", status: 401 })
    expect(await failure("forbidden")).toMatchObject({ reason: "auth", status: 403 })
    expect(await failure("bad-request")).toMatchObject({ reason: "bad_request", status: 400 })
    expect(await failure("boom")).toMatchObject({ reason: "provider", status: 500 })
  })

  test("maps 429 to rate_limit with the retry-after delay", async () => {
    expect(await failure("slow")).toMatchObject({ reason: "rate_limit", status: 429, retryAfterMs: 2000 })
  })

  test("maps an unreachable server to network", async () => {
    const error = await AnthropicModel.create({ apiKey: "k", baseURL: "http://127.0.0.1:1", model: "m", maxTokens: 1 })
      .generate({ messages: user })
      .catch((cause: unknown) => cause)
    expect(error).toMatchObject({ reason: "network" })
  })

  test("maps an aborted request to aborted", async () => {
    const error = await model("m")
      .generate({ messages: user, signal: AbortSignal.abort() })
      .catch((cause: unknown) => cause)
    expect(error).toMatchObject({ reason: "aborted" })
  })
})
