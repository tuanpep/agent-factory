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

describe("Compaction tool result clearing", () => {
  const toolHistory = (tail = big): Model.Message[] => [
    { role: "system", content: "system" },
    { role: "user", content: "task" },
    {
      role: "assistant",
      content: null,
      toolCalls: [{ id: "c1", name: "t", arguments: "{}" }],
    },
    { role: "tool", callID: "c1", content: "r".repeat(4000) },
    { role: "assistant", content: tail },
    { role: "user", content: "recent" },
  ]

  test("clears old tool results without summarizing when that is enough", async () => {
    const { model, requests } = ScriptedModel.create([{ text: GOOD }])
    const result = await Compaction.compact(toolHistory("recent 2"), model, {
      triggerTokens: 500,
      keepRecent: 2,
    })
    expect(requests).toHaveLength(0)
    expect(result?.removed).toBe(0)
    expect(result?.messages).toEqual([
      { role: "system", content: "system" },
      { role: "user", content: "task" },
      {
        role: "assistant",
        content: null,
        toolCalls: [{ id: "c1", name: "t", arguments: "{}" }],
      },
      { role: "tool", callID: "c1", content: "[Tool result cleared]" },
      { role: "assistant", content: "recent 2" },
      { role: "user", content: "recent" },
    ])
  })

  test("summarizes only after clearing old tool results when still over the trigger", async () => {
    const { model, requests } = ScriptedModel.create([{ text: GOOD }])
    const result = await Compaction.compact(toolHistory(), model, { triggerTokens: 100, keepRecent: 2 })
    expect(result?.removed).toBe(2)
    const sent = String(requests[0]?.messages[1]?.content)
    expect(sent).toContain("[Tool result cleared]")
    expect(sent).not.toContain("r".repeat(4000))
    expect(result?.messages.map((m) => m.role)).toEqual(["system", "user", "user", "assistant", "user"])
  })
})
