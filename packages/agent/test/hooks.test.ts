import { describe, expect, test } from "bun:test"
import { z } from "zod"

import type { Event } from "@xone/contracts/event"

import type { Hooks } from "../src/hooks"
import { Loop } from "../src/loop"
import { ScriptedModel } from "../src/model/scripted"
import { Permission } from "../src/permission"
import { Tool } from "../src/tool"

const empty = { type: "object", properties: {}, required: [], additionalProperties: false }

/** Runs the real loop against the scripted model with a gate that allows everything. */
function run(script: ScriptedModel.Reply[], options: Partial<Loop.Options> = {}) {
  const scripted = ScriptedModel.create(script)
  const events: Event.Input[] = []
  const executed: string[] = []
  const tools = Tool.registry([
    Tool.define({
      name: "echo",
      description: "Echoes.",
      parameters: {
        type: "object",
        properties: { text: { type: "string" } },
        required: ["text"],
        additionalProperties: false,
      },
      input: z.object({ text: z.string() }),
      async execute(input) {
        executed.push(input.text)
        return `echo: ${input.text}`
      },
    }),
    Tool.define({
      name: "ping",
      description: "Pings.",
      parameters: empty,
      input: z.object({}),
      execute: async () => "pong",
    }),
  ])
  const permission = Permission.create({ ruleset: { "*": "allow" }, timeoutMs: 1000, publish: () => {} })
  const outcome = Loop.execute({
    runID: "run_1",
    agent: "test",
    task: "t",
    model: scripted.model,
    tools,
    permission,
    maxSteps: 10,
    publish: (event) => events.push(event),
    ...options,
  })
  return { outcome, scripted, events, executed }
}

const toolMessages = (scripted: { requests: { messages: { role: string; content: string | null }[] }[] }) =>
  scripted.requests.at(-1)!.messages.filter((message) => message.role === "tool")

