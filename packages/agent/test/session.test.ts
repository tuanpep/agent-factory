import { describe, expect, test } from "bun:test"
import { z } from "zod"

import type { Event } from "@xone/contracts/event"

import { Agent } from "../src/agent"
import { Engine } from "../src/engine"
import { Loop } from "../src/loop"
import type { Model } from "../src/model"
import { ScriptedModel } from "../src/model/scripted"
import { Store } from "../src/store"
import { Tool } from "../src/tool"
import { testTools } from "./lib/tools"

const assistant = Agent.define({
  name: "assistant",
  description: "Does tasks.",
  prompt: "You help.",
  tools: testTools().list,
  maxSteps: 5,
})
const other = Agent.define({ name: "other", description: "Another.", prompt: "Other.", tools: [], maxSteps: 5 })

function setup(script: ScriptedModel.Reply[], wrap: (model: Model.Info) => Model.Info = (model) => model) {
  const scripted = ScriptedModel.create(script)
  const engine = Engine.create({
    model: wrap(scripted.model),
    agents: Agent.registry([assistant, other]),
    store: Store.memory(),
    ruleset: { "*": "allow" },
    permissionTimeoutMs: 60_000,
  })
  return { engine, scripted }
}

function finished(engine: Engine.Engine, runID: string) {
  return new Promise<Event.Info>((resolve) =>
    engine.subscribe(runID, 0, (event) => {
      if (event.type === "run.finished") resolve(event)
    }),
  )
}

describe("sessions", () => {
  test("a follow-up run starts from the previous run's conversation", async () => {
    const ctx = setup([{ text: "Four." }, { text: "Eight." }])
    const session = ctx.engine.createSession()
    expect(session).toMatchObject({ agent: "assistant", title: Engine.DEFAULT_TITLE, lastRunID: null })

    const first = await ctx.engine.run({ task: "What is 2+2?", sessionID: session.id })
    const second = await ctx.engine.run({ task: "Double it", sessionID: session.id })

    const request = ctx.scripted.requests[1]!.messages
    expect(request.map((message) => message.role)).toEqual(["system", "user", "assistant", "user"])
    expect(request.map((message) => message.content)).toEqual(["You help.", "What is 2+2?", "Four.", "Double it"])
    expect(ctx.engine.getSession(session.id)).toMatchObject({ lastRunID: second.runID })
    expect(ctx.engine.sessionRuns(session.id).map((run) => run.id)).toEqual([first.runID, second.runID])
    expect(ctx.engine.store.get(second.runID)).toMatchObject({ sessionID: session.id })
  })

  test("the first task names a session that has the default title, cut to 80 characters", async () => {
    const ctx = setup([{ text: "ok" }, { text: "ok" }])
    const session = ctx.engine.createSession()
    await ctx.engine.run({ task: `${"word ".repeat(30)}\nend`, sessionID: session.id })
    const title = ctx.engine.getSession(session.id)!.title
    expect(title).toHaveLength(80)
    expect(title.startsWith("word word")).toBe(true)

    await ctx.engine.run({ task: "second", sessionID: session.id })
    expect(ctx.engine.getSession(session.id)!.title).toBe(title)

    const named = ctx.engine.createSession({ title: "Mine" })
    expect(named.title).toBe("Mine")
  })

  test("a session keeps its agent; naming another is an error", () => {
    const ctx = setup([])
    const session = ctx.engine.createSession({ agentID: "other" })
    expect(() => ctx.engine.start({ task: "t", sessionID: session.id, agentID: "assistant" })).toThrow(
      Engine.ConflictError,
    )
    expect(ctx.engine.start({ task: "t", sessionID: session.id, agentID: "other" }).agent).toBe("other")
    expect(() => ctx.engine.createSession({ agentID: "nope" })).toThrow(Engine.UnknownError)
    expect(() => ctx.engine.start({ task: "t", sessionID: "session_missing" })).toThrow(Engine.UnknownError)
  })

  test("a session's run starts only after the previous one finished", async () => {
    const ctx = setup([{ text: "one" }, { text: "two" }])
    const session = ctx.engine.createSession()
    const first = ctx.engine.start({ task: "a", sessionID: session.id })
    expect(() => ctx.engine.start({ task: "b", sessionID: session.id })).toThrow("wait for the previous run")
    await finished(ctx.engine, first.id)
    expect(ctx.engine.start({ task: "b", sessionID: session.id }).sessionID).toBe(session.id)
  })

  test("listSessions is newest first", async () => {
    const ctx = setup([{ text: "ok" }])
    const a = ctx.engine.createSession({ title: "a" })
    const b = ctx.engine.createSession({ title: "b" })
    expect(ctx.engine.listSessions().map((session) => session.id)).toEqual([b.id, a.id])
    await Bun.sleep(5)
    await ctx.engine.run({ task: "x", sessionID: a.id })
    expect(ctx.engine.listSessions().map((session) => session.id)).toEqual([a.id, b.id])
  })
})

