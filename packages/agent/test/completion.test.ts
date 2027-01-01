/** AGE-26 and AGE-77: bounded corrections of an answer that misses the completion rules, with no action repeated. */
import { describe, expect, test } from "bun:test"
import path from "node:path"
import { z } from "zod"

import type { Event } from "@xone/contracts/event"

import { Agent } from "../src/agent"
import type { Completion } from "../src/completion"
import { Engine } from "../src/engine"
import { Loop } from "../src/loop"
import { Model } from "../src/model"
import { ScriptedModel } from "../src/model/scripted"
import { Store } from "../src/store"
import { PostgresStore } from "../src/store/postgres"
import { Tool } from "../src/tool"
import { McpTools } from "../src/tool/mcp"
import { tmpDatabase, url } from "./lib/postgres"

if (!url) console.log("Skipping the PostgreSQL completion tests: XONE_TEST_DATABASE_URL is not set")

const adapters = {
  memory: async () => ({ store: Store.memory(), [Symbol.asyncDispose]: async () => {} }),
  postgres: async () => {
    const database = await tmpDatabase()
    const store = await PostgresStore.open(database.url)
    return {
      store,
      async [Symbol.asyncDispose]() {
        await store.close()
        await database[Symbol.asyncDispose]()
      },
    }
  },
}

/** A ticket service that counts its writes, and a read-only search that returns one cited passage. */
function world() {
  const writes: unknown[] = []
  const ticket = Tool.define({
    name: "create_ticket",
    description: "Create one ticket.",
    input: z.object({ title: z.string() }),
    async execute(input) {
      writes.push(input)
      return "TICKET-1"
    },
  })
  const search = Tool.define({
    name: "search",
    description: "Search the policy.",
    input: z.object({}),
    readOnly: true,
    async execute() {
      return {
        output: "policy.md: claims need a receipt",
        citations: [
          {
            knowledgeBaseID: "knb_01890000-0000-7000-8000-000000000001",
            knowledgeBaseName: "Policies",
            documentID: "knd_01890000-0000-7000-8000-000000000002",
            documentName: "policy.md",
            chunkIndex: 0,
            text: "claims need a receipt",
          },
        ],
      }
    },
  })
  return { writes, ticket, search }
}

const call = (name: string, args: object = {}) => ({ calls: [{ name, arguments: args }] })
const ticket = call("create_ticket", { title: "broken" })
const task = (agent: string, mode: "delegate" | "handoff" = "delegate") =>
  call("task", { agent, description: "work", prompt: "do it", mode })
const DRAFT = "DRAFT: filed TICKET-1 for you."
const FIXED = "Filed TICKET-1, as policy.md requires."
const verdict = (value: number, reason = "Looks right") => ({ text: JSON.stringify({ value, reason }) })

/** A judge on its own scripted model, priced at one dollar a million tokens. */
function judge(script: ScriptedModel.Reply[], overrides: Partial<Completion.Judge> = {}) {
  const scripted = ScriptedModel.create(script)
  const info: Completion.Judge = {
    rubricVersion: 2,
    threshold: 0.7,
    timeoutMs: 5_000,
    maxCost: 1,
    prepare: (input) => ({
      model: scripted.model,
      messages: [{ role: "user", content: JSON.stringify(input) }],
      estimate: { tokens: 100, cost: 0.0001 },
      price: (usage) => (usage.input + usage.output) / 1_000_000,
    }),
    verdict: (text) => {
      try {
        return JSON.parse(text) as { value: number; reason: string }
      } catch {
        return undefined
      }
    },
    ...overrides,
  }
  return { info, requests: scripted.requests }
}

const cited: Completion.Rules = { evidence: [{ type: "citation" }] }

