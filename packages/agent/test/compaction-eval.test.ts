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

describe("facts in old tool results", () => {
  const pages = 14
  const figure = (n: number) => `FACT-${n}: invoice INV-${1000 + n} totals ${n}.50 EUR`
  const page = (n: number) => `${figure(n)}\n${"invented filler line\n".repeat(60)}`

  /** Reads every page, saying nothing of what it read. Its summaries repeat the facts they are handed and no other. */
  function reader(hold?: (step: number) => Promise<void> | void) {
    const requests: Model.Request[] = []
    const summaries: Model.Request[] = []
    const model: Model.Info = {
      id: "reader",
      async generate(request) {
        const messages = structuredClone(request.messages)
        const input = Math.ceil(JSON.stringify(messages).length / 4)
        const usage = { input, output: 5, total: input + 5 }
        if (messages[0]?.content === Prompts.COMPACTION) {
          summaries.push({ messages })
          const found = [...new Set(String(messages[1]?.content).match(FACT))]
          const content = Prompts.SUMMARY_SECTIONS.map(
            (name) => `## ${name}\n${name === "Identifiers" ? found.join("\n") : "- none"}`,
          ).join("\n")
          return { message: { role: "assistant", content }, finishReason: "stop", usage }
        }
        requests.push({ messages })
        await hold?.(requests.length)
        const step = messages.filter((message) => message.role === "tool").length
        const read = requests.length
        if (read > pages || (!hold && step >= pages))
          return { message: { role: "assistant", content: "done" }, finishReason: "stop", usage }
        return {
          message: {
            role: "assistant",
            content: null,
            toolCalls: [{ id: `call_${read}`, name: "read_page", arguments: JSON.stringify({ n: read }) }],
          },
          finishReason: "tool_calls",
          usage,
        }
      },
    }
    return { model, requests, summaries }
  }

  const readPage = (keepResult?: false) =>
    Tool.define({
      name: "read_page",
      description: "Read a page.",
      input: z.object({ n: z.number() }),
      effect: "read",
      ...(keepResult === false ? { keepResult } : {}),
      async execute({ n }) {
        return page(n)
      },
    })

  function boot(model: Model.Info, triggerTokens: number, store = Store.memory(), keepResult?: false) {
    const agent = Agent.define({
      id: "reader",
      name: "Reader",
      description: "Reads pages.",
      prompt: "Work.",
      tools: [readPage(keepResult)],
      maxSteps: pages + 5,
    })
    const engine = Engine.create({
      settings: () => ({
        model,
        ruleset: { "*": "allow" },
        permissionTimeoutMs: 1000,
        compaction: { triggerTokens, keepRecent: 8 },
      }),
      agents: Agent.registry([agent]),
      store,
    })
    return { engine, store, agent }
  }

  /** The facts a request holds, states in a summary, or names the stored result of. */
  async function available(store: Store.Store, runID: string, request: Model.Request) {
    const text = JSON.stringify(request.messages)
    const stored = await Promise.all(
      [...new Set(text.match(/res_[0-9a-f-]+/g))].map((id) => store.readResult(runID, id)),
    )
    return new Set([text, ...stored.map((result) => result?.content)].join().match(FACT)).size
  }

  test.each([
    { name: "clearing is enough", trigger: 4000, keepResult: undefined, summarized: false },
    { name: "a summary is needed", trigger: 1500, keepResult: undefined, summarized: true },
    { name: "nothing can be read back", trigger: 4000, keepResult: false as const, summarized: true },
  ])("loses none of them when $name", async ({ trigger, keepResult, summarized }) => {
    const { model, requests, summaries } = reader()
    const world = boot(model, trigger, Store.memory(), keepResult)
    const run = await world.engine.run({ task: "Read the pages.", agentID: world.agent.id })
    expect(run.status).toBe("completed")
    expect(summaries.length > 0).toBe(summarized)
    expect(await available(world.store, run.runID, requests.at(-1)!)).toBe(pages)
  })

  test("a result cleared earlier reaches a later summary", async () => {
    // Clearing keeps the prompt under the trigger until the markers and calls alone pass it.
    const { model, requests, summaries } = reader()
    const world = boot(model, 2300)
    const run = await world.engine.run({ task: "Read the pages.", agentID: world.agent.id })
    const first = requests.findIndex((request) => JSON.stringify(request.messages).includes("Tool result cleared"))
    expect(first).toBeGreaterThan(0)
    expect(summaries.length).toBeGreaterThan(0)
    expect(String(summaries[0]!.messages[1]!.content)).not.toContain("Tool result cleared")
    expect(await available(world.store, run.runID, requests.at(-1)!)).toBe(pages)
  })

  test.each([
    { name: "clearing", trigger: 2500 },
    { name: "a summary", trigger: 1500 },
  ])("a run resumed after a crash goes on with the choice of $name it had made", async ({ trigger }) => {
    const crash = 9
    const whole = reader()
    const uninterrupted = boot(whole.model, trigger)
    await uninterrupted.engine.run({ task: "Read the pages.", agentID: uninterrupted.agent.id })

    const reached = Promise.withResolvers<void>()
    const before = reader((step) => {
      if (step !== crash) return
      reached.resolve()
      return new Promise<void>(() => {})
    })
    const store = Store.memory()
    const first = boot(before.model, trigger, { ...store, heartbeat: (id) => store.heartbeat(id, 0) })
    const info = await first.engine.start({ task: "Read the pages.", agentID: first.agent.id })
    await reached.promise
    first.engine.close()

    const after: Model.Request[] = []
    const made = before.summaries.length
    const resumed: Model.Info = {
      id: "reader",
      async generate(request) {
        if (request.messages[0]?.content !== Prompts.COMPACTION)
          after.push({ messages: structuredClone(request.messages) })
        return { message: { role: "assistant", content: "done" }, finishReason: "stop", usage: null }
      },
    }
    const second = boot(resumed, trigger, store)
    expect((await second.engine.recover({ resume: true })).resumed).toEqual([info.id])
    while ((await store.get(info.id))!.status === "running") await Bun.sleep(5)

    const unnamed = (messages: unknown) => JSON.stringify(messages).replaceAll(/res_[0-9a-f-]+/g, "res")
    expect(unnamed(after[0]!.messages)).toBe(unnamed(before.requests.at(-1)!.messages))
    expect(unnamed(after[0]!.messages)).toBe(unnamed(whole.requests[crash - 1]!.messages))
    expect(before.summaries.length).toBe(made)
  })
})
