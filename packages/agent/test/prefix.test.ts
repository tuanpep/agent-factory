import { describe, expect, test } from "bun:test"
import { z } from "zod"

import { Agent } from "../src/agent"
import { Compaction } from "../src/compaction"
import { ContextSelect } from "../src/context-select"
import { Engine } from "../src/engine"
import type { Model } from "../src/model"
import { AnthropicModel } from "../src/model/anthropic"
import { OpenAIModel } from "../src/model/openai"
import { ScriptedModel } from "../src/model/scripted"
import { Prompts } from "../src/prompts"
import { Store } from "../src/store"
import { Tool } from "../src/tool"

const GOOD =
  "## Goal\n- add up\n## Decisions\n- none\n## Open work\n- none\n## Identifiers\n- total 42.50 EUR on 2026-01-02"
const big = "x".repeat(400)
const thinking = (signature: string) => ({
  thinking: [{ type: "thinking", thinking: "plan", signature }],
})

describe("preserved thinking prefix checks", () => {
  test("compaction drops thinking blocks whose history prefix it rewrites", async () => {
    const messages: Model.Message[] = [
      { role: "system", content: "system" },
      { role: "user", content: "task" },
      { role: "assistant", content: big, extraContent: thinking("sig-old") },
      { role: "user", content: big },
      { role: "assistant", content: "recent 2", extraContent: thinking("sig-kept") },
      { role: "user", content: "recent 3" },
    ]
    const { model } = ScriptedModel.create([{ text: GOOD }])
    const result = await Compaction.compact(messages, model, { triggerTokens: 100, keepRecent: 2 })
    const kept = result?.messages.find((message) => message.role === "assistant")
    expect(kept).toMatchObject({ role: "assistant", content: "recent 2" })
    expect(kept?.extraContent).toBeUndefined()
  })

  test("context selection drops thinking blocks from kept turns after leaving an earlier one out", () => {
    const filler = (name: string, count: number) => `${name} `.repeat(count)
    const messages: Model.Message[] = [
      { role: "system", content: "system" },
      { role: "user", content: filler("first-question", 100) },
      {
        role: "assistant",
        content: filler("first-answer", 100),
        extraContent: thinking("sig-1"),
      },
      { role: "user", content: filler("second-question", 20) },
      {
        role: "assistant",
        content: filler("second-answer", 20),
        extraContent: thinking("sig-2"),
      },
      { role: "user", content: "task" },
    ]
    const output = ContextSelect.select({
      window: { windowTokens: 380, responseTokens: 100 },
      messages,
      task: 5,
      tools: [],
    })
    expect(output.overflow).toBe(false)
    const turns = output.entries.filter((entry) => entry.source.startsWith("turn:"))
    expect(turns.find((entry) => entry.source === "turn:1")?.included).toBe(false)
    expect(turns.find((entry) => entry.source === "turn:2")?.included).toBe(true)
    const kept = output.messages.filter((message) => message.role === "assistant")
    expect(kept).toHaveLength(1)
    expect(kept[0]?.extraContent).toBeUndefined()
  })

  test("thinking is sent back only while system, tools and every earlier message are as they were", async () => {
    const sent: Record<string, any>[] = []
    const server = Bun.serve({
      port: 0,
      async fetch(req) {
        sent.push((await req.json()) as Record<string, any>)
        return Response.json({
          id: "msg_prefix",
          type: "message",
          role: "assistant",
          model: "claude-opus-5-6",
          content: [
            { type: "thinking", thinking: "plan", signature: `sig-${sent.length}` },
            { type: "tool_use", id: `toolu_${sent.length}`, name: "look", input: {} },
          ],
          stop_reason: "tool_use",
          stop_sequence: null,
          usage: { input_tokens: 5, output_tokens: 3 },
        })
      },
    })
    try {
      const model = AnthropicModel.create({ apiKey: "k", baseURL: `${server.url}v1`, model: "m", maxTokens: 64 })
      const tools: Model.ToolDefinition[] = [{ name: "look", description: "d", parameters: { type: "object" } }]
      const start: Model.Message[] = [
        { role: "system", content: "system" },
        { role: "user", content: "task" },
      ]
      const first = await model.generate({ messages: start, tools })
      const second: Model.Message[] = [...start, first.message, { role: "tool", callID: "toolu_1", content: "one" }]
      const reply = await model.generate({ messages: second, tools })
      const third: Model.Message[] = [...second, reply.message, { role: "tool", callID: "toolu_2", content: "two" }]
      const signatures = async (messages: Model.Message[], definitions = tools) => {
        await model.generate({ messages, tools: definitions })
        return sent
          .at(-1)!
          .messages.flatMap((message: { content: { type: string; signature?: string }[] }) =>
            message.content.flatMap((block) => (block.type === "thinking" ? [block.signature] : [])),
          )
      }

      expect(await signatures(third)).toEqual(["sig-1", "sig-2"])
      // A cleared or omitted result spares the thinking before it.
      const cleared = third.map((message) =>
        message.role === "tool" && message.content === "one"
          ? { ...message, content: Prompts.CLEARED_TOOL_RESULT }
          : message,
      )
      expect(await signatures(cleared)).toEqual(["sig-1"])
      expect(await signatures([{ role: "system", content: "notice" }, ...third])).toEqual([])
      expect(await signatures(third, [{ ...tools[0]!, description: "changed" }])).toEqual([])
      // Nothing says what an unmarked block was produced after.
      const unmarked = third.map((message) =>
        message.role === "assistant"
          ? { ...message, extraContent: { thinking: [{ type: "thinking", thinking: "plan", signature: "old" }] } }
          : message,
      )
      expect(await signatures(unmarked)).toEqual([])
    } finally {
      server.stop(true)
    }
  })

  test("compaction keeps reasoning fields that are not bound to the prefix", async () => {
    const google = { google: { thought_signature: "gemini" } }
    const messages: Model.Message[] = [
      { role: "system", content: "system" },
      { role: "user", content: "task" },
      { role: "assistant", content: big },
      { role: "user", content: big },
      {
        role: "assistant",
        content: null,
        toolCalls: [{ id: "c1", name: "look", arguments: "{}", extraContent: google }],
      },
      { role: "tool", callID: "c1", content: "ok" },
    ]
    const { model } = ScriptedModel.create([{ text: GOOD }])
    const result = await Compaction.compact(messages, model, { triggerTokens: 100, keepRecent: 2 })
    expect(result?.removed).toBeGreaterThan(0)
    expect(result?.messages.at(-2)).toEqual(messages.at(-2))
  })

  test("the Anthropic adapter's local prefix check sees no mismatches with or without compaction", async () => {
    const drive = async (withCompaction: boolean) => {
      const mismatches: unknown[] = []
      let checked = 0
      let runRequests = 0
      const summary = "## Goal\n- look things up\n## Facts found\n- earlier lookups finished"
      const reply = (content: unknown[], stopReason: string, model: string) => ({
        id: "msg_prefix",
        type: "message",
        role: "assistant",
        model,
        content,
        stop_reason: stopReason,
        stop_sequence: null,
        usage: { input_tokens: 5, output_tokens: 3 },
      })
      const withoutCache = (value: unknown): unknown => {
        if (Array.isArray(value)) return value.map(withoutCache)
        if (value && typeof value === "object")
          return Object.fromEntries(
            Object.entries(value)
              .filter(([key]) => key !== "cache_control")
              .map(([key, item]) => [key, withoutCache(item)]),
          )
        return value
      }
      const digest = (body: Record<string, any>, messages: readonly unknown[]) =>
        new Bun.CryptoHasher("sha256")
          .update(
            JSON.stringify(
              withoutCache({
                system: body.system,
                tools: body.tools,
                messages,
              }),
            ),
          )
          .digest("hex")
      const server = Bun.serve({
        port: 0,
        async fetch(req) {
          const body = (await req.json()) as Record<string, any>
          const system = (body.system ?? []).map((part: { text?: string }) => part.text ?? "").join("\n\n")
          if (system === Prompts.COMPACTION)
            return Response.json(reply([{ type: "text", text: summary }], "end_turn", body.model))
          const prefix: unknown[] = []
          const found: unknown[] = []
          for (const message of body.messages ?? []) {
            if (message.role === "assistant" && Array.isArray(message.content))
              for (const block of message.content)
                if (block?.type === "thinking" && ++checked && block.signature !== digest(body, prefix))
                  found.push({
                    at: prefix.length,
                    expected: digest(body, prefix),
                    signature: block.signature,
                  })
            prefix.push(message)
          }
          if (found.length) {
            mismatches.push(...found)
            return Response.json(
              {
                type: "error",
                error: { type: "invalid_request_error", message: "thinking block prefix mismatch" },
              },
              { status: 400 },
            )
          }
          const signature = digest(body, body.messages ?? [])
          const plan = { type: "thinking", thinking: "plan", signature }
          const index = runRequests
          runRequests += 1
          if (index >= 2) return Response.json(reply([plan, { type: "text", text: "Done." }], "end_turn", body.model))
          return Response.json(
            reply(
              [plan, { type: "tool_use", id: `toolu_${index + 1}`, name: "look", input: {} }],
              "tool_use",
              body.model,
            ),
          )
        },
      })
      const look = Tool.define({
        name: "look",
        description: "Look something up.",
        input: z.object({}),
        effect: "read",
        execute: async () => "ok",
      })
      const model = AnthropicModel.create({
        apiKey: "k",
        baseURL: `${server.url}v1`,
        model: "claude-opus-5-6",
        maxTokens: 64,
        maxRetries: 0,
        thinking: 1024,
      })
      try {
        const engine = Engine.create({
          model: { id: model.id, generate: (request) => model.generate(request) },
          ...(withCompaction ? { compaction: { triggerTokens: 1, keepRecent: 2 } } : {}),
          agents: Agent.registry([
            Agent.define({
              name: "test",
              description: "test",
              prompt: "test",
              tools: [look],
              maxSteps: 8,
            }),
          ]),
          store: Store.memory(),
          ruleset: { "*": "allow" },
          permissionTimeoutMs: 60_000,
        })
        const run = await engine.run({ task: "go" })
        return { mismatches, checked, status: run.status }
      } finally {
        server.stop(true)
      }
    }

    const baseline = await drive(false)
    expect(baseline.mismatches).toEqual([])
    expect(baseline.status).toBe("completed")
    // Both earlier replies are sent back on the last request, the first of them twice: the test is not vacuous.
    expect(baseline.checked).toBe(3)
    const compacted = await drive(true)
    expect(compacted.mismatches).toEqual([])
    expect(compacted.status).toBe("completed")
  })
})