/** One engine per process over one store and one script. */
function setup(
  store: Store.Store,
  rules: Completion.Rules | undefined,
  agent: Partial<Agent.Input> = {},
  extra: Agent.Info[] = [],
) {
  const { writes, ticket, search } = world()
  const agents = Agent.registry([
    Agent.define({
      name: "a",
      description: "a",
      prompt: "root",
      tools: [ticket, search],
      ...(rules ? { completion: rules } : {}),
      ...agent,
    }),
    ...extra,
  ])
  const boot = (script: ScriptedModel.Reply[], later = false, model?: Model.Info) => {
    const scripted = ScriptedModel.create(script)
    const engine = Engine.create({
      model: model ?? scripted.model,
      agents,
      store,
      ruleset: { "*": "allow" },
      permissionTimeoutMs: 60_000,
      ...(later ? { now: () => Date.now() + 3_600_000 } : {}),
    })
    const events: Event.Info[] = []
    const streamed: string[] = []
    engine.subscribeAll((event) => {
      if (event.type === "text.delta") streamed.push(event.delta)
      else events.push(event as Event.Info)
    })
    return { engine, events, streamed, requests: scripted.requests }
  }
  return { writes, boot }
}

const of = <T extends Event.Type>(events: Event.Info[], type: T) =>
  events.filter((event): event is Event.Of<T> => event.type === type)

/** Everything of a run a person following it is shown as the answer or its text. */
const shown = (process: { events: Event.Info[]; streamed: string[] }) =>
  [
    ...process.streamed,
    ...of(process.events, "step.finished").map((event) => event.text ?? ""),
    ...of(process.events, "run.finished").map((event) => event.answer),
  ].join("")

async function ended(engine: Engine.Engine, store: Store.Store, runID: string) {
  const done = Promise.withResolvers<void>()
  const stop = await engine.subscribe(runID, 0, (event) => {
    if (event.type === "run.finished") done.resolve()
  })
  await done.promise
  stop()
  return (await store.get(runID))!
}

async function run(process: ReturnType<ReturnType<typeof setup>["boot"]>, store: Store.Store) {
  const info = await process.engine.start({ task: "file it and say which rule applies" })
  return ended(process.engine, store, info.id)
}

