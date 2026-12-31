import { describe, expect, test } from "bun:test"

import { Compaction } from "../src/compaction"
import type { Model } from "../src/model"
import { ScriptedModel } from "../src/model/scripted"
import { Prompts } from "../src/prompts"

const GOOD =
  "## Goal\n- convert the receipts\n## Decisions\n- none\n## Open work\n- none\n## Identifiers\n- total 42.50 EUR on 2026-01-02"
const big = "x".repeat(400)

const history = (): Model.Message[] => [
  { role: "system", content: "system" },
  { role: "user", content: "task" },
  { role: "assistant", content: big },
  { role: "user", content: big },
  { role: "assistant", content: big },
  { role: "user", content: "recent 1" },
  { role: "assistant", content: "recent 2" },
]

describe("Compaction", () => {
  test("does nothing below the threshold", async () => {
    const { model, requests } = ScriptedModel.create([{ text: GOOD }])
    const result = await Compaction.compact(history(), model, { triggerTokens: 100_000, keepRecent: 2 })
    expect(result).toBeUndefined()
    expect(requests).toHaveLength(0)
  })

  test("compacts above the threshold and keeps system, task and tail", async () => {
    const { model, requests } = ScriptedModel.create([{ text: GOOD }])
    const result = await Compaction.compact(history(), model, { triggerTokens: 100, keepRecent: 2 })
    expect(result?.removed).toBe(3)
    expect(result?.messages.map((m) => m.content)).toEqual([
      "system",
      "task",
      `[Summary of earlier steps]\n${GOOD}`,
      "recent 1",
      "recent 2",
    ])
    expect(requests[0]?.messages[0]).toEqual({ role: "system", content: Prompts.COMPACTION })
  })

  test("measured tokens trigger compaction even when the text is small", async () => {
    const small = history().map((m, i) => (i > 1 && i < 5 ? { ...m, content: "ok" } : m)) as Model.Message[]
    const none = ScriptedModel.create([{ text: GOOD }])
    expect(await Compaction.compact(small, none.model, { triggerTokens: 1000, keepRecent: 2 })).toBeUndefined()
    const measured = { tokens: 5000, messageCount: small.length }
    expect(Compaction.estimate(small, measured)).toBe(5000)
    const { model } = ScriptedModel.create([{ text: GOOD }])
    const result = await Compaction.compact(small, model, { triggerTokens: 1000, keepRecent: 2, measured })
    expect(result?.removed).toBe(3)
  })

  test("estimate adds only messages after the measured count", () => {
    const messages = history()
    const tail = Compaction.estimate(messages, { tokens: 10, messageCount: messages.length - 1 })
    expect(tail).toBeGreaterThan(10)
    expect(tail).toBeLessThan(10 + 100)
  })

  test("never separates a tool call from its results", async () => {
    const messages: Model.Message[] = [
      { role: "system", content: "system" },
      { role: "user", content: "task" },
      { role: "assistant", content: big },
      { role: "user", content: big },
      {
        role: "assistant",
        content: null,
        toolCalls: [{ id: "c1", name: "t", arguments: "{}" }],
      },
      { role: "tool", callID: "c1", content: "result" },
      { role: "assistant", content: "done" },
    ]
    const { model } = ScriptedModel.create([{ text: GOOD }])
    // keepRecent 2 would cut at the tool result; the cut moves back to the assistant call
    const result = await Compaction.compact(messages, model, { triggerTokens: 10, keepRecent: 2 })
    expect(result?.removed).toBe(2)
    expect(result?.messages.map((m) => m.role)).toEqual(["system", "user", "user", "assistant", "tool", "assistant"])
  })

  test("replaces a previous summary instead of stacking", async () => {
    const messages = history()
    messages.splice(2, 0, { role: "user", content: `[Summary of earlier steps]\nold checkpoint ${GOOD}` })
    const { model, requests } = ScriptedModel.create([{ text: GOOD }])
    const result = await Compaction.compact(messages, model, { triggerTokens: 100, keepRecent: 2 })
    const summaries = result?.messages.filter((m) => String(m.content).startsWith("[Summary of earlier steps]"))
    expect(summaries).toHaveLength(1)
    expect(String(requests[0]?.messages[1]?.content)).toContain("old checkpoint")
  })

  test("a degenerate summary leaves the history alone", async () => {
    for (const text of ["", "   \n", "too short"]) {
      const { model } = ScriptedModel.create([{ text }])
      expect(await Compaction.compact(history(), model, { triggerTokens: 100, keepRecent: 2 })).toBeUndefined()
    }
  })

  test("a cut-off or refused summary leaves the history alone", async () => {
    for (const reply of [
      { text: GOOD, finishReason: "length" as const },
      { text: GOOD, refusal: "I will not summarize this conversation." },
    ]) {
      const { model, requests } = ScriptedModel.create([reply])
      expect(await Compaction.compact(history(), model, { triggerTokens: 100, keepRecent: 2 })).toBeUndefined()
      expect(requests).toHaveLength(1)
    }
  })

  test("a summary missing a named section leaves the history alone", async () => {
    for (const name of Prompts.SUMMARY_SECTIONS) {
      const { model } = ScriptedModel.create([{ text: GOOD.replace(`## ${name}`, "## Other") }])
      expect(await Compaction.compact(history(), model, { triggerTokens: 100, keepRecent: 2 })).toBeUndefined()
    }
  })

  test("the trigger is the configured one, else a share of the window, else the default", () => {
    expect(Compaction.triggerFor(5000, 900_000)).toBe(5000)
    expect(Compaction.triggerFor(undefined, 100_000)).toBe(70_000)
    expect(Compaction.triggerFor(undefined, undefined)).toBe(Compaction.DEFAULT_TRIGGER_TOKENS)
  })

  test("returns undefined when fewer than two old messages remain", async () => {
    const { model, requests } = ScriptedModel.create([{ text: GOOD }])
    const result = await Compaction.compact(history(), model, { triggerTokens: 100, keepRecent: 5 })
    expect(result).toBeUndefined()
    expect(requests).toHaveLength(0)
  })
})

