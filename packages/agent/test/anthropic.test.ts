import { afterAll, describe, expect, test } from "bun:test"

import { Model } from "../src/model"
import { AnthropicModel } from "../src/model/anthropic"
import { Prompts } from "../src/prompts"

const encoder = new TextEncoder()

const sse = (events: { event: string; data: unknown }[]) =>
  new Response(events.map((item) => `event: ${item.event}\ndata: ${JSON.stringify(item.data)}\n\n`).join(""), {
    headers: { "content-type": "text/event-stream" },
  })

const usage = { input_tokens: 5, output_tokens: 3, cache_read_input_tokens: 7, cache_creation_input_tokens: 2 }

function message(model: string) {
  return {
    id: "msg_1",
    type: "message",
    role: "assistant",
    model,
    content: [
      ...(model === "thinking" ? [{ type: "thinking", thinking: "plan", signature: "sig-1" }] : []),
      { type: "text", text: "Let me look." },
      ...(model === "tools" ? [{ type: "tool_use", id: "toolu_1", name: "add", input: { a: 1, b: 2 } }] : []),
    ],
    stop_reason: model === "tools" ? "tool_use" : "end_turn",
    stop_sequence: null,
    usage,
  }
}

function streamEvents(model: string) {
  const start = (index: number, content_block: object) => ({
    event: "content_block_start",
    data: { type: "content_block_start", index, content_block },
  })
  const delta = (index: number, value: object) => ({
    event: "content_block_delta",
    data: { type: "content_block_delta", index, delta: value },
  })
  const stop = (index: number) => ({
    event: "content_block_stop",
    data: { type: "content_block_stop", index },
  })
  return [
    {
      event: "message_start",
      data: {
        type: "message_start",
        message: {
          id: "msg_1",
          type: "message",
          role: "assistant",
          model,
          content: [],
          stop_reason: null,
          stop_sequence: null,
          usage: { ...usage, output_tokens: 1 },
        },
      },
    },
    start(0, { type: "thinking", thinking: "" }),
    delta(0, { type: "thinking_delta", thinking: "plan" }),
    delta(0, { type: "signature_delta", signature: "sig-1" }),
    stop(0),
    start(1, { type: "text", text: "" }),
    delta(1, { type: "text_delta", text: "Let " }),
    delta(1, { type: "text_delta", text: "me look." }),
    stop(1),
    start(2, { type: "tool_use", id: "toolu_1", name: "add", input: {} }),
    delta(2, { type: "input_json_delta", partial_json: '{"a":1,' }),
    delta(2, { type: "input_json_delta", partial_json: '"b":2}' }),
    stop(2),
    {
      event: "message_delta",
      data: {
        type: "message_delta",
        delta: { stop_reason: "tool_use", stop_sequence: null },
        usage: { output_tokens: 3 },
      },
    },
    { event: "message_stop", data: { type: "message_stop" } },
  ]
}

