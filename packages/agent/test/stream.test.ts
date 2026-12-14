import { afterAll, describe, expect, test } from "bun:test"
import { z } from "zod"

import type { Event } from "@xone/contracts/event"

import { Loop } from "../src/loop"
import { Model } from "../src/model"
import { AnthropicModel } from "../src/model/anthropic"
import { Cassette } from "../src/model/cassette"
import { OpenAIModel } from "../src/model/openai"
import { RetryModel } from "../src/model/retry"
import { ScriptedModel } from "../src/model/scripted"
import { Permission } from "../src/permission"
import { Tool } from "../src/tool"

const encoder = new TextEncoder()
const sse = (events: { event?: string; data: unknown }[]) =>
  new Response(
    new ReadableStream({
      start(controller) {
        for (const item of events) {
          controller.enqueue(
            encoder.encode(
              `${item.event ? `event: ${item.event}\n` : ""}data: ${typeof item.data === "string" ? item.data : JSON.stringify(item.data)}\n\n`,
            ),
          )
        }
        controller.close()
      },
    }),
    { headers: { "content-type": "text/event-stream" } },
  )

const user = (content: string): Model.Message => ({ role: "user", content })

describe("OpenAIModel.stream", () => {
  const chunk = (delta: object, finish: string | null = null, extra: object = {}) => ({
    data: {
      id: "c",
      object: "chat.completion.chunk",
      created: 0,
      model: "m",
      choices: [{ index: 0, delta, finish_reason: finish }],
      ...extra,
    },
  })
  const seen: { body?: Record<string, unknown> } = {}
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      const body = (await req.json()) as { model: string }
      seen.body = body
      if (body.model === "bad-key") return Response.json({ error: { message: "bad key" } }, { status: 401 })
      return sse([
        chunk({ role: "assistant", content: "Let " }),
        chunk({ content: "me look." }),
        chunk({ tool_calls: [{ index: 0, id: "call_1", type: "function", function: { name: "add", arguments: "" } }] }),
        chunk({ tool_calls: [{ index: 0, function: { arguments: '{"a":1,' } }] }),
        chunk({ tool_calls: [{ index: 0, function: { arguments: '"b":2}' } }] }),
        chunk({
          tool_calls: [{ index: 1, id: "call_2", type: "function", function: { name: "sub", arguments: "{}" } }],
        }),
        chunk({}, "tool_calls"),
        {
          data: {
            id: "c",
            object: "chat.completion.chunk",
            created: 0,
            model: "m",
            choices: [],
            usage: { prompt_tokens: 7, completion_tokens: 3, total_tokens: 10 },
          },
        },
        { data: "[DONE]" },
      ])
    },
  })
  afterAll(() => server.stop(true))
  const model = (id: string) =>
    OpenAIModel.create({ apiKey: "k", baseURL: `${server.url}v1`, model: id, maxTokens: 16 })

  test("emits text deltas and assembles tool calls and usage like generate", async () => {
    const deltas: string[] = []
    const response = await model("m").stream!({ messages: [user("go")] }, (delta) => deltas.push(delta))
    expect(deltas).toEqual(["Let ", "me look."])
    expect(response).toEqual({
      message: {
        role: "assistant",
        content: "Let me look.",
        toolCalls: [
          { id: "call_1", name: "add", arguments: '{"a":1,"b":2}' },
          { id: "call_2", name: "sub", arguments: "{}" },
        ],
      },
      finishReason: "tool_calls",
      usage: { input: 7, output: 3, total: 10 },
    })
    expect(seen.body).toMatchObject({ stream: true, stream_options: { include_usage: true } })
  })

  test("maps errors like generate", async () => {
    const error = await model("bad-key").stream!({ messages: [user("go")] }, () => {}).catch((cause: unknown) => cause)
    expect(error).toBeInstanceOf(Model.Error)
    expect((error as Model.Error).reason).toBe("auth")
  })
})