describe("completion rules", () => {
  test("a first answer that meets them is published once, after one judge call", async () => {
    const store = Store.memory()
    const scoring = judge([verdict(0.9)])
    const app = setup(store, { ...cited, judge: scoring.info })
    const process = app.boot([call("search"), ticket, { text: FIXED }])
    const info = await run(process, store)

    expect(info).toMatchObject({ status: "completed", stopReason: "completed", answer: FIXED })
    expect(info.warnings).toBeUndefined()
    expect(app.writes).toHaveLength(1)
    expect(scoring.requests).toHaveLength(1)
    expect(of(process.events, "run.finished")).toHaveLength(1)
    expect(of(process.events, "completion.evaluated")).toEqual([
      expect.objectContaining({
        attempt: 1,
        outcome: "met",
        next: "publish",
        score: 0.9,
        threshold: 0.7,
        rubricVersion: 2,
        usage: expect.objectContaining({ total: 15 }),
      }),
    ])
    // The judge's usage is the run's usage.
    expect(info.usage.total).toBe(4 * 15)
    expect(process.streamed).toEqual([])
  })

  test("a missing citation is repaired once, with one ticket and one published answer", async () => {
    const store = Store.memory()
    const scoring = judge([verdict(1)])
    const app = setup(store, { ...cited, judge: scoring.info })
    const process = app.boot([
      call("search"),
      ticket,
      { text: DRAFT },
      // Writes are refused in the correction turn; reads are not.
      ticket,
      call("search"),
      { text: FIXED },
    ])
    const info = await run(process, store)

    expect(info).toMatchObject({ status: "completed", stopReason: "completed", answer: FIXED })
    expect(info.warnings).toBeUndefined()
    expect(app.writes).toHaveLength(1)
    expect(await store.writes(info.id)).toHaveLength(1)
    const tools = of(process.events, "tool.finished")
    expect(tools.map((event) => [event.tool, event.notRun])).toEqual([
      ["search", undefined],
      ["create_ticket", undefined],
      ["create_ticket", "denied"],
      ["search", undefined],
    ])
    expect(shown(process)).not.toContain("DRAFT")
    expect(of(process.events, "run.finished")).toHaveLength(1)
    expect(
      of(process.events, "completion.evaluated").map((event) => [event.attempt, event.outcome, event.next]),
    ).toEqual([
      [1, "unmet", "correct"],
      [2, "met", "publish"],
    ])
    // The judge is only asked once the evidence is there.
    expect(scoring.requests).toHaveLength(1)
    // The correction reads what was already confirmed, ticket identity included.
    const correction = process.requests[3]!.messages
    expect(correction.some((message) => String(message.content).includes("TICKET-1"))).toBe(true)
    expect(String(correction.at(-1)!.content)).toContain("Writes are disabled")
    // Neither the rejected draft nor the feedback carries into the conversation.
    const messages = JSON.stringify(await store.messages(info.id))
    expect(messages).not.toContain("DRAFT")
    expect(messages).not.toContain("Completion check")
  })

  test("a score below the threshold gives the one turn, with the reviewer's reason", async () => {
    const store = Store.memory()
    const scoring = judge([verdict(0.2, "No amount is stated"), verdict(0.8)])
    const app = setup(store, { evidence: [], judge: scoring.info })
    const process = app.boot([{ text: DRAFT }, { text: FIXED }])
    const info = await run(process, store)

    expect(info).toMatchObject({ stopReason: "completed", answer: FIXED })
    expect(String(process.requests[1]!.messages.at(-1)!.content)).toContain("No amount is stated")
    expect(scoring.requests).toHaveLength(2)
    expect(String(scoring.requests[1]!.messages[0]!.content)).not.toContain("DRAFT")
  })

  test("a repeated failure ends flagged, never as plain success, after exactly one turn", async () => {
    const store = Store.memory()
    const app = setup(store, cited)
    const process = app.boot([ticket, { text: DRAFT }, { text: "Still filed TICKET-1." }, { text: "unused" }])
    const info = await run(process, store)

    expect(info).toMatchObject({ status: "completed", stopReason: "criteria_unmet", answer: "Still filed TICKET-1." })
    expect(info.warnings).toEqual([expect.stringContaining("Completion criteria were not met: missing a citation")])
    expect(process.requests).toHaveLength(3)
    expect(app.writes).toHaveLength(1)
  })

  test("further turns stop at the limit, with writes off and no draft left in the conversation", async () => {
    const store = Store.memory()
    const scoring = judge([verdict(0.1, "first"), verdict(0.2, "second"), verdict(0.3, "third"), verdict(1)])
    const app = setup(store, { evidence: [], judge: scoring.info, maxCorrections: 2 })
    const process = app.boot([
      ticket,
      { text: "DRAFT one" },
      ticket,
      { text: "DRAFT two" },
      ticket,
      { text: "Third answer." },
      { text: "unused" },
    ])
    const info = await run(process, store)

    expect(info).toMatchObject({ status: "completed", stopReason: "criteria_unmet", answer: "Third answer." })
    expect(info.warnings).toEqual([expect.stringContaining("below the threshold")])
    expect(app.writes).toHaveLength(1)
    expect(scoring.requests).toHaveLength(3)
    expect(of(process.events, "completion.evaluated").map((event) => [event.attempt, event.next])).toEqual([
      [1, "correct"],
      [2, "correct"],
      [3, "publish"],
    ])
    expect(of(process.events, "tool.finished").map((event) => event.notRun)).toEqual([undefined, "denied", "denied"])
    expect(String(process.requests[2]!.messages.at(-1)!.content)).toContain("You have 2 turns left")
    expect(String(process.requests[4]!.messages.at(-1)!.content)).toContain("You have this one turn")
    // The judge never sees a rejected answer, and the conversation carries none on.
    expect(String(scoring.requests[2]!.messages[0]!.content)).not.toContain("DRAFT")
    expect(shown(process)).not.toContain("DRAFT")
    const messages = JSON.stringify(await store.messages(info.id))
    expect(messages).not.toContain("DRAFT")
    expect(messages).not.toContain("Completion check")
  })

  test("the judge's cost ceiling covers its calls of every turn together", async () => {
    const store = Store.memory()
    const scoring = judge([verdict(0.1), verdict(1)], { maxCost: 0.000105 })
    const app = setup(store, { evidence: [], judge: scoring.info, maxCorrections: 3 })
    const info = await run(app.boot([{ text: DRAFT }, { text: FIXED }, { text: "unused" }]), store)

    expect(info).toMatchObject({ stopReason: "criteria_unverified", answer: FIXED })
    expect(scoring.requests).toHaveLength(1)
  })

  test("the same evidence missing twice in a row ends the run early", async () => {
    const store = Store.memory()
    const app = setup(store, { ...cited, maxCorrections: 3 })
    const process = app.boot([ticket, { text: DRAFT }, { text: "Still filed TICKET-1." }, { text: "unused" }])
    const info = await run(process, store)

    expect(info).toMatchObject({ stopReason: "criteria_unmet", answer: "Still filed TICKET-1." })
    expect(info.warnings).toEqual([expect.stringContaining("The same evidence was still missing")])
    expect(process.requests).toHaveLength(3)
    expect(app.writes).toHaveLength(1)
  })

  test("less evidence missing than before earns another turn", async () => {
    const store = Store.memory()
    const rules: Completion.Rules = {
      evidence: [{ type: "tool", tool: "search" }, { type: "citation" }],
      maxCorrections: 2,
    }
    const app = setup(store, rules)
    const process = app.boot([{ text: DRAFT }, call("search"), { text: "no name" }, { text: FIXED }])
    const info = await run(process, store)

    expect(info).toMatchObject({ stopReason: "completed", answer: FIXED })
    expect(process.requests).toHaveLength(4)
  })

  test("required tool evidence is checked from the run's record", async () => {
    const store = Store.memory()
    const app = setup(store, { evidence: [{ type: "tool", tool: "create_ticket" }] })
    const met = await run(app.boot([ticket, { text: "filed" }]), store)
    const unmet = await run(app.boot([{ text: "I filed TICKET-9." }, { text: "I did." }]), store)

    expect(met.stopReason).toBe("completed")
    expect(unmet.stopReason).toBe("criteria_unmet")
    // A write cannot be made up for in the correction.
    expect(app.writes).toHaveLength(1)
  })

  for (const [limit, agent] of [
    ["steps", { maxSteps: 2 }],
    ["tokens", { budget: { maxTokens: 30 } }],
  ] as const) {
    test(`an exhausted ${limit} budget gives no turn and says so`, async () => {
      const store = Store.memory()
      const app = setup(store, cited, agent)
      const process = app.boot([ticket, { text: DRAFT }, { text: "unused" }])
      const info = await run(process, store)

      expect(info).toMatchObject({ status: "completed", stopReason: "criteria_unmet", answer: DRAFT })
      expect(info.warnings).toEqual([expect.stringContaining("no budget left for a correction")])
      expect(process.requests).toHaveLength(2)
    })
  }

  test("a correction that runs out of budget publishes the first answer, flagged", async () => {
    const store = Store.memory()
    const app = setup(store, cited, { budget: { maxTokens: 40 } })
    const info = await run(app.boot([ticket, { text: DRAFT }, call("search"), { text: "unused" }]), store)

    expect(info).toMatchObject({ status: "completed", stopReason: "criteria_unmet", answer: DRAFT })
    expect(info.warnings).toEqual([expect.stringContaining("The correction did not finish")])
  })

  test("a correction whose model fails publishes the first answer, flagged", async () => {
    const store = Store.memory()
    const app = setup(store, cited)
    const info = await run(app.boot([{ text: DRAFT }]), store)

    expect(info).toMatchObject({ status: "completed", stopReason: "criteria_unmet", answer: DRAFT })
  })

  const hung: Model.Info = { id: "hung", generate: () => new Promise<never>(() => {}) }
  const prepared = (model: Model.Info) => ({
    model,
    messages: [],
    estimate: { tokens: 1, cost: 0.5 },
    price: () => 0,
  })
  for (const [reason, overrides, agent] of [
    ["timeout", { timeoutMs: 20, prepare: () => prepared(hung) }, {}],
    ["judge_error", {}, {}],
    ["unreadable_verdict", {}, {}],
    ["unpriced", { prepare: () => ({ unavailable: "unpriced" as const }) }, {}],
    ["unconfigured", { prepare: () => ({ unavailable: "unconfigured" as const }) }, {}],
    ["cost_ceiling", { maxCost: 0.00001 }, {}],
    ["budget", {}, { budget: { maxTokens: 50 } }],
  ] as const) {
    test(`a judge that is unavailable (${reason}) is neither a pass nor a failed criterion`, async () => {
      const store = Store.memory()
      const scoring = judge(reason === "unreadable_verdict" ? [{ text: "fine" }] : [], overrides)
      const app = setup(store, { evidence: [], judge: scoring.info }, agent)
      const process = app.boot([{ text: DRAFT }, { text: "unused" }])
      const info = await run(process, store)

      expect(info).toMatchObject({ status: "completed", stopReason: "criteria_unverified", answer: DRAFT })
      expect(info.warnings).toEqual([expect.stringContaining("could not be checked")])
      expect(of(process.events, "completion.evaluated")).toEqual([
        expect.objectContaining({ outcome: "unavailable", unavailable: reason, next: "publish" }),
      ])
      expect(process.requests).toHaveLength(1)
      if (reason === "timeout") expect(info.usage.cost).toBeCloseTo(0.5)
    })
  }

  test("a cut-off verdict is unreadable even when it parses", async () => {
    const store = Store.memory()
    const scoring = judge([{ ...verdict(0.9), finishReason: "length" }])
    const app = setup(store, { evidence: [], judge: scoring.info })
    const process = app.boot([{ text: DRAFT }])
    await run(process, store)

    expect(of(process.events, "completion.evaluated")).toEqual([
      expect.objectContaining({ outcome: "unavailable", unavailable: "unreadable_verdict" }),
    ])
  })

  test("a run that lost its authority while answering is not judged", async () => {
    const store = Store.memory()
    const scoring = judge([verdict(0.9)])
    const agents = Agent.registry([
      Agent.define({
        name: "a",
        description: "a",
        prompt: "p",
        tools: [],
        completion: { evidence: [], judge: scoring.info },
      }),
    ])
    const scripted = ScriptedModel.create([{ text: DRAFT }])
    let stopped: string | undefined
    const engine = Engine.create({
      model: {
        id: scripted.model.id,
        generate: async (request) => {
          const reply = await scripted.model.generate(request)
          stopped = "This agent is unavailable."
          return reply
        },
      },
      agents,
      store,
      ruleset: { "*": "allow" },
      permissionTimeoutMs: 60_000,
      authorize: async () => stopped,
    })
    const { runID } = await engine.run({ task: "go" })

    expect(scoring.requests).toHaveLength(0)
    expect(await store.get(runID)).toMatchObject({ status: "blocked", answer: "This agent is unavailable." })
  })

  test("a judge's reason is screened before it is recorded", async () => {
    const store = Store.memory()
    const scoring = judge([verdict(0.9, "Mentions hunter2-secret")])
    const agents = Agent.registry([
      Agent.define({
        name: "a",
        description: "a",
        prompt: "p",
        tools: [],
        completion: { evidence: [], judge: scoring.info },
      }),
    ])
    const engine = Engine.create({
      model: ScriptedModel.create([{ text: "done" }]).model,
      agents,
      store,
      ruleset: { "*": "allow" },
      permissionTimeoutMs: 60_000,
      knownSecrets: () => ["hunter2-secret"],
    })
    const { runID } = await engine.run({ task: "go" })
    const [event] = of(await store.events(runID), "completion.evaluated")
    expect(event?.reason).toBe("Mentions ***")
  })

  test("a structured result is checked, corrected and validated again", async () => {
    const store = Store.memory()
    const output = { schema: { type: "object", properties: { note: { type: "string" } }, required: ["note"] } }
    const app = setup(store, cited, { output })
    const process = app.boot([
      call("search"),
      call("submit_result", { note: "DRAFT" }),
      call("submit_result", { note: "per policy.md" }),
    ])
    const info = await run(process, store)

    expect(info).toMatchObject({ stopReason: "completed", output: { note: "per policy.md" } })
    expect(JSON.stringify(of(process.events, "tool.called"))).not.toContain("DRAFT")
    expect(shown(process)).not.toContain("DRAFT")
  })

  test("invalid structured results count towards one limit across both attempts", async () => {
    const store = Store.memory()
    const output = { schema: { type: "object", properties: { note: { type: "string" } }, required: ["note"] } }
    const app = setup(store, cited, { output })
    const process = app.boot([
      call("submit_result", {}),
      call("submit_result", { note: "draft" }),
      call("submit_result", {}),
      { text: "unused" },
    ])
    const info = await run(process, store)

    expect(info).toMatchObject({ stopReason: "criteria_unmet", output: { note: "draft" } })
    expect(process.requests).toHaveLength(3)
  })

  test("without rules the answer streams as before and nothing is evaluated", async () => {
    const store = Store.memory()
    const app = setup(store, undefined)
    const process = app.boot([ticket, { text: DRAFT }, { text: "unused" }])
    const info = await run(process, store)

    expect(info).toMatchObject({ stopReason: "completed", answer: DRAFT })
    expect(process.streamed.join("")).toBe(DRAFT)
    expect(of(process.events, "step.finished").at(-1)?.text).toBe(DRAFT)
    expect(of(process.events, "completion.evaluated")).toEqual([])
    expect(process.requests).toHaveLength(2)
    expect((await store.lastCheckpoint(info.id))?.format).toBe(1)
  })

  test("a checkpoint of a run with rules is one an older process leaves alone", async () => {
    const store = Store.memory()
    const app = setup(store, cited)
    const info = await run(app.boot([ticket, { text: DRAFT }, { text: DRAFT }]), store)

    expect((await store.lastCheckpoint(info.id))?.format).toBe(2)
  })
})

