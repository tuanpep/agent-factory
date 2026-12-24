import { describe, expect, test } from "bun:test"
import { z } from "zod"

import { Event } from "@xone/contracts/event"

import { Agent } from "../src/agent"
import { Engine } from "../src/engine"
import { Loop } from "../src/loop"
import { Model } from "../src/model"
import { ScriptedModel } from "../src/model/scripted"
import { Store } from "../src/store"
import { PostgresStore } from "../src/store/postgres"
import { Tool } from "../src/tool"
import { tmpDatabase, url } from "./lib/postgres"

if (!url) console.log("Skipping the PostgreSQL stop reason tests: XONE_TEST_DATABASE_URL is not set")

const adapters = {
  memory: async () => {
    const store = Store.memory()
    return { store, [Symbol.asyncDispose]: () => store.close() }
  },
  postgres: async () => {
    const database = await tmpDatabase()
    const store = await PostgresStore.open(database.url)
    return {
      store,
      [Symbol.asyncDispose]: async () => {
        await store.close()
        await database[Symbol.asyncDispose]()
      },
    }
  },
}

/** A point a test holds execution at: `reached` settles when `pass` is waiting, `open` lets it go on. */
function gate() {
  const reached = Promise.withResolvers<void>()
  const released = Promise.withResolvers<void>()
  return {
    reached: reached.promise,
    open: () => released.resolve(),
    pass: () => {
      reached.resolve()
      return released.promise
    },
  }
}

/** Every model call answers from the script after `pass`, ignoring the run's abort signal like a slow provider. */
function gated(model: Model.Info, pass: () => Promise<void>): Model.Info {
  return { id: model.id, generate: (request) => pass().then(() => model.generate({ ...request, signal: undefined })) }
}

const rejected = { amount: 42, decision: "reject" }
const schema = {
  type: "object",
  additionalProperties: false,
  required: ["amount", "decision"],
  properties: { amount: { type: "number" }, decision: { type: "string" } },
}
const ticket = { calls: [{ name: "create_ticket", arguments: {} }] }
const read = { calls: [{ name: "read", arguments: {} }] }

function setup(
  store: Store.Store,
  script: ScriptedModel.Reply[],
  {
    agent = {},
    read: onRead = async () => "read",
    model,
    ...options
  }: Partial<Engine.Options> & { agent?: Partial<Agent.Input>; read?: () => Promise<string> } = {},
) {
  const scripted = ScriptedModel.create(script)
  const writes: string[] = []
  const tools = [
    Tool.define({ name: "read", description: "Read.", input: z.object({}), effect: "read", execute: () => onRead() }),
    Tool.define({
      name: "create_ticket",
      description: "Create a ticket.",
      input: z.object({}),
      execute: async () => {
        writes.push("ticket")
        return "TICKET-0001"
      },
    }),
  ]
  const engine = Engine.create({
    model: model ?? scripted.model,
    agents: Agent.registry([Agent.define({ name: "reviewer", description: "", prompt: "p", tools, ...agent })]),
    store,
    ruleset: { "*": "allow", create_ticket: "ask" },
    permissionTimeoutMs: 60_000,
    ...options,
  })
  /** Each pushed event, with what the store said about the run at that moment. */
  const pushed: { event: Event.Info; stored: Promise<string | undefined> }[] = []
  engine.subscribeAll((event) => {
    if ("seq" in event) pushed.push({ event, stored: store.get(event.runID).then((run) => run?.status) })
  })
  const next = <T extends Event.Type>(type: T) =>
    new Promise<Event.Of<T>>((resolve) => {
      const stop = engine.subscribeAll((event) => {
        if (event.type !== type) return
        stop()
        resolve(event as Event.Of<T>)
      })
    })
  return { engine, scripted, writes, pushed, next }
}

/** The run as a fresh reader sees it, checked against the one terminal transition every run has. */
async function reread(store: Store.Store, runID: string) {
  const run = (await store.get(runID))!
  const events = (await store.events(runID)).map((event) => Event.Info.parse(event))
  const ends = events.filter((event) => event.type === "run.finished")
  expect(ends).toHaveLength(1)
  expect(events.at(-1)).toBe(events.find((event) => event.type === "run.finished")!)
  expect(events.map((event) => event.seq)).toEqual(events.map((_, index) => index + 1))
  expect(ends[0]).toMatchObject({ status: run.status, stopReason: run.stopReason! })
  expect(ends[0]!.output).toEqual(run.output)
  return { run, events, end: ends[0]! }
}