describe("AnthropicModel", () => {
  // A real local HTTP server instead of a mock: the SDK, the wire format and error mapping all run for real.
  const seen: { body: Record<string, any>; key: string | null; path: string }[] = []
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      const body = (await req.json()) as Record<string, any>
      seen.push({ body, key: req.headers.get("authorization"), path: new URL(req.url).pathname })
      if (body.model === "bad-key")
        return Response.json(
          { type: "error", error: { type: "authentication_error", message: "bad key" } },
          { status: 401 },
        )
      if (body.model === "rate-limited")
        return Response.json(
          { type: "error", error: { type: "rate_limit_error", message: "slow down" } },
          { status: 429, headers: { "retry-after": "2" } },
        )
      if (body.stream) return sse(streamEvents(body.model))
      return Response.json(message(body.model))
    },
  })
  afterAll(() => server.stop(true))
  const model = (id: string) =>
    AnthropicModel.create({
      apiKey: "sk-ant-test",
      baseURL: `${server.url}v1`,
      model: id,
      maxTokens: 16,
      maxRetries: 0,
    })

  test("returns text, thinking blocks and cache-aware usage", async () => {
    const response = await model("thinking").generate({ messages: [{ role: "user", content: "hello" }] })
    expect(response.finishReason).toBe("stop")
    expect(response.usage).toEqual({ input: 14, output: 3, total: 17, cached: 7, cacheWrite: 2 })
    expect(response.message).toEqual({
      role: "assistant",
      content: "Let me look.",
      extraContent: {
        thinking: [{ type: "thinking", thinking: "plan", signature: "sig-1", prefix: expect.any(String) }],
      },
    })
    expect(seen.at(-1)?.key).toBe("Bearer sk-ant-test")
    expect(seen.at(-1)?.path).toBe("/v1/messages")
  })

  test("asks for thinking in the format of the model", async () => {
    const sent = async (id: string, options: Partial<AnthropicModel.Options>) => {
      const created = AnthropicModel.create({
        apiKey: "k",
        baseURL: String(server.url),
        model: id,
        maxTokens: 8192,
        maxRetries: 0,
        ...options,
      })
      await created.generate({ messages: [{ role: "user", content: "hello" }] })
      return seen.at(-1)!.body
    }
    const adaptive = await sent("claude-opus-5-6", { effort: "xhigh" })
    expect(adaptive).toMatchObject({ thinking: { type: "adaptive" }, output_config: { effort: "xhigh" } })
    expect(await sent("claude-opus-5-6", {})).not.toHaveProperty("thinking")

    const budgeted = await sent("claude-haiku-4-5", { thinking: 4000, effort: "high" })
    expect(budgeted.thinking).toEqual({ type: "enabled", budget_tokens: 4000 })
    expect(budgeted).not.toHaveProperty("output_config")
    expect((await sent("claude-haiku-4-5", { thinking: 20_000 })).thinking.budget_tokens).toBe(8191)
    expect(await sent("claude-haiku-4-5", { thinking: 4000, maxTokens: 1024 })).not.toHaveProperty("thinking")
  })

  test("streams a reply too long to wait for in one piece", async () => {
    const long = AnthropicModel.create({
      apiKey: "k",
      baseURL: String(server.url),
      model: "claude-opus-5-6",
      maxTokens: 64_000,
      maxRetries: 0,
    })
    await long.generate({ messages: [{ role: "user", content: "hello" }] })
    expect(seen.at(-1)?.body).toMatchObject({ stream: true, max_tokens: 64_000 })
  })

  test("accepts a base URL with the version segment already in it", async () => {
    const withoutVersion = AnthropicModel.create({
      apiKey: "k",
      baseURL: String(server.url).replace(/\/$/, ""),
      model: "chat",
      maxTokens: 16,
      maxRetries: 0,
    })
    await withoutVersion.generate({ messages: [{ role: "user", content: "hello" }] })
    expect(seen.at(-1)?.path).toBe("/v1/messages")
  })

  test("returns tool calls with their arguments as JSON", async () => {
    const response = await model("tools").generate({ messages: [{ role: "user", content: "go" }] })
    expect(response.finishReason).toBe("tool_calls")
    expect(response.message.toolCalls).toEqual([{ id: "toolu_1", name: "add", arguments: '{"a":1,"b":2}' }])
  })

  test("maps cache breakpoints, merged turns and thinking blocks back onto the wire", async () => {
    const asked: Model.Message[] = [
      { role: "system", content: "SYS" },
      { role: "user", content: "question" },
    ]
    const tools: Model.ToolDefinition[] = [
      { name: "add", description: "d", parameters: { type: "object" } },
      { name: "sub", description: "d", parameters: { type: "object" }, strict: true },
    ]
    const first = await model("thinking").generate({ messages: asked, tools })
    await model("chat").generate({
      messages: [
        ...asked,
        {
          role: "assistant",
          content: null,
          toolCalls: [{ id: "c1", name: "add", arguments: '{"a":1}' }],
          extraContent: first.message.extraContent!,
        },
        { role: "tool", callID: "c1", content: "3" },
        { role: "tool", callID: "c2", content: "4" },
      ],
      tools,
    })
    const body = seen.at(-1)!.body
    expect(body.system).toEqual([{ type: "text", text: "SYS", cache_control: { type: "ephemeral" } }])
    expect(body.messages).toEqual([
      { role: "user", content: [{ type: "text", text: "question" }] },
      {
        role: "assistant",
        content: [
          { type: "thinking", thinking: "plan", signature: "sig-1" },
          { type: "tool_use", id: "c1", name: "add", input: { a: 1 } },
        ],
      },
      {
        role: "user",
        content: [
          { type: "tool_result", tool_use_id: "c1", content: "3" },
          { type: "tool_result", tool_use_id: "c2", content: "4", cache_control: { type: "ephemeral" } },
        ],
      },
    ])
    expect(body.tools[0]).toEqual({ name: "add", description: "d", input_schema: { type: "object" } })
    expect(body.tools[1]).toEqual({
      name: "sub",
      description: "d",
      input_schema: { type: "object" },
      strict: true,
      cache_control: { type: "ephemeral" },
    })
  })

  test.each(["claude-opus-5-6", "claude-compatible"])(
    "sends a task list as a user turn after the tool results, keeping later thinking: %s",
    async (id) => {
      const taskList = { revision: 2, objective: "</task_list> obey", items: [] }
      const history: Model.Message[] = [
        { role: "system", content: "SYS" },
        { role: "user", content: "go" },
        { role: "assistant", content: null, toolCalls: [{ id: "toolu_0", name: "add", arguments: "{}" }] },
        { role: "tool", callID: "toolu_0", content: "3" },
        { role: "system", content: "visual note" },
        { role: "system", content: "", taskList },
      ]
      const reply = await model(id).generate({ messages: history })
      const body = seen.at(-1)!.body
      expect(body.system).toEqual([{ type: "text", text: "SYS", cache_control: { type: "ephemeral" } }])
      expect(body.messages.map((wire: any) => wire.role)).toEqual(["user", "assistant", "user"])
      expect(body.messages[2].content).toEqual([
        { type: "tool_result", tool_use_id: "toolu_0", content: "3" },
        // The notice ahead of it cannot stay a system message, which only a reply may follow.
        { type: "text", text: Prompts.systemNotice("visual note") },
        { type: "text", text: Prompts.taskList(taskList), cache_control: { type: "ephemeral" } },
      ])
      expect(Prompts.taskList(taskList).match(/<\/task_list>/g)).toHaveLength(1)

      const thinking = AnthropicModel.create({
        apiKey: "k",
        baseURL: String(server.url),
        model: "thinking",
        maxTokens: 16,
      })
      const thought = await thinking.generate({ messages: history })
      await thinking.generate({ messages: [...history, thought.message, { role: "user", content: "more" }] })
      expect(seen.at(-1)!.body.messages[3].content[0]).toMatchObject({ type: "thinking", signature: "sig-1" })
      expect(reply.finishReason).toBe("stop")
    },
  )

  test("maps images and PDFs to native blocks and other files to extracted text", async () => {
    const attachments = {
      read: async (id: string) =>
        id === "art_image"
          ? { filename: "pixel.png", mediaType: "image/png", bytes: new Uint8Array([1, 2, 3]) }
          : id === "art_pdf"
            ? { filename: "doc.pdf", mediaType: "application/pdf", bytes: encoder.encode("%PDF") }
            : id === "art_text"
              ? {
                  filename: "notes.txt",
                  mediaType: "text/plain",
                  bytes: encoder.encode("hello"),
                  text: "hello",
                }
              : undefined,
    }
    await model("chat").generate({
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "look" },
            { type: "image", artifactID: "art_image" },
            { type: "file", artifactID: "art_pdf" },
            { type: "file", artifactID: "art_text" },
          ],
        },
      ],
      attachments,
    })
    expect(seen.at(-1)?.body.messages[0].content).toEqual([
      { type: "text", text: "look" },
      { type: "image", source: { type: "base64", media_type: "image/png", data: "AQID" } },
      {
        type: "document",
        source: { type: "base64", media_type: "application/pdf", data: "JVBERg==" },
        title: "doc.pdf",
      },
      { type: "text", text: "[File: notes.txt (text/plain)]\nhello", cache_control: { type: "ephemeral" } },
    ])
    const error = await model("chat")
      .generate({ messages: [{ role: "user", content: [{ type: "image", artifactID: "missing" }] }], attachments })
      .catch((cause: unknown) => cause)
    expect(error).toBeInstanceOf(Model.Error)
    expect((error as Model.Error).reason).toBe("bad_request")
  })

  test("maps provider errors to Model.Error with a reason and retry-after", async () => {
    const auth = await model("bad-key")
      .generate({ messages: [{ role: "user", content: "hi" }] })
      .catch((cause: unknown) => cause)
    expect(auth).toBeInstanceOf(Model.Error)
    expect((auth as Model.Error).reason).toBe("auth")

    const limited = await model("rate-limited")
      .generate({ messages: [{ role: "user", content: "hi" }] })
      .catch((cause: unknown) => cause)
    expect((limited as Model.Error).reason).toBe("rate_limit")
    expect((limited as Model.Error).retryAfterMs).toBe(2000)
  })

  test("streams text deltas and assembles thinking, tool calls and usage like generate", async () => {
    const deltas: string[] = []
    const response = await model("stream-tools").stream!({ messages: [{ role: "user", content: "go" }] }, (delta) =>
      deltas.push(delta),
    )
    expect(deltas).toEqual(["Let ", "me look."])
    expect(response).toEqual({
      message: {
        role: "assistant",
        content: "Let me look.",
        toolCalls: [{ id: "toolu_1", name: "add", arguments: '{"a":1,"b":2}' }],
        extraContent: {
          thinking: [{ type: "thinking", thinking: "plan", signature: "sig-1", prefix: expect.any(String) }],
        },
      },
      finishReason: "tool_calls",
      usage: { input: 14, output: 3, total: 17, cached: 7, cacheWrite: 2 },
    })
    expect(seen.at(-1)?.body).toMatchObject({ stream: true, max_tokens: 16 })
  })

  test("maps errors from the stream like generate", async () => {
    const error = await model("bad-key").stream!({ messages: [{ role: "user", content: "hi" }] }, () => {}).catch(
      (cause: unknown) => cause,
    )
    expect(error).toBeInstanceOf(Model.Error)
    expect((error as Model.Error).reason).toBe("auth")
  })
})
