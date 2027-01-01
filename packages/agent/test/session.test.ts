import { describe, expect, test } from "bun:test"
import { z } from "zod"

import type { Event } from "@xone/contracts/event"
import type { Run } from "@xone/contracts/run"

import { Agent } from "../src/agent"
import { Engine } from "../src/engine"
import { Loop } from "../src/loop"
import { Model } from "../src/model"
import { ScriptedModel } from "../src/model/scripted"
import { Prompts } from "../src/prompts"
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

/** Waits for a background effect, such as a session's title, to show. */
async function until(check: () => Promise<boolean>) {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (await check()) return
    await Bun.sleep(5)
  }
  throw new Error("Timed out waiting for the condition")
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
    const session = await ctx.engine.createSession()
    expect(session).toMatchObject({ agent: "assistant", title: Engine.DEFAULT_TITLE, lastRunID: null })

    const first = await ctx.engine.run({ task: "What is 2+2?", sessionID: session.id })
    const second = await ctx.engine.run({ task: "Double it", sessionID: session.id })

    const request = ctx.scripted.requests[1]!.messages
    expect(request.map((message) => message.role)).toEqual(["system", "user", "assistant", "user"])
    expect(request.map((message) => message.content)).toEqual([
      expect.stringContaining("You help."),
      "What is 2+2?",
      "Four.",
      "Double it",
    ])
    expect(await ctx.engine.getSession(session.id)).toMatchObject({ lastRunID: second.runID })
    expect((await ctx.engine.sessionRuns(session.id)).map((run) => run.id)).toEqual([first.runID, second.runID])
    expect(await ctx.engine.store.get(second.runID)).toMatchObject({ sessionID: session.id })
  })

  test("a message sent to a running session is queued and appended before the next step", async () => {
    const ctx = setup([
      { calls: [{ name: "ask_user", arguments: { question: "Ready?" } }] },
      { text: "Queued answer." },
    ])
    const session = await ctx.engine.createSession()
    const finished = new Promise<Event.Info>((resolve) =>
      ctx.engine.subscribeAll((event) => {
        if (event.type === "run.finished" && event.runID) resolve(event)
      }),
    )
    let queued: Promise<void> | undefined
    ctx.engine.subscribeAll((event) => {
      if (event.type !== "input.requested") return
      queued ??= (async () => {
        const info = await ctx.engine.start({ task: "Also explain.", sessionID: session.id })
        expect(info.task).toBe("Ask me first")
        expect(await ctx.engine.send(event.runID, "And be brief.")).toBe(true)
        await ctx.engine.permission.answerQuestion(event.request.id, "Yes")
      })()
    })
    const first = await ctx.engine.start({ task: "Ask me first", sessionID: session.id })
    await finished
    await queued
    const request = ctx.scripted.requests[1]!
    expect(request.messages.slice(-3).map((message) => [message.role, message.content])).toEqual([
      ["tool", "Yes"],
      ["user", "Also explain."],
      ["user", "And be brief."],
    ])
    expect((await ctx.engine.sessionRuns(session.id)).map((run) => run.id)).toEqual([first.id])
  })

  const tainted = async (engine: Engine.Engine, runID: string) => (await engine.store.lastCheckpoint(runID))?.tainted

  test("a session stays tainted after a turn with untrusted input, and a branch of it too", async () => {
    const ctx = setup([{ text: "One." }, { text: "Two." }, { text: "Three." }, { text: "Four." }])
    const session = await ctx.engine.createSession()
    const clean = await ctx.engine.run({ task: "hello", sessionID: session.id })
    expect(await tainted(ctx.engine, clean.runID)).toBe(false)
    const webhook = await ctx.engine.run({ task: "webhook body", sessionID: session.id, tainted: true })
    const next = await ctx.engine.run({ task: "carry on", sessionID: session.id })
    expect(await tainted(ctx.engine, next.runID)).toBe(true)
    // Branched from before the untrusted turn: stricter than needed, never looser.
    const branch = await ctx.engine.branchSession(session.id, webhook.runID)
    const branched = await ctx.engine.run({ task: "again", sessionID: branch.session.id })
    expect(await tainted(ctx.engine, branched.runID)).toBe(true)
    expect(await ctx.engine.store.getSession(session.id)).toMatchObject({ tainted: true })
    expect(await ctx.engine.getSession(session.id)).not.toHaveProperty("tainted")
    expect(branch.session).not.toHaveProperty("tainted")
  })

  test("a queued untrusted message taints the run it joins and the session", async () => {
    const ctx = setup([
      { calls: [{ name: "ask_user", arguments: { question: "Ready?" } }] },
      { text: "Queued answer." },
      { text: "Later." },
    ])
    const session = await ctx.engine.createSession()
    let queued: Promise<unknown> | undefined
    ctx.engine.subscribeAll((event) => {
      if (event.type !== "input.requested") return
      queued ??= (async () => {
        await ctx.engine.start({ task: "webhook body", sessionID: session.id, tainted: true })
        await ctx.engine.permission.answerQuestion(event.request.id, "Yes")
      })()
    })
    const first = await ctx.engine.start({ task: "Ask me first", sessionID: session.id })
    await finished(ctx.engine, first.id)
    await queued
    expect(await tainted(ctx.engine, first.id)).toBe(true)
    const next = await ctx.engine.run({ task: "carry on", sessionID: session.id })
    expect(await tainted(ctx.engine, next.runID)).toBe(true)
  })

  test("the first task names a session that has the default title, cut to 80 characters", async () => {
    const ctx = setup([{ text: "ok" }, { text: "ok" }])
    const session = await ctx.engine.createSession()
    await ctx.engine.run({ task: `${"word ".repeat(30)}\nend`, sessionID: session.id })
    const title = (await ctx.engine.getSession(session.id))!.title
    expect(title).toHaveLength(80)
    expect(title.startsWith("word word")).toBe(true)

    await ctx.engine.run({ task: "second", sessionID: session.id })
    expect((await ctx.engine.getSession(session.id))!.title).toBe(title)

    const named = await ctx.engine.createSession({ title: "Mine" })
    expect(named.title).toBe("Mine")
  })

  test("with titles on, the model's title replaces the cut-off task once it arrives", async () => {
    const run = ScriptedModel.create([{ text: "ok" }, { text: "ok" }])
    const titles = ScriptedModel.create([{ text: '"Chat about doubling"' }])
    const engine = Engine.create({
      // The run and its title are two calls at once, so each reads from its own script.
      model: {
        id: "scripted",
        generate: (request) =>
          (request.messages[0]?.content === Prompts.TITLE ? titles.model : run.model).generate(request),
      },
      agents: Agent.registry([assistant]),
      store: Store.memory(),
      ruleset: { "*": "allow" },
      permissionTimeoutMs: 60_000,
      titles: true,
    })
    const session = await engine.createSession()
    await engine.run({ task: "can you double 4 for me?", sessionID: session.id })
    await until(async () => (await engine.getSession(session.id))!.title === "Chat about doubling")

    await engine.run({ task: "second", sessionID: session.id })
    await Bun.sleep(10)
    expect((await engine.getSession(session.id))!.title).toBe("Chat about doubling")
    expect(titles.requests).toHaveLength(1)
  })

  test("with titles on, the title model prompt uses the stored redacted task", async () => {
    const secret = "orders-secret-token"
    const redact = (text: string) => text.replaceAll(secret, "***")
    const titles = ScriptedModel.create([{ text: "Safe title" }])
    const run = ScriptedModel.create([{ text: "ok" }])
    const base = Store.memory()
    const store: Store.Store = {
      ...base,
      create: (input) => base.create({ ...input, task: redact(input.task) }),
      continueSession: (input, previousRunID, title) =>
        base.continueSession(
          { ...input, task: redact(input.task) },
          previousRunID,
          title === undefined ? undefined : redact(title),
        ),
      renameSession: (sessionID, from, to) => base.renameSession(sessionID, redact(from), redact(to)),
    }
    const engine = Engine.create({
      model: {
        id: "scripted",
        generate: (request) =>
          (request.messages[0]?.content === Prompts.TITLE ? titles.model : run.model).generate(request),
      },
      agents: Agent.registry([assistant]),
      store,
      ruleset: { "*": "allow" },
      permissionTimeoutMs: 60_000,
      titles: true,
    })
    const session = await engine.createSession()
    await engine.run({ task: `Use ${secret} please`, sessionID: session.id })
    await until(async () => titles.requests.length === 1)
    const prompt = JSON.stringify(titles.requests[0]!.messages)
    expect(prompt).toContain("***")
    expect(prompt).not.toContain(secret)
  })

  test("a whitespace-only task leaves the default title", async () => {
    const ctx = setup([{ text: "ok" }])
    const session = await ctx.engine.createSession()
    await ctx.engine.run({ task: "   ", sessionID: session.id })
    expect((await ctx.engine.getSession(session.id))!.title).toBe(Engine.DEFAULT_TITLE)
  })

  test("with titles on, a failed rename keeps the fallback", async () => {
    const titles = ScriptedModel.create([{ text: "Better title" }])
    const run = ScriptedModel.create([{ text: "ok" }])
    const store = Store.memory()
    const broken = {
      ...store,
      renameSession: async () => {
        throw new Error("store down")
      },
    }
    const engine = Engine.create({
      model: {
        id: "scripted",
        generate: (request) =>
          (request.messages[0]?.content === Prompts.TITLE ? titles.model : run.model).generate(request),
      },
      agents: Agent.registry([assistant]),
      store: broken,
      ruleset: { "*": "allow" },
      permissionTimeoutMs: 60_000,
      titles: true,
    })
    const session = await engine.createSession()
    await engine.run({ task: "keep this one", sessionID: session.id })
    await until(async () => titles.requests.length === 1)
    await Bun.sleep(10)
    expect((await engine.getSession(session.id))!.title).toBe("keep this one")
  })

  test("with titles on, a failing title call leaves the cut-off task as the title", async () => {
    const titles = ScriptedModel.create([{ error: new Model.Error("provider", "down") }])
    const run = ScriptedModel.create([{ text: "ok" }])
    const engine = Engine.create({
      model: {
        id: "scripted",
        generate: (request) =>
          (request.messages[0]?.content === Prompts.TITLE ? titles.model : run.model).generate(request),
      },
      agents: Agent.registry([assistant]),
      store: Store.memory(),
      ruleset: { "*": "allow" },
      permissionTimeoutMs: 60_000,
      titles: true,
    })
    const session = await engine.createSession()
    await engine.run({ task: "keep this one", sessionID: session.id })
    await until(async () => titles.requests.length === 1)
    await Bun.sleep(10)
    expect((await engine.getSession(session.id))!.title).toBe("keep this one")
  })

  test("a session keeps its agent; naming another is an error", async () => {
    const ctx = setup([])
    const session = await ctx.engine.createSession({ agentID: "other" })
    await expect(ctx.engine.start({ task: "t", sessionID: session.id, agentID: "assistant" })).rejects.toThrow(
      Engine.ConflictError,
    )
    expect((await ctx.engine.start({ task: "t", sessionID: session.id, agentID: "other" })).agent).toBe("other")
    await expect(ctx.engine.createSession({ agentID: "nope" })).rejects.toThrow(Engine.UnknownError)
    await expect(ctx.engine.start({ task: "t", sessionID: "session_missing" })).rejects.toThrow(Engine.UnknownError)
  })

  test("a session pins its agent version and policies; later runs use them and run start selects label or version", async () => {
    const policyV1: Run.PartPin = {
      kind: "policy",
      id: "pol_00000000-0000-7000-8000-000000000001",
      version: 1,
      hash: "a".repeat(64),
    }
    const policyV2: Run.PartPin = { ...policyV1, version: 2, hash: "b".repeat(64) }
    const version = (number: number, prompt: string, policies: Run.PartPin[]) =>
      Agent.define({
        name: "assistant",
        description: "Does tasks.",
        prompt,
        tools: testTools().list,
        maxSteps: 5,
        parts: [{ kind: "agent", id: "assistant", version: number, hash: String(number).repeat(64) }, ...policies],
      })
    const v1 = version(1, "You help v1.", [policyV1])
    const v2 = version(2, "You help v2.", [policyV2])
    const draft = Agent.define({
      name: "assistant",
      description: "Does tasks.",
      prompt: "You help draft.",
      tools: [],
      maxSteps: 5,
    })
    const scripted = ScriptedModel.create([
      { text: "old one" },
      { text: "old two" },
      { text: "by version" },
      { text: "by label" },
      { text: "from draft" },
      { text: "default by label" },
      { text: "default by version" },
    ])
    let current = v1
    const selectors: (Engine.AgentSelector | undefined)[] = []
    const registry: Agent.Registry = {
      get(id: string, selector?: Engine.AgentSelector) {
        selectors.push(selector)
        if (id !== "assistant") return undefined
        if (selector === "draft" || (typeof selector === "object" && selector !== null && selector.draft)) return draft
        const chosen =
          typeof selector === "number"
            ? selector
            : typeof selector === "object" && selector !== null
              ? (selector.version ??
                (selector.label === "staging" ? 1 : selector.label === "production" ? 2 : undefined))
              : undefined
        if (typeof selector === "object" && selector !== null && selector.draft) return draft
        if (chosen !== undefined) return chosen === 1 ? v1 : chosen === 2 ? v2 : undefined
        if (typeof selector === "object" && selector !== null && selector.label === "staging") return v1
        if (typeof selector === "object" && selector !== null && selector.label === "production") return v2
        return current
      },
      list: () => [current],
      default: () => current,
    }
    const engine = Engine.create({
      model: scripted.model,
      agents: registry,
      store: Store.memory(),
      ruleset: { "*": "allow" },
      permissionTimeoutMs: 60_000,
    })

    const session = await engine.createSession()
    expect(session).toMatchObject({ agentID: "assistant", agentVersion: 1, policyPins: [policyV1] })

    const first = await engine.run({ task: "first", sessionID: session.id })
    expect(first.status).toBe("completed")
    expect(scripted.requests[0]!.messages[0]!.content).toContain("You help v1.")

    current = v2
    const second = await engine.run({ task: "second", sessionID: session.id })
    expect(second.status).toBe("completed")
    expect(scripted.requests[1]!.messages[0]!.content).toContain("You help v1.")
    expect(selectors.filter((selector) => selector !== undefined).at(-1)).toEqual({
      version: 1,
      policyPins: [policyV1],
    })

    const byVersion = await engine.run({ task: "version", agentID: "assistant", version: 2 })
    expect(byVersion.status).toBe("completed")
    expect(scripted.requests[2]!.messages[0]!.content).toContain("You help v2.")

    const byLabel = await engine.run({ task: "label", agentID: "assistant", label: "staging" })
    expect(byLabel.status).toBe("completed")
    expect(scripted.requests[3]!.messages[0]!.content).toContain("You help v1.")

    const byDraft = await engine.run({ task: "draft", agentID: "assistant", draft: true })
    expect(byDraft.status).toBe("completed")
    expect(scripted.requests[4]!.messages[0]!.content).toContain("You help draft.")

    // Selecting by label or version also works when agentID is omitted and there is no session.
    const defaultByLabel = await engine.run({ task: "default label", label: "staging" })
    expect(defaultByLabel.status).toBe("completed")
    expect(scripted.requests[5]!.messages[0]!.content).toContain("You help v1.")

    const defaultByVersion = await engine.run({ task: "default version", version: 2 })
    expect(defaultByVersion.status).toBe("completed")
    expect(scripted.requests[6]!.messages[0]!.content).toContain("You help v2.")

    const stagedSession = await engine.createSession({ agentID: "assistant", label: "staging" })
    expect(stagedSession).toMatchObject({ agentVersion: 1, policyPins: [policyV1] })
    await expect(engine.start({ task: "missing", agentID: "assistant", version: 9 })).rejects.toThrow(
      Engine.UnknownError,
    )
  })

  test("a session's next run starts after the previous one finished", async () => {
    const ctx = setup([{ text: "one" }, { text: "two" }])
    const session = await ctx.engine.createSession()
    const first = await ctx.engine.run({ task: "a", sessionID: session.id })
    expect(first.status).toBe("completed")
    const second = await ctx.engine.run({ task: "b", sessionID: session.id })
    expect(second.status).toBe("completed")
  })

  test("listSessions is newest first", async () => {
    const ctx = setup([{ text: "ok" }])
    const a = await ctx.engine.createSession({ title: "a" })
    const b = await ctx.engine.createSession({ title: "b" })
    expect((await ctx.engine.listSessions()).items.map((session) => session.id)).toEqual([b.id, a.id])
    await Bun.sleep(5)
    await ctx.engine.run({ task: "x", sessionID: a.id })
    expect((await ctx.engine.listSessions()).items.map((session) => session.id)).toEqual([a.id, b.id])
    expect((await ctx.engine.listSessions({ limit: 1, offset: 1 })).items.map((session) => session.id)).toEqual([b.id])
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
    expect((await ctx.engine.store.events(result.runID)).map((event) => String(event.type))).not.toContain("text.delta")
  })
})

