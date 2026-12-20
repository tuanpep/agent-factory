import { afterAll, describe, expect, test } from "bun:test"
import { z } from "zod"

import type { Event } from "@xone/contracts/event"

import { Loop } from "../src/loop"
import { Model } from "../src/model"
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
      if (body.model === "no-index")
        return sse([
          chunk({
            role: "assistant",
            tool_calls: [
              {
                id: "call_1",
                type: "function",
                extra_content: { google: { thought_signature: "sig-1" } },
                function: { name: "add", arguments: '{"a":1,' },
              },
            ],
          }),
          chunk({ tool_calls: [{ id: "call_1", function: { arguments: '"b":2}' } }] }),
          chunk({
            tool_calls: [{ id: "call_2", type: "function", function: { name: "sub", arguments: "{}" } }],
          }),
          chunk({}, "tool_calls"),
          { data: "[DONE]" },
        ])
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
      usage: { input: 7, output: 3, total: 10, cached: 0 },
    })
    expect(seen.body).toMatchObject({ stream: true, stream_options: { include_usage: true } })
  })

  test("assembles tool-call chunks without an index and echoes extra_content", async () => {
    const response = await model("no-index").stream!({ messages: [user("go")] }, () => {})
    expect(response.message.toolCalls).toEqual([
      {
        id: "call_1",
        name: "add",
        arguments: '{"a":1,"b":2}',
        extraContent: { google: { thought_signature: "sig-1" } },
      },
      { id: "call_2", name: "sub", arguments: "{}" },
    ])
    await model("m").stream!(
      {
        messages: [user("go"), response.message, { role: "tool", callID: "call_1", content: "2" }],
      },
      () => {},
    )
    const messages = seen.body?.messages as Record<string, any>[]
    expect(messages[1]?.tool_calls[0]).toMatchObject({
      id: "call_1",
      extra_content: { google: { thought_signature: "sig-1" } },
    })
    expect(messages[2]).toEqual({ role: "tool", tool_call_id: "call_1", content: "2" })
  })

  test("maps errors like generate", async () => {
    const error = await model("bad-key").stream!({ messages: [user("go")] }, () => {}).catch((cause: unknown) => cause)
    expect(error).toBeInstanceOf(Model.Error)
    expect((error as Model.Error).reason).toBe("auth")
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

describe("Loop", () => {
  const add = Tool.define({
    name: "add",
    description: "add",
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
      { role: "system", content: expect.stringContaining("SYS") },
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

  test("checkpoint is called after the reply, before an unsafe call, after each result and after each step", async () => {
    const scripted = ScriptedModel.create([
      {
        text: "a",
        calls: [{ name: "add", arguments: {} }],
        usage: { input: 1, output: 1, total: 2, cached: 0, cost: 0 },
      },
      { text: "b", usage: { input: 2, output: 2, total: 4, cached: 0, cost: 0 } },
    ])
    const snapshots: Loop.Checkpoint[] = []
    await run(scripted.model, { checkpoint: (snapshot) => snapshots.push(snapshot) }).outcome
    expect(snapshots.map((s) => [s.steps, s.toolCalls, s.toolErrors, s.usage.total])).toEqual([
      [1, 0, 0, 2],
      [1, 0, 0, 2],
      [1, 1, 0, 2],
      [1, 1, 0, 2],
      [2, 1, 0, 6],
    ])
    // Each snapshot is a copy: later steps did not change it.
    expect(snapshots[0]?.messages.map((m) => m.role)).toEqual(["system", "user", "assistant"])
    expect(snapshots[1]?.messages.map((m) => m.role)).toEqual(["system", "user", "assistant"])
    expect(snapshots[1]?.started).toEqual([{ step: 1, callID: "call_1_0" }])
    expect(snapshots[2]?.messages.map((m) => m.role)).toEqual(["system", "user", "assistant", "tool"])
    expect(snapshots[4]?.messages.at(-1)).toMatchObject({ role: "assistant", content: "b" })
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
        usage: { input: 10, output: 5, total: 15, cached: 0, cost: 0 },
      },
    })
    const outcome = await result.outcome
    expect(result.events.some((e) => e.type === "run.started")).toBe(false)
    const sent = scripted.requests[0]?.messages ?? []
    expect(sent.filter((m) => m.role === "user")).toHaveLength(1)
    expect(sent.at(-1)).toEqual({ role: "tool", callID: "c2", content: Loop.INTERRUPTED })
    // The resume and the interrupted call are recorded, so the trace does not show c2 running forever.
    expect(result.events.slice(0, 2)).toMatchObject([
      { type: "run.resumed", fromStep: 2, interruptedCalls: ["c2"] },
      { type: "tool.finished", step: 2, callID: "c2", tool: "add", output: Loop.INTERRUPTED, isError: true },
    ])
    expect(outcome).toMatchObject({
      status: "completed",
      answer: "resumed answer",
      steps: 3,
      toolCalls: 5,
      toolErrors: 2,
      usage: { input: 20, output: 10, total: 30, cached: 0, cost: 0 },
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
        usage: { input: 0, output: 0, total: 0, cached: 0, cost: 0 },
      },
    }).outcome
    expect(outcome.status).toBe("max_steps")
    expect(scripted.requests).toHaveLength(0)
  })
})
