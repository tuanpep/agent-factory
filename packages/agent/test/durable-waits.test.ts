/** AGE-14: a pending request survives a restart, and only one reply to it ever continues the run. */
import { describe, expect, test } from "bun:test"
import { z } from "zod"

import type { Event } from "@xone/contracts/event"
import { RunTimeline } from "@xone/contracts/run-timeline"
import type { Wait } from "@xone/contracts/wait"

import { Agent } from "../src/agent"
import { Engine } from "../src/engine"
import { ScriptedModel } from "../src/model/scripted"
import { Store } from "../src/store"
import { PostgresStore } from "../src/store/postgres"
import { Tool } from "../src/tool"
import { tmpDatabase, url } from "./lib/postgres"

if (!url) console.log("Skipping the PostgreSQL durable wait tests: XONE_TEST_DATABASE_URL is not set")

const adapters = {
  memory: async () => {
    const store = Store.memory()
    return { store, [Symbol.asyncDispose]: async () => {} }
  },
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

const owner = { id: "usr_owner", admin: false }
const admin = { id: "usr_admin", admin: true }
const stranger = { id: "usr_stranger", admin: false }

/** Every tool call that reached a "service". */
function tools() {
  const sent: { tool: string; input: unknown; reply?: unknown }[] = []
  const link = { connected: false }
  const make = (name: string, extra: Partial<Tool.Info> = {}) => ({
    ...Tool.define({
      name,
      description: name,
      input: z.object({ title: z.string() }),
      async execute(input, context) {
        sent.push({ tool: name, input, ...(context.reply ? { reply: context.reply } : {}) })
        return "done"
      },
    }),
    ...extra,
  })
  const list = [
    make("write"),
    make("reviewed", {
      wait: () => ({ kind: "review", role: "admin", prompt: "Check this ticket." }),
    }),
    make("confirmed", {
      wait: () => ({
        kind: "external",
        prompt: "Wait for the supplier.",
        schema: { type: "object", required: ["code"], properties: { code: { type: "string" } } },
      }),
    }),
    make("linked", {
      connections: async () => [
        {
          toolboxID: TOOLBOX,
          authSchemeID: "key",
          ...(link.connected
            ? { state: "connected" as const, connectionID: "con_1" }
            : { state: "missing" as const, connect: { toolbox: "Tickets" } }),
        },
      ],
    }),
  ]
  return { list, sent, link }
}

const TOOLBOX = "tbx_00000000-0000-7000-8000-000000000001"
const call = (name: string, title = "broken") => ({ calls: [{ name, arguments: { title } }] })
const done = { text: "Done." }

/** Engines over one store, each its own process. */
function cluster(store: Store.Store, options: Partial<Engine.Options> = {}) {
  const service = tools()
  const agents = Agent.registry([Agent.define({ name: "a", description: "a", prompt: "p", tools: service.list })])
  const boot = (script: ScriptedModel.Reply[], extra: Partial<Engine.Options> & { dies?: boolean } = {}) => {
    const { dies, ...rest } = extra
    return Engine.create({
      model: ScriptedModel.create(script).model,
      agents,
      store: dies ? { ...store, heartbeat: (id: string) => store.heartbeat(id, 0) } : store,
      ruleset: { "*": "allow", write: "ask" },
      permissionTimeoutMs: 60_000,
      waitPollMs: 20,
      ...options,
      ...rest,
    })
  }
  return { boot, ...service }
}

async function events(engine: Engine.Engine, runID: string, until?: (event: Event.Info) => boolean) {
  const seen: Event.Info[] = []
  const reached = Promise.withResolvers<void>()
  const stop = await engine.subscribe(runID, 0, (event) => {
    if (!("seq" in event)) return
    seen.push(event)
    if (event.type === "run.finished" || until?.(event)) reached.resolve()
  })
  await reached.promise
  stop()
  return seen
}

/** The one pending wait of a run, once it is stored. */
async function pending(engine: Engine.Engine, runID: string, attempt = 1): Promise<Wait.Info> {
  for (let tries = 0; tries < 500; tries++) {
    const found = (await engine.pendingWaits(admin, runID)).find((wait) => wait.attempt === attempt)
    if (found) return found
    await Bun.sleep(5)
  }
  throw new Error("Nothing is waiting")
}

const settled = (status: Exclude<Wait.Status, "pending">, action?: string): Store.WaitDecision => ({
  status,
  ...(action ? { action } : {}),
})

for (const [name, make] of Object.entries(adapters)) {
  describe.skipIf(name === "postgres" && !url)(`durable waits (${name})`, () => {
    const open = async (store: Store.Store, expiresAt: number) => {
      const runID = `run_${crypto.randomUUID()}`
      await store.create({ id: runID, task: "t", agentID: "a", agent: "a", model: "m", owner: "proc_1" })
      const wait: Wait.Info = {
        id: `per_${runID}`,
        runID,
        step: 1,
        callID: "call_1",
        attempt: 1,
        kind: "approval",
        tool: "write",
        request: { id: `per_${runID}` },
        schema: {},
        actions: ["once", "reject"],
        createdAt: new Date().toISOString(),
        expiresAt: new Date(expiresAt).toISOString(),
        status: "pending",
      }
      const checkpoint = { messages: [], steps: 1, toolCalls: 0, toolErrors: 0, usage: empty() }
      expect(await store.openWait("proc_other", wait, checkpoint)).toBe(false)
      expect(await store.getWait(wait.id)).toBeUndefined()
      expect(await store.openWait("proc_1", wait, checkpoint)).toBe(true)
      expect(await store.lastCheckpoint(runID)).toMatchObject({ steps: 1 })
      return wait
    }

    test("of two replies, a cancel and an expiry, exactly one decides, again and again", async () => {
      await using made = await make()
      for (let round = 0; round < 8; round++) {
        const wait = await open(made.store, 10_000)
        const proposals = [
          settled("resolved", "once"),
          settled("denied", "reject"),
          settled("cancelled"),
          settled("expired"),
        ]
        const order = proposals.map((_, index) => proposals[(index + round) % proposals.length]!)
        const results = await Promise.all(order.map((proposal) => made.store.decideWait(wait.id, proposal, 1)))
        const winners = results.flatMap((result, index) => (result!.won ? [order[index]!] : []))

        expect(winners).toHaveLength(1)
        const stored = (await made.store.getWait(wait.id))!
        expect(stored.status).toBe(winners[0]!.status)
        expect(results.map((result) => result!.wait.status)).toEqual(Array(4).fill(stored.status))
      }
    })

    test("a reply past expiry expires, a finished run cancels, and a lost owner changes nothing", async () => {
      await using made = await make()
      const late = await open(made.store, 10_000)
      expect(await made.store.decideWait(late.id, settled("resolved", "once"), 10_000)).toMatchObject({
        won: false,
        wait: { status: "expired" },
      })

      const stale = await open(made.store, 10_000)
      expect(await made.store.decideWait(stale.id, settled("cancelled"), 1, "proc_other")).toMatchObject({
        won: false,
        wait: { status: "pending" },
      })

      await made.store.finish(stale.runID, "proc_1", {
        status: "aborted",
        answer: "",
        steps: 1,
        toolCalls: 0,
        toolErrors: 0,
        usage: empty(),
        messages: [],
      })
      expect((await made.store.getWait(stale.id))!.status).toBe("cancelled")
      expect(await made.store.decideWait(stale.id, settled("resolved", "once"), 1)).toMatchObject({ won: false })
      expect(await made.store.waits({ status: "pending" })).toEqual([])
    })

    test("a restart during approval keeps the request, and one reply sends the call once", async () => {
      await using made = await make()
      const world = cluster(made.store)
      const first = world.boot([call("write")], { dies: true })
      const run = await first.start({ task: "go", userID: owner.id })
      const asked = await pending(first, run.id)
      first.close()

      const second = world.boot([done])
      await second.recover({ resume: true })
      expect(await second.pendingWaits(owner, run.id)).toEqual([asked])
      await events(second, run.id, (event) => event.type === "permission.asked" && event.seq > 4)

      const accepted = await second.answer(asked.id, { action: "once" }, owner)
      expect(accepted).toMatchObject({ kind: "accepted", wait: { status: "resolved" } })
      const trail = await events(second, run.id)

      expect(world.sent).toHaveLength(1)
      expect(trail.filter((event) => event.type === "permission.replied")).toHaveLength(1)
      expect(trail.at(-1)).toMatchObject({ type: "run.finished", status: "completed" })
      // The response was lost: asking and replying again shows the decision and starts nothing.
      expect(await second.getWait(asked.id, owner)).toMatchObject({ status: "resolved", decision: { action: "once" } })
      expect(await second.answer(asked.id, { action: "once" }, owner)).toMatchObject({ kind: "accepted" })
      expect(await second.answer(asked.id, { action: "reject" }, owner)).toMatchObject({ kind: "closed" })
      expect(world.sent).toHaveLength(1)
      expect(await second.pendingWaits(admin)).toEqual([])
    })

    test("a restart between storing the request and announcing it asks with the same ID", async () => {
      await using made = await make()
      const world = cluster(made.store)
      const stuck: Store.Store = {
        ...made.store,
        append: (runID, input) =>
          input.type === "permission.asked" ? new Promise<never>(() => {}) : made.store.append(runID, input),
        heartbeat: (id) => made.store.heartbeat(id, 0),
      }
      const first = world.boot([call("write")], { store: stuck })
      const run = await first.start({ task: "go", userID: owner.id })
      const asked = await pending(first, run.id)
      first.close()

      const second = world.boot([done])
      await second.recover({ resume: true })
      const announced = (await events(second, run.id, (event) => event.type === "permission.asked")).at(-1)
      expect(announced).toMatchObject({ type: "permission.asked", request: { id: asked.id } })
      await second.answer(asked.id, { action: "once" }, owner)
      await events(second, run.id)
      expect(world.sent).toHaveLength(1)
    })

    test("a restart after a reply was accepted continues with it and asks nobody again", async () => {
      await using made = await make()
      const world = cluster(made.store)
      const first = world.boot([call("write")], { dies: true })
      const run = await first.start({ task: "go", userID: owner.id })
      const asked = await pending(first, run.id)
      // Closed first, so the reply is stored and nothing here continues it: the process dies with it.
      first.close()
      expect(await first.answer(asked.id, { action: "once" }, owner)).toMatchObject({ kind: "accepted" })

      const second = world.boot([done])
      await second.recover({ resume: true })
      const trail = await events(second, run.id)

      expect(world.sent).toHaveLength(1)
      expect(trail.filter((event) => event.type === "permission.replied")).toHaveLength(1)
      const view = RunTimeline.fold((await made.store.get(run.id))!, trail)
      expect(RunTimeline.problems(view)).toEqual([])
      expect(RunTimeline.waiting(view)).toBeUndefined()
    })

    test("a reply accepted by another process wakes the one that waits", async () => {
      await using made = await make()
      const world = cluster(made.store)
      const running = world.boot([call("write"), done])
      const run = await running.start({ task: "go", userID: owner.id })
      const asked = await pending(running, run.id)

      expect(await world.boot([]).answer(asked.id, { action: "once" }, owner)).toMatchObject({ kind: "accepted" })
      await events(running, run.id)
      expect(world.sent).toHaveLength(1)
    })

    test("two replies racing a cancel give one decision and at most one call", async () => {
      await using made = await make()
      for (const round of [0, 1, 2]) {
        const world = cluster(made.store)
        const engine = world.boot([call("write"), done])
        const run = await engine.start({ task: "go", userID: owner.id })
        const asked = await pending(engine, run.id)

        const [once, reject] = await Promise.all([
          engine.answer(asked.id, { action: "once" }, owner),
          engine.answer(asked.id, { action: "reject" }, owner),
          round ? Bun.sleep(round).then(() => engine.cancel(run.id)) : Promise.resolve(engine.cancel(run.id)),
        ])
        const trail = await events(engine, run.id)

        expect([once, reject].filter((answer) => answer.kind === "accepted").length).toBeLessThanOrEqual(1)
        expect((await made.store.getWait(asked.id))!.status).not.toBe("pending")
        expect(world.sent.length).toBeLessThanOrEqual(once.kind === "accepted" ? 1 : 0)
        expect(trail.filter((event) => event.type === "permission.replied").length).toBeLessThanOrEqual(1)
      }
    })

    test("replies racing expiry give one decision and at most one call", async () => {
      await using made = await make()
      for (const timeout of [1, 15, 60]) {
        const world = cluster(made.store, { permissionTimeoutMs: timeout })
        const engine = world.boot([call("write"), done])
        const run = await engine.start({ task: "go", userID: owner.id })
        const stored = await (async () => {
          for (;;) {
            const [wait] = await made.store.waits({ runID: run.id })
            if (wait) return wait
            await Bun.sleep(1)
          }
        })()
        await Bun.sleep(Math.max(0, timeout - 5))
        const replies = await Promise.all([
          engine.answer(stored.id, { action: "once" }, owner),
          engine.answer(stored.id, { action: "once" }, admin),
        ])
        await events(engine, run.id)

        const wait = (await made.store.getWait(stored.id))!
        expect(["resolved", "expired"]).toContain(wait.status)
        expect(replies.filter((reply) => reply.kind === "accepted")).toHaveLength(wait.status === "resolved" ? 1 : 0)
        expect(world.sent).toHaveLength(wait.status === "resolved" ? 1 : 0)
      }
    })

    test("a request that expired while no process ran is refused on restart", async () => {
      await using made = await make()
      const world = cluster(made.store, { permissionTimeoutMs: 30 })
      const first = world.boot([call("write")], { dies: true })
      const run = await first.start({ task: "go", userID: owner.id })
      for (;;) {
        if ((await made.store.waits({ runID: run.id })).length) break
        await Bun.sleep(1)
      }
      first.close()
      await Bun.sleep(40)

      const second = world.boot([done])
      expect(await second.pendingWaits(owner, run.id)).toEqual([])
      await second.recover({ resume: true })
      const trail = await events(second, run.id)

      expect(world.sent).toEqual([])
      expect(trail.find((event) => event.type === "permission.replied")).toMatchObject({ timedOut: true })
      expect((await made.store.waits({ runID: run.id })).map((wait) => wait.status)).toEqual(["expired"])
    })

    test("a stale attempt, a stranger and a wrong reply never resume", async () => {
      await using made = await make()
      const world = cluster(made.store)
      const engine = world.boot([call("write"), done])
      const run = await engine.start({ task: "go", userID: owner.id })
      const first = await pending(engine, run.id)

      expect(await engine.answer(first.id, { action: "once" }, stranger)).toEqual({ kind: "missing" })
      expect(await engine.getWait(first.id, stranger)).toBeUndefined()
      expect(await engine.pendingWaits(stranger)).toEqual([])
      for (const reply of [
        { action: "approve" },
        { action: "once", data: { extra: true } },
        { action: "once", data: { edit: { arguments: 1 } } },
      ])
        expect(await engine.answer(first.id, reply, owner)).toMatchObject({ kind: "invalid" })
      expect(await engine.answer(first.id, { action: "once", attempt: 2 }, owner)).toMatchObject({ kind: "closed" })
      expect((await made.store.getWait(first.id))!.status).toBe("pending")

      // An edit replaces the call: the first attempt is over.
      const edit = { arguments: '{"title":"other"}' }
      await engine.answer(first.id, { action: "once", data: { edit } }, owner)
      const second = await pending(engine, run.id, 2)
      expect(await engine.answer(first.id, { action: "once" }, owner)).toMatchObject({ kind: "closed" })
      expect(world.sent).toEqual([])

      await engine.answer(second.id, { action: "once" }, owner)
      await events(engine, run.id)
      expect(world.sent.map((entry) => entry.input)).toEqual([{ title: "other" }])
    })

    test("an edit accepted before a restart is asked about again, then sent as edited", async () => {
      await using made = await make()
      const world = cluster(made.store)
      const first = world.boot([call("write")], { dies: true })
      const run = await first.start({ task: "go", userID: owner.id })
      const asked = await pending(first, run.id)
      first.close()
      await first.answer(asked.id, { action: "once", data: { edit: { arguments: '{"title":"other"}' } } }, owner)

      const second = world.boot([done])
      await second.recover({ resume: true })
      const edited = await pending(second, run.id, 2)
      expect(world.sent).toEqual([])
      await second.answer(edited.id, { action: "once" }, owner)
      await events(second, run.id)
      expect(world.sent.map((entry) => entry.input)).toEqual([{ title: "other" }])
    })

    test("an approver who lost the role before the run continued sends nothing", async () => {
      await using made = await make()
      let revoked = false
      const world = cluster(made.store, {
        authorize: async (_run, approvedBy) =>
          revoked && approvedBy === admin.id
            ? "The person who approved this call may no longer approve it."
            : undefined,
      })
      const first = world.boot([call("write")], { dies: true })
      const run = await first.start({ task: "go", userID: owner.id })
      const asked = await pending(first, run.id)
      first.close()
      await first.answer(asked.id, { action: "once" }, admin)
      revoked = true

      const second = world.boot([done])
      // Replying as the role is now: a demoted admin no longer finds the request.
      expect(await second.answer(asked.id, { action: "once" }, { ...admin, admin: false })).toEqual({ kind: "missing" })
      await second.recover({ resume: true })
      const trail = await events(second, run.id)

      expect(world.sent).toEqual([])
      expect(trail.find((event) => event.type === "tool.finished")).toMatchObject({ notRun: "denied" })
    })

    test("a question survives a restart and takes one answer", async () => {
      await using made = await make()
      const world = cluster(made.store)
      const question = { calls: [{ name: "ask_user", arguments: { question: "Which one?" } }] }
      const first = world.boot([question], { dies: true })
      const run = await first.start({ task: "go", userID: owner.id })
      const asked = await pending(first, run.id)
      expect(asked.kind).toBe("question")
      first.close()

      const second = world.boot([done])
      await second.recover({ resume: true })
      expect(await second.answer(asked.id, { action: "answer" }, owner)).toMatchObject({ kind: "invalid" })
      await second.answer(asked.id, { action: "answer", data: { answer: "The first" } }, owner)
      const trail = await events(second, run.id)

      expect(trail.filter((event) => event.type === "input.replied")).toHaveLength(1)
      expect(trail.find((event) => event.type === "tool.finished")).toMatchObject({ output: "The first" })
      expect(await second.answer(asked.id, { action: "answer", data: { answer: "No" } }, owner)).toMatchObject({
        kind: "closed",
      })
    })

    test("a connection saved after a restart continues the call, and a person can only refuse", async () => {
      await using made = await make()
      const world = cluster(made.store)
      const first = world.boot([call("linked")], { dies: true })
      const run = await first.start({ task: "go", userID: owner.id })
      const asked = await pending(first, run.id)
      expect(asked).toMatchObject({ kind: "connection", actions: ["rejected"] })
      first.close()

      const second = world.boot([done])
      await second.recover({ resume: true })
      expect(await second.answer(asked.id, { action: "connected" }, owner)).toMatchObject({ kind: "invalid" })
      // Another user's connection answers nothing.
      await second.connected({ toolboxID: TOOLBOX, authSchemeID: "key", userID: stranger.id }, "con_2")
      expect((await made.store.getWait(asked.id))!.status).toBe("pending")

      world.link.connected = true
      await second.connected({ toolboxID: TOOLBOX, authSchemeID: "key", userID: owner.id }, "con_1")
      await events(second, run.id)
      expect(world.sent).toHaveLength(1)
      expect((await made.store.getWait(asked.id))!.status).toBe("resolved")
    })

    test.each([
      ["reviewed", "approve", undefined, admin],
      ["confirmed", "reply", { code: "A1" }, owner],
    ] as const)("a %s call waits for its reply across a restart", async (tool, action, data, responder) => {
      await using made = await make()
      const world = cluster(made.store)
      const first = world.boot([call(tool)], { dies: true })
      const run = await first.start({ task: "go", userID: owner.id })
      const asked = await pending(first, run.id)
      first.close()

      const second = world.boot([done])
      await second.recover({ resume: true })
      const view = RunTimeline.fold(
        (await made.store.get(run.id))!,
        await events(second, run.id, (event) => event.type === "wait.opened" && event.seq > 4),
      )
      expect(RunTimeline.waiting(view)).toBe(asked.kind as "review" | "external")
      expect(world.sent).toEqual([])
      // Whoever started the run cannot pass a review, and a reply must carry what was asked for.
      if (tool === "reviewed") expect(await second.answer(asked.id, { action }, owner)).toEqual({ kind: "missing" })
      else expect(await second.answer(asked.id, { action, data: {} }, owner)).toMatchObject({ kind: "invalid" })

      await second.answer(asked.id, { action, ...(data ? { data } : {}) }, responder)
      await events(second, run.id)
      expect(world.sent).toEqual([
        expect.objectContaining({ tool, reply: expect.objectContaining({ action, by: responder.id }) }),
      ])
    })

    test("a refused reply sends nothing", async () => {
      await using made = await make()
      const world = cluster(made.store)
      const engine = world.boot([call("confirmed"), done])
      const run = await engine.start({ task: "go", userID: owner.id })
      const asked = await pending(engine, run.id)
      await engine.answer(asked.id, { action: "reject" }, owner)
      const trail = await events(engine, run.id)

      expect(world.sent).toEqual([])
      expect(trail.find((event) => event.type === "tool.finished")).toMatchObject({ notRun: "rejected" })
    })

    test("restarts while waiting do not use up the run's resumes", async () => {
      await using made = await make()
      const world = cluster(made.store, { maxResumes: 1 })
      let engine = world.boot([call("write")], { dies: true })
      const run = await engine.start({ task: "go", userID: owner.id })
      const asked = await pending(engine, run.id)
      for (let restart = 1; restart <= 3; restart++) {
        engine.close()
        engine = world.boot([done], { dies: true })
        expect(await engine.recover({ resume: true })).toMatchObject({ resumed: [run.id] })
        let asks = 0
        await events(engine, run.id, (event) => event.type === "permission.asked" && ++asks > restart)
      }
      await engine.answer(asked.id, { action: "once" }, owner)
      await events(engine, run.id)
      expect(world.sent).toHaveLength(1)
    })
  })
}

function empty() {
  return { input: 0, output: 0, total: 0, cached: 0, cost: 0 }
}