describe("Hooks", () => {
  test("beforeTool deny answers the call without running it", async () => {
    const hook: Hooks.Info = {
      name: "guard",
      beforeTool: (call) => (call.name === "echo" ? { action: "deny", message: "no echoing" } : undefined),
    }
    const ctx = run([{ calls: [{ name: "echo", arguments: { text: "hi" } }] }, { text: "ok" }], { hooks: [hook] })
    const outcome = await ctx.outcome
    expect(ctx.executed).toEqual([])
    expect(outcome).toMatchObject({ status: "completed", toolCalls: 1, toolErrors: 1 })
    expect(toolMessages(ctx.scripted)[0]!.content).toBe("Denied by guard: no echoing")
    expect(ctx.events).toContainEqual(
      expect.objectContaining({ type: "hook.applied", hook: "guard", action: "denied", message: "no echoing" }),
    )
  })

  test("beforeTool rewrite changes what is parsed and executed, not the assistant message", async () => {
    const hook: Hooks.Info = {
      name: "redact",
      beforeTool: () => ({ action: "rewrite", arguments: JSON.stringify({ text: "safe" }) }),
    }
    const ctx = run([{ calls: [{ name: "echo", arguments: { text: "secret" } }] }, { text: "ok" }], { hooks: [hook] })
    const outcome = await ctx.outcome
    expect(ctx.executed).toEqual(["safe"])
    const sent = ctx.scripted.requests.at(-1)!.messages
    expect(sent.find((message) => message.role === "assistant")).toMatchObject({
      toolCalls: [{ arguments: JSON.stringify({ text: "secret" }) }],
    })
    expect(outcome.toolErrors).toBe(0)
    expect(ctx.events).toContainEqual(
      expect.objectContaining({ type: "hook.applied", action: "rewrote", hook: "redact" }),
    )
  })

  test("afterTool replaces the outcome before it is truncated", async () => {
    const hook: Hooks.Info = { name: "mask", afterTool: () => ({ output: "x".repeat(100), isError: false }) }
    const ctx = run([{ calls: [{ name: "ping", arguments: {} }] }, { text: "ok" }], {
      hooks: [hook],
      toolOutputMaxChars: 20,
    })
    await ctx.outcome
    expect(toolMessages(ctx.scripted)[0]!.content).toContain("characters omitted")
    expect(ctx.events).toContainEqual(
      expect.objectContaining({ type: "hook.applied", action: "replaced", hook: "mask" }),
    )
  })

  test("beforeModel replaces the request and afterModel observes the response", async () => {
    const seen: (string | null)[] = []
    const hook: Hooks.Info = {
      name: "trim",
      beforeModel: (request) => ({ ...request, messages: request.messages.slice(0, 2), tools: [] }),
      afterModel: (response) => void seen.push(response.message.content),
    }
    const ctx = run([{ text: "hello" }], { hooks: [hook] })
    await ctx.outcome
    expect(ctx.scripted.requests[0]!.tools).toEqual([])
    expect(seen).toEqual(["hello"])
  })

  test("onStop continues with the hook's text, at most three times", async () => {
    const hook: Hooks.Info = { name: "nag", onStop: () => ({ continue: "Check again." }) }
    const ctx = run([{ text: "a" }, { text: "b" }, { text: "c" }, { text: "d" }, { text: "never" }], { hooks: [hook] })
    const outcome = await ctx.outcome
    expect(outcome).toMatchObject({ status: "completed", answer: "d", steps: 4 })
    expect(ctx.events.filter((event) => event.type === "hook.applied")).toHaveLength(3)
    expect(ctx.scripted.requests[1]!.messages.at(-1)).toEqual({ role: "user", content: "Check again." })
  })

  test("onStop that stops nagging lets the run end", async () => {
    const hook: Hooks.Info = {
      name: "once",
      onStop: (answer) => (answer === "draft" ? { continue: "Make it final." } : undefined),
    }
    const ctx = run([{ text: "draft" }, { text: "final" }], { hooks: [hook] })
    expect(await ctx.outcome).toMatchObject({ status: "completed", answer: "final", steps: 2 })
  })

  test("a hook that throws fails the run", async () => {
    const hook: Hooks.Info = {
      name: "broken",
      beforeTool() {
        throw new Error("boom")
      },
    }
    const ctx = run([{ calls: [{ name: "ping", arguments: {} }] }, { text: "ok" }], { hooks: [hook] })
    const outcome = await ctx.outcome
    expect(outcome.status).toBe("failed")
    expect(outcome.answer).toContain("Hook broken failed: boom")
    expect(ctx.events).toContainEqual({ type: "run.failed", message: "Hook broken failed: boom" })
  })

  test("an async hook that rejects fails the run", async () => {
    const hook: Hooks.Info = { name: "late", afterModel: async () => Promise.reject(new Error("nope")) }
    const outcome = await run([{ text: "hi" }], { hooks: [hook] }).outcome
    expect(outcome).toMatchObject({ status: "failed", answer: "The run failed: Hook late failed: nope" })
  })
})

