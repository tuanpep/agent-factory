import { afterAll, beforeEach, describe, expect, test } from "bun:test"
import { z } from "zod"

import { Loop } from "../src/loop"
import { Model } from "../src/model"
import { OpenAIModel } from "../src/model/openai"
import { Permission } from "../src/permission"
import { Prompts } from "../src/prompts"
import { Tool } from "../src/tool"

const user = (content: string): Model.Message => ({ role: "user", content })

const reasoning = { type: "reasoning", id: "rs_1", summary: [], encrypted_content: "sealed-1" }
const call = { type: "function_call", id: "fc_1", call_id: "call_1", name: "add", arguments: '{"a":1,"b":2}' }
const text = (value: string) => ({
  type: "message",
  id: "msg_1",
  role: "assistant",
  status: "completed",
  phase: "final_answer",
  content: [{ type: "output_text", text: value, annotations: [] }],
})
const reply = (output: object[], extra: object = {}) => ({
  id: "resp_1",
  object: "response",
  status: "completed",
  output,
  usage: {
    input_tokens: 9,
    output_tokens: 4,
    total_tokens: 13,
    input_tokens_details: { cached_tokens: 2 },
    output_tokens_details: { reasoning_tokens: 1 },
  },
  ...extra,
})

const sse = (events: { type: string }[]) =>
  new Response(events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""), {
    headers: { "content-type": "text/event-stream" },
  })

/** The same reply as a stream: each item added and done, text deltas between, then the terminal event. */
const streamed = (body: ReturnType<typeof reply> & { status: string }) =>
  sse([
    ...body.output.flatMap((item: any, output_index) => [
      { type: "response.output_item.added", output_index, item },
      ...(item.type === "message"
        ? item.content.flatMap((part: any) =>
            part.type === "output_text" ? [{ type: "response.output_text.delta", output_index, delta: part.text }] : [],
          )
        : []),
      { type: "response.output_item.done", output_index, item },
    ]),
    { type: `response.${body.status}`, response: body } as { type: string },
  ])

const seen: { path: string; body: Record<string, any> }[] = []
const script: Record<string, () => object> = {}

const server = Bun.serve({
  port: 0,
  async fetch(req) {
    const body = (await req.json()) as Record<string, any>
    seen.push({ path: new URL(req.url).pathname, body })
    if (body.model === "cut") return sse([{ type: "response.created" }])
    if (body.model === "stream-error")
      return sse([{ type: "error", code: "rate_limit_exceeded", message: "slow down", param: null } as any])
    const next = script[body.model]!() as ReturnType<typeof reply> & { status: string }
    return body.stream ? streamed(next) : Response.json(next)
  },
})
afterAll(() => server.stop(true))
beforeEach(() => void (seen.length = 0))

const model = (id: string, extra: Partial<OpenAIModel.Options> = {}) =>
  OpenAIModel.create({
    apiKey: "k",
    baseURL: `${server.url}v1`,
    model: id,
    maxTokens: 64,
    api: "responses",
    ...extra,
  })