const results = (events: Event.Info[]) => events.filter((event) => event.type === "tool.finished")

for (const [name, make] of Object.entries(adapters)) {
  describe.skipIf(name === "postgres" && !url)(`Run stop reason (${name})`, () => {
    test("a rejected expense completes: the run result and the business result are separate facts", async () => {
      await using made = await make()
      const ctx = setup(
        made.store,
        [ticket, { calls: [{ name: "submit_result", arguments: rejected }] }, { text: "unused" }],
        { agent: { output: { schema } } },
      )
      const asked = ctx.next("permission.asked")
      const info = await ctx.engine.start({ task: "Review the claim." })
      const request = (await asked).request
      const end = ctx.next("run.finished")

      // A reload while it waits says so from the stored facts alone.
      const waiting = await made.store.events(info.id)
      expect(Event.phase((await made.store.get(info.id))!.status, waiting)).toBe("waiting")
      expect(waiting.reduce(Event.applyWaiting, [])).toEqual([
        { kind: "approval", requestID: request.id, callID: request.callID },
      ])

      ctx.engine.permission.reply(request.id, "reject")
      await end
      const after = await reread(made.store, info.id)
      expect(after.run).toMatchObject({ status: "completed", stopReason: "completed", output: rejected })
      expect(Event.phase(after.run.status, after.events)).toBe("terminal")
      expect(results(after.events)[0]).toMatchObject({ approval: "rejected", notRun: "rejected" })
      expect(results(after.events)[1]).not.toHaveProperty("notRun")
      expect(ctx.writes).toEqual([])
      // Persisted before published.
      expect(await ctx.pushed.at(-1)!.stored).toBe("completed")
    })

    test("a run with no events yet is accepted, and one waiting on a question says so", async () => {
      await using made = await make()
      const ctx = setup(made.store, [{ calls: [{ name: "ask_user", arguments: { question: "Which?" } }] }])
      expect(Event.phase("running", [])).toBe("accepted")
      const asked = ctx.next("input.requested")
      const info = await ctx.engine.start({ task: "t" })
      await asked
      expect((await made.store.events(info.id)).reduce(Event.applyWaiting, [])[0]).toMatchObject({ kind: "question" })
      const end = ctx.next("run.finished")
      ctx.engine.cancel(info.id)
      await end
      expect((await reread(made.store, info.id)).run.stopReason).toBe("cancelled")
    })

    test.each([
      ["tokens", "budget_exceeded", { agent: { budget: { maxTokens: 1 } } }],
      ["cost", "budget_exceeded", { agent: { budget: { maxCost: 0.5 } } }],
      ["quota", "budget_exceeded", { quotas: { user: {}, agent: { daily: 0.5 } } }],
      ["steps", "max_steps", { agent: { maxSteps: 1 } }],
      ["loop", "looped", { repeatLimit: 1 }],
    ] as const)("a %s limit is named on the terminal fact", async (reason, status, options) => {
      await using made = await make()
      const reply = { ...read, usage: { input: 10, output: 5, total: 15, cost: 1 } }
      const ctx = setup(made.store, [reply, reply, reply], options)
      const result = await ctx.engine.run({ task: "t" })
      const { run, end } = await reread(made.store, result.runID)
      expect(run).toMatchObject({ status, stopReason: reason })
      expect(end).not.toHaveProperty("output")
    })

    test("a guardrail stop is a guard stop, and a model failure is an error", async () => {
      await using made = await make()
      const guarded = setup(made.store, [], {
        guards: [
          { id: "g", stages: ["input"], onError: "block", check: () => ({ action: "block", reason: "not allowed" }) },
        ],
      })
      const blocked = await guarded.engine.run({ task: "t" })
      expect((await reread(made.store, blocked.runID)).run).toMatchObject({ status: "blocked", stopReason: "guard" })

      const broken = setup(made.store, [])
      const failed = await broken.engine.run({ task: "t" })
      expect((await reread(made.store, failed.runID)).run).toMatchObject({ status: "failed", stopReason: "error" })
    })

    test("an error records what failed in fixed words, and nothing else does", async () => {
      await using made = await make()
      const endOf = async (options: Parameters<typeof setup>[2], script: ScriptedModel.Reply[] = []) => {
        const result = await setup(made.store, script, options).engine.run({ task: "t" })
        return (await reread(made.store, result.runID)).end
      }
      const limited = await endOf({}, [{ error: new Model.Error("bad_request", "Rejected: QUOTED-REQUEST") }])
      expect(limited).toMatchObject({ status: "failed" })
      expect(limited).toHaveProperty("failure", { kind: "model", step: 1, reason: "bad_request" })

      const crashed: Model.Info = { id: "m", generate: () => Promise.reject(new Error("socket table full")) }
      expect(await endOf({ model: crashed })).toHaveProperty("failure", { kind: "internal", step: 1 })

      expect(await endOf({}, [{ refusal: "No." }])).not.toHaveProperty("failure")
      expect(await endOf({}, [{ text: "Done." }])).not.toHaveProperty("failure")
    })

    test("a cancel accepted while the final answer is in flight wins over completion", async () => {
      await using made = await make()
      const held = gate()
      const scripted = ScriptedModel.create([{ text: "Approved." }])
      const ctx = setup(made.store, [], { model: gated(scripted.model, held.pass) })
      const end = ctx.next("run.finished")
      const info = await ctx.engine.start({ task: "t" })
      await held.reached
      expect(ctx.engine.cancel(info.id)).toBe(true)
      held.open()
      await end
      const { run } = await reread(made.store, info.id)
      expect(run).toMatchObject({ status: "aborted", stopReason: "cancelled", answer: "The run was cancelled." })
    })

    test("a cancel during the completion checks records no result", async () => {
      await using made = await make()
      const held = gate()
      const ctx = setup(made.store, [{ calls: [{ name: "submit_result", arguments: rejected }] }], {
        agent: { output: { schema, files: [{ name: "report.md", required: true }] } },
        workspaceFiles: () => held.pass().then(() => [{ filename: "report.md" }]),
      })
      const end = ctx.next("run.finished")
      const info = await ctx.engine.start({ task: "t" })
      await held.reached
      expect(ctx.engine.cancel(info.id)).toBe(true)
      held.open()
      await end
      const { run } = await reread(made.store, info.id)
      expect(run).toMatchObject({ status: "aborted", stopReason: "cancelled" })
      expect(run.output).toBeUndefined()
    })

    test("a cancel after the outcome is committed is refused and changes nothing", async () => {
      await using made = await make()
      const held = gate()
      const store: Store.Store = {
        ...made.store,
        finish: (...args) => held.pass().then(() => made.store.finish(...args)),
      }
      const ctx = setup(store, [{ text: "Done." }])
      const end = ctx.next("run.finished")
      const info = await ctx.engine.start({ task: "t" })
      await held.reached
      expect(ctx.engine.cancel(info.id)).toBe(false)
      held.open()
      await end
      expect((await reread(made.store, info.id)).run).toMatchObject({ status: "completed", stopReason: "completed" })
    })

    test("a cancel keeps the result of the call in flight and marks the rest as never run", async () => {
      await using made = await make()
      const held = gate()
      const ctx = setup(made.store, [{ calls: [read.calls[0]!, ticket.calls[0]!] }], {
        read: () => held.pass().then(() => "read anyway"),
      })
      const end = ctx.next("run.finished")
      const info = await ctx.engine.start({ task: "t" })
      await held.reached
      ctx.engine.cancel(info.id)
      held.open()
      await end
      const { events, run } = await reread(made.store, info.id)
      expect(run.stopReason).toBe("cancelled")
      const [first, second] = results(events)
      expect(first).toMatchObject({ output: "read anyway" })
      expect(first).not.toHaveProperty("notRun")
      expect(second).toMatchObject({ output: Loop.CANCELLED, notRun: "cancelled" })
      expect(ctx.writes).toEqual([])
    })

    test("a cancel during an approval wait records no rejection by anyone", async () => {
      await using made = await make()
      const ctx = setup(made.store, [ticket])
      const asked = ctx.next("permission.asked")
      const info = await ctx.engine.start({ task: "t" })
      await asked
      const end = ctx.next("run.finished")
      ctx.engine.cancel(info.id)
      await end
      const { events } = await reread(made.store, info.id)
      expect(results(events)[0]).toMatchObject({ output: Loop.CANCELLED, notRun: "cancelled", approval: "none" })
      expect(events.reduce(Event.applyWaiting, [])).toEqual([])
    })

    test("an interrupted run keeps its recovery's reason when the old process finishes late", async () => {
      await using made = await make()
      const held = gate()
      let time = 0
      const first = setup(made.store, [read, { text: "late" }], {
        read: () => held.pass().then(() => "read"),
        now: () => time,
        leaseMs: 10,
      })
      const info = await first.engine.start({ task: "t" })
      await held.reached
      time = 1000
      const second = setup(made.store, [], { now: () => time, leaseMs: 10 })
      expect((await second.engine.recover()).interrupted).toEqual([info.id])

      const gone = new Promise<void>((resolve) => {
        const check = () => (first.engine.isActive(info.id) ? setImmediate(check) : resolve())
        held.open()
        check()
      })
      await gone
      const { run, events } = await reread(made.store, info.id)
      expect(run).toMatchObject({ status: "interrupted", stopReason: "process_ended" })
      // The call was in flight when the process was given up on: it may have run.
      expect(results(events).filter((event) => event.type === "tool.finished" && event.notRun)).toEqual([])
    })

    test("finishing twice keeps the first terminal fact", async () => {
      await using made = await make()
      const store = made.store
      await store.create({ id: "run_twice", task: "t", agentID: "a", agent: "a", model: "m", owner: "proc_1" })
      const usage = { input: 0, output: 0, total: 0, cached: 0, cost: 0 }
      const outcome = { answer: "", steps: 0, toolCalls: 0, toolErrors: 0, usage, messages: [] }
      const [one, two] = await Promise.all([
        store.finish("run_twice", "proc_1", { ...outcome, status: "completed", stopReason: "completed" }),
        store.finish("run_twice", "proc_1", { ...outcome, status: "aborted", stopReason: "cancelled" }),
      ])
      expect(two).toEqual(one!)
      expect((await reread(store, "run_twice")).run.stopReason).toBe((one as Event.Of<"run.finished">).stopReason!)
    })

    test("a run that was taken over and finished accepts no more events", async () => {
      await using made = await make()
      const store = made.store
      await store.create({ id: "run_taken", task: "t", agentID: "a", agent: "a", model: "m", owner: "proc_1" })
      expect(await store.adopt("run_taken", "proc_1", "proc_2")).toBe(true)
      const usage = { input: 0, output: 0, total: 0, cached: 0, cost: 0 }
      const outcome = { answer: "", steps: 0, toolCalls: 0, toolErrors: 0, usage, messages: [] }
      // A resumed run still records events until it ends.
      await store.append("run_taken", { type: "run.resumed", fromStep: 0, interruptedCalls: [] })
      await store.finish("run_taken", "proc_2", { ...outcome, status: "interrupted", stopReason: "process_ended" })
      await expect(store.append("run_taken", { type: "run.failed", message: "late" })).rejects.toThrow()
      expect(await store.finish("run_taken", "proc_1", { ...outcome, status: "completed" })).toBeUndefined()
      await reread(store, "run_taken")
    })

    test("a running session takes plain text only, and queues nothing it refuses", async () => {
      await using made = await make()
      const held = gate()
      const ctx = setup(made.store, [read, { text: "done" }, { text: "again" }], {
        read: () => held.pass().then(() => "read"),
      })
      const session = await ctx.engine.createSession()
      const sessionID = session.id
      const end = ctx.next("run.finished")
      const info = await ctx.engine.start({ task: "first", sessionID })
      await held.reached

      const file = { filename: "a.pdf", mediaType: "application/pdf", size: 1 }
      for (const extra of [
        { version: 1 },
        { label: "production" },
        { draft: true },
        { inputs: { amount: 1 } },
        { attachments: ["art_1"] },
        { files: [file] },
      ]) {
        const refused = ctx.engine.start({ task: "refused", sessionID, ...extra })
        await expect(refused).rejects.toBeInstanceOf(Engine.QueuedInputError)
      }
      const joined = await ctx.engine.start({ task: "also this", sessionID, attachments: [], files: [] })
      expect(joined.id).toBe(info.id)
      held.open()
      await end
      const users = (await made.store.messages(info.id))!.filter((message) => message.role === "user")
      expect(users.map((message) => message.content)).toEqual(["first", "also this"])
    })
  })
}
