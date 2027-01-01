/** AGE-25: a child stays within its parent's permissions, budget and result contract. */
import { describe, expect, test } from "bun:test"
import { z } from "zod"

import type { Event } from "@xone/contracts/event"
import type { Permission } from "@xone/contracts/permission"

import { Agent } from "../src/agent"
import { Engine } from "../src/engine"
import type { Model } from "../src/model"
import { ScriptedModel } from "../src/model/scripted"
import { Store } from "../src/store"
import { Tool } from "../src/tool"

type Call = { agent: string; prompt?: string; mode?: "delegate" | "handoff"; inputs?: string; extra?: string }

const tasks = (...list: Call[]): ScriptedModel.Reply => ({
  calls: list.map(({ agent, prompt = "Look it up.", ...rest }) => ({
    name: "task",
    arguments: { agent, description: "work", prompt, ...rest },
  })),
})
const say = (text: string, total = 15): ScriptedModel.Reply => ({ text, usage: { input: total, output: 0, total } })
const submit = (value: object): ScriptedModel.Reply => ({ calls: [{ name: "submit_result", arguments: value }] })

const AMOUNT = {
  type: "object",
  properties: { amount: { type: "number" } },
  required: ["amount"],
  additionalProperties: false,
}

const read = Tool.define({
  name: "lookup",
  description: "Looks up.",
  input: z.object({}),
  readOnly: true,
  execute: async () => "found",
})
const writes: string[] = []
const write = Tool.define({
  name: "save",
  description: "Saves.",
  input: z.object({}),
  async execute() {
    writes.push("save")
    return "saved"
  },
})

const lead = (input: Partial<Agent.Input> = {}) =>
  Agent.define({ name: "lead", description: "Leads.", prompt: "Lead.", tools: [], subagents: ["clerk"], ...input })
const clerk = (input: Partial<Agent.Input> = {}) =>
  Agent.define({
    name: "clerk",
    description: "Looks up.",
    prompt: "Clerk.",
    tools: [read],
    mode: "subagent",
    ...input,
  })

/** One script per agent, chosen by the first word of its system prompt. */
function setup(
  agents: Agent.Info[],
  scripts: Record<string, ScriptedModel.Reply[] | Model.Info>,
  options: Partial<Engine.Options> = {},
) {
  const models = new Map(
    Object.entries(scripts).map(([name, script]) => [
      name,
      Array.isArray(script) ? ScriptedModel.create(script) : { model: script, requests: [] as Model.Request[] },
    ]),
  )
  const store = options.store ?? Store.memory()
  const engine = Engine.create({
    model: {
      id: "scripted",
      generate: (request) =>
        models.get(String(request.messages[0]?.content).split(".")[0]!.toLowerCase())!.model.generate(request),
    },
    agents: Agent.registry(agents),
    ruleset: { "*": "allow" },
    permissionTimeoutMs: 60_000,
    ...options,
    store,
  })
  const events: Event.Info[] = []
  engine.subscribeAll((event) => {
    if ("seq" in event) events.push(event)
  })
  const requests = (name: string) => models.get(name)!.requests
  const results = (name: string) =>
    requests(name)
      .at(-1)!
      .messages.flatMap((message) => (message.role === "tool" ? [message.content] : []))
  return { engine, store, events, requests, results }
}

const started = (events: Event.Info[]) =>
  events.filter(
    (event): event is Extract<Event.Info, { type: "subagent.started" }> => event.type === "subagent.started",
  )

/** A child model that never answers until cancelled or let go, counting how many are asked at once. */
function held() {
  const state = { now: 0, peak: 0, asked: 0 }
  const gates: (() => void)[] = []
  const model: Model.Info = {
    id: "scripted",
    async generate(request) {
      state.asked++
      state.peak = Math.max(state.peak, ++state.now)
      const { promise, resolve, reject } = Promise.withResolvers<void>()
      gates.push(resolve)
      request.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true })
      await promise.finally(() => state.now--)
      return {
        message: { role: "assistant", content: "done" },
        finishReason: "stop",
        usage: { input: 1, output: 0, total: 1 },
      }
    },
  }
  return { model, state, letGo: () => gates.splice(0).forEach((open) => open()) }
}

async function until(done: () => boolean) {
  while (!done()) await Bun.sleep(1)
}