describe("AnthropicModel.stream", () => {
  const seen: { body?: Record<string, unknown> } = {}
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      const body = (await req.json()) as { model: string }
      seen.body = body
      if (body.model === "boom")
        return Response.json({ type: "error", error: { type: "api_error", message: "down" } }, { status: 500 })
      return sse([
        {
          event: "message_start",
          data: {
            type: "message_start",
            message: {
              id: "m",
              type: "message",
              role: "assistant",
              model: body.model,
              content: [],
              stop_reason: null,
              stop_sequence: null,
              usage: { input_tokens: 10, cache_read_input_tokens: 5, cache_creation_input_tokens: 3, output_tokens: 1 },
            },
          },
        },
        {
          event: "content_block_start",
          data: { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
        },
        {
          event: "content_block_delta",
          data: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Let me " } },
        },
        {
          event: "content_block_delta",
          data: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "check." } },
        },
        { event: "content_block_stop", data: { type: "content_block_stop", index: 0 } },
        {
          event: "content_block_start",
          data: {
            type: "content_block_start",
            index: 1,
            content_block: { type: "tool_use", id: "toolu_9", name: "add", input: {} },
          },
        },
        {
          event: "content_block_delta",
          data: { type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: '{"a":1,' } },
        },
        {
          event: "content_block_delta",
          data: { type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: '"b":2}' } },
        },
        { event: "content_block_stop", data: { type: "content_block_stop", index: 1 } },
        {
          event: "message_delta",
          data: {
            type: "message_delta",
            delta: { stop_reason: "tool_use", stop_sequence: null },
            usage: { output_tokens: 4 },
          },
        },
        { event: "message_stop", data: { type: "message_stop" } },
      ])
    },
  })
  afterAll(() => server.stop(true))
  const model = (id: string) =>
    AnthropicModel.create({ apiKey: "k", baseURL: server.url.origin, model: id, maxTokens: 16 })

  test("emits text deltas and assembles tool calls and usage like generate", async () => {
    const deltas: string[] = []
    const response = await model("m").stream!({ messages: [user("go")] }, (delta) => deltas.push(delta))
    expect(deltas).toEqual(["Let me ", "check."])
    expect(response).toEqual({
      message: {
        role: "assistant",
        content: "Let me check.",
        toolCalls: [{ id: "toolu_9", name: "add", arguments: '{"a":1,"b":2}' }],
      },
      finishReason: "tool_use",
      usage: { input: 18, output: 4, total: 22 },
    })
    expect(seen.body).toMatchObject({ stream: true })
  })

  test("maps errors like generate", async () => {
    const error = await model("boom").stream!({ messages: [user("go")] }, () => {}).catch((cause: unknown) => cause)
    expect(error).toBeInstanceOf(Model.Error)
    expect((error as Model.Error).reason).toBe("provider")
    expect((error as Model.Error).status).toBe(500)
  })
})

describe("ScriptedModel.stream", () => {
  test("splits the text into deltas that join back and records the request", async () => {
    const scripted = ScriptedModel.create([{ text: "hello streaming world" }])
    const deltas: string[] = []
    const response = await scripted.model.stream!({ messages: [user("hi")] }, (delta) => deltas.push(delta))
    expect(deltas.length).toBe(3)
    expect(deltas.join("")).toBe("hello streaming world")
    expect(response.message.content).toBe("hello streaming world")
    expect(scripted.requests).toHaveLength(1)
  })
})

describe("RetryModel.stream", () => {
  const options = { attempts: 2, baseMs: 1, maxMs: 1, sleep: async () => {}, random: () => 0.5 }
  const failure = new Model.Error("network", "down")

  test("retries a failure that happened before the first delta", async () => {
    const scripted = ScriptedModel.create([{ error: failure }, { text: "ok then" }])
    const retries: number[] = []
    const deltas: string[] = []
    const response = await RetryModel.wrap(scripted.model, options).stream!(
      { messages: [user("hi")], onRetry: (retry) => retries.push(retry.attempt) },
      (delta) => deltas.push(delta),
    )
    expect(retries).toEqual([1])
    expect(deltas.join("")).toBe("ok then")
    expect(response.message.content).toBe("ok then")
  })

  test("rethrows a failure after a delta, without retrying", async () => {
    const state = { calls: 0 }
    const flaky: Model.Info = {
      id: "flaky",
      generate: async () => {
        throw failure
      },
      async stream(_request, onDelta) {
        state.calls++
        onDelta("partial")
        throw failure
      },
    }
    const retries: number[] = []
    const error = await RetryModel.wrap(flaky, options).stream!(
      { messages: [user("hi")], onRetry: (retry) => retries.push(retry.attempt) },
      () => {},
    ).catch((cause: unknown) => cause)
    expect(error).toBe(failure)
    expect(state.calls).toBe(1)
    expect(retries).toEqual([])
  })
})

