import { describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { z } from "zod"

import { Agent } from "@xone/agent/agent"
import { Engine } from "@xone/agent/engine"
import type { Model } from "@xone/agent/model"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { Tool } from "@xone/agent/tool"

import { Evaluation } from "../src/evaluation"
import { Script } from "../src/script"

/** A tiny product: one tool that reads a "price" fixture. Record keeps what the tool looked up. */
const agents = Agent.registry([
  Agent.define({ name: "main", description: "Test agent.", prompt: "Be brief.", tools: "*" }),
])

const lookups: Record<string, number> = {}

function product(script: () => ScriptedModel.Reply[]): Evaluation.Setup<{ looked: string[] }> {
  return async (input) => {
    const prices = (input.fixtures.prices ?? { apple: 3 }) as Record<string, number>
    const looked: string[] = []
    const tools = Tool.registry([
      Tool.define({
        name: "price",
        description: "Price of an item.",
        parameters: {
          type: "object",
          properties: { item: { type: "string" } },
          required: ["item"],
          additionalProperties: false,
        },
        input: z.object({ item: z.string() }),
        async execute(args) {
          looked.push(args.item)
          lookups[args.item] = prices[args.item] ?? 0
          return String(prices[args.item] ?? 0)
        },
      }),
    ])
    const engine = Engine.create({
      model: input.model(() => ScriptedModel.create(script()).model),
      tools,
      agents,
      store: Store.memory(),
      ruleset: { "*": "allow" },
      permissionTimeoutMs: 1000,
    })
    return {
      run: async (task) => ({
        result: await engine.run({ task: task.task, agent: task.agent }),
        context: { looked },
      }),
      fixtures: () => ({ prices: { ...lookups } }),
    }
  }
}

const happy = (): ScriptedModel.Reply[] => [
  { text: "Looking.", calls: [{ name: "price", arguments: { item: "apple" } }] },
  { text: "An apple costs 3." },
]

const tasks: Evaluation.Task<{ looked: string[] }>[] = [
  {
    id: "apple",
    task: "How much is an apple?",
    check: (result, context) => ({
      pass: result.answer.includes("3") && context.looked.includes("apple"),
      reason: "no price",
    }),
  },
  { id: "wrong", task: "How much is a pear?", check: () => ({ pass: false, reason: "always fails" }) },
]

async function withDir<T>(use: (dir: string) => Promise<T>) {
  const dir = await mkdtemp(path.join(tmpdir(), "xone-evals-"))
  return use(dir).finally(() => rm(dir, { recursive: true, force: true }))
}

describe("Evaluation", () => {
  test("record writes one cassette per task and replay reproduces the rows offline", () =>
    withDir(async (cassetteDir) => {
      const recorded = await Evaluation.run({ mode: "record", tasks, setup: product(happy), cassetteDir })
      expect(recorded.map((row) => [row.task, row.pass, row.steps, row.toolCalls])).toEqual([
        ["apple", true, 2, 1],
        ["wrong", false, 2, 1],
      ])
      const file = (await Bun.file(path.join(cassetteDir, "apple.json")).json()) as Evaluation.CassetteFile
      expect(file.fixtures).toEqual({ prices: { apple: 3 } })
      expect(file.model.exchanges).toHaveLength(2)

      // Replay never asks for a live model: this script would fail the test if it were used.
      const replayed = await Evaluation.run({
        mode: "replay",
        tasks,
        setup: product(() => {
          throw new Error("live model requested")
        }),
        cassetteDir,
      })
      expect(replayed).toEqual(recorded)
    }))

  test("replay fails when a request differs from the recording", () =>
    withDir(async (cassetteDir) => {
      await Evaluation.run({ mode: "record", tasks, setup: product(happy), cassetteDir, task: "apple" })
      const changed: Evaluation.Task<{ looked: string[] }>[] = [{ ...tasks[0]!, task: "How much is a plum?" }]
      const replay = Evaluation.run({ mode: "replay", tasks: changed, setup: product(happy), cassetteDir })
      await expect(replay).rejects.toThrow("differs from the recording")
    }))

  test("replay without a cassette says how to record one", () =>
    withDir(async (cassetteDir) => {
      const replay = Evaluation.run({ mode: "replay", tasks, setup: product(happy), cassetteDir })
      await expect(replay).rejects.toThrow("bun run eval -- --record --task apple")
    }))

  test("live runs each task `runs` times and the task filter selects one", async () => {
    const rows = await Evaluation.run({
      mode: "live",
      tasks,
      setup: product(happy),
      runs: 3,
      task: "apple",
      cassetteDir: "",
    })
    expect(rows.map((row) => [row.task, row.run, row.pass])).toEqual([
      ["apple", 1, true],
      ["apple", 2, true],
      ["apple", 3, true],
    ])
    await expect(
      Evaluation.run({ mode: "live", tasks, setup: product(happy), task: "nope", cassetteDir: "" }),
    ).rejects.toThrow("Unknown task 'nope'. Tasks: apple, wrong")
  })

  test("summarize counts passes, tool calls, errors and tokens", async () => {
    const rows = await Evaluation.run({ mode: "live", tasks, setup: product(happy), cassetteDir: "" })
    expect(rows.find((row) => row.task === "wrong")?.reason).toBe("always fails")
    expect(Evaluation.summarize(rows)).toEqual({
      passed: 1,
      total: 2,
      percent: 50,
      steps: 4,
      toolCalls: 2,
      toolErrors: 0,
      tokens: 60,
    })
  })

  test("save writes the rows and a summary", () =>
    withDir(async (dir) => {
      const rows = await Evaluation.run({ mode: "live", tasks, setup: product(happy), cassetteDir: "" })
      const file = await Evaluation.save(dir, "live", rows, { model: "scripted" })
      const saved = (await Bun.file(file).json()) as { model: string; summary: { passed: number }; rows: unknown[] }
      expect(saved).toMatchObject({ model: "scripted", summary: { passed: 1 } })
      expect(saved.rows).toHaveLength(2)
    }))
})

describe("Evaluation.service", () => {
  /** A provider of one number, with a recording of every answer. */
  type Price = { price(): Promise<number> }
  const adapter: Evaluation.Recordable<Price, { value?: number }> = {
    record(provider) {
      const recording: { value?: number } = {}
      return { recording, provider: { price: async () => (recording.value = await provider.price()) } }
    },
    fixture: (recording) => ({ price: async () => recording.value ?? 0 }),
  }
  const real: Price = { price: async () => 42 }
  const input = (mode: Evaluation.Mode, fixtures: Evaluation.Fixtures = {}) =>
    ({ mode, fixtures }) as unknown as Evaluation.Input

  test("live uses the real provider and records nothing", async () => {
    const live = Evaluation.service(input("live"), "price", real, adapter)
    expect(live.provider).toBe(real)
    expect(live.recording).toBeUndefined()
  })

  test("record keeps what the real provider answered; replay answers from it", async () => {
    const recorded = Evaluation.service(input("record"), "price", real, adapter)
    expect(await recorded.provider.price()).toBe(42)
    const fixtures = { price: recorded.recording?.() }
    expect(fixtures.price).toEqual({ value: 42 })
    const replayed = Evaluation.service(input("replay", fixtures), "price", { price: async () => -1 }, adapter)
    expect(await replayed.provider.price()).toBe(42)
  })
})

describe("Script.strict", () => {
  const run = (model: Model.Info) =>
    Engine.create({
      model,
      tools: Tool.registry([]),
      agents,
      store: Store.memory(),
      ruleset: { "*": "allow" },
      permissionTimeoutMs: 1000,
    }).run({ task: "hi" })

  test("passes when the agent uses exactly the script", async () => {
    const { result, requests } = await Script.strict([{ text: "Hello." }], run)
    expect(result.answer).toBe("Hello.")
    expect(requests).toHaveLength(1)
  })

  test("fails when the agent asks for more replies than scripted", async () => {
    const calls = [{ name: "missing", arguments: {} }]
    await expect(Script.strict([{ calls }], run)).rejects.toThrow("asked for 2 replies but the script has 1")
  })

  test("fails when a scripted reply is left unused", async () => {
    await expect(Script.strict([{ text: "Hello." }, { text: "Extra." }], run)).rejects.toThrow(
      "script has 2 replies but the agent used only 1",
    )
  })
})
