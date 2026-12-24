/** AGE-15: a restart discards no approval, repeats no child task and charges no work twice. */
import { describe, expect, test } from "bun:test"
import { z } from "zod"

import type { Event } from "@xone/contracts/event"
import { RunTimeline } from "@xone/contracts/run-timeline"
import type { Wait as WaitContract } from "@xone/contracts/wait"

import { Agent } from "../src/agent"
import { Engine } from "../src/engine"
import { ScriptedModel } from "../src/model/scripted"
import { Store } from "../src/store"
import { PostgresStore } from "../src/store/postgres"
import { Tool } from "../src/tool"
import { Wait } from "../src/wait"
import { tmpDatabase, url } from "./lib/postgres"

if (!url) console.log("Skipping the PostgreSQL safe resume tests: XONE_TEST_DATABASE_URL is not set")

/** `open` connects one more process to the same data. */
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

const owner = { id: "usr_owner", admin: false }
const TOOLBOX = "tbx_00000000-0000-7000-8000-000000000001"

const usage = (cost: number) => ({ input: 10, output: 5, total: 15, cached: 0, cost })
const call = (name: string, args: Record<string, unknown> = { title: "broken" }, cost = 1): ScriptedModel.Reply => ({
  calls: [{ name, arguments: args }],
  usage: usage(cost),
})
const say = (text: string, cost = 2): ScriptedModel.Reply => ({ text, usage: usage(cost) })
const delegate = (cost = 1) => call("task", { agent: "helper", description: "work", prompt: "Do it." }, cost)

/** Engines over one store, each its own process. */
function cluster(store: Store.Store, options: Partial<Engine.Options> = {}) {
  const sent: string[] = []
  const link = { connected: false }
  const hang = { entered: Promise.withResolvers<void>(), release: Promise.withResolvers<void>() }
  const make = (name: string, extra: Partial<Tool.Info> = {}) => ({
    ...Tool.define({
      name,
      description: name,
      input: z.object({ title: z.string() }),
      async execute() {
        sent.push(name)
        return "done"
      },
    }),
    ...extra,
  })
  const write = make("write")
  const linked = make("linked", {
    connections: async () => [
      {
        toolboxID: TOOLBOX,
        authSchemeID: "key",
        ...(link.connected
          ? { state: "connected" as const, connectionID: "con_1" }
          : { state: "missing" as const, connect: { toolbox: "Tickets" } }),
      },
    ],
  })
  const slow = Tool.define({
    name: "slow",
    description: "Reads slowly.",
    input: z.object({ title: z.string() }),
    readOnly: true,
    async execute() {
      hang.entered.resolve()
      await hang.release.promise
      return "read"
    },
  })
  const hung = Tool.define({
    name: "hung",
    description: "Sends and never answers.",
    input: z.object({ title: z.string() }),
    async execute() {
      sent.push("hung")
      hang.entered.resolve()
      return new Promise<string>(() => {})
    },
  })
  const agents = Agent.registry([
    Agent.define({
      name: "a",
      description: "a",
      prompt: "p",
      tools: [write, linked, slow, hung],
      subagents: ["helper"],
    }),
    Agent.define({ name: "helper", description: "helps", prompt: "h", tools: [write], mode: "subagent" }),
  ])
  const boot = (script: ScriptedModel.Reply[], extra: Partial<Engine.Options> & { dies?: boolean } = {}) => {
    const { dies, store: own = store, ...rest } = extra
    const scripted = ScriptedModel.create(script)
    const engine = Engine.create({
      model: scripted.model,
      agents,
      store: dies ? { ...own, heartbeat: (id: string) => own.heartbeat(id, 0) } : own,
      ruleset: { "*": "allow", write: "ask" },
      permissionTimeoutMs: 60_000,
      waitPollMs: 20,
      ...options,
      ...rest,
    })
    return Object.assign(engine, { requests: scripted.requests })
  }
  return { boot, sent, link, hang }
}

