import { describe, expect, test } from "bun:test"

import type { Event } from "@xone/contracts/event"
import type { Run } from "@xone/contracts/run"

import { Agent } from "../src/agent"
import { Engine } from "../src/engine"
import { Loop } from "../src/loop"
import { Prompts } from "../src/prompts"
import { ScriptedModel } from "../src/model/scripted"
import { Store } from "../src/store"
import { equip, type Template, testTools } from "./lib/tools"

const assistant: Template = {
  name: "assistant",
  description: "Does tasks.",
  prompt: "You help.",
  tools: "*",
  maxSteps: 5,
}

function setup(
  script: ScriptedModel.Reply[],
  { agents = [assistant], ...options }: Partial<Omit<Engine.Options, "agents">> & { agents?: Template[] } = {},
) {
  const scripted = ScriptedModel.create(script)
  const tools = testTools()
  const engine = Engine.create({
    model: scripted.model,
    agents: Agent.registry(equip(agents, tools.list)),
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
  test("blank prompts use the default before recalled memory", async () => {
    const ctx = setup([{ text: "ok" }], {
      agents: [{ ...assistant, prompt: "" }],
      memory: async () => ["Prefers concise answers"],
    })
    await ctx.engine.run({ task: "hello" })
    expect(ctx.scripted.requests[0]?.messages[0]?.content).toContain(
      `${Prompts.DEFAULT_SYSTEM}\n\n${Prompts.memory(["Prefers concise answers"])}`,
    )
  })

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
    expect(await ctx.engine.store.get(result.runID)).toMatchObject({ status: "completed", usage: { total: 30 } })
  })

  test("start returns at once; subscribe replays, then follows live", async () => {
    const ctx = setup([write, { text: "Written." }])
    const info = await ctx.engine.start({ task: "write" })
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
    await ctx.engine.subscribe(info.id, 4, (event) => late.push(event.type))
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
    const info = await ctx.engine.start({ task: "write" })
    ctx.engine.subscribe(info.id, 0, (event) => event.type === "permission.asked" && ctx.engine.cancel(info.id))
    await new Promise<void>((resolve) => ctx.engine.subscribeAll((event) => event.type === "run.finished" && resolve()))
    expect((await ctx.engine.store.get(info.id))?.status).toBe("aborted")
    expect(ctx.engine.permission.list()).toEqual([])
  })

  test("a run stops accepting cancellation before terminal persistence", async () => {
    const memory = Store.memory()
    const entered = Promise.withResolvers<string>()
    const release = Promise.withResolvers<void>()
    const store: Store.Store = {
      ...memory,
      async finish(runID, owner, outcome) {
        entered.resolve(runID)
        await release.promise
        return memory.finish(runID, owner, outcome)
      },
    }
    const { engine } = setup([{ text: "Done." }], { store })
    const done = engine.run({ task: "finish" })
    const runID = await entered.promise
    const wasActive = engine.isActive(runID)
    const cancelled = engine.cancel(runID)
    release.resolve()

    expect(wasActive).toBe(true)
    expect(cancelled).toBe(false)
    expect(await done).toMatchObject({ status: "completed", answer: "Done." })
    expect(await store.get(runID)).toMatchObject({ status: "completed" })
  })

  test("stops at the step limit, and a failing model ends the run as failed", async () => {
    const loop = { calls: [{ name: "list_files", arguments: {} }] }
    expect(
      (
        await setup([loop, loop], { agents: [{ ...assistant, maxSteps: 2 }] }).engine.run({
          task: "loop",
        })
      ).status,
    ).toBe("max_steps")
    const failing = setup([])
    expect((await failing.engine.run({ task: "x" })).status).toBe("failed")
    expect(failing.events.some((event) => event.type === "run.failed")).toBe(true)
  })

  test("active runs keep their start settings while new runs use the current snapshot", async () => {
    const store = Store.memory()
    const firstStarted = Promise.withResolvers<void>()
    const releaseFirst = Promise.withResolvers<void>()
    const oldScripted = ScriptedModel.create([{ text: "old done." }])
    const newScripted = ScriptedModel.create([{ text: "new done." }])
    const oldModel = {
      id: "old",
      async generate(request: Parameters<typeof oldScripted.model.generate>[0]) {
        firstStarted.resolve()
        await releaseFirst.promise
        return oldScripted.model.generate(request)
      },
    }
    let current: Engine.Behavior = {
      model: oldModel,
      ruleset: { "*": "allow" },
      permissionTimeoutMs: 60_000,
    }
    const engine = Engine.create({
      settings: () => current,
      agents: Agent.registry([
        Agent.define({ name: "assistant", description: "Does tasks.", prompt: "You help.", tools: [] }),
      ]),
      store,
    })
    const firstResult = engine.run({ task: "first" })
    await firstStarted.promise
    current = { ...current, model: { ...newScripted.model, id: "new" } }
    const second = await engine.run({ task: "second" })
    expect(second).toMatchObject({ status: "completed", answer: "new done." })
    expect(engine.model.id).toBe("new")
    releaseFirst.resolve()
    const first = await firstResult
    expect(first).toMatchObject({ status: "completed", answer: "old done." })
    expect(await store.get(first.runID)).toMatchObject({ model: "old" })
    expect(await store.get(second.runID)).toMatchObject({ model: "new" })
  })

  test("recover closes runs whose process died", async () => {
    const store = Store.memory()
    await store.create({
      id: "run_dead",
      task: "t",
      agentID: "assistant",
      agent: "assistant",
      model: "m",
      owner: "proc_dead",
    })
    const ctx = setup([], { store })
    expect(await ctx.engine.recover()).toEqual({ resumed: [], interrupted: ["run_dead"] })
    expect((await store.get("run_dead"))?.status).toBe("interrupted")
    expect((await store.events("run_dead")).at(-1)).toMatchObject({ type: "run.finished", status: "interrupted" })
  })

  test("recover verifies dependencies only for orphans it will resume", async () => {
    const store = Store.memory()
    let recoverCalls = 0
    const base = Agent.registry([
      Agent.define({ name: "assistant", description: "Does tasks.", prompt: "You help.", tools: [] }),
    ])
    const registry: Agent.Registry = {
      ...base,
      recover() {
        recoverCalls += 1
        return { errors: [{ path: ["pins", 0, "definitionHash"], message: "incompatible" }] }
      },
    }
    const engine = Engine.create({
      model: ScriptedModel.create([]).model,
      agents: registry,
      store,
      ruleset: { "*": "allow" },
      permissionTimeoutMs: 60_000,
    })
    const checkpoint = {
      messages: [{ role: "user" as const, content: "resume" }],
      steps: 0,
      toolCalls: 0,
      toolErrors: 0,
      usage: { input: 0, output: 0, total: 0, cached: 0, cost: 0 },
    }
    const orphan = async (id: string, options: { checkpoint?: boolean; parentRunID?: string } = {}) => {
      await store.create({
        id,
        task: "t",
        agentID: "assistant",
        agent: "assistant",
        model: "m",
        owner: "proc_dead",
        ...(options.parentRunID ? { parentRunID: options.parentRunID } : {}),
      })
      if (options.checkpoint !== false) await store.checkpoint(id, checkpoint)
    }

    await orphan("run_no_resume")
    expect(await engine.recover({ resume: false })).toEqual({ resumed: [], interrupted: ["run_no_resume"] })
    expect(recoverCalls).toBe(0)

    await orphan("run_no_checkpoint", { checkpoint: false })
    await orphan("run_subagent", { parentRunID: "run_parent" })
    const skipped = await engine.recover({ resume: true })
    expect(skipped.interrupted.sort()).toEqual(["run_no_checkpoint", "run_subagent"])
    expect(skipped.resumed).toEqual([])
    expect(recoverCalls).toBe(0)

    await orphan("run_pinned")
    const refused = await engine.recover({ resume: true })
    expect(refused.resumed).toEqual([])
    expect(refused.refused).toEqual([
      { runID: "run_pinned", errors: [{ path: ["pins", 0, "definitionHash"], message: "incompatible" }] },
    ])
    expect(recoverCalls).toBe(1)
    expect((await store.get("run_pinned"))?.status).toBe("failed")

    const exhaustedStore = Store.memory()
    const exhausted = Engine.create({
      model: ScriptedModel.create([]).model,
      agents: registry,
      store: exhaustedStore,
      ruleset: { "*": "allow" },
      permissionTimeoutMs: 60_000,
      maxResumes: 0,
    })
    await exhaustedStore.create({
      id: "run_exhausted",
      task: "t",
      agentID: "assistant",
      agent: "assistant",
      model: "m",
      owner: "proc_dead",
    })
    await exhaustedStore.checkpoint("run_exhausted", checkpoint)
    expect(await exhausted.recover({ resume: true })).toEqual({ resumed: [], interrupted: ["run_exhausted"] })
    expect(recoverCalls).toBe(1)
  })

  test("records the agent's part pins on the run record", async () => {
    const parts: Run.PartPin[] = [
      { kind: "agent", id: "assistant", version: 3, hash: "a".repeat(64) },
      { kind: "prompt", id: "prm_00000000-0000-7000-8000-000000000001", version: 1, hash: "b".repeat(64) },
      { kind: "skill", id: "skl_00000000-0000-7000-8000-000000000001", version: 2, hash: "c".repeat(64) },
      { kind: "policy", id: "pol_00000000-0000-7000-8000-000000000001", version: 4, hash: "d".repeat(64) },
    ]
    const ctx = setup([{ text: "Done." }], { agents: [{ ...assistant, parts }] })
    const result = await ctx.engine.run({ task: "hi" })
    expect((await ctx.engine.store.get(result.runID))?.parts).toEqual(parts)
  })

  test("recover hands the run's part pins to the registry for recompilation", async () => {
    const store = Store.memory()
    const base = Agent.registry([
      Agent.define({ name: "assistant", description: "Does tasks.", prompt: "You help.", tools: [] }),
    ])
    const seen: { parts?: Run.PartPin[] }[] = []
    const registry: Agent.Registry = {
      ...base,
      recover(input) {
        seen.push(input)
        return { errors: [{ path: ["parts", 0, "hash"], message: "incompatible" }] }
      },
    }
    const engine = Engine.create({
      model: ScriptedModel.create([]).model,
      agents: registry,
      store,
      ruleset: { "*": "allow" },
      permissionTimeoutMs: 60_000,
    })
    const parts: Run.PartPin[] = [{ kind: "agent", id: "assistant", version: 1, hash: "e".repeat(64) }]
    await store.create({
      id: "run_parts",
      task: "t",
      agentID: "assistant",
      agent: "assistant",
      model: "m",
      owner: "proc_dead",
      parts,
    })
    await store.checkpoint("run_parts", {
      messages: [{ role: "user", content: "resume" }],
      steps: 0,
      toolCalls: 0,
      toolErrors: 0,
      usage: { input: 0, output: 0, total: 0, cached: 0, cost: 0 },
    })
    const recovered = await engine.recover({ resume: true })
    expect(seen[0]?.parts).toEqual(parts)
    expect(recovered).toMatchObject({
      refused: [
        {
          runID: "run_parts",
          errors: [{ path: ["parts", 0, "hash"], message: "incompatible" }],
        },
      ],
    })
  })

  test("the agent's budget reaches the loop", async () => {
    const budgeted = { ...assistant, budget: { maxTokens: 500 } }
    const priced = setup(
      [{ calls: [{ name: "list_files", arguments: {} }], usage: { input: 1000, output: 0, total: 1000 } }],
      {
        agents: [budgeted],
      },
    )
    expect((await priced.engine.run({ task: "go" })).status).toBe("budget_exceeded")
  })

  test("the agent's cost budget stops work with a cost budget event", async () => {
    const budgeted = { ...assistant, budget: { maxCost: 0.5 } }
    const priced = setup(
      [
        {
          calls: [{ name: "list_files", arguments: {} }],
          usage: { input: 1000, output: 500, total: 1500, cached: 0, cost: 1 },
        },
      ],
      { agents: [budgeted] },
    )
    const result = await priced.engine.run({ task: "go" })
    expect(result.status).toBe("budget_exceeded")
    expect(priced.events.find((event) => event.type === "budget.exceeded")).toMatchObject({
      step: 1,
      limit: "cost",
      used: 1,
      max: 0.5,
    })
  })

  test("a user cost quota stops the run at start before any model call", async () => {
    const store = Store.memory()
    await store.create({
      id: "run_old",
      task: "t",
      agentID: "assistant",
      agent: "assistant",
      model: "m",
      owner: "proc_old",
      userID: "usr_alice",
    })
    await store.finish("run_old", "proc_old", {
      status: "completed",
      answer: "ok",
      steps: 1,
      toolCalls: 0,
      toolErrors: 0,
      usage: { input: 1, output: 1, total: 2, cached: 0, cost: 1 },
      messages: [],
    })
    const ctx = setup([], { store, quotas: { user: { daily: 0.5 }, agent: {} } })
    const result = await ctx.engine.run({ task: "go", userID: "usr_alice" })
    expect(result.status).toBe("budget_exceeded")
    expect(ctx.scripted.requests).toHaveLength(0)
    expect(ctx.events.find((event) => event.type === "budget.exceeded")).toMatchObject({
      step: 0,
      limit: "quota",
      used: 1,
      max: 0.5,
    })
  })

  test("an agent cost quota stops the run between steps before running tools", async () => {
    const ctx = setup(
      [
        {
          calls: [{ name: "list_files", arguments: {} }],
          usage: { input: 100, output: 50, total: 150, cached: 0, cost: 1 },
        },
      ],
      { quotas: { user: {}, agent: { daily: 0.5 } } },
    )
    const result = await ctx.engine.run({ task: "go" })
    expect(result.status).toBe("budget_exceeded")
    expect(result.steps).toBe(1)
    expect(ctx.events.some((event) => event.type === "tool.called")).toBe(false)
    expect(ctx.events.find((event) => event.type === "budget.exceeded")).toMatchObject({
      step: 1,
      limit: "quota",
      used: 1,
      max: 0.5,
    })
  })

  describe("agents", () => {
    const reader: Template = {
      name: "reader",
      description: "Only lists files.",
      prompt: "Read only.",
      tools: ["list_files"],
      maxSteps: 3,
    }
    const finish = { text: "Done." }

    test("starts the default agent, and records the agent and a parent run", async () => {
      const ctx = setup([finish, finish])
      const parent = await ctx.engine.run({ task: "a" })
      const child = await ctx.engine.run({ task: "b", parentRunID: parent.runID })
      expect(await ctx.engine.store.get(parent.runID)).toMatchObject({ agent: "assistant", parentRunID: null })
      expect(await ctx.engine.store.get(child.runID)).toMatchObject({ agent: "assistant", parentRunID: parent.runID })
    })

    test("records the user who started a run, and a child run carries its parent's user", async () => {
      const ctx = setup([finish, finish])
      const parent = await ctx.engine.run({ task: "a", userID: "usr_alice" })
      const child = await ctx.engine.run({ task: "b", parentRunID: parent.runID, userID: "usr_bob" })
      expect(await ctx.engine.store.get(parent.runID)).toMatchObject({ userID: "usr_alice" })
      expect(await ctx.engine.store.get(child.runID)).toMatchObject({ userID: "usr_alice" })
    })

    test("run.started names the agent that ran", async () => {
      const ctx = setup([finish], { agents: [assistant, reader] })
      await ctx.engine.run({ task: "x", agentID: "reader" })
      expect(ctx.events[0]).toMatchObject({ type: "run.started", agent: "reader" })
    })

    test("an unknown agent is a clear error and starts nothing", async () => {
      const ctx = setup([])
      await expect(ctx.engine.start({ task: "x", agentID: "nobody" })).rejects.toThrow("Unknown agent 'nobody'")
      expect(await ctx.engine.store.list()).toEqual([])
    })

    test("an agent sees only its tools; the others are unknown to the model", async () => {
      const ctx = setup([{ calls: [{ name: "write_file", arguments: { filename: "r.md", content: "x" } }] }, finish], {
        agents: [reader],
      })
      const result = await ctx.engine.run({ task: "write", agentID: "reader" })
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
      const ctx = setup([loop, loop, loop, loop], { agents: [{ ...reader, maxSteps: 1 }] })
      expect(await ctx.engine.run({ task: "x" })).toMatchObject({ status: "max_steps", steps: 1 })
    })

    test("an agent's rules win over the base ruleset for the keys they set", async () => {
      const trusting = { ...assistant, permission: { write_file: "allow" as const } }
      const ctx = setup([write, { text: "Written." }], { agents: [trusting] })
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
      const other = { ...assistant, id: "other", name: "other" }
      const ctx = setup([write, { text: "1" }, write, { text: "2" }, write, { text: "3" }], {
        agents: [assistant, other],
      })
      let asked = 0
      ctx.engine.subscribeAll((event) => {
        if (event.type !== "permission.asked") return
        asked += 1
        ctx.engine.permission.reply(event.request.id, "always", undefined, true)
      })
      await ctx.engine.run({ task: "write", agentID: "assistant" })
      expect(await ctx.engine.store.savedRules()).toMatchObject([
        { agentID: "assistant", tool: "write_file", pattern: "r.md" },
      ])
      await ctx.engine.run({ task: "write", agentID: "assistant" })
      expect(asked).toBe(1)
      await ctx.engine.run({ task: "write", agentID: "other" })
      expect(asked).toBe(2)
    })

    test("summaries list what clients may know", () => {
      const ctx = setup([], { agents: [assistant, reader] })
      expect(ctx.engine.summaries()).toEqual([
        {
          id: "assistant",
          name: "assistant",
          description: "Does tasks.",
          mode: "primary",
          model: "scripted",
          tools: ["list_files", "write_file"],
        },
        {
          id: "reader",
          name: "reader",
          description: "Only lists files.",
          mode: "primary",
          model: "scripted",
          tools: ["list_files"],
        },
      ])
    })

    test("settings receive the agent so a selected provider runs a different model", async () => {
      const fallback = ScriptedModel.create([{ text: "default answer" }])
      const selected = ScriptedModel.create([{ text: "provider answer" }])
      const defaultModel = { ...fallback.model, id: "default-model" }
      const providerModel = { ...selected.model, id: "provider-model" }
      const agents = Agent.registry([
        Agent.define({ name: "plain", description: "Plain.", prompt: "Help.", tools: [] }),
        Agent.define({
          name: "special",
          description: "Uses a provider.",
          prompt: "Help.",
          tools: [],
          provider: "prv_00000000-0000-7000-8000-000000000001",
        }),
      ])
      const engine = Engine.create({
        settings: (agent) => ({
          model: agent?.provider ? providerModel : defaultModel,
          ruleset: { "*": "allow" },
          permissionTimeoutMs: 60_000,
        }),
        agents,
        store: Store.memory(),
      })
      expect(engine.model.id).toBe("default-model")
      expect(engine.modelFor(agents.get("special")!).id).toBe("provider-model")
      expect(engine.summaries().map((summary) => summary.model)).toEqual(["default-model", "provider-model"])

      const run = await engine.run({ task: "hi", agentID: "special" })
      expect(run.status).toBe("completed")
      expect(run.answer).toBe("provider answer")
      expect(await engine.store.get(run.runID)).toMatchObject({ model: "provider-model" })
      const events = await engine.store.events(run.runID)
      expect(events[0]).toMatchObject({ type: "run.started", model: "provider-model" })
      expect(selected.requests).toHaveLength(1)
      expect(fallback.requests).toHaveLength(0)
    })

    test("a subagent without a provider uses the default model, not its parent's provider model", async () => {
      const parentScripted = ScriptedModel.create([
        { calls: [{ name: "task", arguments: { agent: "child", description: "work", prompt: "do" } }] },
        { text: "parent answer" },
      ])
      const childScripted = ScriptedModel.create([{ text: "child answer" }])
      const defaultModel = { ...childScripted.model, id: "default-model" }
      const providerModel = { ...parentScripted.model, id: "provider-model" }
      const agents = Agent.registry([
        Agent.define({
          name: "lead",
          description: "Leads.",
          prompt: "Lead.",
          tools: [],
          provider: "prv_00000000-0000-7000-8000-000000000001",
          subagents: ["child"],
        }),
        Agent.define({ name: "child", description: "Child.", prompt: "Help.", tools: [], mode: "subagent" }),
      ])
      const engine = Engine.create({
        settings: (agent) => ({
          model: agent?.provider ? providerModel : defaultModel,
          ruleset: { "*": "allow" },
          permissionTimeoutMs: 60_000,
        }),
        agents,
        store: Store.memory(),
      })

      const run = await engine.run({ task: "go", agentID: "lead" })
      expect(run.status).toBe("completed")
      expect(run.answer).toBe("parent answer")
      expect(await engine.store.get(run.runID)).toMatchObject({ model: "provider-model" })
      const events = await engine.store.events(run.runID)
      const started = events.find((event) => event.type === "subagent.started")
      if (!started || started.type !== "subagent.started") throw new Error("missing subagent.started event")
      expect(await engine.store.get(started.childRunID)).toMatchObject({
        agent: "child",
        model: "default-model",
      })
      expect(parentScripted.requests).toHaveLength(2)
      expect(childScripted.requests).toHaveLength(1)
    })
  })
})
