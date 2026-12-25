import { describe, expect, test } from "bun:test"
import { z } from "zod"

import { Agent } from "../src/agent"
import { Engine } from "../src/engine"
import type { Model } from "../src/model"
import { Prompts } from "../src/prompts"
import { Store } from "../src/store"
import { Tool } from "../src/tool"

/**
 * A long run through the engine. The summarizer is a stand-in that can only repeat what it is handed, so this checks
 * that compaction loses no fact on the way to the summarizer and back over many rounds, not how well a real model
 * summarizes. Facts are stated in replies: old tool result bodies are cleared before summarizing.
 */
const STEPS = 40
const FACT = /FACT-\d+: invoice INV-\d+ totals \d+\.\d{2} EUR/g
const fact = (step: number) => `FACT-${step}: invoice INV-${1000 + step} totals ${step}.50 EUR`

function scenario(window?: { windowTokens: number; responseTokens: number }, triggerTokens?: number) {
  const requests: Model.Request[] = []
  let step = 0
  const model: Model.Info = {
    id: "stand-in",
    async generate(request) {
      requests.push({ ...request, messages: structuredClone(request.messages), signal: undefined })
      const usage = { input: Math.ceil(JSON.stringify(request.messages).length / 4), output: 5, total: 0 }
      if (request.messages[0]?.content === Prompts.COMPACTION) {
        const found = [...new Set(String(request.messages[1]?.content).match(FACT))]
        const content = Prompts.SUMMARY_SECTIONS.map(
          (name) => `## ${name}\n${name === "Identifiers" ? found.map((line) => `- ${line}`).join("\n") : "- none"}`,
        ).join("\n")
        return { message: { role: "assistant", content }, finishReason: "stop", usage }
      }
      step++
      if (step > STEPS) return { message: { role: "assistant", content: "done" }, finishReason: "stop", usage }
      return {
        message: {
          role: "assistant",
          content: `${fact(step)}. ${"Checked against the ledger. ".repeat(20)}`,
          toolCalls: [{ id: `call_${step}`, name: "read_file", arguments: JSON.stringify({ n: step }) }],
        },
        finishReason: "tool_calls",
        usage,
      }
    },
  }
  const read = Tool.define({
    name: "read_file",
    description: "Read a file.",
    input: z.object({ n: z.number() }),
    effect: "read",
    async execute() {
      return "x".repeat(1200)
    },
  })
  const agent = Agent.define({
    id: "long",
    name: "Long",
    description: "Reads invoices.",
    prompt: "Work.",
    tools: [read],
    maxSteps: STEPS + 5,
  })
  const engine = Engine.create({
    settings: () => ({
      model,
      ruleset: { "*": "allow" },
      permissionTimeoutMs: 1000,
      compaction: { triggerTokens, keepRecent: 4 },
      context: window,
    }),
    agents: Agent.registry([agent]),
    store: Store.memory(),
  })
  return { engine, agent, requests }
}

describe("long-run compaction", () => {
  test("keeps every fact across repeated compactions", async () => {
    const world = scenario({ windowTokens: 6000, responseTokens: 1000 })
    const run = await world.engine.run({ task: "Check the invoices.", agentID: world.agent.id })
    expect(run.status).toBe("completed")
    const summaries = world.requests.filter((request) => request.messages[0]?.content === Prompts.COMPACTION)
    expect(summaries.length).toBeGreaterThan(2)
    const last = JSON.stringify(world.requests.at(-1)!.messages)
    for (let step = 1; step <= STEPS; step++) expect(last).toContain(fact(step))
  })

  test("the default trigger follows the window", async () => {
    const compactions = async (window: number) => {
      const world = scenario({ windowTokens: window, responseTokens: 1000 })
      await world.engine.run({ task: "Check the invoices.", agentID: world.agent.id })
      return world.requests.filter((request) => request.messages[0]?.content === Prompts.COMPACTION).length
    }
    expect(await compactions(6000)).toBeGreaterThan(await compactions(12_000))
    expect(await compactions(1_000_000)).toBe(0)
  })
})