/** The one pending wait of a run or of what it delegated. */
async function pending(store: Store.Store, runID: string): Promise<WaitContract.Info> {
  for (let tries = 0; tries < 500; tries++) {
    const ids = [runID, ...(await store.children(runID)).map((child) => child.id)]
    const found = (await store.waits({ status: "pending" })).find((wait) => ids.includes(wait.runID))
    if (found) return found
    await Bun.sleep(5)
  }
  throw new Error("Nothing is waiting")
}

async function until<T>(read: () => Promise<T | undefined | false>): Promise<T> {
  for (let tries = 0; tries < 500; tries++) {
    const found = await read()
    if (found) return found
    await Bun.sleep(5)
  }
  throw new Error("Timed out")
}

const ended = (store: Store.Store, runID: string) =>
  until(async () => {
    const info = await store.get(runID)
    return info?.status !== "running" && info
  })

const count = (events: Event.Info[], type: Event.Info["type"]) => events.filter((event) => event.type === type).length

const cost = (store: Store.Store) => store.costSince({ since: "1970-01-01T00:00:00.000Z", userID: owner.id })

/** What each pause needs: the call that pauses, how it is answered, and what the run costs in all. */
const pauses = {
  approval: {
    before: [call("write")],
    after: [say("Done.")],
    cost: 3,
    reply: async (engine: Engine.Engine, wait: WaitContract.Info) => {
      await engine.answer(wait.id, { action: "once" }, owner)
    },
    sends: ["write"],
  },
  connection: {
    before: [call("linked")],
    after: [say("Done.")],
    cost: 3,
    reply: async (engine: Engine.Engine) => {
      await engine.connected({ toolboxID: TOOLBOX, authSchemeID: "key", userID: owner.id }, "con_1")
    },
    sends: ["linked"],
  },
  child: {
    before: [delegate(), call("write", { title: "broken" }, 4)],
    after: [say("Found.", 8), say("Done.")],
    cost: 15,
    reply: async (engine: Engine.Engine, wait: WaitContract.Info) => {
      await engine.answer(wait.id, { action: "once" }, owner)
    },
    sends: ["write"],
  },
} as const