describe("OpenAIModel on the Responses API", () => {
  test("sends a task list as a user turn in its place", async () => {
    script.listed = () => reply([text("ok")])
    const taskList = { revision: 1, objective: "add up", items: [{ text: "receipts", status: "open" as const }] }
    await model("listed").generate({
      messages: [{ role: "system", content: "Be brief." }, user("go"), { role: "system", content: "", taskList }],
    })
    expect(seen[0]?.body.input).toEqual([
      { role: "system", content: "Be brief." },
      { role: "user", content: "go" },
      { role: "user", content: Prompts.taskList(taskList) },
    ])
  })

  test("sends a stateless request and returns neutral calls, usage and replayable reasoning", async () => {
    script.tools = () => reply([reasoning, call])
    const response = await model("tools", {
      effort: "high",
      capabilities: { thinking: "none", efforts: ["high"], vision: false, structuredOutput: false },
    }).generate({
      messages: [{ role: "system", content: "Be brief." }, user("go")],
      tools: [{ name: "add", description: "d", parameters: { type: "object" } }],
    })
    expect(seen[0]?.path).toBe("/v1/responses")
    expect(seen[0]?.body).toEqual({
      model: "tools",
      input: [
        { role: "system", content: "Be brief." },
        { role: "user", content: "go" },
      ],
      store: false,
      include: ["reasoning.encrypted_content"],
      max_output_tokens: 64,
      reasoning: { effort: "high" },
      tools: [{ type: "function", name: "add", description: "d", parameters: { type: "object" }, strict: false }],
    })
    expect(response).toMatchObject({
      message: { content: null, toolCalls: [{ id: "call_1", name: "add", arguments: '{"a":1,"b":2}' }] },
      finishReason: "tool_calls",
      usage: { input: 9, output: 4, total: 13, cached: 2 },
    })

    script.tools = () => reply([text("3")])
    const answer = await model("tools").generate({
      messages: [user("go"), response.message, { role: "tool", callID: "call_1", content: "3" }],
    })
    expect(seen[1]?.body.input).toEqual([
      { role: "user", content: "go" },
      reasoning,
      { type: "function_call", call_id: "call_1", name: "add", arguments: '{"a":1,"b":2}' },
      { type: "function_call_output", call_id: "call_1", output: "3" },
    ])
    expect(answer).toMatchObject({ message: { content: "3" }, finishReason: "stop" })

    await model("tools").generate({ messages: [answer.message] })
    expect(seen[2]?.body.input).toEqual([{ role: "assistant", content: "3", phase: "final_answer" }])
  })

  test("leaves out reasoning another model wrote, and keeps it off Chat Completions", async () => {
    script.tools = () => reply([reasoning, call])
    const { message } = await model("tools").generate({ messages: [user("go")] })
    script.other = () => reply([text("ok")])
    await model("other").generate({ messages: [message] })
    expect(seen[1]?.body.input).toEqual([
      { type: "function_call", call_id: "call_1", name: "add", arguments: '{"a":1,"b":2}' },
    ])
    script.chat = () => ({ choices: [{ index: 0, message: { role: "assistant", content: "ok" } }] })
    await model("chat", { api: undefined }).generate({ messages: [message] })
    expect(seen[2]?.path).toBe("/v1/chat/completions")
    expect(Object.keys(seen[2]?.body.messages[0])).toEqual(["role", "content", "tool_calls"])
  })

  test("streams the reply generate returns", async () => {
    script.tools = () => reply([reasoning, text("Let me look."), call])
    const deltas: string[] = []
    const output: boolean[] = []
    const got = await model("tools").stream!({ messages: [user("go")], onOutput: () => output.push(true) }, (delta) =>
      deltas.push(delta),
    )
    expect(deltas).toEqual(["Let me look."])
    expect(output.length).toBeGreaterThan(0)
    expect(got).toEqual(await model("tools").generate({ messages: [user("go")] }))
  })

  test("reports an output limit, a content filter and a refusal", async () => {
    const ask = (name: string) => model(name).stream!({ messages: [user("go")] }, () => {})
    script.long = () =>
      reply([text("Cut")], { status: "incomplete", incomplete_details: { reason: "max_output_tokens" } })
    script.filtered = () => reply([], { status: "incomplete", incomplete_details: { reason: "content_filter" } })
    script.refused = () => reply([{ ...text(""), content: [{ type: "refusal", refusal: "No." }] }])
    expect(await ask("long")).toMatchObject({ message: { content: "Cut" }, finishReason: "length" })
    expect(await ask("filtered")).toMatchObject({ finishReason: "content_filter", refusal: "" })
    expect(await ask("refused")).toMatchObject({ refusal: "No." })
  })

  test("maps failures inside a reply or a stream", async () => {
    script.failed = () => reply([], { status: "failed", error: { code: "server_error", message: "boom" } })
    await expect(model("failed").generate({ messages: [user("go")] })).rejects.toMatchObject({ reason: "provider" })
    await expect(model("failed").stream!({ messages: [user("go")] }, () => {})).rejects.toMatchObject({
      reason: "provider",
      message: "boom",
    })
    await expect(model("stream-error").stream!({ messages: [user("go")] }, () => {})).rejects.toMatchObject({
      name: "ModelError",
    })
    await expect(model("cut").stream!({ messages: [user("go")] }, () => {})).rejects.toMatchObject({
      reason: "network",
    })
  })

  test("runs the loop, replaying reasoning after a tool call", async () => {
    const replies = [reply([reasoning, call]), reply([text("The sum is 3.")])]
    script.loop = () => replies.shift()!
    const add = Tool.define({
      name: "add",
      description: "Adds two numbers.",
      input: z.object({ a: z.number(), b: z.number() }),
      execute: async ({ a, b }) => String(a + b),
    })
    const result = await Loop.execute({
      runID: "run_1",
      agent: "test",
      task: "Add 1 and 2",
      model: model("loop"),
      tools: Tool.registry([add]),
      maxSteps: 5,
      permission: Permission.create({ ruleset: { "*": "allow" }, timeoutMs: 1000, publish: () => {} }),
      publish: () => {},
    })
    expect(result.answer).toBe("The sum is 3.")
    expect(seen[1]?.body.input.map((item: any) => item.type ?? item.role)).toEqual([
      "system",
      "user",
      "reasoning",
      "function_call",
      "function_call_output",
    ])
  })
})
