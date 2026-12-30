import { afterAll, describe, expect, test } from "bun:test"

import { Model } from "../src/model"
import { ModelCapabilities } from "../src/model/capabilities"
import { OpenAIModel } from "../src/model/openai"
import { ScriptedModel } from "../src/model/scripted"
import { Prompts } from "../src/prompts"

describe("OpenAIModel", () => {
  // A real local HTTP server instead of a mock: the SDK, the wire format and error mapping all run for real.
  const sent: unknown[] = []
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      const body = (await req.json()) as { model: string; messages: unknown }
      sent.push(body.messages)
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
    expect(response).toMatchObject({ finishReason: "stop", usage: { input: 3, output: 1, total: 4, cached: 0 } })
  })

  test("sends a task list as a user turn, never as a system message", async () => {
    const taskList = { revision: 1, objective: "add up", items: [] }
    const list: Model.Message = { role: "system", content: "", taskList }
    await model("m").generate({ messages: [{ role: "system", content: "SYS" }, { role: "user", content: "go" }, list] })
    expect(sent.at(-1)).toEqual([
      { role: "system", content: "SYS" },
      { role: "user", content: "go" },
      { role: "user", content: Prompts.taskList(taskList) },
    ])
    await model("m").generate({ messages: [list] })
    expect(sent.at(-1)).toEqual([{ role: "user", content: Prompts.taskList(taskList) }])
  })

  test("maps provider errors to Model.Error with a reason", async () => {
    const error = await model("bad-key")
      .generate({ messages: [{ role: "user", content: "hello" }] })
      .catch((cause: unknown) => cause)
    expect(error).toBeInstanceOf(Model.Error)
    expect((error as Model.Error).reason).toBe("auth")
  })
})

describe("OpenAIModel embeddings", () => {
  const requests: { url: string; body: { model: string; input: string[] } }[] = []
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      const body = (await req.json()) as { model: string; input: string[] }
      requests.push({ url: new URL(req.url).pathname, body })
      if (body.model === "bad") return Response.json({ error: { message: "bad key" } }, { status: 401 })
      // Return in reverse index order so the adapter has to restore the input order.
      return Response.json({
        object: "list",
        model: body.model,
        data: body.input
          .map((input, index) => ({ object: "embedding", index, embedding: [input.length, index] }))
          .toReversed(),
        usage: { prompt_tokens: 2, total_tokens: 2 },
      })
    },
  })
  afterAll(() => server.stop(true))
  const embedder = (model = "text-embedding-test") =>
    OpenAIModel.createEmbedder({ apiKey: "sk-test", baseURL: `${server.url}v1`, model })

  test("returns one vector per input in order and skips the request for no inputs", async () => {
    const before = requests.length
    expect(await embedder().embed([])).toEqual([])
    expect(requests).toHaveLength(before)
    expect(await embedder().embed(["a", "bb"])).toEqual([
      [1, 0],
      [2, 1],
    ])
    expect(requests.at(-1)).toMatchObject({ url: "/v1/embeddings", body: { model: "text-embedding-test" } })
  })

  test("maps provider errors to Model.Error", async () => {
    const error = await embedder("bad")
      .embed(["hello"])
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
              tool_calls: [
                {
                  id: "c9",
                  type: "function",
                  extra_content: { google: { thought_signature: "sig-9" } },
                  function: { name: "t", arguments: '{"a":1}' },
                },
              ],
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
        {
          role: "assistant",
          content: null,
          toolCalls: [
            { id: "c1", name: "t", arguments: "{}", extraContent: { google: { thought_signature: "sig-1" } } },
          ],
        },
        { role: "tool", callID: "c1", content: "out" },
      ],
      tools: [{ name: "t", description: "d", parameters: { type: "object" }, strict: true }],
    })
    expect(seen.body?.messages[1].tool_calls[0]).toEqual({
      id: "c1",
      type: "function",
      function: { name: "t", arguments: "{}" },
      extra_content: { google: { thought_signature: "sig-1" } },
    })
    expect(seen.body?.messages[2]).toEqual({ role: "tool", tool_call_id: "c1", content: "out" })
    expect(seen.body?.tools[0]).toEqual({
      type: "function",
      function: { name: "t", description: "d", parameters: { type: "object" }, strict: true },
    })
    expect(response.message).toEqual({
      role: "assistant",
      content: null,
      toolCalls: [
        {
          id: "c9",
          name: "t",
          arguments: '{"a":1}',
          extraContent: { google: { thought_signature: "sig-9" } },
        },
      ],
    })
    expect(response.usage).toBeNull()
  })
})

describe("OpenAIModel user content parts and reasoning", () => {
  const seen: Record<string, any>[] = []
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      const body = (await req.json()) as Record<string, any>
      seen.push(body)
      return Response.json({
        id: "x",
        object: "chat.completion",
        created: 0,
        model: body.model,
        choices: [
          {
            index: 0,
            message: {
              role: "assistant",
              content: "done",
              ...(body.model === "reasoning" ? { reasoning_content: "step one" } : {}),
            },
            finish_reason: "stop",
          },
        ],
      })
    },
  })
  afterAll(() => server.stop(true))
  const model = (id: string, vision = true) =>
    OpenAIModel.create({
      apiKey: "k",
      baseURL: `${server.url}v1`,
      model: id,
      maxTokens: 16,
      capabilities: ModelCapabilities.resolve("openai-compatible", id, { vision }),
    })
  const attachments = {
    read: async (id: string) =>
      id === "art_image"
        ? { filename: "pixel.png", mediaType: "image/png", bytes: new Uint8Array([1, 2, 3]) }
        : id === "art_file"
          ? {
              filename: "notes.txt",
              mediaType: "text/plain",
              bytes: new TextEncoder().encode("hello"),
              text: "hello",
            }
          : undefined,
  }
  const parts: Model.Part[] = [
    { type: "text", text: "look" },
    { type: "image", artifactID: "art_image" },
    { type: "file", artifactID: "art_file" },
  ]

  test("maps text, image and file parts to multimodal content parts", async () => {
    await model("vision").generate({ messages: [{ role: "user", content: parts }], attachments })
    expect(seen.at(-1)?.messages[0].content).toEqual([
      { type: "text", text: "look" },
      { type: "image_url", image_url: { url: "data:image/png;base64,AQID" } },
      {
        type: "file",
        file: { filename: "notes.txt", file_data: "data:text/plain;base64,aGVsbG8=" },
      },
    ])
  })

  test("gives non-vision models extracted text instead of binary parts", async () => {
    await model("text-only", false).generate({ messages: [{ role: "user", content: parts }], attachments })
    expect(seen.at(-1)?.messages[0].content).toEqual([
      { type: "text", text: "look" },
      { type: "text", text: expect.stringContaining("[Image: pixel.png (image/png)]") },
      { type: "text", text: expect.stringContaining("hello") },
    ])
  })

  test("keeps assistant reasoning fields across steps through extraContent", async () => {
    const first = await model("reasoning").generate({ messages: [{ role: "user", content: "think" }] })
    expect(first.message.extraContent).toEqual({ reasoning_content: "step one" })
    await model("reasoning").generate({
      messages: [
        { role: "user", content: "think" },
        { role: "assistant", content: first.message.content, extraContent: first.message.extraContent },
        { role: "user", content: "next" },
      ],
    })
    expect(seen.at(-1)?.messages[1]).toMatchObject({
      role: "assistant",
      content: "done",
      reasoning_content: "step one",
    })
  })
})