describe("Compaction and task list notices", () => {
  const list = (revision: number): Model.Message => ({
    role: "system",
    content: "",
    taskList: { revision, objective: `OBJECTIVE-${revision}`, items: [{ text: "add up", status: "doing" }] },
  })
  const lists = (messages: readonly Model.Message[]) => messages.filter((message) => message.role === "system").slice(1)

  test.each([
    { name: "a task ahead of the cut", keep: 4, kept: 3 },
    { name: "a task after the cut", keep: 8, kept: 4 },
  ])("are neither summarized nor kept, and $name is still found", async ({ keep, kept }) => {
    const messages: Model.Message[] = [
      { role: "system", content: "system" },
      { role: "user", content: "first turn" },
      { role: "assistant", content: big },
      list(1),
      { role: "user", content: keep === 4 ? "the task" : big },
      { role: "assistant", content: big },
      list(2),
      { role: "assistant", content: "recent 1" },
      { role: "user", content: keep === 8 ? "the task" : "recent 2" },
      list(3),
    ]
    const { model, requests } = ScriptedModel.create([{ text: GOOD }])
    const result = await Compaction.compact(messages, model, { triggerTokens: 100, keepRecent: 4, keep })
    expect(result?.removed).toBeGreaterThan(0)
    expect(JSON.stringify(requests[0]!.messages)).not.toContain("OBJECTIVE")
    expect(lists(result!.messages)).toEqual([])
    expect(result!.kept).toBe(kept)
    expect(result!.messages[result!.kept!]).toBe(messages[keep]!)
  })

  test("leave a history that only had results cleared, which drops the thinking after them", async () => {
    const messages: Model.Message[] = [
      { role: "system", content: "system" },
      { role: "user", content: "earlier turn" },
      { role: "assistant", content: null, toolCalls: [{ id: "c1", name: "t", arguments: "{}" }] },
      { role: "tool", callID: "c1", content: big.repeat(5) },
      list(1),
      { role: "user", content: "the task" },
      { role: "assistant", content: "recent", extraContent: { thinking: [{ type: "thinking" }] } },
    ]
    const { model, requests } = ScriptedModel.create([])
    const result = await Compaction.compact(messages, model, {
      triggerTokens: 300,
      keepRecent: 2,
      keep: 5,
      clear: async (message) => ({ ...message, content: Prompts.CLEARED_TOOL_RESULT }),
    })
    expect(requests).toHaveLength(0)
    expect(result).toMatchObject({ removed: 0, kept: 4 })
    expect(lists(result!.messages)).toEqual([])
    expect(result!.messages[4]).toBe(messages[5]!)
    expect(result!.messages.at(-1)).toEqual({ role: "assistant", content: "recent" })
  })
})

