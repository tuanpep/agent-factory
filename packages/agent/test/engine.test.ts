import { describe, expect, test } from "bun:test"

import type { Event } from "@xone/contracts/event"

import { Agent } from "../src/agent"
import { Engine } from "../src/engine"
import type { Hooks } from "../src/hooks"
import { Loop } from "../src/loop"
import { ScriptedModel } from "../src/model/scripted"
import { Store } from "../src/store"
import { testTools } from "./lib/tools"

const assistant = Agent.define({
  name: "assistant",
  description: "Does tasks.",
  prompt: "You help.",
  tools: "*",
  maxSteps: 5,
})

function setup(script: ScriptedModel.Reply[], options: Partial<Engine.Options> = {}) {
  const scripted = ScriptedModel.create(script)
  const tools = testTools()
  const engine = Engine.create({
    model: scripted.model,
    tools: tools.tools,
    agents: Agent.registry([assistant]),
    store: Store.memory(),
    ruleset: { "*": "allow", write_file: "ask" },
    permissionTimeoutMs: 60_000,
    ...options,
  })
  const events: Event.Info[] = []
  engine.subscribeAll((event) => {
    if ("seq" in event) events.push(event)
  })
  return { engine, scripted, files: tools.files, events }
}

const write = { calls: [{ name: "write_file", arguments: { filename: "r.md", content: "# hi" } }] }