describe("Cassette with streaming", () => {
  test("records a streamed call as a normal exchange and replays it through stream and generate", async () => {
    const scripted = ScriptedModel.create([{ text: "recorded answer" }])
    const recorder = Cassette.record(scripted.model)
    const live: string[] = []
    await recorder.model.stream!({ messages: [user("q")] }, (delta) => live.push(delta))
    expect(live.join("")).toBe("recorded answer")
    expect(recorder.data.exchanges).toHaveLength(1)

    const replayed: string[] = []
    const streamed = await Cassette.replay(recorder.data).stream!({ messages: [user("q")] }, (delta) =>
      replayed.push(delta),
    )
    expect(replayed).toEqual(["recorded answer"])
    expect(streamed.message.content).toBe("recorded answer")
    const plain = await Cassette.replay(recorder.data).generate({ messages: [user("q")] })
    expect(plain.message.content).toBe("recorded answer")
  })
})

describe("Loop", () => {
  const add = Tool.define({
    name: "add",
    description: "add",
    parameters: { type: "object", properties: {}, required: [], additionalProperties: false },
    input: z.object({}),
    execute: async () => "3",
  })

  function run(model: Model.Info, extra: Partial<Loop.Options> = {}) {
    const events: Event.Input[] = []
    const ephemeral: Event.EphemeralInput[] = []
    const permission = Permission.create({
      ruleset: { "*": "allow" },
      timeoutMs: 1000,
      publish: (_runID, input) => events.push(input),
    })
    const outcome = Loop.execute({
      runID: "run_1",
      agent: "test",
      task: "the task",
      model,
      tools: Tool.registry([add]),
      permission,
      maxSteps: 10,
      publish: (input) => events.push(input),
      publishEphemeral: (input) => ephemeral.push(input),
      ...extra,
    })
    return { outcome, events, ephemeral }
  }

  test("publishes text deltas and step.finished carries the whole text", async () => {
    const scripted = ScriptedModel.create([
      { text: "first thought", calls: [{ name: "add", arguments: {} }] },
      { text: "all done now" },
    ])
    const result = run(scripted.model)
    const outcome = await result.outcome
    expect(outcome.status).toBe("completed")
    expect(scripted.requests).toHaveLength(2)
    const text = (step: number) =>
      result.ephemeral.flatMap((e) => (e.type === "text.delta" && e.step === step ? [e.delta] : [])).join("")
    expect(text(1)).toBe("first thought")
    expect(text(2)).toBe("all done now")
    const finished = result.events.flatMap((e) => (e.type === "step.finished" ? [e] : []))
    expect(finished.map((e) => e.text)).toEqual(["first thought", "all done now"])
  })

  test("without publishEphemeral the model is called through generate", async () => {
    const scripted = ScriptedModel.create([{ text: "plain" }])
    const outcome = await run(scripted.model, { publishEphemeral: undefined }).outcome
    expect(outcome.answer).toBe("plain")
  })

  test("a retry before the first delta works and a failure after a delta fails the run", async () => {
    const scripted = ScriptedModel.create([{ error: new Model.Error("network", "down") }, { text: "second try" }])
    const retried = run(RetryModel.wrap(scripted.model, { attempts: 2, baseMs: 1, maxMs: 1, sleep: async () => {} }))
    expect((await retried.outcome).answer).toBe("second try")
    expect(retried.events.some((e) => e.type === "model.retried")).toBe(true)

    const state = { calls: 0 }
    const flaky: Model.Info = {
      id: "flaky",
      generate: async () => {
        throw new Model.Error("network", "down")
      },
      async stream(_request, onDelta) {
        state.calls++
        onDelta("part")
        throw new Model.Error("network", "down")
      },
    }
    const failed = run(RetryModel.wrap(flaky, { attempts: 2, baseMs: 1, maxMs: 1, sleep: async () => {} }))
    expect((await failed.outcome).status).toBe("failed")
    expect(state.calls).toBe(1)
    expect(failed.ephemeral).toEqual([{ type: "text.delta", step: 1, delta: "part" }])
  })

  test("history goes between the system prompt and the task, minus its system messages", async () => {
    const scripted = ScriptedModel.create([{ text: "ok" }])
    await run(scripted.model, {
      systemPrompt: "SYS",
      history: [
        { role: "system", content: "old system" },
        { role: "user", content: "earlier question" },
        { role: "assistant", content: "earlier answer" },
      ],
    }).outcome
    expect(scripted.requests[0]?.messages).toEqual([
      { role: "system", content: "SYS" },
      { role: "user", content: "earlier question" },
      { role: "assistant", content: "earlier answer" },
      { role: "user", content: "the task" },
    ])
  })

  test("tool calls left unanswered in the history get a result, so providers accept it", async () => {
    const scripted = ScriptedModel.create([{ text: "ok" }])
    await run(scripted.model, {
      history: [
        { role: "user", content: "earlier question" },
        { role: "assistant", content: null, toolCalls: [{ id: "c1", name: "add", arguments: "{}" }] },
      ],
    }).outcome
    expect(scripted.requests[0]?.messages.slice(1, 4)).toEqual([
      { role: "user", content: "earlier question" },
      { role: "assistant", content: null, toolCalls: [{ id: "c1", name: "add", arguments: "{}" }] },
      { role: "tool", callID: "c1", content: Loop.NOT_RUN },
    ])
  })

  test("checkpoint is called once per step with the counters so far", async () => {
    const scripted = ScriptedModel.create([
      { text: "a", calls: [{ name: "add", arguments: {} }], usage: { input: 1, output: 1, total: 2 } },
      { text: "b", usage: { input: 2, output: 2, total: 4 } },
    ])
    const snapshots: Loop.Checkpoint[] = []
    await run(scripted.model, { checkpoint: (snapshot) => snapshots.push(snapshot) }).outcome
    expect(snapshots.map((s) => [s.steps, s.toolCalls, s.toolErrors, s.usage.total])).toEqual([
      [1, 1, 0, 2],
      [2, 1, 0, 6],
    ])
    // The first snapshot is a copy: later steps did not change it.
    expect(snapshots[0]?.messages.map((m) => m.role)).toEqual(["system", "user", "assistant", "tool"])
    expect(snapshots[1]?.messages.at(-1)).toMatchObject({ role: "assistant", content: "b" })
  })

  test("resume continues from a checkpoint, answers interrupted calls and counts the step budget", async () => {
    const scripted = ScriptedModel.create([{ text: "resumed answer" }])
    const result = run(scripted.model, {
      maxSteps: 3,
      resume: {
        messages: [
          { role: "system", content: "SYS" },
          { role: "user", content: "the task" },
          {
            role: "assistant",
            content: null,
            toolCalls: [
              { id: "c1", name: "add", arguments: "{}" },
              { id: "c2", name: "add", arguments: "{}" },
            ],
          },
          { role: "tool", callID: "c1", content: "3" },
        ],
        steps: 2,
        toolCalls: 4,
        toolErrors: 1,
        usage: { input: 10, output: 5, total: 15 },
      },
    })
    const outcome = await result.outcome
    expect(result.events.some((e) => e.type === "run.started")).toBe(false)
    const sent = scripted.requests[0]?.messages ?? []
    expect(sent.filter((m) => m.role === "user")).toHaveLength(1)
    expect(sent.at(-1)).toEqual({ role: "tool", callID: "c2", content: Loop.INTERRUPTED })
    expect(outcome).toMatchObject({
      status: "completed",
      answer: "resumed answer",
      steps: 3,
      toolCalls: 4,
      toolErrors: 1,
      usage: { input: 20, output: 10, total: 30 },
    })
  })

  test("resume stops at the step limit counting the steps already done", async () => {
    const scripted = ScriptedModel.create([{ text: "never asked" }])
    const outcome = await run(scripted.model, {
      maxSteps: 2,
      resume: {
        messages: [
          { role: "system", content: "SYS" },
          { role: "user", content: "the task" },
        ],
        steps: 2,
        toolCalls: 0,
        toolErrors: 0,
        usage: { input: 0, output: 0, total: 0 },
      },
    }).outcome
    expect(outcome.status).toBe("max_steps")
    expect(scripted.requests).toHaveLength(0)
  })
})