describe("delegation returns validated data", () => {
  const contract = { output: { schema: AMOUNT } }

  test("the supervisor reads the child's validated result, not its text", async () => {
    const ctx = setup([lead(), clerk(contract)], {
      lead: [tasks({ agent: "clerk" }), say("Done.")],
      clerk: [{ ...submit({ amount: 7 }) }],
    })
    const result = await ctx.engine.run({ task: "go" })
    expect(result.status).toBe("completed")
    expect(ctx.results("lead")[0]).toContain('{"amount":7}')
  })

  test("an invalid child result is a tool error, never a success", async () => {
    const ctx = setup([lead(), clerk(contract)], {
      lead: [tasks({ agent: "clerk" }), say("Could not get it.")],
      clerk: [submit({ amount: "seven" }), submit({ amount: "eight" }), say("It is 8.")],
    })
    await ctx.engine.run({ task: "go" })
    const [child] = started(ctx.events)
    expect((await ctx.store.get(child!.childRunID))!.status).toBe("failed")
    const finished = ctx.events.find((event) => event.type === "tool.finished" && event.tool === "task")
    expect(finished).toMatchObject({ isError: true, output: expect.stringContaining("ended as failed") })
  })
})

describe("handoff", () => {
  const handoff = tasks({ agent: "clerk", mode: "handoff" })

  test.each([
    ["no result schema", {}],
    ["another result schema", { output: { schema: { ...AMOUNT, required: [] } } }],
  ])("a child with %s is refused before launch and the session is unchanged", async (_, childContract) => {
    const ctx = setup([lead({ output: { schema: AMOUNT } }), clerk(childContract)], {
      lead: [handoff, submit({ amount: 1 }), submit({ amount: 2 })],
      clerk: [],
    })
    const session = await ctx.engine.createSession()
    const first = await ctx.engine.run({ task: "go", sessionID: session.id })
    expect(first).toMatchObject({ status: "completed", output: { amount: 1 } })
    expect(ctx.results("lead")[0]).toContain("cannot take over this conversation")
    expect(ctx.requests("clerk")).toHaveLength(0)
    expect(await ctx.store.runs(session.id)).toHaveLength(1)
    expect((await ctx.store.getSession(session.id))!.lastRunID).toBe(first.runID)
    expect((await ctx.engine.run({ task: "again", sessionID: session.id })).output).toEqual({ amount: 2 })
  })

  test("a child that would publish what the parent's result transforms drop cannot take over", async () => {
    const transforms: Agent.Info["transforms"] = [
      {
        id: "t",
        type: "project.pick",
        stage: "output",
        order: 1,
        maxChars: 1000,
        onFailure: "stop",
        fields: ["amount"],
      },
    ]
    const contract = { output: { schema: AMOUNT } }
    const refused = setup([lead({ ...contract, transforms }), clerk(contract)], {
      lead: [handoff, submit({ amount: 1 })],
      clerk: [],
    })
    expect(await refused.engine.run({ task: "go" })).toMatchObject({ status: "completed", output: { amount: 1 } })
    expect(refused.results("lead")[0]).toContain("cannot take over this conversation")
    expect(started(refused.events)).toHaveLength(0)

    const same = setup([lead({ ...contract, transforms }), clerk({ ...contract, transforms })], {
      lead: [handoff],
      clerk: [submit({ amount: 7 })],
    })
    expect(await same.engine.run({ task: "go" })).toMatchObject({ status: "completed", output: { amount: 7 } })
  })

  test("a required output file the parent promises must be promised by the child", async () => {
    const files = [{ name: "report.md", required: true }]
    const ctx = setup([lead({ output: { files } }), clerk()], {
      lead: [handoff, say("Mine."), say("Still mine.")],
      clerk: [],
    })
    await ctx.engine.run({ task: "go" })
    expect(ctx.results("lead")[0]).toContain("cannot take over this conversation")
    expect(started(ctx.events)).toHaveLength(0)
  })

  test("the task tool says which agents cannot take over", async () => {
    const ctx = setup([lead({ output: { schema: AMOUNT } }), clerk()], {
      lead: [submit({ amount: 1 })],
      clerk: [],
    })
    await ctx.engine.run({ task: "go" })
    const task = ctx.requests("lead")[0]!.tools!.find((tool) => tool.name === "task")!
    expect(task.description).toContain("Cannot take over this conversation")
  })

  test("a compatible child yields one final response, with the parent's structured result", async () => {
    const contract = { output: { schema: AMOUNT } }
    const ctx = setup([lead(contract), clerk(contract)], {
      lead: [handoff],
      clerk: [submit({ amount: 3 })],
    })
    const session = await ctx.engine.createSession()
    const result = await ctx.engine.run({ task: "go", sessionID: session.id })
    expect(result).toMatchObject({ status: "completed", answer: '{"amount":3}', output: { amount: 3 } })
    expect(ctx.requests("lead")).toHaveLength(1)
    expect(ctx.requests("clerk")).toHaveLength(1)
    expect((await ctx.store.getSession(session.id))!.lastRunID).toBe(started(ctx.events)[0]!.childRunID)
  })

  test("only the first handoff of a run transfers the conversation", async () => {
    const ctx = setup([lead(), clerk()], {
      lead: [tasks({ agent: "clerk", mode: "handoff" }, { agent: "clerk", mode: "handoff" }, { agent: "clerk" })],
      clerk: [say("Mine now.")],
    })
    const session = await ctx.engine.createSession()
    const result = await ctx.engine.run({ task: "go", sessionID: session.id })
    expect(result.answer).toBe("Mine now.")
    expect(started(ctx.events)).toHaveLength(1)
    expect(await ctx.store.runs(session.id)).toHaveLength(2)
    const refused = ctx.events.flatMap((event) =>
      event.type === "tool.finished" && event.isError ? [event.output] : [],
    )
    expect(refused).toEqual([expect.stringContaining("already handed"), expect.stringContaining("already handed")])
  })

  test("a denied handoff leaves the conversation where it was", async () => {
    const ctx = setup([lead({ permission: { task: "deny" } }), clerk()], {
      lead: [handoff, say("Mine."), say("Still mine.")],
      clerk: [],
    })
    const session = await ctx.engine.createSession()
    await ctx.engine.run({ task: "go", sessionID: session.id })
    expect((await ctx.engine.run({ task: "again", sessionID: session.id })).answer).toBe("Still mine.")
    expect(ctx.requests("clerk")).toHaveLength(0)
  })

  test("a run that handed over before a crash asks its model nothing more", async () => {
    const store = Store.memory()
    const down = { now: false }
    // The process stops after the handoff's result is checkpointed and before the run's end is stored.
    const crashing: Store.Store = {
      ...store,
      finish: (runID, ...rest) =>
        down.now && runID === parentID ? Promise.reject(new Error("gone")) : store.finish(runID, ...rest),
    }
    let parentID = ""
    const first = setup([lead(), clerk()], { lead: [handoff], clerk: [say("Taken.")] }, { store: crashing })
    down.now = true
    parentID = (await first.engine.start({ task: "go" })).id
    await until(() => !first.engine.isActive(parentID) || first.events.some((e) => e.type === "subagent.finished"))
    await Bun.sleep(20)

    const second = setup([lead(), clerk()], { lead: [say("Second answer.")], clerk: [] }, { store, now: () => 1e13 })
    await second.engine.recover({ resume: true })
    await until(() => !second.engine.isActive(parentID))
    expect(await store.get(parentID)).toMatchObject({ status: "completed", answer: "Taken." })
    expect(second.requests("lead")).toHaveLength(0)
  })
})