describe("recover", () => {
  const messages: Model.Message[] = [
    { role: "system", content: "You help." },
    { role: "user", content: "Add things" },
    { role: "assistant", content: "Thinking." },
  ]
  const checkpoint = {
    messages,
    steps: 1,
    toolCalls: 0,
    toolErrors: 0,
    usage: { input: 10, output: 5, total: 15, cached: 0, cost: 0 },
  }

  async function orphan(store: Store.Store, withCheckpoint: boolean) {
    await store.create({
      id: "run_dead",
      task: "Add things",
      agentID: "assistant",
      agent: "assistant",
      model: "scripted",
      owner: "proc_dead",
    })
    await store.append("run_dead", { type: "run.started", task: "Add things", agent: "assistant", model: "scripted" })
    if (withCheckpoint) await store.checkpoint("run_dead", checkpoint)
  }

  test("with resume, an orphan with a checkpoint continues from it", async () => {
    const scripted = ScriptedModel.create([{ text: "All done." }])
    const store = Store.memory()
    await orphan(store, true)
    const engine = Engine.create({
      model: scripted.model,
      agents: Agent.registry([assistant]),
      store,
      ruleset: { "*": "allow" },
      permissionTimeoutMs: 60_000,
      owner: "proc_new",
    })
    expect(await engine.recover({ resume: true })).toEqual({ resumed: ["run_dead"], interrupted: [] })
    expect(engine.isActive("run_dead")).toBe(true)

    const done = await finished(engine, "run_dead")
    expect(done).toMatchObject({ status: "completed", answer: "All done.", steps: 2 })
    expect(scripted.requests[0]!.messages.slice(0, 3)).toEqual(messages)
    expect(await store.orphans(Date.now())).toEqual([])
    expect(await store.get("run_dead")).toMatchObject({ status: "completed" })
    // The loop does not announce the run a second time; it records the resume instead.
    expect((await store.events("run_dead")).filter((event) => event.type === "run.started")).toHaveLength(1)
    expect((await store.events("run_dead")).find((event) => event.type === "run.resumed")).toMatchObject({
      fromStep: 1,
      interruptedCalls: [],
    })
  })

  test("with resume, an orphan without a checkpoint is interrupted", async () => {
    const store = Store.memory()
    await orphan(store, false)
    const ctx = setup([])
    const engine = Engine.create({
      model: ctx.scripted.model,
      agents: Agent.registry([assistant]),
      store,
      ruleset: { "*": "allow" },
      permissionTimeoutMs: 60_000,
    })
    expect(await engine.recover({ resume: true })).toEqual({ resumed: [], interrupted: ["run_dead"] })
    expect((await store.get("run_dead"))?.status).toBe("interrupted")
  })

  test("without resume, a checkpoint does not keep the run alive", async () => {
    const store = Store.memory()
    await orphan(store, true)
    const ctx = setup([])
    const engine = Engine.create({
      model: ctx.scripted.model,
      agents: Agent.registry([assistant]),
      store,
      ruleset: { "*": "allow" },
      permissionTimeoutMs: 60_000,
    })
    expect((await engine.recover()).interrupted).toEqual(["run_dead"])
    expect(await store.messages("run_dead")).toEqual(messages)
  })

  test("a run is not resumed again once it has been resumed maxResumes times", async () => {
    const store = Store.memory()
    await orphan(store, true)
    for (let resumes = 0; resumes < 3; resumes++) {
      await store.append("run_dead", { type: "run.resumed", fromStep: 1, interruptedCalls: [] })
    }
    const engine = Engine.create({
      model: ScriptedModel.create([]).model,
      agents: Agent.registry([assistant]),
      store,
      ruleset: { "*": "allow" },
      permissionTimeoutMs: 60_000,
      maxResumes: 3,
    })
    expect(await engine.recover({ resume: true })).toEqual({ resumed: [], interrupted: ["run_dead"] })
    expect(await store.get("run_dead")).toMatchObject({
      status: "interrupted",
      answer: expect.stringContaining("4 times"),
    })
  })

  test("a process that lost the race for an orphan leaves it alone", async () => {
    const scripted = ScriptedModel.create([{ text: "All done." }])
    const store = Store.memory()
    await orphan(store, true)
    const engine = (owner: string, view: Store.Store) =>
      Engine.create({
        model: scripted.model,
        agents: Agent.registry([assistant]),
        store: view,
        ruleset: { "*": "allow" },
        permissionTimeoutMs: 60_000,
        owner,
      })
    // Both processes list the orphan before either takes it, so the second works from a list that is out of date.
    const listed = await store.orphans(Date.now())
    const stale = { ...store, orphans: async () => listed }
    const first = engine("proc_first", store)
    const second = engine("proc_second", stale)
    expect(await first.recover({ resume: true })).toEqual({ resumed: ["run_dead"], interrupted: [] })
    expect(await second.recover({ resume: true })).toEqual({ resumed: [], interrupted: [] })
    expect(second.isActive("run_dead")).toBe(false)
    expect(await store.orphans(Infinity)).toEqual([{ runID: "run_dead", owner: "proc_first" }])
    await finished(first, "run_dead")
    expect((await store.get("run_dead"))?.status).toBe("completed")
    expect((await store.events("run_dead")).filter((event) => event.type === "run.resumed")).toHaveLength(1)
    // Not even closing: the run stays whatever the winner made of it.
    expect(await second.recover()).toEqual({ resumed: [], interrupted: [] })
  })

  test("a live lease keeps another process's runs; once it expires they are recovered", async () => {
    const store = Store.memory()
    let clock = 1_000_000
    await store.create({
      id: "run_live",
      task: "t",
      agentID: "assistant",
      agent: "assistant",
      model: "m",
      owner: "proc_a",
    })
    await store.heartbeat("proc_a", clock)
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
    expect(await engine.recover()).toEqual({ resumed: [], interrupted: [] })
    clock += 20_000
    expect(await engine.recover()).toEqual({ resumed: [], interrupted: ["run_live"] })
    // The engine's own lease is renewed by recover, so its runs are never taken for orphans.
    expect(await store.orphans(clock - 30_000)).toEqual([])
  })

  test("a crash mid-step resumes with the finished results and interrupts only the running call", async () => {
    // A tool that never returns stands in for the call that was running when the process died.
    const hang = Tool.define({
      name: "wait",
      description: "Waits.",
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
    const info = await dying.start({ task: "Write and wait" })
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
    expect(await engine.recover({ resume: true })).toEqual({ resumed: [info.id], interrupted: [] })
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
    const events = await store.events(info.id)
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
