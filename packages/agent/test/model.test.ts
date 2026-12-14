import { afterAll, describe, expect, test } from "bun:test"

import { Model } from "../src/model"
import { Cassette } from "../src/model/cassette"
import { OpenAIModel } from "../src/model/openai"
import { ScriptedModel } from "../src/model/scripted"

describe("OpenAIModel", () => {
  // A real local HTTP server instead of a mock: the SDK, the wire format and error mapping all run for real.
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      const body = (await req.json()) as { model: string }
      if (body.model === "bad-key") return Response.json({ error: { message: "bad key" } }, { status: 401 })
      return Response.json({
        id: "x",
        object: "chat.completion",
        created: 0,
        model: body.model,
        choices: [{ index: 0, message: { role: "assistant", content: "hi" }, finish_reason: "stop" }],
        usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 },
      })
    },
  })
  afterAll(() => server.stop(true))
  const model = (id: string) =>
    OpenAIModel.create({ apiKey: "sk-test", baseURL: `${server.url}v1`, model: id, maxTokens: 16, maxRetries: 0 })

  test("returns the message and usage", async () => {
    const response = await model("m").generate({ messages: [{ role: "user", content: "hello" }] })
    expect(response).toMatchObject({ finishReason: "stop", usage: { input: 3, output: 1, total: 4 } })
  })

  test("maps provider errors to Model.Error with a reason", async () => {
    const error = await model("bad-key")
      .generate({ messages: [{ role: "user", content: "hello" }] })
      .catch((cause: unknown) => cause)
    expect(error).toBeInstanceOf(Model.Error)
    expect((error as Model.Error).reason).toBe("auth")
  })
})

describe("OpenAIModel retry-after", () => {
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      const body = (await req.json()) as { model: string }
      const headers: Record<string, string> =
        body.model === "seconds"
          ? { "retry-after": "2" }
          : body.model === "ms"
            ? { "retry-after-ms": "250", "retry-after": "9" }
            : body.model === "date"
              ? { "retry-after": new Date(Date.now() + 30_000).toUTCString() }
              : {}
      return Response.json({ error: { message: "slow" } }, { status: 429, headers })
    },
  })
  afterAll(() => server.stop(true))
  const retryAfter = async (id: string) => {
    const error = await OpenAIModel.create({ apiKey: "k", baseURL: `${server.url}v1`, model: id, maxTokens: 16 })
      .generate({ messages: [{ role: "user", content: "hi" }] })
      .catch((cause: unknown) => cause)
    expect((error as Model.Error).reason).toBe("rate_limit")
    return (error as Model.Error).retryAfterMs
  }

  test("reads retry-after seconds", async () => expect(await retryAfter("seconds")).toBe(2000))
  test("prefers retry-after-ms", async () => expect(await retryAfter("ms")).toBe(250))
  test("reads an HTTP date", async () => {
    const ms = await retryAfter("date")
    expect(ms).toBeGreaterThan(25_000)
    expect(ms).toBeLessThanOrEqual(30_000)
  })
  test("is undefined without the header", async () => expect(await retryAfter("none")).toBeUndefined())
})

describe("ScriptedModel", () => {
  test("throws an error entry, records the request and overrides usage", async () => {
    const { model, requests } = ScriptedModel.create([
      { error: new Model.Error("network", "offline") },
      { text: "ok", usage: { input: 1, output: 2, total: 3 } },
    ])
    const messages: Model.Message[] = [{ role: "user", content: "hi" }]
    await expect(model.generate({ messages })).rejects.toThrow("offline")
    expect((await model.generate({ messages })).usage).toEqual({ input: 1, output: 2, total: 3 })
    expect(requests).toHaveLength(2)
  })
})

describe("Cassette", () => {
  const conversation = (output: string): Model.Message[] => [
    { role: "system", content: "s" },
    { role: "user", content: "task" },
    {
      role: "assistant",
      content: null,
      toolCalls: [{ id: "c1", name: "t", arguments: "{}" }],
    },
    { role: "tool", callID: "c1", content: output },
  ]

  test("replays what was recorded, ignoring tool output that changes between runs", async () => {
    const recorder = Cassette.record(ScriptedModel.create([{ text: "first" }]).model)
    await recorder.model.generate({ messages: conversation("12:00") })
    const data = JSON.parse(JSON.stringify(recorder.data)) as Cassette.Data
    const replayed = await Cassette.replay(data).generate({ messages: conversation("12:05") })
    expect(replayed.message.content).toBe("first")
  })

  test("fails loudly when the conversation changed", async () => {
    const recorder = Cassette.record(ScriptedModel.create([{ text: "first" }]).model)
    await recorder.model.generate({ messages: conversation("x") })
    const changed = conversation("x").with(1, { role: "user", content: "a different task" })
    const error = await Cassette.replay(recorder.data)
      .generate({ messages: changed })
      .catch((cause: unknown) => cause)
    expect(error).toMatchObject({ reason: "cassette" })
    expect(String((error as Error).message)).toContain("message 2")
  })
})

describe("OpenAIModel conversion", () => {
  const seen: { body?: Record<string, any> } = {}
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      seen.body = (await req.json()) as Record<string, any>
      return Response.json({
        id: "x",
        object: "chat.completion",
        created: 0,
        model: "m",
        choices: [
          {
            index: 0,
            message: {
              role: "assistant",
              content: null,
              tool_calls: [{ id: "c9", type: "function", function: { name: "t", arguments: '{"a":1}' } }],
            },
            finish_reason: "tool_calls",
          },
        ],
      })
    },
  })
  afterAll(() => server.stop(true))

  test("sends wire messages and tools, and returns neutral tool calls", async () => {
    const response = await OpenAIModel.create({
      apiKey: "k",
      baseURL: `${server.url}v1`,
      model: "m",
      maxTokens: 8,
    }).generate({
      messages: [
        { role: "user", content: "go" },
        { role: "assistant", content: null, toolCalls: [{ id: "c1", name: "t", arguments: "{}" }] },
        { role: "tool", callID: "c1", content: "out" },
      ],
      tools: [{ name: "t", description: "d", parameters: { type: "object" }, strict: true }],
    })
    expect(seen.body?.messages[1].tool_calls[0]).toEqual({
      id: "c1",
      type: "function",
      function: { name: "t", arguments: "{}" },
    })
    expect(seen.body?.messages[2]).toEqual({ role: "tool", tool_call_id: "c1", content: "out" })
    expect(seen.body?.tools[0]).toEqual({
      type: "function",
      function: { name: "t", description: "d", parameters: { type: "object" }, strict: true },
    })
    expect(response.message).toEqual({
      role: "assistant",
      content: null,
      toolCalls: [{ id: "c9", name: "t", arguments: '{"a":1}' }],
    })
    expect(response.usage).toBeNull()
  })
})