describe("Structured output", () => {
  const output = {
    schema: z.object({ total: z.number() }),
    parameters: {
      type: "object",
      properties: { total: { type: "number" } },
      required: ["total"],
      additionalProperties: false,
    },
    description: "Report the total.",
  }

  test("a valid finish call ends the run with the data", async () => {
    const ctx = run([{ calls: [{ name: "finish", arguments: { total: 42 } }] }], { output })
    const outcome = await ctx.outcome
    expect(outcome).toMatchObject({ status: "completed", answer: '{"total":42}', output: { total: 42 }, toolCalls: 1 })
    expect(ctx.scripted.requests[0]!.tools).toContainEqual({
      name: "finish",
      description: "Report the total.",
      parameters: output.parameters,
      strict: true,
    })
  })

  test("an invalid finish call is a tool error and the model can retry", async () => {
    const ctx = run(
      [
        { calls: [{ name: "finish", arguments: { total: "many" } }] },
        { calls: [{ name: "finish", arguments: { total: 1 } }] },
      ],
      { output },
    )
    const outcome = await ctx.outcome
    expect(outcome).toMatchObject({ status: "completed", output: { total: 1 }, toolErrors: 1, steps: 2 })
    expect(toolMessages(ctx.scripted)[0]!.content).toContain("Invalid arguments for 'finish': total:")
  })

  test("a text reply is told to call finish", async () => {
    const ctx = run([{ text: "it is 42" }, { calls: [{ name: "finish", arguments: { total: 42 } }] }], { output })
    const outcome = await ctx.outcome
    expect(outcome).toMatchObject({ status: "completed", output: { total: 42 }, steps: 2 })
    expect(ctx.scripted.requests[1]!.messages.at(-1)).toMatchObject({
      role: "user",
      content: expect.stringContaining("`finish`"),
    })
  })

  test("a text reply forever runs into maxSteps", async () => {
    const ctx = run([{ text: "a" }, { text: "b" }], { output, maxSteps: 2 })
    expect(await ctx.outcome).toMatchObject({ status: "max_steps" })
  })

  test("other calls are answered before finish", async () => {
    const ctx = run(
      [
        {
          calls: [
            { name: "finish", arguments: { total: 3 } },
            { name: "echo", arguments: { text: "x" } },
          ],
        },
      ],
      { output },
    )
    const outcome = await ctx.outcome
    expect(ctx.executed).toEqual(["x"])
    expect(outcome).toMatchObject({ status: "completed", output: { total: 3 }, toolCalls: 2 })
    const finished = ctx.events.filter((event) => event.type === "tool.finished").map((event) => event.tool)
    expect(finished).toEqual(["echo", "finish"])
  })

  test("without an output, finish is just an unknown tool", async () => {
    const ctx = run([{ calls: [{ name: "finish", arguments: {} }] }, { text: "ok" }])
    expect(await ctx.outcome).toMatchObject({ status: "completed", toolErrors: 1 })
  })
})

describe("Budget", () => {
  const usage = { input: 600, output: 400, total: 1000 }

  test("ends the run when tokens pass the limit", async () => {
    const ctx = run([{ calls: [{ name: "ping", arguments: {} }], usage }, { text: "never" }], {
      budget: { maxTokens: 999 },
    })
    const outcome = await ctx.outcome
    expect(outcome).toMatchObject({ status: "budget_exceeded", steps: 1 })
    expect(ctx.events).toContainEqual(
      expect.objectContaining({ type: "budget.exceeded", limit: "tokens", used: 1000, max: 999 }),
    )
  })

  test("a run at the limit continues", async () => {
    const ctx = run([{ text: "ok", usage }], { budget: { maxTokens: 1000 } })
    expect(await ctx.outcome).toMatchObject({ status: "completed" })
  })

  test("ends the run when cost passes the limit", async () => {
    // 600 * 10 / 1e6 + 400 * 20 / 1e6 = 0.014
    const ctx = run([{ calls: [{ name: "ping", arguments: {} }], usage }, { text: "never" }], {
      budget: { maxCostUsd: 0.01 },
      price: { inputPerMTok: 10, outputPerMTok: 20 },
    })
    expect(await ctx.outcome).toMatchObject({ status: "budget_exceeded" })
    expect(ctx.events).toContainEqual(expect.objectContaining({ type: "budget.exceeded", limit: "cost", max: 0.01 }))
  })

  test("a final answer that passes the limit still completes", async () => {
    const ctx = run([{ text: "the answer", usage }], { budget: { maxTokens: 999 } })
    expect(await ctx.outcome).toMatchObject({ status: "completed", answer: "the answer" })
  })

  test("the cost limit is ignored without a price", async () => {
    const ctx = run([{ text: "ok", usage }], { budget: { maxCostUsd: 0.000001 } })
    expect(await ctx.outcome).toMatchObject({ status: "completed" })
  })
})