for (const [name, make] of Object.entries(adapters)) {
  describe.skipIf(name === "postgres" && !url)(`safe resume (${name})`, () => {
    describe.each(["approval", "connection", "child"] as const)("a worker stopped awaiting %s", (kind) => {
      const pause = pauses[kind]

      test.each(["before the reply", "after the reply was committed"])(
        "stopped %s: two replacements continue it once and charge it once",
        async (when) => {
          await using db = await make()
          const store = await db.open()
          const world = cluster(store)
          const first = world.boot([...pause.before], { dies: true })
          const run = await first.start({ task: "go", userID: owner.id })
          const wait = await pending(store, run.id)
          first.close()
          const committed = when !== "before the reply"
          if (committed) {
            world.link.connected = true
            await pause.reply(first, wait)
          }

          const others = [
            world.boot([...pause.after], { store: await db.open() }),
            world.boot([...pause.after], { store: await db.open() }),
          ]
          const taken = await Promise.all(others.map((engine) => engine.recover({ resume: true })))
          expect(taken.flatMap((result) => result.resumed).filter((id) => id === run.id)).toEqual([run.id])
          expect(taken.flatMap((result) => result.interrupted)).toEqual([])
          if (!committed) {
            const winner = others[taken.findIndex((result) => result.resumed.includes(run.id))]!
            expect((await pending(store, run.id)).id).toBe(wait.id)
            expect(world.sent).toEqual([])
            world.link.connected = true
            await pause.reply(winner, wait)
          }
          expect(await ended(store, run.id)).toMatchObject({ status: "completed", answer: "Done." })

          expect(world.sent).toEqual([...pause.sends])
          const children = await store.children(run.id)
          expect(children).toHaveLength(kind === "child" ? 1 : 0)
          const events = await store.events(run.id)
          expect(count(events, "run.finished")).toBe(1)
          expect(count(events, "run.resumed")).toBe(1)
          expect(count(events, "subagent.started")).toBe(children.length)
          expect((await store.get(run.id))!.usage.cost).toBe(pause.cost)
          expect(await cost(store)).toBe(pause.cost)
          const view = RunTimeline.fold((await store.get(run.id))!, events)
          expect(RunTimeline.problems(view)).toEqual([])
        },
      )
    })

    test("a child is linked to its call before it does anything", async () => {
      await using db = await make()
      const store = await db.open()
      const world = cluster(store)
      const stuck: Store.Store = {
        ...store,
        append: (runID, input, by) =>
          input.type === "subagent.started" ? new Promise<never>(() => {}) : store.append(runID, input, by),
      }
      const first = world.boot([delegate(), say("The child ran.")], { store: stuck, dies: true })
      const run = await first.start({ task: "go", userID: owner.id })
      const [child] = await until(async () => {
        const found = await store.children(run.id)
        return found.length > 0 && found
      })
      await Bun.sleep(50)

      expect(await store.events(child!.id)).toEqual([])
      expect(first.requests).toHaveLength(1)
    })

    test("a reply that refused, or came too late, before the restart sends nothing", async () => {
      await using db = await make()
      const store = await db.open()
      for (const [action, timeout] of [
        ["reject", 60_000],
        ["once", 20],
      ] as const) {
        const world = cluster(store, { permissionTimeoutMs: timeout })
        const first = world.boot([call("write")], { dies: true })
        const run = await first.start({ task: "go", userID: owner.id })
        const wait = await pending(store, run.id)
        first.close()
        if (action === "once") await Bun.sleep(timeout + 10)
        await first.answer(wait.id, { action }, owner)

        const second = world.boot([say("Done.")])
        await second.recover({ resume: true })
        await ended(store, run.id)
        expect(world.sent).toEqual([])
        expect((await store.waits({ runID: run.id })).map((entry) => entry.status)).toEqual([
          action === "reject" ? "denied" : "expired",
        ])
      }
    })

    test("access revoked while no worker ran stops the run with the reason, before it costs anything", async () => {
      await using db = await make()
      const store = await db.open()
      let revoked = false
      const world = cluster(store, {
        authorize: async () => (revoked ? "The user of this run is no longer active." : undefined),
      })
      const first = world.boot([delegate(), call("write")], { dies: true })
      const run = await first.start({ task: "go", userID: owner.id })
      const wait = await pending(store, run.id)
      first.close()
      await first.answer(wait.id, { action: "once" }, owner)
      revoked = true

      const second = world.boot([])
      const result = await second.recover({ resume: true })
      expect(result.refused).toEqual([
        { runID: run.id, errors: [{ path: ["access"], message: "The user of this run is no longer active." }] },
      ])
      expect(await store.get(run.id)).toMatchObject({
        status: "failed",
        answer: "The run cannot resume: access: The user of this run is no longer active.",
      })
      expect((await store.events(run.id)).at(-1)).toMatchObject({ type: "run.finished", failure: { kind: "resume" } })
      expect((await store.children(run.id)).map((child) => child.status)).toEqual(["interrupted"])
      expect(second.requests).toEqual([])
      expect(world.sent).toEqual([])
      // Both runs keep what they had spent.
      expect(await cost(store)).toBe(2)
      expect((await store.get(run.id))!.usage.cost).toBe(2)
    })

    test("cancelling an orphan ends it, its child and their waits without continuing them", async () => {
      await using db = await make()
      const store = await db.open()
      const world = cluster(store)
      const first = world.boot([delegate(), call("write", { title: "broken" }, 4)], { dies: true })
      const run = await first.start({ task: "go", userID: owner.id })
      const wait = await pending(store, run.id)
      first.close()

      const second = world.boot([])
      expect(second.cancel(run.id)).toBe(false)
      expect(await second.cancelOrphan(run.id)).toBe(true)

      const [child] = await store.children(run.id)
      expect(await store.get(run.id)).toMatchObject({ status: "aborted", stopReason: "cancelled" })
      expect(child).toMatchObject({ status: "aborted", stopReason: "cancelled" })
      expect((await store.get(run.id))!.usage.cost).toBe(5)
      expect(await cost(store)).toBe(5)
      expect((await store.getWait(wait.id))!.status).toBe("cancelled")
      expect(await second.answer(wait.id, { action: "once" }, owner)).toMatchObject({ kind: "closed" })
      expect(await second.cancelOrphan(run.id)).toBe(false)
      expect(await second.recover({ resume: true })).toEqual({ resumed: [], interrupted: [] })
      expect(world.sent).toEqual([])
      expect(second.requests).toEqual([])
      const view = RunTimeline.fold((await store.get(run.id))!, await store.events(run.id))
      // The delegation is reported as having no result, which is true: it was cut short.
      expect(RunTimeline.problems(view)).toEqual([expect.objectContaining({ tool: "task", problem: "noResult" })])
      expect(RunTimeline.waiting(view)).toBeUndefined()
    })

    test("a run whose worker is alive is not taken to cancel it", async () => {
      await using db = await make()
      const store = await db.open()
      const world = cluster(store)
      const first = world.boot([call("write"), say("Done.")])
      const run = await first.start({ task: "go", userID: owner.id })
      await pending(store, run.id)

      expect(await world.boot([]).cancelOrphan(run.id)).toBe(false)
      expect((await store.get(run.id))!.status).toBe("running")
      expect(first.cancel(run.id)).toBe(true)
      expect(await ended(store, run.id)).toMatchObject({ status: "aborted" })
    })

    test("cancelling a resumed parent reaches a child not yet taken over", async () => {
      await using db = await make()
      const store = await db.open()
      const world = cluster(store)
      const first = world.boot([delegate(), call("write")], { dies: true })
      const run = await first.start({ task: "go", userID: owner.id })
      const wait = await pending(store, run.id)
      first.close()
      await first.answer(wait.id, { action: "once" }, owner)

      const second = world.boot([say("Found."), say("Done.")])
      second.subscribeAll((event) => {
        if (event.type === "run.resumed" && event.runID === run.id) second.cancel(run.id)
      })
      await second.recover({ resume: true })
      await ended(store, run.id)

      expect((await store.get(run.id))!.status).toBe("aborted")
      expect((await ended(store, (await store.children(run.id))[0]!.id)).status).toBe("aborted")
      expect(world.sent).toEqual([])
    })

    test("a write with no answer stays in review when its orphan is cancelled", async () => {
      await using db = await make()
      const store = await db.open()
      const world = cluster(store)
      const first = world.boot([call("hung")], { dies: true })
      const run = await first.start({ task: "go", userID: owner.id })
      await world.hang.entered.promise

      const second = world.boot([])
      expect(await second.cancelOrphan(run.id)).toBe(true)
      const [write] = await store.writes(run.id)
      expect(write).toMatchObject({ state: "unknown" })
      expect(write!.reconciliation).toBeUndefined()
      expect(world.sent).toEqual(["hung"])
      expect(await second.reviewWrite(run.id, write!.id, { outcome: "not_applied" }, owner.id)).toMatchObject({
        reconciliation: { outcome: "not_applied" },
      })
    })

    test("a worker that lost its run publishes nothing more into it", async () => {
      await using db = await make()
      const store = await db.open()
      const world = cluster(store)
      const stale = world.boot([call("slow"), say("Stale answer.")], { dies: true })
      const run = await stale.start({ task: "go", userID: owner.id })
      await world.hang.entered.promise

      const next = world.boot([say("Done.")])
      expect((await next.recover({ resume: true })).resumed).toEqual([run.id])
      await ended(store, run.id)
      const before = await store.events(run.id)
      const checkpoint = await store.lastCheckpoint(run.id)
      world.hang.release.resolve()
      await until(async () => !stale.isActive(run.id))

      expect(await store.events(run.id)).toEqual(before)
      expect(await store.lastCheckpoint(run.id)).toEqual(checkpoint)
      expect(await store.get(run.id)).toMatchObject({ status: "completed", answer: "Done." })
      expect(stale.requests).toHaveLength(1)
    })

    test("a stale owner appends and checkpoints nothing, and a finished run is not adopted", async () => {
      await using db = await make()
      const store = await db.open()
      await store.create({ id: "run_1", task: "t", agentID: "a", agent: "a", model: "m", owner: "proc_1" })
      const snapshot = { messages: [], steps: 1, toolCalls: 0, toolErrors: 0, usage: usage(0) }
      const note: Event.Input = { type: "run.resumed", fromStep: 1, interruptedCalls: [] }
      expect(await store.adopt("run_1", "proc_1", "proc_2")).toBe(true)

      await expect(store.append("run_1", note, "proc_1")).rejects.toBeInstanceOf(Wait.Superseded)
      await expect(store.checkpoint("run_1", snapshot, "proc_1")).rejects.toBeInstanceOf(Wait.Superseded)
      expect(await store.events("run_1")).toEqual([])
      expect(await store.lastCheckpoint("run_1")).toBeUndefined()
      await store.append("run_1", note, "proc_2")
      await store.checkpoint("run_1", snapshot, "proc_2")

      await store.finish("run_1", "proc_2", { ...snapshot, status: "completed", answer: "" })
      expect(await store.adopt("run_1", "proc_2", "proc_3")).toBe(false)
    })

    test("a run that could not be closed after it was taken is left an orphan again", async () => {
      await using db = await make()
      const store = await db.open()
      const world = cluster(store)
      const first = world.boot([call("write")], { dies: true })
      const run = await first.start({ task: "go", userID: owner.id })
      await pending(store, run.id)
      first.close()

      const broken: Store.Store = {
        ...store,
        messages: async () => {
          throw new Error("The database went away.")
        },
      }
      await expect(world.boot([], { store: broken }).cancelOrphan(run.id)).rejects.toThrow("went away")
      expect((await store.get(run.id))!.status).toBe("running")
      expect(await world.boot([]).cancelOrphan(run.id)).toBe(true)
    })

    test("a worker that cannot continue a run leaves it for one that can", async () => {
      await using db = await make()
      const store = await db.open()
      const world = cluster(store)
      const first = world.boot([delegate(), call("write")], { dies: true })
      const run = await first.start({ task: "go", userID: owner.id })
      const wait = await pending(store, run.id)
      first.close()
      const [child] = await store.children(run.id)
      const checkpoint = (await store.lastCheckpoint(child!.id))!

      // A newer worker wrote the child's checkpoint: neither it nor its parent is touched.
      await store.checkpoint(child!.id, { ...checkpoint, format: 99 })
      const older = world.boot([])
      expect(await older.recover({ resume: true })).toEqual({ resumed: [], interrupted: [], incompatible: [run.id] })
      expect((await store.get(run.id))!.status).toBe("running")
      expect((await store.get(child!.id))!.status).toBe("running")
      expect((await store.getWait(wait.id))!.status).toBe("pending")

      // So does one that fails while restoring it.
      await store.checkpoint(child!.id, checkpoint)
      const broken: Engine.Options["agents"] = {
        ...Agent.registry([Agent.define({ name: "other", description: "o", prompt: "o", tools: [] })]),
        recover: async () => {
          throw new Error("This worker has no key for this run.")
        },
      }
      expect(await world.boot([], { agents: broken }).recover({ resume: true })).toMatchObject({
        incompatible: [run.id],
      })

      const able = world.boot([say("Found."), say("Done.")])
      expect((await able.recover({ resume: true })).resumed).toContain(run.id)
      await able.answer(wait.id, { action: "once" }, owner)
      expect(await ended(store, run.id)).toMatchObject({ status: "completed" })
      expect(world.sent).toEqual(["write"])
    })
  })
}