describe("append-only requests within a run", () => {
  const presentation = { format: "openui", library: "test", version: 1, document: "d" }
  const define = (name: string, execute: () => Promise<Tool.Result>) =>
    Tool.define({ name, description: `${name} things.`, input: z.object({}), effect: "read", execute })
  const render = define("render", async () => ({ output: "rendered", presentation, fallback: "Shown." }))
  const orders = define("orders_list", async () => "none")

  const withoutCache = (value: unknown): any =>
    JSON.parse(JSON.stringify(value, (key, item) => (key === "cache_control" ? undefined : item)))

  /** Runs two turns of a session against a local Messages endpoint and returns what was sent. */
  const drive = async (modelName: string) => {
    const sent: Record<string, any>[] = []
    const script = [
      { name: "tool_search", input: { query: "orders" } },
      { name: "render", input: {} },
      // A second visual result leaves no single one to show, which withdraws the notice.
      { name: "render", input: {} },
      undefined,
      // The next run of the session calls what the first one loaded.
      { name: "orders_list", input: {} },
      undefined,
    ]
    const server = Bun.serve({
      port: 0,
      async fetch(req) {
        sent.push((await req.json()) as Record<string, any>)
        const call = script[sent.length - 1]
        return Response.json({
          id: "msg_prefix",
          type: "message",
          role: "assistant",
          model: modelName,
          content: [
            { type: "thinking", thinking: "plan", signature: `sig-${sent.length}` },
            call ? { type: "tool_use", id: `toolu_${sent.length}`, ...call } : { type: "text", text: "Done." },
          ],
          stop_reason: call ? "tool_use" : "end_turn",
          stop_sequence: null,
          usage: { input_tokens: 5, output_tokens: 3 },
        })
      },
    })
    try {
      const model = AnthropicModel.create({ apiKey: "k", baseURL: `${server.url}v1`, model: modelName, maxTokens: 64 })
      const engine = Engine.create({
        model: { id: model.id, generate: (request) => model.generate(request) },
        agents: Agent.registry([
          Agent.define({ name: "test", description: "test", prompt: "test", tools: [render], deferred: [orders] }),
        ]),
        store: Store.memory(),
        ruleset: { "*": "allow" },
        permissionTimeoutMs: 60_000,
      })
      const session = await engine.createSession()
      const first = await engine.run({ task: "go", sessionID: session.id })
      const second = await engine.run({ task: "again", sessionID: session.id })
      expect([first.status, second.status]).toEqual(["completed", "completed"])
      return sent.map(withoutCache)
    } finally {
      server.stop(true)
    }
  }

  const names = (body: Record<string, any>) => body.tools.map((tool: { name: string }) => tool.name)
  const results = (body: Record<string, any>) =>
    body.messages.flatMap((message: any) =>
      message.content.filter((block: any) => block.type === "tool_result").map((block: any) => block.content),
    )
  const thinkingCount = (body: Record<string, any>) =>
    body.messages.flatMap((message: any) => message.content).filter((block: any) => block.type === "thinking").length

  test("each step extends the previous request where the model defers tools and takes system messages", async () => {
    const sent = await drive("claude-opus-5-6")
    const run = sent.slice(0, 4)
    for (const [index, body] of run.entries()) {
      if (!index) continue
      const previous = run[index - 1]!
      expect(body.system).toEqual(previous.system)
      expect(body.tools).toEqual(previous.tools)
      expect(body.messages.slice(0, previous.messages.length)).toEqual(previous.messages)
      // Every earlier reply keeps its thinking.
      expect(thinkingCount(body)).toBe(index)
    }
    expect(run[0]!.tools.find((tool: { name: string }) => tool.name === "orders_list")).toMatchObject({
      defer_loading: true,
    })
    expect(results(run[1]!)).toEqual([[{ type: "tool_reference", tool_name: "orders_list" }]])
    // The notice follows the visual result, and the next one withdraws it without removing it.
    expect(run[2]!.messages.at(-1)).toMatchObject({
      role: "system",
      content: [{ text: expect.stringContaining("The last usable visual result is from render") }],
    })
    expect(run[3]!.messages.at(-1).content[0].text).toBe(Prompts.VISUAL_NOTICE_WITHDRAWN)
    expect(results(sent[5]!)).toHaveLength(4)
    expect(sent[5]!.tools).toEqual(sent[0]!.tools)
  })

  test("another model gets loaded tools at the end of the list and notices in the user turn", async () => {
    const run = (await drive("claude-compatible")).slice(0, 4)
    expect(names(run[0]!)).toEqual(["render", "tool_search", "ask_user"])
    expect(names(run[1]!)).toEqual(["render", "tool_search", "ask_user", "orders_list"])
    for (const [index, body] of run.entries()) {
      expect(body.system).toEqual(run[0]!.system)
      if (index) expect(body.messages.slice(0, run[index - 1]!.messages.length)).toEqual(run[index - 1]!.messages)
      expect(body.messages.every((message: { role: string }) => message.role !== "system")).toBe(true)
    }
    expect(run[2]!.messages.at(-1).content.at(-1).text).toStartWith("<system_notice>")
    // Loading changed the tool list once, so only thinking from before it is dropped.
    expect(run.map(thinkingCount)).toEqual([0, 0, 1, 2])
  })

  test("Chat Completions gets loaded tools last and a later system message as a user turn in its place", async () => {
    const sent: Record<string, any>[] = []
    const server = Bun.serve({
      port: 0,
      async fetch(req) {
        sent.push((await req.json()) as Record<string, any>)
        return Response.json({ choices: [{ message: { role: "assistant", content: "ok" }, finish_reason: "stop" }] })
      },
    })
    try {
      const model = OpenAIModel.create({ apiKey: "k", baseURL: `${server.url}v1`, model: "m", maxTokens: 64 })
      const definition = (name: string) => ({ name, description: name, parameters: { type: "object" } })
      await model.generate({
        messages: [
          { role: "system", content: "instructions" },
          { role: "user", content: "task" },
          { role: "assistant", content: null, toolCalls: [{ id: "c1", name: "tool_search", arguments: "{}" }] },
          { role: "tool", callID: "c1", content: "found", loadedTools: ["second"] },
          { role: "system", content: "notice" },
        ],
        tools: [
          { ...definition("first"), deferred: true },
          { ...definition("second"), deferred: true },
          definition("tool_search"),
        ],
      })
      expect(sent[0]!.tools.map((tool: any) => tool.function.name)).toEqual(["tool_search", "second"])
      expect(sent[0]!.messages.map((message: any) => message.role)).toEqual([
        "system",
        "user",
        "assistant",
        "tool",
        "user",
      ])
      expect(sent[0]!.messages.at(-1).content).toBe(Prompts.systemNotice("notice"))
    } finally {
      server.stop(true)
    }
  })
})
