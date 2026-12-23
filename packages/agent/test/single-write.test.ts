/** AGE-13: a remote write whose answer is lost is shown as unknown and never sent again on its own. */
import { describe, expect, test } from "bun:test"
import { z } from "zod"

import type { Event } from "@xone/contracts/event"
import { RunTimeline } from "@xone/contracts/run-timeline"

import { Agent } from "../src/agent"
import { Engine } from "../src/engine"
import type { Model } from "../src/model"
import { ScriptedModel } from "../src/model/scripted"
import { Store } from "../src/store"
import { PostgresStore } from "../src/store/postgres"
import { Tool } from "../src/tool"
import { TaskTool } from "../src/tool/task"
import { tmpDatabase, url } from "./lib/postgres"

if (!url) console.log("Skipping the PostgreSQL single-write tests: XONE_TEST_DATABASE_URL is not set")

/** One run store of each kind. `open` connects one more process to the same data. */
const adapters = {
  memory: async () => {
    const store = Store.memory()
    return { open: async () => store, [Symbol.asyncDispose]: async () => {} }
  },
  postgres: async () => {
    const database = await tmpDatabase()
    const opened: Store.Store[] = []
    return {
      async open() {
        const store = await PostgresStore.open(database.url)
        opened.push(store)
        return store
      },
      async [Symbol.asyncDispose]() {
        await Promise.all(opened.map((store) => store.close()))
        await database[Symbol.asyncDispose]()
      },
    }
  },
}

/**
 * `lose` sends and then fails without an answer, `hang` sends and never settles, like a process that died, and
 * `refuse` is a service that turns the request down.
 */
type Mode = "ok" | "lose" | "hang" | "refuse"

/** The counting service. With `lookup` the tool can ask it what exists. */
function service(modes: Mode[] = [], options: { lookup?: Tool.Info["lookup"] } = {}) {
  const writes: { body: unknown; key: string | undefined }[] = []
  const sent = Promise.withResolvers<void>()
  const tool = Tool.define({
    name: "create_ticket",
    description: "Create one ticket.",
    input: z.object({ title: z.string() }),
    async execute(input, context) {
      writes.push({ body: input, key: context.idempotencyKey })
      const mode = modes.shift() ?? "ok"
      sent.resolve()
      if (mode === "lose") throw new Error("socket closed")
      if (mode === "refuse") throw new Tool.Error("The title is too long.")
      if (mode === "hang") await new Promise<never>(() => {})
      return "TICKET-1"
    },
  })
  return { tool: { ...tool, ...options }, writes, sent: sent.promise }
}

const ticket = (title = "broken") => ({ calls: [{ name: "create_ticket", arguments: { title } }] })

/** Engines over one store, each its own process. `later` is a clock past every other lease. */
function cluster(store: Store.Store, tool: Tool.Info, options: Partial<Engine.Options> = {}) {
  const agents = Agent.registry([Agent.define({ name: "a", description: "a", prompt: "p", tools: [tool] })])
  const boot = (script: ScriptedModel.Reply[], extra: Partial<Engine.Options> & { later?: boolean } = {}) => {
    const { later, ...rest } = extra
    const scripted = ScriptedModel.create(script)
    const engine = Engine.create({
      model: scripted.model,
      agents,
      store,
      ruleset: { "*": "allow" },
      permissionTimeoutMs: 60_000,
      ...(later ? { now: () => Date.now() + 3_600_000 } : {}),
      ...options,
      ...rest,
    })
    const events: Event.Info[] = []
    const asked = Promise.withResolvers<string>()
    engine.subscribeAll((event) => {
      if (!("seq" in event)) return
      events.push(event)
      if (event.type === "permission.asked") asked.resolve(event.request.id)
    })
    return { engine, events, requests: scripted.requests, asked: asked.promise }
  }
  return { store, boot }
}

const finished = (events: Event.Info[]) =>
  events.filter((event): event is Event.Of<"tool.finished"> => event.type === "tool.finished")