describe("what a child is given", () => {
  test("only the prompt and its declared input fields, nothing of the parent's conversation", async () => {
    const schema = {
      type: "object",
      properties: { city: { type: "string" } },
      required: ["city"],
    }
    const ctx = setup([lead(), clerk({ input: { schema } })], {
      lead: [
        tasks({ agent: "clerk", prompt: "Look.", inputs: '{"city":"Hue","password":"hunter2"}' }),
        tasks({ agent: "clerk", prompt: "Look.", inputs: '{"city":5}' }),
        tasks({ agent: "clerk", prompt: "Look.", extra: "the whole conversation" }),
        tasks({ agent: "clerk", prompt: "Look.", inputs: '{"city":"Hue"}' }),
        say("Done."),
      ],
      clerk: [say("ok")],
    })
    await ctx.engine.run({ task: "The private order number is 4411." })
    const results = ctx.results("lead")
    expect(results[0]).toContain("does not declare the input fields: password")
    expect(results[1]).toContain("Invalid inputs")
    expect(results[2]).toContain("Invalid arguments")
    expect(ctx.requests("clerk")).toHaveLength(1)
    const messages = ctx.requests("clerk")[0]!.messages
    expect(messages).toHaveLength(2)
    expect(messages[1]!.content).toContain('"city": "Hue"')
    expect(JSON.stringify(messages)).not.toContain("4411")
  })

  test("a roster without input schemas offers no inputs field", async () => {
    const ctx = setup([lead(), clerk()], { lead: [tasks({ agent: "clerk", inputs: "{}" }), say("Done.")], clerk: [] })
    await ctx.engine.run({ task: "go" })
    expect(ctx.results("lead")[0]).toContain("Invalid arguments")
    expect(started(ctx.events)).toHaveLength(0)
  })

  test("a target the parent did not capture is unavailable", async () => {
    const ctx = setup(
      [lead({ subagents: ["clerk", "other"], children: [clerk()] }), clerk(), clerk({ name: "other", id: "other" })],
      {
        lead: [tasks({ agent: "other" }), say("Done.")],
      },
    )
    await ctx.engine.run({ task: "go" })
    expect(ctx.results("lead")[0]).toContain("must be one of: clerk")
    expect(started(ctx.events)).toHaveLength(0)
  })
})

