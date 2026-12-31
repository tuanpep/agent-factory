import { describe, expect, test } from "bun:test"
import { z } from "zod"

import { TokenUsage } from "@xone/contracts/token-usage"

import { Agent } from "../src/agent"
import { Compaction } from "../src/compaction"
import { Engine } from "../src/engine"
import { Loop } from "../src/loop"
import { Permission } from "../src/permission"
import { Prompts } from "../src/prompts"
import { ScriptedModel } from "../src/model/scripted"
import { Store } from "../src/store"
import { Tool } from "../src/tool"
import type { Model } from "../src/model"

const GOOD =
  "## Goal\n- convert the receipts\n## Decisions\n- none\n## Open work\n- none\n## Identifiers\n- total 42.50 EUR on 2026-01-02"
const PAGE = "invoice ".repeat(80)

function pages() {
  return Tool.define({
    name: "page",
    description: "Read one page.",
    input: z.object({}),
    execute: async () => PAGE,
  })
}

const call = { calls: [{ name: "page", arguments: {} }] }

describe("early conversation summaries", () => {
  test("prepares a summary before the trigger and applies it at a later step without asking the agent's model", async () => {
    const actor = ScriptedModel.create([
      { ...call, usage: { input: 80, output: 5, total: 85, cost: 0.02 } },
      { ...call, usage: { input: 200, output: 5, total: 205, cost: 0.02 } },
      { ...call, usage: { input: 360, output: 5, total: 365, cost: 0.02 } },
      { ...call, usage: { input: 450, output: 5, total: 455, cost: 0.02 } },
      { text: "done", usage: { input: 80, output: 4, total: 84, cost: 0.01 } },
    ])
    const summarizer = ScriptedModel.create([
      { text: GOOD, usage: { input: 50, output: 20, total: 70, cost: 0.03 } },
      { text: GOOD, usage: { input: 50, output: 20, total: 70, cost: 0.03 } },
    ])
    const created = Engine.create({
      model: actor.model,
      store: Store.memory(),
      ruleset: { "*": "allow" },
      permissionTimeoutMs: 60_000,
      compaction: { triggerTokens: 400, keepRecent: 2, model: summarizer.model },
      agents: Agent.registry([
        Agent.define({ name: "reader", description: "Reads.", prompt: "Read.", tools: [pages()], maxSteps: 8 }),
      ]),
    })
    const run = await created.run({ task: "read the invoices" })
    expect(run.status).toBe("completed")
    expect(actor.requests.every((request) => request.messages[0]?.content !== Prompts.COMPACTION)).toBe(true)
    expect(summarizer.requests.length).toBeGreaterThan(0)
    expect(summarizer.requests[0]?.messages[0]).toEqual({ role: "system", content: Prompts.COMPACTION })
    expect(run.usage.cost).toBeGreaterThanOrEqual(0.03)
    expect(run.messages.some((message) => String(message.content).startsWith(Compaction.SUMMARY_PREFIX))).toBe(true)
  })

  test("does not prepare early when no compaction model is chosen", async () => {
    const actor = ScriptedModel.create([
      { ...call, usage: { input: 80, output: 5, total: 85 } },
      { ...call, usage: { input: 200, output: 5, total: 205 } },
      { ...call, usage: { input: 360, output: 5, total: 365 } },
      { text: GOOD },
      { text: "done" },
    ])
    const created = Engine.create({
      model: actor.model,
      store: Store.memory(),
      ruleset: { "*": "allow" },
      permissionTimeoutMs: 60_000,
      compaction: { triggerTokens: 300, keepRecent: 2 },
      agents: Agent.registry([
        Agent.define({ name: "reader", description: "Reads.", prompt: "Read.", tools: [pages()], maxSteps: 6 }),
      ]),
    })
    const run = await created.run({ task: "read the invoices" })
    expect(run.status).toBe("completed")
    const summaries = actor.requests.filter((request) => request.messages[0]?.content === Prompts.COMPACTION)
    expect(summaries.length).toBeGreaterThan(0)
  })

  test("discards a prepared summary when later steps change the messages it covered", async () => {
    const actor = ScriptedModel.create([
      { ...call, usage: { input: 80, output: 5, total: 85 } },
      { ...call, usage: { input: 200, output: 5, total: 205 } },
      { ...call, usage: { input: 360, output: 5, total: 365 } },
      { ...call, usage: { input: 450, output: 5, total: 455 } },
      { text: "done", usage: { input: 90, output: 4, total: 94 } },
    ])
    const summarizer = ScriptedModel.create([
      { text: GOOD, usage: { input: 40, output: 10, total: 50, cost: 0.01 } },
      { text: GOOD, usage: { input: 40, output: 10, total: 50, cost: 0.01 } },
    ])
    const created = Engine.create({
      model: actor.model,
      store: Store.memory(),
      ruleset: { "*": "allow" },
      permissionTimeoutMs: 60_000,
      compaction: { triggerTokens: 400, keepRecent: 2, model: summarizer.model },
      agents: Agent.registry([
        Agent.define({ name: "reader", description: "Reads.", prompt: "Read.", tools: [pages()], maxSteps: 8 }),
      ]),
    })
    const run = await created.run({ task: "read the invoices" })
    expect(run.status).toBe("completed")
    expect(summarizer.requests.length).toBeGreaterThan(1)
  })

  test("counts a summary toward the run budget", async () => {
    const summarizer = ScriptedModel.create([
      { text: GOOD, usage: { input: 10, output: 5, total: 15, cost: 0.5 } },
      { text: GOOD, usage: { input: 10, output: 5, total: 15, cost: 0.5 } },
    ])
    const actor = ScriptedModel.create([
      { ...call, usage: { input: 80, output: 5, total: 85, cost: 0.01 } },
      { ...call, usage: { input: 160, output: 5, total: 165, cost: 0.01 } },
      { ...call, usage: { input: 250, output: 5, total: 255, cost: 0.01 } },
      { text: "done", usage: { input: 40, output: 4, total: 44, cost: 0.01 } },
    ])
    const created = Engine.create({
      model: actor.model,
      store: Store.memory(),
      ruleset: { "*": "allow" },
      permissionTimeoutMs: 60_000,
      compaction: { triggerTokens: 200, keepRecent: 2, model: summarizer.model },
      agents: Agent.registry([
        Agent.define({
          name: "reader",
          description: "Reads.",
          prompt: "Read.",
          tools: [pages()],
          maxSteps: 6,
          budget: { maxCost: 0.2 },
        }),
      ]),
    })
    const run = await created.run({ task: "read the invoices" })
    expect(summarizer.requests.length).toBeGreaterThan(0)
    expect(run.usage.cost).toBeGreaterThanOrEqual(0.5)
    expect(run.status).toBe("budget_exceeded")
  })

  test("applies a checkpointed summary at the next step without asking for another", async () => {
    const big = "invoice ".repeat(80)
    const messages: Model.Message[] = [
      { role: "system", content: "Read." },
      { role: "user", content: "read the invoices" },
      { role: "assistant", content: big },
      { role: "user", content: big },
      { role: "assistant", content: big },
      { role: "user", content: "recent 1" },
      { role: "assistant", content: "recent 2" },
    ]
    const summarizer = ScriptedModel.create([{ text: GOOD }])
    const prepared = await Compaction.prepare(messages, summarizer.model, { keepRecent: 2 })
    expect(prepared).toBeDefined()
    const actor = ScriptedModel.create([{ text: "done" }])
    const idle = ScriptedModel.create([])
    const outcome = await Loop.execute({
      runID: "run_prepare",
      agent: "reader",
      task: "read the invoices",
      model: actor.model,
      tools: Tool.registry([]),
      permission: Permission.create({ ruleset: { "*": "allow" }, timeoutMs: 500, publish: () => {} }),
      maxSteps: 2,
      compaction: { triggerTokens: 100, keepRecent: 2, model: idle.model },
      resume: {
        format: Loop.CHECKPOINT_FORMAT,
        messages,
        steps: 1,
        toolCalls: 0,
        toolErrors: 0,
        usage: TokenUsage.empty(),
        measured: { tokens: 500, messageCount: messages.length },
        preparedSummary: prepared,
      },
      publish: () => {},
    })
    expect(outcome.status).toBe("completed")
    expect(idle.requests).toHaveLength(0)
    expect(
      actor.requests[0]?.messages.some((message) => String(message.content).startsWith(Compaction.SUMMARY_PREFIX)),
    ).toBe(true)
  })
})