describe("writes during a correction", () => {
  test("a child can neither write for the parent nor take the conversation over", async () => {
    const store = Store.memory()
    const remote = world()
    const writer = Agent.define({
      name: "writer",
      description: "Writes",
      prompt: "writer",
      tools: [remote.ticket],
      mode: "subagent",
    })
    const reader = Agent.define({
      name: "reader",
      description: "Reads",
      prompt: "reader",
      tools: [remote.search],
      mode: "subagent",
    })
    const app = setup(store, cited, { subagents: ["writer", "reader"] }, [writer, reader])
    const process = app.boot([
      { text: DRAFT },
      task("writer"),
      task("writer", "handoff"),
      task("reader"),
      // A child of a correcting run may not even ask the person anything.
      call("ask_user", { question: "DRAFT: is this right?" }),
      { text: "child answer" },
      { text: "No rule found." },
    ])
    const info = await run(process, store)

    expect(info.stopReason).toBe("criteria_unmet")
    expect(remote.writes).toEqual([])
    const children = await store.children(info.id)
    expect(children.map((child) => child.agent)).toEqual(["reader"])
    expect(
      of(process.events, "tool.finished")
        .filter((event) => event.notRun === "denied")
        .map((event) => event.tool),
    ).toEqual(["task", "task", "ask_user"])
  })

  test("an MCP tool that writes is refused", async () => {
    const connection = await McpTools.connect("echo", {
      command: globalThis.process.execPath,
      args: [path.join(import.meta.dir, "fixtures", "echo-server.ts")],
    })
    try {
      const store = Store.memory()
      const app = setup(store, cited, { tools: connection.tools })
      const process = app.boot([
        { text: DRAFT },
        call("echo_add", { a: 1, b: 2 }),
        call("echo_echo", { text: "hi" }),
        { text: "still none" },
      ])
      await run(process, store)

      expect(of(process.events, "tool.finished").map((event) => [event.tool, event.notRun])).toEqual([
        ["echo_add", "denied"],
        ["echo_echo", undefined],
      ])
    } finally {
      await connection.close()
    }
  })
})

