/** AGE-107: spending limits stop runs, count delegated work and hold across server processes. */
import { describe, expect, test } from "bun:test"
import type { Event } from "@xone/contracts/event"

import { Agent } from "../src/agent"
import { Engine } from "../src/engine"
import { ScriptedModel } from "../src/model/scripted"
import { Store } from "../src/store"
import { PostgresStore } from "../src/store/postgres"
import { equip, testTools } from "./lib/tools"
import { tmpDatabase, url } from "./lib/postgres"

const plain = { name: "assistant", description: "Helps.", prompt: "Help.", tools: ["list_files"] }
const usage = (cost: number) => ({ input: 1, output: 1, total: 2, cached: 0, cost })
const call = { calls: [{ name: "list_files", arguments: {} }], usage: usage(1) }

function process(store: Store.Store, script: ScriptedModel.Reply[], options: Partial<Engine.Options> = {}) {
  const scripted = ScriptedModel.create(script)
  const tools = testTools()
  const engine = Engine.create({
    model: scripted.model,
    agents: Agent.registry(equip([plain], tools.list)),
    store,
    ruleset: { "*": "allow" },
    permissionTimeoutMs: 60_000,
    ...options,
  })
  const events: Event.Info[] = []
  engine.subscribeAll((event) => {
    if ("seq" in event) events.push(event)
  })
  return { engine, scripted, events }
}

const team = { id: "tem_a", name: "Support", memberIDs: ["usr_alice"] }

describe("spending limits", () => {
  test("the strictest limit stops the run, and the refusal names it", async () => {
    const ctx = process(Store.memory(), [call, call, call], {
      quotas: {
        user: { daily: 50 },
        agent: { daily: 40 },
        company: { monthly: 30 },
        teams: { tem_a: { daily: 1.5 } },
      },
      spendTeams: () => [team],
    })
    const result = await ctx.engine.run({ task: "go", userID: "usr_alice" })
    expect(result.status).toBe("budget_exceeded")
    expect(result.answer).toContain("the team 'Support' has spent $2.0000 this day, over its quota of $1.5")
    expect(ctx.events.find((event) => event.type === "budget.exceeded")).toMatchObject({
      limit: "quota",
      scope: "team",
      window: "day",
      max: 1.5,
    })
  })

  test("a higher limit for one person leaves the default for everyone else", async () => {
    const store = Store.memory()
    const quotas = { user: { daily: 0.5 }, agent: {}, users: { usr_alice: { daily: 10 } } }
    const done = { text: "ok", usage: usage(1) }
    const ctx = process(store, [done, done, done], { quotas })
    expect((await ctx.engine.run({ task: "one", userID: "usr_alice" })).status).toBe("completed")
    expect((await ctx.engine.run({ task: "two", userID: "usr_alice" })).status).toBe("completed")
    // Bob's first step fits; his second run starts over the default.
    expect((await ctx.engine.run({ task: "three", userID: "usr_bob" })).status).toBe("completed")
    const refused = await ctx.engine.run({ task: "four", userID: "usr_bob" })
    expect(refused.status).toBe("budget_exceeded")
    expect(refused.answer).toContain("the user has spent")
    expect(ctx.scripted.requests).toHaveLength(3)
  })
})

describe("spending limits and delegated runs", () => {
  const lead = { name: "lead", description: "Delegates.", prompt: "Lead.", tools: ["list_files"] }
  const agents = Agent.registry(
    equip(
      [
        { ...lead, subagents: ["assistant"] },
        { ...plain, mode: "all" as const },
      ],
      testTools().list,
    ),
  )
  const delegate = {
    calls: [{ name: "task", arguments: { agent: "assistant", description: "work", prompt: "Do it." } }],
    usage: usage(0.25),
  }

  test("what a child run spends counts towards the limit of the agent that delegated it", async () => {
    const store = Store.memory()
    const quotas = { user: {}, agent: {}, agents: { lead: { daily: 0.5 } } }
    const ctx = process(store, [delegate, { text: "child", usage: usage(1) }], { agents, quotas })
    const result = await ctx.engine.run({ task: "go", agentID: "lead" })
    expect(result.status).toBe("budget_exceeded")
    expect(result.answer).toContain("has spent $1.2500 this day, over its quota of $0.5")
    // The delegated agent has no limit of its own, so the child finished.
    expect(ctx.scripted.requests).toHaveLength(2)
    expect(await store.costSince({ since: "1970-01-01T00:00:00.000Z", agentID: "lead", delegated: true })).toBe(1.25)
    // Its own agent's spend is what it was before: the delegated cost belongs to the child's agent too.
    expect(await store.costSince({ since: "1970-01-01T00:00:00.000Z", agentID: "lead" })).toBe(0.25)
  })

  test("a child run stops at the delegating agent's limit", async () => {
    const quotas = { user: {}, agent: {}, agents: { lead: { daily: 0.5 } } }
    const ctx = process(Store.memory(), [delegate, call, { text: "not reached" }], { agents, quotas })
    await ctx.engine.run({ task: "go", agentID: "lead" })
    expect(ctx.scripted.requests).toHaveLength(2)
    expect(ctx.events.find((event) => event.type === "budget.exceeded")).toMatchObject({ scope: "agent", max: 0.5 })
    const child = await ctx.engine.store.get(ctx.events.find((event) => event.type === "budget.exceeded")!.runID)
    expect(child?.parentRunID).toBeTruthy()
    expect(child?.answer).toContain("the delegating agent 'lead' has spent")
  })
})

const adapters = {
  memory: async () => {
    const store = Store.memory()
    return { open: async () => store, [Symbol.asyncDispose]: () => store.close() }
  },
  // Each server process has its own connections to one database.
  postgres: async () => {
    const database = await tmpDatabase()
    const opened: Store.Store[] = []
    return {
      open: async () => {
        const store = await PostgresStore.open(database.url)
        opened.push(store)
        return store
      },
      [Symbol.asyncDispose]: async () => {
        await Promise.all(opened.map((store) => store.close()))
        await database[Symbol.asyncDispose]()
      },
    }
  },
}

for (const [name, make] of Object.entries(adapters)) {
  describe.skipIf(name === "postgres" && !url)(`spending limits across processes (${name})`, () => {
    test("overshoot is at most one step for each run going on", async () => {
      await using made = await make()
      const limit = 6
      const options = { quotas: { user: {}, agent: {}, company: { daily: limit } } }
      const script = Array.from({ length: 40 }, () => call)
      const first = process(await made.open(), script, options)
      const second = process(await made.open(), script, options)
      const runs = await Promise.all(
        [first, first, second, second].map((ctx) => ctx.engine.run({ task: "go", userID: "usr_alice" })),
      )
      expect(runs.map((run) => run.status)).toEqual(Array(4).fill("budget_exceeded"))
      const spent = await (await made.open()).costSince({ since: "1970-01-01T00:00:00.000Z" })
      expect(spent).toBeGreaterThan(limit)
      // The documented margin: the limit, plus one step (here $1) for each of the four runs.
      expect(spent).toBeLessThanOrEqual(limit + runs.length)
      // Nothing more is asked of a model once the limit is passed.
      const after = await second.engine.run({ task: "go", userID: "usr_alice" })
      expect(after).toMatchObject({ status: "budget_exceeded", steps: 0 })
    })
  })
}