describe("limits", () => {
  test("calls past the parent's call limit are refused", async () => {
    const ctx = setup([lead({ maxDelegations: 2 }), clerk()], {
      lead: [tasks({ agent: "clerk" }, { agent: "clerk" }, { agent: "clerk" }), say("Done.")],
      clerk: [say("a"), say("b")],
    })
    await ctx.engine.run({ task: "go" })
    expect(started(ctx.events)).toHaveLength(2)
    expect(ctx.results("lead").filter((result) => result.includes("2 times"))).toHaveLength(1)
  })

  test("parallel reads are bounded", async () => {
    const child = held()
    const ctx = setup(
      [lead(), clerk()],
      { lead: [tasks(...Array.from({ length: 5 }, () => ({ agent: "clerk" }))), say("Done.")], clerk: child.model },
      { maxParallelChildren: 2 },
    )
    const running = ctx.engine.run({ task: "go" })
    for (const asked of [2, 4, 5]) {
      await until(() => child.state.asked === asked)
      await Bun.sleep(5)
      child.letGo()
    }
    expect((await running).status).toBe("completed")
    expect(child.state.peak).toBe(2)
  })

  test("cancelling the parent stops the running siblings and never starts the waiting ones", async () => {
    const child = held()
    const ctx = setup(
      [lead(), clerk()],
      { lead: [tasks(...Array.from({ length: 4 }, () => ({ agent: "clerk" })))], clerk: child.model },
      { maxParallelChildren: 2 },
    )
    const run = await ctx.engine.start({ task: "go" })
    await until(() => child.state.asked === 2)
    ctx.engine.cancel(run.id)
    await until(() => !ctx.engine.isActive(run.id))
    const children = await ctx.store.children(run.id)
    expect(children.map((one) => one.status)).toEqual(["aborted", "aborted"])
    expect(child.state.asked).toBe(2)
  })

  test("siblings share what is left of the parent's budget and each is charged once", async () => {
    const ctx = setup([lead({ budget: { maxTokens: 1000 } }), clerk()], {
      lead: [tasks({ agent: "clerk" }, { agent: "clerk" }, { agent: "clerk" }), say("Done.")],
      clerk: [say("a", 600), say("b", 500)],
    })
    const result = await ctx.engine.run({ task: "go" })
    // Without a budget of its own each takes all that is left, so they go one at a time and the third gets nothing.
    const children = await ctx.store.children(result.runID)
    expect(children.map((one) => one.usage.total)).toEqual([600, 500])
    expect(ctx.results("lead")[2]).toContain("no budget left")
    expect(result.usage.total).toBe(15 + 600 + 500 + 15)
    expect((await ctx.store.get(result.runID))!.usage.total).toBe(result.usage.total)
  })

  test("siblings whose own budgets fit go together, one that does not waits", async () => {
    const child = held()
    const ctx = setup([lead({ budget: { maxTokens: 1000 } }), clerk({ budget: { maxTokens: 400 } })], {
      lead: [tasks({ agent: "clerk" }, { agent: "clerk" }, { agent: "clerk" }), say("Done.")],
      clerk: child.model,
    })
    const running = ctx.engine.run({ task: "go" })
    await until(() => child.state.asked === 2)
    await Bun.sleep(10)
    expect(child.state.asked).toBe(2)
    child.letGo()
    await until(() => child.state.asked === 3)
    child.letGo()
    expect((await running).status).toBe("completed")
  })

  test("a child stops at what the parent has left, although its own budget is larger", async () => {
    const ctx = setup([lead({ budget: { maxTokens: 100 } }), clerk({ budget: { maxTokens: 10_000 } })], {
      lead: [tasks({ agent: "clerk" })],
      clerk: [{ calls: [{ name: "lookup", arguments: {} }], usage: { input: 200, output: 0, total: 200 } }],
    })
    const result = await ctx.engine.run({ task: "go" })
    const [child] = await ctx.store.children(result.runID)
    expect(child!.status).toBe("budget_exceeded")
    const exceeded = ctx.events.find((event) => event.type === "budget.exceeded" && event.runID === child!.id)
    expect(exceeded).toMatchObject({ max: 85 })
  })
})

