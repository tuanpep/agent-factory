import { describe, expect, test } from "bun:test"
import { z } from "zod"

import { Event } from "@xone/contracts/event"
import { Presentation } from "@xone/contracts/presentation"
import { Run } from "@xone/contracts/run"
import { RunTimeline } from "@xone/contracts/run-timeline"

import { Loop } from "../src/loop"
import { AnthropicModel } from "../src/model/anthropic"
import { OpenAIModel } from "../src/model/openai"
import { Permission } from "../src/permission"
import { Tool } from "../src/tool"

const anthropicMessage = (text: string, stopReason: string, tool?: object) => ({
  id: "msg_1",
  type: "message",
  role: "assistant",
  model: "claude",
  content: [{ type: "text", text }, ...(tool ? [tool] : [])],
  stop_reason: stopReason,
  stop_sequence: null,
  usage: { input_tokens: 5, output_tokens: 3 },
})

const openAiCompletion = (finishReason: string) => ({
  id: "x",
  object: "chat.completion",
  created: 0,
  model: "m",
  choices: [{ index: 0, message: { role: "assistant", content: "hi" }, finish_reason: finishReason }],
  usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 },
})

const runInfo = (): Run.Info =>
  Run.Info.parse({
    id: "run_1",
    task: "t",
    agentID: "a",
    agent: "a",
    model: "m",
    parentRunID: null,
    sessionID: null,
    status: "running",
    createdAt: "2026-12-23T00:00:00.000Z",
    finishedAt: null,
    answer: null,
    steps: 0,
    toolCalls: 0,
    toolErrors: 0,
    usage: { input: 0, output: 0, total: 0, cached: 0, cost: 0 },
  })

describe("provider stop reasons", () => {
  test("normalize Anthropic stop_reason to the model port's words", async () => {
    const server = Bun.serve({
      port: 0,
      fetch: async (req) => {
        const body = (await req.json()) as { model: string }
        if (body.model === "tools")
          return Response.json(
            anthropicMessage("Let me look.", "tool_use", {
              type: "tool_use",
              id: "toolu_1",
              name: "add",
              input: {},
            }),
          )
        if (body.model === "long") return Response.json(anthropicMessage("Cut off.", "max_tokens"))
        return Response.json(anthropicMessage("Done.", "end_turn"))
      },
    })
    try {
      const model = (id: string) =>
        AnthropicModel.create({
          apiKey: "k",
          baseURL: `${server.url}v1`,
          model: id,
          maxTokens: 16,
          maxRetries: 0,
        })
      const request = { messages: [{ role: "user" as const, content: "hi" }] }
      expect((await model("chat").generate(request)).finishReason).toBe("stop")
      expect((await model("tools").generate(request)).finishReason).toBe("tool_calls")
      expect((await model("long").generate(request)).finishReason).toBe("length")
    } finally {
      server.stop(true)
    }
  })

  test("normalize OpenAI finish_reason to the model port's words", async () => {
    const server = Bun.serve({
      port: 0,
      fetch: async (req) => {
        const body = (await req.json()) as { model: string }
        return Response.json(openAiCompletion(body.model))
      },
    })
    try {
      const model = (id: string) =>
        OpenAIModel.create({ apiKey: "k", baseURL: `${server.url}v1`, model: id, maxTokens: 16, maxRetries: 0 })
      const request = { messages: [{ role: "user" as const, content: "hi" }] }
      expect((await model("function_call").generate(request)).finishReason).toBe("tool_calls")
      expect((await model("provider_specific").generate(request)).finishReason).toBe("other")
    } finally {
      server.stop(true)
    }
  })

  test("select a Claude visual answer with a normal end_turn stop", async () => {
    const presentation = { format: "openui", library: "test", version: 1, document: "test document" }
    const renderer = Tool.define({
      name: "render",
      description: "Render.",
      input: z.object({}),
      execute: async () => ({ output: "Data", presentation, fallback: "Done." }),
    })
    let calls = 0
    const server = Bun.serve({
      port: 0,
      fetch: async (req) => {
        await req.json()
        calls += 1
        return Response.json(
          calls === 1
            ? anthropicMessage("", "tool_use", { type: "tool_use", id: "toolu_1", name: "render", input: {} })
            : anthropicMessage(Presentation.USE, "end_turn"),
        )
      },
    })
    try {
      const model = AnthropicModel.create({
        apiKey: "k",
        baseURL: `${server.url}v1`,
        model: "claude",
        maxTokens: 16,
        maxRetries: 0,
      })
      const result = await Loop.execute({
        runID: "run_visual",
        agent: "test",
        task: "show",
        tools: Tool.registry([renderer]),
        permission: Permission.create({ ruleset: { "*": "allow" }, timeoutMs: 1000, publish: () => {} }),
        maxSteps: 3,
        model,
        publish: () => {},
      })
      expect(result).toMatchObject({ status: "completed", answer: "Done.", presentation })
    } finally {
      server.stop(true)
    }
  })

  test("put text beside a Claude tool call in the trace, not in the answer", async () => {
    let calls = 0
    const server = Bun.serve({
      port: 0,
      fetch: async (req) => {
        await req.json()
        calls += 1
        return Response.json(
          calls === 1
            ? anthropicMessage("Let me look.", "tool_use", { type: "tool_use", id: "toolu_1", name: "add", input: {} })
            : anthropicMessage("Done.", "end_turn"),
        )
      },
    })
    try {
      const add = Tool.define({
        name: "add",
        description: "Add.",
        input: z.object({}),
        execute: async () => "3",
      })
      const events: Event.Input[] = []
      const model = AnthropicModel.create({
        apiKey: "k",
        baseURL: `${server.url}v1`,
        model: "claude",
        maxTokens: 16,
        maxRetries: 0,
      })
      await Loop.execute({
        runID: "run_trace",
        agent: "test",
        task: "go",
        tools: Tool.registry([add]),
        permission: Permission.create({ ruleset: { "*": "allow" }, timeoutMs: 1000, publish: () => {} }),
        maxSteps: 3,
        model,
        publish: (event) => events.push(event),
      })
      const step = events.find(
        (event): event is Extract<Event.Input, { type: "step.finished" }> =>
          event.type === "step.finished" && event.step === 1,
      )!
      expect(step.finishReason).toBe("tool_calls")
      const info = runInfo()
      const stored = Event.Info.parse({ ...step, runID: info.id, seq: 1, time: info.createdAt })
      const view = RunTimeline.apply(RunTimeline.fromInfo(info), stored)
      expect(view.trace).toContainEqual(
        expect.objectContaining({ kind: "thought", step: 1, text: "Let me look." }),
      )
      expect(view.typing).toBeNull()
    } finally {
      server.stop(true)
    }
  })
})