describe("child runs and handoffs", () => {
  const helper = (completion?: Completion.Rules) =>
    Agent.define({
      name: "helper",
      description: "Helps",
      prompt: "helper",
      tools: [],
      mode: "subagent",
      ...(completion ? { completion } : {}),
    })

  test("a delegated child's answer is not published, so its rules do not apply", async () => {
    const store = Store.memory()
    const app = setup(store, undefined, { subagents: ["helper"] }, [helper(cited)])
    const process = app.boot([task("helper"), { text: "child answer" }, { text: "final" }])
    const info = await run(process, store)

    expect(info).toMatchObject({ stopReason: "completed", answer: "final" })
    expect(of(process.events, "completion.evaluated")).toEqual([])
  })

  for (const owner of ["the handing-off agent", "the agent taking over"] as const) {
    test(`a handoff answer meets the rules of ${owner}, and its run reports the result`, async () => {
      const store = Store.memory()
      const mine = owner === "the handing-off agent"
      const app = setup(store, mine ? cited : undefined, { subagents: ["helper"] }, [helper(mine ? undefined : cited)])
      const process = app.boot([task("helper", "handoff"), { text: DRAFT }, { text: "Still nothing." }])
      const info = await run(process, store)
      const [child] = await store.children(info.id)

      expect(child).toMatchObject({ stopReason: "criteria_unmet", answer: "Still nothing." })
      expect(info).toMatchObject({ stopReason: "criteria_unmet", answer: "Still nothing." })
      expect(info.warnings).toEqual(child!.warnings!)
      expect(shown(process)).not.toContain("DRAFT")
    })
  }
})