describe("the parent's restrictions", () => {
  test("a denial added while the child runs applies to it", async () => {
    writes.length = 0
    const ruleset: Permission.Ruleset = { "*": "allow" }
    const parent = ScriptedModel.create([tasks({ agent: "clerk" }), say("Done.")])
    const child = ScriptedModel.create([{ calls: [{ name: "save", arguments: {} }] }, say("ok")])
    const model: Model.Info = {
      id: "scripted",
      generate(request) {
        if (!String(request.messages[0]?.content).startsWith("Clerk.")) return parent.model.generate(request)
        // The administrator denies it after the child started and before it calls.
        ruleset.save = "deny"
        return child.model.generate(request)
      },
    }
    const ctx = setup(
      [lead({ permission: { save: "allow" } }), clerk({ tools: [write] })],
      {},
      { settings: () => ({ model, ruleset: { ...ruleset }, permissionTimeoutMs: 60_000 }) },
    )
    await ctx.engine.run({ task: "go" })
    expect(writes).toEqual([])
    const call = ctx.events.find((event) => event.type === "tool.finished" && event.tool === "save")
    expect(call).toMatchObject({ isError: true, approval: "denied" })
  })

  test("authority the parent lost is lost by its child", async () => {
    writes.length = 0
    const revoked = { now: false }
    const script = ScriptedModel.create([{ calls: [{ name: "save", arguments: {} }] }, say("ok")])
    const ctx = setup(
      [lead(), clerk({ tools: [write] })],
      {
        lead: [tasks({ agent: "clerk" }), say("Done.")],
        clerk: {
          id: "scripted",
          generate(request) {
            revoked.now = true
            return script.model.generate(request)
          },
        },
      },
      { authorize: async (run) => (revoked.now && run.agentID === "lead" ? "The lead may no longer run." : undefined) },
    )
    await ctx.engine.run({ task: "go" })
    expect(writes).toEqual([])
    const call = ctx.events.find((event) => event.type === "tool.finished" && event.tool === "save")
    expect(call).toMatchObject({ isError: true, output: expect.stringContaining("may no longer run") })
  })

  test("an approval the parent may not remember is not remembered for its child", async () => {
    const ctx = setup(
      [lead({ noRemember: ["save"] }), clerk({ tools: [write] })],
      {
        lead: [tasks({ agent: "clerk" }), say("Done.")],
        clerk: [{ calls: [{ name: "save", arguments: {} }] }, say("ok")],
      },
      { ruleset: { "*": "allow", save: "ask" } },
    )
    ctx.engine.subscribeAll((event) => {
      if (event.type === "permission.asked") ctx.engine.permission.reply(event.request.id, "always")
    })
    await ctx.engine.run({ task: "go" })
    expect(await ctx.store.savedRules()).toEqual([])
  })

  test("a child of a run that read untrusted content starts tainted", async () => {
    const ctx = setup([lead(), clerk()], { lead: [tasks({ agent: "clerk" }), say("Done.")], clerk: [say("ok")] })
    const result = await ctx.engine.run({ task: "go", tainted: true })
    const [child] = await ctx.store.children(result.runID)
    expect((await ctx.store.lastCheckpoint(child!.id))!.tainted).toBe(true)
  })

  test("a message the parent had not read goes to the agent that took the conversation", async () => {
    const script = ScriptedModel.create([say("Both seen.")])
    const gate = Promise.withResolvers<void>()
    const asked = Promise.withResolvers<void>()
    const ctx = setup([lead(), clerk()], {
      clerk: script.model,
      lead: {
        id: "scripted",
        async generate() {
          asked.resolve()
          await gate.promise
          return ScriptedModel.create([tasks({ agent: "clerk", mode: "handoff" })]).model.generate({ messages: [] })
        },
      },
    })
    const session = await ctx.engine.createSession()
    const run = await ctx.engine.start({ task: "go", sessionID: session.id })
    await asked.promise
    await ctx.engine.start({ task: "one more thing", sessionID: session.id })
    gate.resolve()
    await until(() => !ctx.engine.isActive(run.id))
    expect(script.requests.at(-1)!.messages.at(-1)).toMatchObject({ role: "user", content: "one more thing" })
    expect(await ctx.store.get(run.id)).toMatchObject({ answer: "Both seen." })
  })
})