async function ended(engine: ReturnType<typeof Engine.create>, runID: string) {
  const done = Promise.withResolvers<void>()
  const stop = await engine.subscribe(runID, 0, (event) => {
    if (event.type === "run.finished") done.resolve()
  })
  await done.promise
  stop()
}

// One suite, run against every adapter.
for (const [name, make] of Object.entries(adapters)) {
  describe.skipIf(name === "postgres" && !url)(`Single write (${name})`, () => {
    describe("a lost response", () => {
      test("an identical later call writes nothing more", async () => {
        await using db = await make()
        const remote = service(["lose"])
        const ctx = cluster(await db.open(), remote.tool).boot([ticket(), ticket(), { text: "done" }])
        await ctx.engine.run({ task: "file it" })

        expect(remote.writes).toHaveLength(1)
        expect(finished(ctx.events)).toHaveLength(2)
      })

      test("a restart before the answer is recorded sends nothing again, whatever a person would answer", async () => {
        await using db = await make()
        const remote = service(["hang"])
        const { boot } = cluster(await db.open(), remote.tool)
        const first = boot([ticket()])
        const run = await first.engine.start({ task: "file it" })
        await remote.sent

        const second = boot([{ text: "I could not confirm it." }], { later: true })
        second.engine.subscribeAll((event) => {
          if (event.type === "permission.asked") second.engine.permission.reply(event.request.id, "once")
        })
        await second.engine.recover({ resume: true })
        await ended(second.engine, run.id)

        expect(remote.writes).toHaveLength(1)
        expect(finished(second.events).at(-1)).toMatchObject({ isError: true })
      })

      test("a call that had not been sent never carries a hidden value as *** after a restart", async () => {
        await using db = await make()
        const secret = "s3cret-token-value"
        const remote = service()
        const { store, boot } = cluster(await db.open(), remote.tool, { knownSecrets: () => [secret] })
        // The process dies after marking the call as starting and before sending it.
        const checkpoint = store.checkpoint.bind(store)
        const died = Promise.withResolvers<void>()
        let dead = false
        store.checkpoint = async (runID, snapshot) => {
          if (!dead) await checkpoint(runID, snapshot)
          if (dead || !snapshot.started?.length) return
          dead = true
          died.resolve()
          await new Promise<never>(() => {})
        }
        const first = boot([ticket(`key ${secret}`)])
        const run = await first.engine.start({ task: "file it" })
        await died.promise

        store.checkpoint = checkpoint
        const second = boot([{ text: "stopped" }], { later: true })
        second.engine.subscribeAll((event) => {
          if (event.type === "permission.asked") second.engine.permission.reply(event.request.id, "once")
        })
        await second.engine.recover({ resume: true })
        await ended(second.engine, run.id)

        expect(remote.writes).toEqual([])
        expect(finished(second.events).at(-1)?.output).toContain("hidden")
      })
    })

    describe("who may send", () => {
      test("a process that lost its run sends nothing, even when its approval is answered", async () => {
        await using db = await make()
        const remote = service()
        const { boot } = cluster(await db.open(), remote.tool, { ruleset: { "*": "ask" } })
        const first = boot([ticket(), { text: "done" }])
        const run = await first.engine.start({ task: "file it" })
        const stale = await first.asked

        const second = boot([{ text: "done" }], { later: true })
        await second.engine.recover({ resume: true })
        first.engine.permission.reply(stale, "once")
        await Bun.sleep(50)

        expect(remote.writes).toEqual([])
        second.engine.cancel(run.id)
      })

      test("a reused provider call ID does not reuse the idempotency key", async () => {
        await using db = await make()
        const remote = service()
        const scripted = ScriptedModel.create([ticket("one"), ticket("two"), { text: "done" }])
        const model: Model.Info = {
          id: "reusing",
          async generate(request) {
            const response = await scripted.model.generate(request)
            if (response.message.toolCalls?.length) response.message.toolCalls[0]!.id = "call_1"
            return response
          },
        }
        const ctx = cluster(await db.open(), remote.tool).boot([], { model })
        await ctx.engine.run({ task: "file both" })

        expect(remote.writes).toHaveLength(2)
        expect(remote.writes[0]!.key).not.toBe(remote.writes[1]!.key)
      })
    })

    describe("the record of a write", () => {
      test("keeps confirmed failure apart from unknown, and only the unknown one is held back", async () => {
        await using db = await make()
        const remote = service(["refuse", "lose"])
        const { store, boot } = cluster(await db.open(), remote.tool)
        const ctx = boot([ticket(), ticket(), ticket(), { text: "done" }])
        const run = await ctx.engine.run({ task: "file it" })

        expect(remote.writes).toHaveLength(2)
        const writes = await store.writes(run.runID)
        expect(writes.map((write) => write.state)).toEqual(["failed", "unknown"])
        expect(writes.map((write) => write.id)).toEqual(remote.writes.map((write) => write.key!))
        const results = finished(ctx.events)
        expect(results[2]).toMatchObject({ notRun: "unresolved", write: { effectID: writes[1]!.id, state: "unknown" } })
        const view = RunTimeline.fold((await store.get(run.runID))!, await store.events(run.runID))
        const calls = view.trace.filter((item) => item.kind === "tool")
        expect(calls.map((call) => RunTimeline.effect(call, true))).toEqual(["none", "unknown", "notRun"])
        expect(calls.map((call) => RunTimeline.toolState(call, true))).toEqual(["failed", "unknown", "notRun"])
      })

      test("a different intent is its own write, and a person decides it while one is unresolved", async () => {
        await using db = await make()
        const remote = service(["lose"])
        const { store, boot } = cluster(await db.open(), remote.tool)
        const ctx = boot([ticket("one"), ticket("two"), { text: "done" }])
        const asked: string[] = []
        ctx.engine.subscribeAll((event) => {
          if (event.type !== "permission.asked") return
          asked.push(event.request.arguments)
          ctx.engine.permission.reply(event.request.id, "once")
        })
        const run = await ctx.engine.run({ task: "file it" })

        // The policy allows the tool, so only the unresolved write made the second one ask.
        expect(asked).toEqual(['{"title":"two"}'])
        const writes = await store.writes(run.runID)
        expect(writes.map((write) => write.state)).toEqual(["unknown", "succeeded"])
        expect(writes[0]!.id).not.toBe(writes[1]!.id)
      })

      test("an edited approval gets its own record, and the one asked about is never sent", async () => {
        await using db = await make()
        const remote = service()
        const { store, boot } = cluster(await db.open(), remote.tool, { ruleset: { "*": "ask" } })
        const ctx = boot([ticket("one"), { text: "done" }])
        ctx.engine.subscribeAll((event) => {
          if (event.type !== "permission.asked") return
          const edit = event.request.attempt === 1 ? { arguments: '{"title":"two"}' } : undefined
          ctx.engine.permission.reply(event.request.id, "once", undefined, undefined, edit)
        })
        const run = await ctx.engine.run({ task: "file it" })

        const writes = await store.writes(run.runID)
        expect(writes.map((write) => [write.arguments, write.state])).toEqual([
          ['{"title":"one"}', "not_sent"],
          ['{"title":"two"}', "succeeded"],
        ])
        expect(remote.writes).toEqual([{ body: { title: "two" }, key: writes[1]!.id }])
      })

      test("holds screened arguments and errors only", async () => {
        await using db = await make()
        const secret = "s3cret-token-value"
        const remote = service()
        const failing = { ...remote.tool, execute: async () => Promise.reject(new Tool.Error(`no: ${secret}`)) }
        const { store, boot } = cluster(await db.open(), failing, { knownSecrets: () => [secret] })
        const run = await boot([ticket(`key ${secret}`), { text: "done" }]).engine.run({ task: "file it" })

        const writes = await store.writes(run.runID)
        expect(writes).toEqual([
          expect.objectContaining({ arguments: '{"title":"key ***"}', detail: "Error: no: ***" }),
        ])
        expect(JSON.stringify(writes)).not.toContain(secret)
      })

      test("only one of two dispatches wins, and a process that lost the run moves nothing", async () => {
        await using db = await make()
        const [first, second] = [await db.open(), await db.open()]
        await first.create({ id: "run_a", task: "t", agentID: "a", agent: "a", model: "m", owner: "proc_1" })
        const input = { runID: "run_a", scope: "run_a", step: 1, tool: "create_ticket", repeatable: false }
        const request = (id: string, callID: string, title = "x") =>
          first.requestWrite("proc_1", { ...input, id, callID, arguments: JSON.stringify({ title }) })

        await request("eff_1", "c1")
        await request("eff_2", "c2")
        // The same call with the same arguments keeps its record.
        expect(await request("eff_9", "c1")).toMatchObject({ kind: "ready", write: { id: "eff_1" } })
        for (const id of ["eff_1", "eff_2"]) await first.moveWrite("proc_1", id, ["requested"], "authorized")

        // Two identical writes, and the same one twice, race to be sent.
        const claims = await Promise.all([
          first.dispatchWrite("proc_1", "eff_1"),
          second.dispatchWrite("proc_1", "eff_1"),
          second.dispatchWrite("proc_1", "eff_2"),
        ])
        expect(claims.filter((claim) => claim?.kind === "ready")).toHaveLength(1)

        const sent = (await first.writes("run_a")).find((write) => write.state === "dispatched")!
        expect(await second.adopt("run_a", "proc_1", "proc_2")).toBe(true)
        expect(await first.moveWrite("proc_1", sent.id, ["dispatched"], "succeeded")).toBeUndefined()
        expect(await first.dispatchWrite("proc_1", "eff_2")).toBeUndefined()
        expect(await request("eff_3", "c3", "y")).toBeUndefined()
        expect(await second.moveWrite("proc_2", sent.id, ["dispatched"], "unknown")).toMatchObject({ state: "unknown" })

        const found = { outcome: "applied" as const, source: "person" as const, reference: "T-1", at: "2026-01-01" }
        expect(await first.reconcileWrite(sent.id, found)).toMatchObject({ state: "unknown", reconciliation: found })
        expect(await first.reconcileWrite(sent.id, { ...found, outcome: "not_applied" })).toBeUndefined()
      })
    })

    describe("recovery", () => {
      test("two processes that find the same orphan send nothing", async () => {
        await using db = await make()
        const remote = service(["hang"])
        const { boot } = cluster(await db.open(), remote.tool)
        const run = await boot([ticket()]).engine.start({ task: "file it" })
        await remote.sent

        const others = [
          boot([{ text: "unconfirmed" }], { later: true, store: await db.open() }),
          boot([{ text: "unconfirmed" }], { later: true, store: await db.open() }),
        ]
        const taken = await Promise.all(others.map((other) => other.engine.recover({ resume: true })))
        expect(taken.flatMap((result) => result.resumed)).toEqual([run.id])
        const winner = others[taken.findIndex((result) => result.resumed.length)]!
        await ended(winner.engine, run.id)
        expect(remote.writes).toHaveLength(1)
      })

      const restart = async (db: Awaited<ReturnType<typeof make>>, tool: Tool.Info, resume: boolean) => {
        const store = await db.open()
        const { boot } = cluster(store, tool)
        const run = await boot([ticket()]).engine.start({ task: "file it" })
        return {
          run,
          store,
          async recover() {
            const next = boot([{ text: "checked" }], { later: true })
            await next.engine.recover({ resume })
            await ended(next.engine, run.id)
            const events = await store.events(run.id)
            const view = RunTimeline.fold((await store.get(run.id))!, events)
            const call = view.trace.find((item) => item.kind === "tool")!
            return { ...next, events, call, writes: await store.writes(run.id) }
          },
        }
      }

      test.each([true, false])("asks the service and links what it confirms (resume %p)", async (resume) => {
        await using db = await make()
        const keys: string[] = []
        const remote = service(["hang"], {
          lookup: async (key) => {
            keys.push(key)
            return { reference: "TICKET-1", url: "https://tickets.example.test/1" }
          },
        })
        const started = await restart(db, remote.tool, resume)
        await remote.sent
        const after = await started.recover()

        expect(remote.writes).toHaveLength(1)
        expect(keys).toEqual([remote.writes[0]!.key!])
        // The original outcome stays unknown; what was found is kept beside it.
        expect(after.writes).toEqual([
          expect.objectContaining({
            state: "unknown",
            reconciliation: expect.objectContaining({ outcome: "applied", source: "lookup", reference: "TICKET-1" }),
          }),
        ])
        expect(after.call).toMatchObject({
          isError: false,
          output: expect.stringContaining("https://tickets.example.test/1"),
          write: { state: "unknown", reconciliation: { reference: "TICKET-1" } },
        })
        expect(RunTimeline.effect(after.call, true)).toBe("confirmed")
      })

      test.each([
        ["finds nothing", async () => undefined],
        ["fails", async () => Promise.reject(new Error("unreachable"))],
      ])("stays unknown when the lookup %s", async (_, lookup) => {
        await using db = await make()
        const remote = service(["hang"], { lookup })
        const started = await restart(db, remote.tool, false)
        await remote.sent
        const after = await started.recover()

        expect(after.writes).toEqual([expect.objectContaining({ state: "unknown" })])
        expect(after.writes[0]!.reconciliation).toBeUndefined()
        expect(RunTimeline.effect(after.call, true)).toBe("unknown")
      })
    })

    describe("where an unknown write holds back the next one", () => {
      test("in a later run of the session, until a reviewer finds it was not applied", async () => {
        await using db = await make()
        const remote = service(["lose"])
        const { store, boot } = cluster(await db.open(), remote.tool)
        const script = [1, 2, 3].flatMap(() => [ticket(), { text: "done" }])
        const ctx = boot(script)
        ctx.engine.subscribeAll((event) => {
          if (event.type === "permission.asked") ctx.engine.permission.reply(event.request.id, "once")
        })
        const session = await ctx.engine.createSession({})
        const first = await ctx.engine.run({ task: "file it", sessionID: session.id })
        await ctx.engine.run({ task: "again", sessionID: session.id })
        expect(remote.writes).toHaveLength(1)

        const [write] = await store.writes(first.runID)
        const review = { outcome: "not_applied" as const }
        expect(await ctx.engine.reviewWrite("run_other", write!.id, review, "usr_1")).toBeUndefined()
        expect(await ctx.engine.reviewWrite(first.runID, write!.id, review, "usr_1")).toMatchObject({
          state: "unknown",
          reconciliation: { outcome: "not_applied", source: "person", by: "usr_1" },
        })
        expect(await ctx.engine.reviewWrite(first.runID, write!.id, review, "usr_1")).toBeUndefined()

        await ctx.engine.run({ task: "once more", sessionID: session.id })
        expect(remote.writes).toHaveLength(2)
      })

      test("when a subagent is asked to do it again", async () => {
        await using db = await make()
        const remote = service(["lose"])
        const delegate = { calls: [{ name: TaskTool.NAME, arguments: { agent: "b", description: "d", prompt: "p" } }] }
        const agents = Agent.registry([
          Agent.define({ name: "a", description: "a", prompt: "p", tools: [], subagents: ["b"] }),
          Agent.define({ name: "b", description: "b", prompt: "p", tools: [remote.tool], mode: "subagent" }),
        ])
        const { boot } = cluster(await db.open(), remote.tool, { agents })
        const child = [ticket(), { text: "done" }]
        await boot([delegate, ...child, delegate, ...child, { text: "done" }]).engine.run({ task: "file it" })

        expect(remote.writes).toHaveLength(1)
      })
    })
  })
}