describe("ephemeral events", () => {
  test("text deltas reach subscribers but are never stored", async () => {
    const withStream = (model: Model.Info): Model.Info => ({
      ...model,
      stream: async (request, onDelta) => {
        const response = await model.generate(request)
        onDelta(response.message.content ?? "")
        return response
      },
    })
    const ctx = setup([{ text: "Hello" }], withStream)
    const seen: Event.Streamed[] = []
    ctx.engine.subscribeAll((event) => seen.push(event))
    const result = await ctx.engine.run({ task: "hi" })

    expect(seen.filter((event) => event.type === "text.delta")).toEqual([
      { runID: result.runID, type: "text.delta", step: 1, delta: "Hello" },
    ])
    expect(ctx.engine.store.events(result.runID).map((event) => String(event.type))).not.toContain("text.delta")
  })
})

describe("recover", () => {
  const messages: Model.Message[] = [
    { role: "system", content: "You help." },
    { role: "user", content: "Add things" },
    { role: "assistant", content: "Thinking." },
  ]
  const checkpoint = { messages, steps: 1, toolCalls: 0, toolErrors: 0, usage: { input: 10, output: 5, total: 15 } }

  function orphan(store: Store.Store, withCheckpoint: boolean) {
    store.create({
      id: "run_dead",
      task: "Add things",
      agentID: "assistant",
      agent: "assistant",
      model: "scripted",
      owner: "proc_dead",
    })
    store.append("run_dead", { type: "run.started", task: "Add things", agent: "assistant", model: "scripted" })
    if (withCheckpoint) store.checkpoint("run_dead", checkpoint)
  }

  test("with resume, an orphan with a checkpoint continues from it", async () => {
    const scripted = ScriptedModel.create([{ text: "All done." }])
    const store = Store.memory()
    orphan(store, true)
    const engine = Engine.create({
      model: scripted.model,
      agents: Agent.registry([assistant]),
      store,
      ruleset: { "*": "allow" },
      permissionTimeoutMs: 60_000,
      owner: "proc_new",
    })
    expect(engine.recover({ resume: true })).toEqual({ resumed: ["run_dead"], interrupted: [] })
    expect(engine.isActive("run_dead")).toBe(true)

    const done = await finished(engine, "run_dead")
    expect(done).toMatchObject({ status: "completed", answer: "All done.", steps: 2 })
    expect(scripted.requests[0]!.messages.slice(0, 3)).toEqual(messages)
    expect(store.orphans(Date.now())).toEqual([])
    expect(store.get("run_dead")).toMatchObject({ status: "completed" })
    // The loop does not announce the run a second time; it records the resume instead.
    expect(store.events("run_dead").filter((event) => event.type === "run.started")).toHaveLength(1)
    expect(store.events("run_dead").find((event) => event.type === "run.resumed")).toMatchObject({
      fromStep: 1,
      interruptedCalls: [],
    })
  })

  test("with resume, an orphan without a checkpoint is interrupted", () => {
    const store = Store.memory()
    orphan(store, false)
    const ctx = setup([])
    const engine = Engine.create({
      model: ctx.scripted.model,
      agents: Agent.registry([assistant]),
      store,
      ruleset: { "*": "allow" },
      permissionTimeoutMs: 60_000,
    })
    expect(engine.recover({ resume: true })).toEqual({ resumed: [], interrupted: ["run_dead"] })
    expect(store.get("run_dead")?.status).toBe("interrupted")
  })

  test("without resume, a checkpoint does not keep the run alive", () => {
    const store = Store.memory()
    orphan(store, true)
    const ctx = setup([])
    const engine = Engine.create({
      model: ctx.scripted.model,
      agents: Agent.registry([assistant]),
      store,
      ruleset: { "*": "allow" },
      permissionTimeoutMs: 60_000,
    })
    expect(engine.recover().interrupted).toEqual(["run_dead"])
    expect(store.messages("run_dead")).toEqual(messages)
  })

  test("a run is not resumed again once it has been resumed maxResumes times", () => {
    const store = Store.memory()
    orphan(store, true)
    Array.from({ length: 3 }, () =>
      store.append("run_dead", { type: "run.resumed", fromStep: 1, interruptedCalls: [] }),
    )
    const engine = Engine.create({
      model: ScriptedModel.create([]).model,
      agents: Agent.registry([assistant]),
      store,
      ruleset: { "*": "allow" },
      permissionTimeoutMs: 60_000,
      maxResumes: 3,
    })
    expect(engine.recover({ resume: true })).toEqual({ resumed: [], interrupted: ["run_dead"] })
    expect(store.get("run_dead")).toMatchObject({ status: "interrupted", answer: expect.stringContaining("4 times") })
  })

  test("a live lease keeps another process's runs; once it expires they are recovered", () => {
    const store = Store.memory()
    let clock = 1_000_000
    store.create({ id: "run_live", task: "t", agentID: "assistant", agent: "assistant", model: "m", owner: "proc_a" })
    store.heartbeat("proc_a", clock)
    const engine = Engine.create({
      model: ScriptedModel.create([]).model,
      agents: Agent.registry([assistant]),
      store,
      ruleset: { "*": "allow" },
      permissionTimeoutMs: 60_000,
      owner: "proc_b",
      leaseMs: 30_000,
      now: () => clock,
    })
    clock += 20_000
    expect(engine.recover()).toEqual({ resumed: [], interrupted: [] })
    clock += 20_000
    expect(engine.recover()).toEqual({ resumed: [], interrupted: ["run_live"] })
    // The engine's own lease is renewed by recover, so its runs are never taken for orphans.
    expect(store.orphans(clock - 30_000)).toEqual([])
  })

  test("a crash mid-step resumes with the finished results and interrupts only the running call", async () => {
    // A tool that never returns stands in for the call that was running when the process died.
    const hang = Tool.define({
      name: "wait",
      description: "Waits.",
      parameters: { type: "object", properties: {}, required: [], additionalProperties: false },
      input: z.object({}),
      execute: () => new Promise<string>(() => {}),
    })
    const agentWith = (tools: Tool.Info[]) =>
      Agent.define({ name: "assistant", description: "Does tasks.", prompt: "You help.", tools, maxSteps: 5 })
    const store = Store.memory()
    const before = testTools()
    const first = ScriptedModel.create([
      {
        calls: [
          { name: "write_file", arguments: { filename: "a.md", content: "A" } },
          { name: "wait", arguments: {} },
        ],
      },
    ])
    const dying = Engine.create({
      model: first.model,
      agents: Agent.registry([agentWith([...before.list, hang])]),
      store,
      ruleset: { "*": "allow" },
      permissionTimeoutMs: 60_000,
      owner: "proc_dying",
    })
    const info = dying.start({ task: "Write and wait" })
    await new Promise<void>((resolve) =>
      dying.subscribe(info.id, 0, (event) => {
        if (event.type === "tool.called" && event.tool === "wait") resolve()
      }),
    )
    expect(before.files.get("a.md")).toBe("A")

    // Another process takes over once the dying one's lease has expired.
    const after = testTools()
    const second = ScriptedModel.create([{ text: "Done." }])
    const engine = Engine.create({
      model: second.model,
      agents: Agent.registry([agentWith([...after.list, hang])]),
      store,
      ruleset: { "*": "allow" },
      permissionTimeoutMs: 60_000,
      owner: "proc_next",
      now: () => Date.now() + 60_000,
    })
    expect(engine.recover({ resume: true })).toEqual({ resumed: [info.id], interrupted: [] })
    const done = await finished(engine, info.id)

    expect(done).toMatchObject({ status: "completed", answer: "Done.", steps: 2, toolCalls: 2, toolErrors: 1 })
    // The model was not asked again for step 1, and write_file did not run a second time.
    expect(first.requests).toHaveLength(1)
    expect(second.requests).toHaveLength(1)
    expect(after.files.has("a.md")).toBe(false)
    expect(second.requests[0]!.messages.slice(-2)).toEqual([
      { role: "tool", callID: "call_1_0", content: "ok" },
      { role: "tool", callID: "call_1_1", content: Loop.INTERRUPTED },
    ])
    const events = store.events(info.id)
    expect(events.find((event) => event.type === "run.resumed")).toMatchObject({
      fromStep: 1,
      interruptedCalls: ["call_1_1"],
    })
    expect(events.filter((event) => event.type === "tool.finished").map((event) => event.callID)).toEqual([
      "call_1_0",
      "call_1_1",
    ])
  })
})