describe("Engine", () => {
  test("loops until the model stops calling tools, then records the run", async () => {
    const ctx = setup([{ text: "Listing.", calls: [{ name: "list_files", arguments: {} }] }, { text: "One file." }])
    const result = await ctx.engine.run({ task: "What files are there?" })

    expect(result).toMatchObject({ status: "completed", answer: "One file.", steps: 2, toolCalls: 1 })
    // The second request carries the call's result, matched by its ID.
    expect(ctx.scripted.requests[1]!.messages.at(-1)).toMatchObject({ role: "tool", content: "expenses.csv" })
    expect(ctx.events.map((event) => event.type)).toEqual([
      "run.started",
      "step.finished",
      "tool.called",
      "tool.finished",
      "step.finished",
      "run.finished",
    ])
    expect(ctx.events.map((event) => event.seq)).toEqual([1, 2, 3, 4, 5, 6])
    expect(ctx.engine.store.get(result.runID)).toMatchObject({ status: "completed", usage: { total: 30 } })
  })

  test("start returns at once; subscribe replays, then follows live", async () => {
    const ctx = setup([write, { text: "Written." }])
    const info = ctx.engine.start({ task: "write" })
    expect(info.status).toBe("running")

    const seen: Event.Streamed[] = []
    const finished = new Promise<void>((resolve) =>
      ctx.engine.subscribe(info.id, 0, (event) => {
        seen.push(event)
        if (event.type === "permission.asked") ctx.engine.permission.reply(event.request.id, "once")
        if (event.type === "run.finished") resolve()
      }),
    )
    await finished
    expect(seen[0]!.type).toBe("run.started")
    expect(ctx.files.get("r.md")).toBe("# hi")

    // A late subscriber gets the whole stored run, from any point.
    const late: string[] = []
    ctx.engine.subscribe(info.id, 4, (event) => late.push(event.type))
    expect(late.at(-1)).toBe("run.finished")
    expect(late).not.toContain("run.started")
  })

  test("a rejected write never runs, and the model is told", async () => {
    const ctx = setup([write, { text: "Not written." }])
    ctx.engine.subscribeAll(
      (event) => event.type === "permission.asked" && ctx.engine.permission.reply(event.request.id, "reject"),
    )
    const result = await ctx.engine.run({ task: "write" })
    expect(ctx.files.has("r.md")).toBe(false)
    expect(result.messages.at(-2)).toMatchObject({ role: "tool", content: Loop.REJECTED })
  })

  test("a policy deny is an error the model reads, with no prompt", async () => {
    const ctx = setup([write, { text: "Denied." }], { ruleset: { write_file: { "*.md": "deny" } } })
    const result = await ctx.engine.run({ task: "write" })
    expect(ctx.events.some((event) => event.type === "permission.asked")).toBe(false)
    expect(result.toolErrors).toBe(1)
  })

  test("cancel while waiting for approval ends the run as aborted", async () => {
    const ctx = setup([write])
    const info = ctx.engine.start({ task: "write" })
    ctx.engine.subscribe(info.id, 0, (event) => event.type === "permission.asked" && ctx.engine.cancel(info.id))
    await new Promise<void>((resolve) => ctx.engine.subscribeAll((event) => event.type === "run.finished" && resolve()))
    expect(ctx.engine.store.get(info.id)?.status).toBe("aborted")
    expect(ctx.engine.permission.list()).toEqual([])
  })

  test("stops at the step limit, and a failing model ends the run as failed", async () => {
    const loop = { calls: [{ name: "list_files", arguments: {} }] }
    expect(
      (
        await setup([loop, loop], { agents: Agent.registry([{ ...assistant, maxSteps: 2 }]) }).engine.run({
          task: "loop",
        })
      ).status,
    ).toBe("max_steps")
    const failing = setup([])
    expect((await failing.engine.run({ task: "x" })).status).toBe("failed")
    expect(failing.events.some((event) => event.type === "run.failed")).toBe(true)
  })

  test("recover closes runs whose process died", () => {
    const store = Store.memory()
    store.create({ id: "run_dead", task: "t", agent: "assistant", model: "m", owner: 999_999 })
    const ctx = setup([], { store })
    expect(ctx.engine.recover(() => false)).toEqual({ resumed: [], interrupted: ["run_dead"] })
    expect(store.get("run_dead")?.status).toBe("interrupted")
    expect(store.events("run_dead").at(-1)).toMatchObject({ type: "run.finished", status: "interrupted" })
  })

  test("engine and agent hooks both run, engine first", async () => {
    const seen: string[] = []
    const hook = (name: string) => ({
      name,
      beforeTool: () => {
        seen.push(name)
      },
    })
    const agent = Agent.define({ ...assistant, hooks: [hook("agent")] })
    const ctx = setup([{ calls: [{ name: "list_files", arguments: {} }] }, { text: "ok" }], {
      agents: Agent.registry([agent]),
      hooks: [hook("engine")],
    })
    await ctx.engine.run({ task: "go" })
    expect(seen).toEqual(["engine", "agent"])
  })

  test("a hook can deny a tool call, and the agent's budget and the engine's pricing reach the loop", async () => {
    const deny: Hooks.Info = {
      name: "no-list",
      beforeTool: () => ({ action: "deny", message: "Listing is off." }),
    }
    const ctx = setup([{ calls: [{ name: "list_files", arguments: {} }] }, { text: "ok" }], { hooks: [deny] })
    const result = await ctx.engine.run({ task: "go" })
    expect(result.toolErrors).toBe(1)
    expect(ctx.scripted.requests[1]!.messages.at(-1)!.content).toContain("Listing is off.")

    const budgeted = Agent.define({ ...assistant, budget: { maxCostUsd: 0.001 } })
    const priced = setup(
      [{ calls: [{ name: "list_files", arguments: {} }], usage: { input: 1000, output: 0, total: 1000 } }],
      {
        agents: Agent.registry([budgeted]),
        pricing: { scripted: { inputPerMTok: 10, outputPerMTok: 10 } },
      },
    )
    expect((await priced.engine.run({ task: "go" })).status).toBe("budget_exceeded")
  })

  describe("agents", () => {
    const reader = Agent.define({
      name: "reader",
      description: "Only lists files.",
      prompt: "Read only.",
      tools: ["list_files"],
      maxSteps: 3,
    })
    const finish = { text: "Done." }

    test("starts the default agent, and records the agent and a parent run", async () => {
      const ctx = setup([finish, finish])
      const parent = await ctx.engine.run({ task: "a" })
      const child = await ctx.engine.run({ task: "b", parentRunID: parent.runID })
      expect(ctx.engine.store.get(parent.runID)).toMatchObject({ agent: "assistant", parentRunID: null })
      expect(ctx.engine.store.get(child.runID)).toMatchObject({ agent: "assistant", parentRunID: parent.runID })
    })

    test("run.started names the agent that ran", async () => {
      const ctx = setup([finish], { agents: Agent.registry([assistant, reader]) })
      await ctx.engine.run({ task: "x", agent: "reader" })
      expect(ctx.events[0]).toMatchObject({ type: "run.started", agent: "reader" })
    })

    test("an unknown agent is a clear error and starts nothing", () => {
      const ctx = setup([])
      expect(() => ctx.engine.start({ task: "x", agent: "nobody" })).toThrow("Unknown agent 'nobody'")
      expect(ctx.engine.store.list()).toEqual([])
    })

    test("an agent sees only its tools; the others are unknown to the model", async () => {
      const ctx = setup([{ calls: [{ name: "write_file", arguments: { filename: "r.md", content: "x" } }] }, finish], {
        agents: Agent.registry([reader]),
      })
      const result = await ctx.engine.run({ task: "write", agent: "reader" })
      const offered = JSON.stringify(ctx.scripted.requests[0]!.tools)
      expect(offered).toContain("list_files")
      expect(offered).not.toContain("write_file")
      expect(result).toMatchObject({ status: "completed", toolErrors: 1 })
      expect(ctx.files.has("r.md")).toBe(false)
      const failed = ctx.events.find((event) => event.type === "tool.finished")
      expect(JSON.stringify(failed)).toContain("Unknown tool")
    })

    test("the agent's step limit applies", async () => {
      const loop = { calls: [{ name: "list_files", arguments: {} }] }
      const ctx = setup([loop, loop, loop, loop], { agents: Agent.registry([{ ...reader, maxSteps: 1 }]) })
      expect(await ctx.engine.run({ task: "x" })).toMatchObject({ status: "max_steps", steps: 1 })
    })

    test("an agent can use its own model; an unknown model name fails at create", async () => {
      const other = ScriptedModel.create([finish])
      const picky = { ...reader, model: "other" }
      const ctx = setup([], { agents: Agent.registry([picky]), models: { other: other.model } })
      const result = await ctx.engine.run({ task: "x" })
      expect(other.requests).toHaveLength(1)
      expect(ctx.scripted.requests).toHaveLength(0)
      expect(ctx.engine.store.get(result.runID)).toMatchObject({ model: other.model.id })
      expect(() => setup([], { agents: Agent.registry([{ ...reader, model: "missing" }]) })).toThrow("unknown model")
    })

    test("an agent's rules win over the base ruleset for the keys they set", async () => {
      const trusting = { ...assistant, permission: { write_file: "allow" as const } }
      const ctx = setup([write, { text: "Written." }], { agents: Agent.registry([trusting]) })
      const result = await ctx.engine.run({ task: "write" })
      expect(result.status).toBe("completed")
      expect(ctx.files.get("r.md")).toBe("# hi")
      expect(ctx.events.some((event) => event.type === "permission.asked")).toBe(false)

      // The same base ruleset still asks for an agent with no rules of its own.
      const asking = setup([write, { text: "Written." }])
      const asked = new Promise<void>((resolve) =>
        asking.engine.subscribeAll((event) => {
          if (event.type !== "permission.asked") return
          asking.engine.permission.reply(event.request.id, "reject")
          resolve()
        }),
      )
      await asking.engine.run({ task: "write" })
      await asked
    })

    test("an always with remember outlives the run for the same agent only", async () => {
      const other = { ...assistant, name: "other" }
      const ctx = setup([write, { text: "1" }, write, { text: "2" }, write, { text: "3" }], {
        agents: Agent.registry([assistant, other]),
      })
      let asked = 0
      ctx.engine.subscribeAll((event) => {
        if (event.type !== "permission.asked") return
        asked += 1
        ctx.engine.permission.reply(event.request.id, "always", undefined, true)
      })
      await ctx.engine.run({ task: "write", agent: "assistant" })
      expect(ctx.engine.store.savedRules()).toMatchObject([{ agent: "assistant", tool: "write_file", pattern: "r.md" }])
      await ctx.engine.run({ task: "write", agent: "assistant" })
      expect(asked).toBe(1)
      await ctx.engine.run({ task: "write", agent: "other" })
      expect(asked).toBe(2)
    })

    test("summaries list what clients may know", () => {
      const ctx = setup([], { agents: Agent.registry([assistant, reader]) })
      expect(ctx.engine.summaries()).toEqual([
        {
          name: "assistant",
          description: "Does tasks.",
          mode: "primary",
          model: "scripted",
          tools: ["list_files", "write_file"],
        },
        { name: "reader", description: "Only lists files.", mode: "primary", model: "scripted", tools: ["list_files"] },
      ])
    })
  })
})
