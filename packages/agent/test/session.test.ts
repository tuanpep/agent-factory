import { describe, expect, test } from "bun:test"

import type { Event } from "@xone/contracts/event"

import { Agent } from "../src/agent"
import { Engine } from "../src/engine"
import type { Model } from "../src/model"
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
const other = Agent.define({ name: "other", description: "Another.", prompt: "Other.", tools: "*", maxSteps: 5 })

function setup(script: ScriptedModel.Reply[], wrap: (model: Model.Info) => Model.Info = (model) => model) {
  const scripted = ScriptedModel.create(script)
  const engine = Engine.create({
    model: wrap(scripted.model),
    tools: testTools().tools,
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
    const session = ctx.engine.createSession({ agent: "other" })
    expect(() => ctx.engine.start({ task: "t", sessionID: session.id, agent: "assistant" })).toThrow(
      Engine.ConflictError,
    )
    expect(ctx.engine.start({ task: "t", sessionID: session.id, agent: "other" }).agent).toBe("other")
    expect(() => ctx.engine.createSession({ agent: "nope" })).toThrow(Engine.UnknownError)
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
    store.create({ id: "run_dead", task: "Add things", agent: "assistant", model: "scripted", owner: 999_999 })
    store.append("run_dead", { type: "run.started", task: "Add things", agent: "assistant", model: "scripted" })
    if (withCheckpoint) store.checkpoint("run_dead", checkpoint)
  }

  test("with resume, an orphan with a checkpoint continues from it", async () => {
    const scripted = ScriptedModel.create([{ text: "All done." }])
    const store = Store.memory()
    orphan(store, true)
    const engine = Engine.create({
      model: scripted.model,
      tools: testTools().tools,
      agents: Agent.registry([assistant]),
      store,
      ruleset: { "*": "allow" },
      permissionTimeoutMs: 60_000,
      owner: 4242,
    })
    expect(engine.recover(() => false, { resume: true })).toEqual({ resumed: ["run_dead"], interrupted: [] })
    expect(engine.isActive("run_dead")).toBe(true)

    const done = await finished(engine, "run_dead")
    expect(done).toMatchObject({ status: "completed", answer: "All done.", steps: 2 })
    expect(scripted.requests[0]!.messages.slice(0, 3)).toEqual(messages)
    expect(store.orphans((owner) => owner !== 4242)).toEqual([])
    expect(store.get("run_dead")).toMatchObject({ status: "completed" })
    // The loop does not announce the run a second time.
    expect(store.events("run_dead").filter((event) => event.type === "run.started")).toHaveLength(1)
  })

  test("with resume, an orphan without a checkpoint is interrupted", () => {
    const store = Store.memory()
    orphan(store, false)
    const ctx = setup([])
    const engine = Engine.create({
      model: ctx.scripted.model,
      tools: testTools().tools,
      agents: Agent.registry([assistant]),
      store,
      ruleset: { "*": "allow" },
      permissionTimeoutMs: 60_000,
    })
    expect(engine.recover(() => false, { resume: true })).toEqual({ resumed: [], interrupted: ["run_dead"] })
    expect(store.get("run_dead")?.status).toBe("interrupted")
  })

  test("without resume, a checkpoint does not keep the run alive", () => {
    const store = Store.memory()
    orphan(store, true)
    const ctx = setup([])
    const engine = Engine.create({
      model: ctx.scripted.model,
      tools: testTools().tools,
      agents: Agent.registry([assistant]),
      store,
      ruleset: { "*": "allow" },
      permissionTimeoutMs: 60_000,
    })
    expect(engine.recover(() => false).interrupted).toEqual(["run_dead"])
    expect(store.messages("run_dead")).toEqual(messages)
  })
})