describe("Compaction tool result clearing", () => {
  const result = "r".repeat(4000)
  const toolHistory = (tail = big): Model.Message[] => [
    { role: "system", content: "system" },
    { role: "user", content: "task" },
    {
      role: "assistant",
      content: null,
      toolCalls: [{ id: "c1", name: "t", arguments: "{}" }],
    },
    { role: "tool", callID: "c1", content: result },
    { role: "assistant", content: tail },
    { role: "user", content: "recent" },
  ]
  /** Stands in for the store: every result it is handed can be read again. */
  const clear = async (message: Model.ToolMessage) => ({
    ...message,
    content: Prompts.clearedResult("res_1"),
    resultID: "res_1",
  })

  test("clears old tool results without summarizing when that is enough", async () => {
    const { model, requests } = ScriptedModel.create([{ text: GOOD }])
    const compacted = await Compaction.compact(toolHistory("recent 2"), model, {
      triggerTokens: 500,
      keepRecent: 2,
      clear,
    })
    expect(requests).toHaveLength(0)
    expect(compacted?.removed).toBe(0)
    expect(compacted?.messages[3]).toEqual({
      role: "tool",
      callID: "c1",
      content: "[Tool result cleared. Read it again with read_result, id res_1]",
      resultID: "res_1",
    })
  })

  test("keeps a result that cannot be read again, and gives it to the summarizer when that is not enough", async () => {
    const { model, requests } = ScriptedModel.create([{ text: GOOD }])
    expect(await Compaction.compact(toolHistory("recent 2"), model, { triggerTokens: 500, keepRecent: 4 })).toBe(
      undefined,
    )
    const compacted = await Compaction.compact(toolHistory("recent 2"), model, { triggerTokens: 500, keepRecent: 2 })
    expect(compacted?.removed).toBe(2)
    expect(String(requests[0]?.messages[1]?.content)).toContain(result)
  })

  test("summarizes the results themselves, not their markers", async () => {
    const { model, requests } = ScriptedModel.create([{ text: GOOD }])
    const compacted = await Compaction.compact(toolHistory(), model, { triggerTokens: 100, keepRecent: 2, clear })
    expect(compacted?.removed).toBe(2)
    const sent = String(requests[0]?.messages[1]?.content)
    expect(sent).toContain(result)
    expect(sent).toContain("res_1")
    expect(sent).not.toContain("[Tool result cleared")
    expect(compacted?.messages.map((m) => m.role)).toEqual(["system", "user", "user", "assistant", "user"])
  })

  test("restores a result cleared earlier for the summarizer", async () => {
    const messages = toolHistory()
    messages[3] = await clear(messages[3] as Model.ToolMessage)
    const { model, requests } = ScriptedModel.create([{ text: GOOD }])
    await Compaction.compact(messages, model, {
      triggerTokens: 100,
      keepRecent: 2,
      restore: async (message) => ({ ...message, content: result }),
    })
    expect(String(requests[0]?.messages[1]?.content)).toContain(result)
  })
})