for (const [name, make] of Object.entries(adapters)) {
  describe.skipIf(name === "postgres" && !url)(`restarts (${name})`, () => {
    /** A model that answers from the script and then never again, like a process that died waiting. */
    const dying = (script: ScriptedModel.Reply[]) => {
      const scripted = ScriptedModel.create(script)
      const hung = Promise.withResolvers<void>()
      let left = script.length
      const model: Model.Info = {
        id: "scripted",
        generate: (request) => {
          if (left-- > 0) return scripted.model.generate(request)
          hung.resolve()
          return new Promise<never>(() => {})
        },
      }
      return { model, hung: hung.promise }
    }

    /** The process dies right after the first checkpoint that matches was stored. */
    const dieAt = (store: Store.Store, matches: (snapshot: Loop.Checkpoint) => boolean) => {
      const checkpoint = store.checkpoint.bind(store)
      const died = Promise.withResolvers<void>()
      let dead = false
      store.checkpoint = async (runID, snapshot, owner) => {
        if (!dead) await checkpoint(runID, snapshot, owner)
        if (!dead && !matches(snapshot)) return
        dead = true
        died.resolve()
        await new Promise<never>(() => {})
      }
      return { died: died.promise, revive: () => void (store.checkpoint = checkpoint) }
    }

    const resume = async (
      app: ReturnType<typeof setup>,
      store: Store.Store,
      runID: string,
      script: ScriptedModel.Reply[],
    ) => {
      const second = app.boot(script, true)
      await second.engine.recover({ resume: true })
      return { ...second, info: await ended(second.engine, store, runID) }
    }

    const points = [
      {
        point: "with the draft stored and not yet checked",
        at: (snapshot: Loop.Checkpoint) => snapshot.completion?.candidate !== undefined,
        script: [{ text: FIXED }],
        outcome: "completed",
        judged: 0,
        judgedAfter: 1,
      },
      {
        point: "as the judge call goes out",
        at: (snapshot: Loop.Checkpoint) => snapshot.completion?.judging !== undefined,
        script: [{ text: "unused" }],
        outcome: "criteria_unverified",
        judged: 0,
        judgedAfter: 0,
      },
      {
        point: "with the verdict stored",
        at: (snapshot: Loop.Checkpoint) => snapshot.completion?.verdict !== undefined,
        script: [{ text: "unused" }],
        outcome: "completed",
        judged: 1,
        judgedAfter: 1,
      },
    ]
    for (const { point, at, script, outcome, judged, judgedAfter } of points) {
      test(`a restart ${point} asks the judge at most once`, async () => {
        await using db = await make()
        const scoring = judge([verdict(0.9), verdict(0.9)])
        const app = setup(db.store, { ...cited, judge: scoring.info })
        const death = dieAt(db.store, at)
        const first = app.boot([call("search"), ticket, { text: FIXED }])
        const started = await first.engine.start({ task: "file it" })
        await death.died
        expect(scoring.requests).toHaveLength(judged)

        death.revive()
        const second = await resume(app, db.store, started.id, script)

        expect(second.info).toMatchObject({ stopReason: outcome, answer: FIXED })
        expect(second.requests).toHaveLength(0)
        expect(scoring.requests).toHaveLength(judgedAfter)
        expect(app.writes).toHaveLength(1)
      })
    }

    test("a restart once the turn is granted gives no second one, and writes stay off", async () => {
      await using db = await make()
      const app = setup(db.store, cited)
      const death = dieAt(db.store, (snapshot) => snapshot.completion?.correction !== undefined)
      const first = app.boot([ticket, { text: DRAFT }])
      const started = await first.engine.start({ task: "file it" })
      await death.died

      death.revive()
      const second = await resume(app, db.store, started.id, [ticket, { text: "no citation" }, { text: "unused" }])

      expect(second.info).toMatchObject({ stopReason: "criteria_unmet", answer: "no citation" })
      expect(second.requests).toHaveLength(2)
      expect(app.writes).toHaveLength(1)
    })

    test("a restart between corrections grants no extra turn and asks the judge no call twice", async () => {
      await using db = await make()
      const scoring = judge([verdict(0.1, "first"), verdict(0.2, "second"), verdict(0.3, "third"), verdict(1)])
      const app = setup(db.store, { evidence: [], judge: scoring.info, maxCorrections: 2 })
      const death = dieAt(db.store, (snapshot) => snapshot.completion?.earlier !== undefined)
      const first = app.boot([ticket, { text: "DRAFT one" }, { text: "DRAFT two" }])
      const started = await first.engine.start({ task: "file it" })
      await death.died
      expect(scoring.requests).toHaveLength(2)
      expect((await db.store.lastCheckpoint(started.id))?.format).toBe(4)

      death.revive()
      const second = await resume(app, db.store, started.id, [ticket, { text: "Third answer." }, { text: "unused" }])

      expect(second.info).toMatchObject({ stopReason: "criteria_unmet", answer: "Third answer." })
      expect(second.requests).toHaveLength(2)
      expect(scoring.requests).toHaveLength(3)
      expect(app.writes).toHaveLength(1)
      expect(JSON.stringify(await db.store.messages(started.id))).not.toContain("DRAFT")
    })

    test("a restart in the middle of the correction turn keeps it the only one", async () => {
      await using db = await make()
      const app = setup(db.store, cited)
      const model = dying([ticket, { text: DRAFT }, call("search")])
      const first = app.boot([], false, model.model)
      const started = await first.engine.start({ task: "file it" })
      await model.hung

      const second = await resume(app, db.store, started.id, [ticket, { text: FIXED }, { text: "unused" }])

      expect(second.info).toMatchObject({ stopReason: "completed", answer: FIXED })
      expect(second.requests).toHaveLength(2)
      expect(app.writes).toHaveLength(1)
      expect(JSON.stringify(await db.store.messages(started.id))).not.toContain("DRAFT")
    })
  })
}