describe("Compaction in parts", () => {
  const WINDOW = 2000
  const step = (n: number, content: string): Model.Message[] => [
    { role: "assistant", content: null, toolCalls: [{ id: `c${n}`, name: "t", arguments: "{}" }] },
    { role: "tool", callID: `c${n}`, content },
  ]
  const history = (contents: string[]): Model.Message[] => [
    { role: "system", content: "system" },
    { role: "user", content: "task" },
    ...contents.flatMap((content, n) => step(n, content)),
    { role: "user", content: "recent" },
  ]
  /** Repeats every fact of its input, as the best summarizer would. */
  const repeating = () => {
    const requests: Model.Request[] = []
    const model: Model.Info = {
      id: "repeating",
      async generate(request) {
        requests.push(request)
        const facts = [...new Set(String(request.messages[1]?.content).match(/FACT-\d+;/g))]
        const content = Prompts.SUMMARY_SECTIONS.map((name) =>
          name === "Identifiers" ? `## ${name}\n${facts.join(" ")}` : `## ${name}\n- none`,
        ).join("\n")
        return { message: { role: "assistant", content }, finishReason: "stop", usage: null }
      },
    }
    return { model, requests }
  }
  const compact = (messages: Model.Message[], model: Model.Info) =>
    Compaction.compact(messages, model, { triggerTokens: 100, keepRecent: 1, maxRequestTokens: WINDOW })
  const filler = (length: number) => "invented words ".repeat(length / 15)

  test.each([
    { name: "many steps", contents: Array.from({ length: 12 }, (_, n) => `FACT-${n}; ${filler(2400)}`) },
    { name: "one result larger than the window", contents: [`FACT-0; ${filler(30_000)} FACT-1;`, "FACT-2;"] },
    { name: "text outside ASCII", contents: [`FACT-0; ${"\u5b57".repeat(6000)} FACT-1;`] },
  ])("summarizes in parts, oldest first, none over the window: $name", async ({ contents }) => {
    const { model, requests } = repeating()
    const compacted = await compact(history([...contents]), model)
    expect(requests.length).toBeGreaterThan(1)
    for (const request of requests) expect(Compaction.estimate(request.messages)).toBeLessThanOrEqual(WINDOW)
    // Each part carries the summary of those before it, and every fact arrives in the one that stands.
    for (const request of requests.slice(1)) expect(String(request.messages[1]?.content)).toContain("[Summary of")
    const summary = String(compacted?.messages[2]?.content)
    for (const fact of contents.join().match(/FACT-\d+;/g)!) expect(summary).toContain(fact)
    expect(compacted?.messages.map((m) => m.role)).toEqual(["system", "user", "user", "user"])
  })

  test("a bad reply for any part keeps the history", async () => {
    const good = { text: GOOD }
    const { model, requests } = ScriptedModel.create([good, { text: GOOD, finishReason: "length" }, good])
    expect(await compact(history(Array.from({ length: 12 }, () => filler(2400))), model)).toBeUndefined()
    expect(requests).toHaveLength(2)
  })

  test("prepareAt is about 80% of the trigger", () => {
    expect(Compaction.prepareAt(1000)).toBe(800)
    expect(Compaction.prepareAt(Compaction.DEFAULT_TRIGGER_TOKENS)).toBe(19_200)
  })

  test("asks nothing of a window too small for its own instructions", async () => {
    const { model, requests } = ScriptedModel.create([{ text: GOOD }])
    const compacted = await Compaction.compact(history([filler(2400)]), model, {
      triggerTokens: 100,
      keepRecent: 1,
      maxRequestTokens: 200,
    })
    expect(compacted).toBeUndefined()
    expect(requests).toHaveLength(0)
  })
})

describe("Compaction.prepare", () => {
  test("a prepared summary is applied when the messages it covers are unchanged", async () => {
    const summarizer = ScriptedModel.create([{ text: GOOD }])
    const prepared = await Compaction.prepare(history(), summarizer.model, { keepRecent: 2 })
    expect(prepared?.summary).toBe(GOOD)
    expect(summarizer.requests).toHaveLength(1)
    const none = ScriptedModel.create([])
    const result = await Compaction.compact(history(), none.model, {
      triggerTokens: 100,
      keepRecent: 2,
      prepared,
    })
    expect(none.requests).toHaveLength(0)
    expect(result?.removed).toBe(3)
    expect(result?.messages[2]?.content).toBe(`[Summary of earlier steps]\n${GOOD}`)
  })

  test("a prepared summary is applied after clearing names stored results", async () => {
    const messages: Model.Message[] = [
      { role: "system", content: "system" },
      { role: "user", content: "task" },
      {
        role: "assistant",
        content: null,
        toolCalls: [{ id: "c1", name: "page", arguments: "{}" }],
      },
      { role: "tool", callID: "c1", content: big },
      { role: "assistant", content: big },
      { role: "user", content: "recent 1" },
      { role: "assistant", content: "recent 2" },
    ]
    const summarizer = ScriptedModel.create([{ text: GOOD }])
    const prepared = await Compaction.prepare(messages, summarizer.model, { keepRecent: 2 })
    const none = ScriptedModel.create([])
    const result = await Compaction.compact(messages, none.model, {
      triggerTokens: 100,
      keepRecent: 2,
      prepared,
      clear: async (message) => ({ ...message, content: "[cleared res_1]", resultID: "res_1" }),
      restore: async (message) => (message.resultID ? { ...message, content: big } : message),
    })
    expect(none.requests).toHaveLength(0)
    expect(result?.messages[2]?.content).toBe(`[Summary of earlier steps]\n${GOOD}`)
  })

  test("a prepared summary is discarded when the messages it covers have changed", async () => {
    const summarizer = ScriptedModel.create([{ text: GOOD }])
    const prepared = await Compaction.prepare(history(), summarizer.model, { keepRecent: 2 })
    const changed = history()
    changed[2] = { role: "assistant", content: `${big} changed` }
    const again = ScriptedModel.create([{ text: GOOD }])
    const result = await Compaction.compact(changed, again.model, {
      triggerTokens: 100,
      keepRecent: 2,
      prepared,
    })
    expect(again.requests).toHaveLength(1)
    expect(result?.removed).toBe(3)
  })
})
