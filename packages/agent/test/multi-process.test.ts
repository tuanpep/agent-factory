import { describe, expect, test } from "bun:test"

import type { Event } from "@xone/contracts/event"

import { Agent } from "../src/agent"
import { Engine } from "../src/engine"
import type { Model } from "../src/model"
import { Store } from "../src/store"
import { PostgresStore } from "../src/store/postgres"
import { tmpDatabase, url } from "./lib/postgres"

if (!url) console.log("Skipping the PostgreSQL multi-process tests: XONE_TEST_DATABASE_URL is not set")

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

const created = { task: "t", agentID: "a", agent: "a", model: "m", owner: "proc_1" }
const outcome: Store.Outcome = {
  status: "completed",
  answer: "done",
  steps: 1,
  toolCalls: 0,
  toolErrors: 0,
  usage: { input: 1, output: 1, total: 2, cached: 0, cost: 0 },
  messages: [],
}

const checkpoint = { messages: [], steps: 1, toolCalls: 0, toolErrors: 0, usage: outcome.usage }

async function until(check: () => boolean) {
  const deadline = Date.now() + 10_000
  while (!check()) {
    if (Date.now() > deadline) throw new Error("Timed out")
    await Bun.sleep(5)
  }
}

/** An engine whose model answers only when its request is aborted or `release` is called. */
function engine(store: Store.Store, options: Partial<Engine.Options> = {}) {
  const released = Promise.withResolvers<void>()
  const requests: Model.Request[] = []
  const model: Model.Info = {
    id: "held",
    async generate(request) {
      requests.push({ ...request, messages: structuredClone(request.messages), signal: undefined })
      const aborted = Promise.withResolvers<never>()
      request.signal?.addEventListener("abort", () => aborted.reject(new Error("aborted")), { once: true })
      await Promise.race([released.promise, aborted.promise])
      return {
        message: { role: "assistant", content: "done" },
        finishReason: "stop",
        usage: { input: 1, output: 1, total: 2 },
      }
    },
  }
  const made = Engine.create({
    model,
    agents: Agent.registry([Agent.define({ name: "a", description: "a", prompt: "p", tools: [] })]),
    store,
    ruleset: { "*": "allow" },
    permissionTimeoutMs: 60_000,
    followPollMs: 20,
    ...options,
  })
  return Object.assign(made, { requests, release: () => released.resolve() })
}

for (const [name, make] of Object.entries(adapters)) {
  describe.skipIf(name === "postgres" && !url)(`Run requests from other processes (${name})`, () => {
    test("are kept only while the owner holds its lease, and a cancel outlasts the outcome", async () => {
      await using db = await make()
      const store = await db.open()
      await store.create({ ...created, id: "run_a" })
      // The owner never renewed a lease.
      expect(await store.requestCancel("run_a", 0)).toBe(false)
      expect(await store.sendMessage("run_a", "hello", 0)).toBe(false)

      await store.heartbeat("proc_1", 1_000)
      expect(await store.requestCancel("run_a", 2_000)).toBe(false)
      expect(await store.sendMessage("run_a", "one\u0000", 1_000)).toBe(true)
      expect(await store.sendMessage("run_a", "two", 1_000)).toBe(true)
      expect(await store.queuedMessages("run_a", "proc_2")).toEqual([])
      const queued = await store.queuedMessages("run_a", "proc_1")
      expect(queued).toMatchObject([
        { text: "one\u0000", tainted: false },
        { text: "two", tainted: false },
      ])
      // They wait until a checkpoint holds them.
      expect(await store.queuedMessages("run_a", "proc_1")).toEqual(queued)
      const taken = queued.map((message) => message.id)
      await store.checkpoint("run_a", { ...checkpoint, taken }, "proc_1")
      expect(await store.queuedMessages("run_a", "proc_1")).toEqual([])

      expect(await store.cancelRequested(["run_a"])).toEqual([])
      expect(await store.requestCancel("run_a", 1_000)).toBe(true)
      expect(await store.cancelRequested(["run_a", "run_missing"])).toEqual(["run_a"])
      expect(await store.sendMessage("run_a", "late", 1_000)).toBe(false)
      expect(await store.finish("run_a", "proc_1", outcome)).toMatchObject({ status: "aborted" })
      expect(await store.get("run_a")).toMatchObject({ status: "aborted", stopReason: "cancelled" })
      expect(await store.cancelRequested(["run_a"])).toEqual([])
      expect(await store.requestCancel("run_a", 0)).toBe(false)
    })

    test("a run that reads for the last time takes no more, and leftovers pass to the session's next run", async () => {
      await using db = await make()
      const store = await db.open()
      await store.heartbeat("proc_1", 1_000)
      await store.createSession({ id: "ses_a", agentID: "a", agent: "a", title: "t" })
      await store.continueSession({ ...created, id: "run_a", sessionID: "ses_a" }, null)

      expect(await store.queuedMessages("run_a", "proc_1", true)).toEqual([])
      expect(await store.sendMessage("run_a", "refused", 1_000)).toBe(false)
      // The run went on after all.
      expect(await store.queuedMessages("run_a", "proc_1")).toEqual([])
      expect(await store.sendMessage("run_a", "left", 1_000, true)).toBe(true)
      // Something waits, so the run is not closed to more.
      expect(await store.queuedMessages("run_a", "proc_1", true)).toMatchObject([{ text: "left" }])
      expect(await store.sendMessage("run_a", "also left", 1_000)).toBe(true)

      await store.finish("run_a", "proc_1", outcome)
      await store.continueSession({ ...created, id: "run_b", sessionID: "ses_a" }, "run_a")
      const queued = await store.queuedMessages("run_b", "proc_1")
      expect(queued).toMatchObject([
        { text: "left", tainted: true },
        { text: "also left", tainted: false },
      ])
    })

    test("a queued message outlasts the process that accepted it, and the resumed run reads it once", async () => {
      await using db = await make()
      const store = await db.open()
      const first = engine(store)
      const session = await first.createSession()
      const run = await first.start({ task: "go", sessionID: session.id })
      await until(() => first.requests.length === 1)
      // Something to resume from. Then a message is accepted, and the process stops before reading it.
      await store.checkpoint(run.id, { ...checkpoint, messages: first.requests[0]!.messages, steps: 0 })
      expect(await first.send(run.id, "left")).toBe(true)

      const second = engine(await db.open(), { now: () => Date.now() + 120_000 })
      second.release()
      expect(await second.recover({ resume: true })).toMatchObject({ resumed: [run.id] })
      await until(() => !second.isActive(run.id))
      expect(second.requests.at(-1)!.messages.filter((message) => message.content === "left")).toHaveLength(1)
      first.release()
      await first.close()
      await second.close()
    })

    test("a tainted message marks the run's session as it is stored", async () => {
      await using db = await make()
      const store = await db.open()
      await store.createSession({ id: "ses_a", agentID: "a", agent: "a", title: "t" })
      await store.continueSession({ ...created, id: "run_a", sessionID: "ses_a" }, null)
      // Refused, so nothing is marked.
      expect(await store.sendMessage("run_a", "unattended", 0, true)).toBe(false)
      expect(await store.getSession("ses_a")).not.toHaveProperty("tainted")

      await store.heartbeat("proc_1", 1_000)
      expect(await store.sendMessage("run_a", "plain", 1_000)).toBe(true)
      expect(await store.getSession("ses_a")).not.toHaveProperty("tainted")
      expect(await store.sendMessage("run_a", "webhook body", 1_000, true)).toBe(true)
      expect(await store.getSession("ses_a")).toMatchObject({ tainted: true })
      expect(await store.queuedMessages("run_a", "proc_1")).toMatchObject([
        { text: "plain", tainted: false },
        { text: "webhook body", tainted: true },
      ])
    })

    test("an untrusted message sent from another process taints the run and the session", async () => {
      await using db = await make()
      const first = engine(await db.open())
      const second = engine(await db.open())
      const session = await first.createSession()
      const run = await first.start({ task: "go", sessionID: session.id })
      await until(() => first.requests.length === 1)

      await second.start({ task: "webhook body", sessionID: session.id, tainted: true })
      first.release()
      await until(() => !first.isActive(run.id))
      expect(first.requests.at(-1)!.messages.at(-1)).toMatchObject({ role: "user", content: "webhook body" })
      expect((await first.store.lastCheckpoint(run.id))?.tainted).toBe(true)

      const next = await second.start({ task: "carry on", sessionID: session.id })
      second.release()
      await until(() => !second.isActive(next.id))
      expect((await second.store.lastCheckpoint(next.id))?.tainted).toBe(true)
      expect(await second.getSession(session.id)).not.toHaveProperty("tainted")
      await first.close()
      await second.close()
    })

    test("of two starts at once on an idle session, whenBusy refuse lets one run and refuses the other", async () => {
      await using db = await make()
      const first = engine(await db.open())
      const second = engine(await db.open())
      const session = await first.createSession()
      const start = { task: "go", sessionID: session.id, whenBusy: "refuse" as const }

      const settled = await Promise.allSettled([first.start(start), second.start(start)])
      const won = settled.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []))
      const refused = settled.flatMap((result) => (result.status === "rejected" ? [result.reason] : []))
      expect(won).toHaveLength(1)
      expect(refused).toEqual([expect.any(Engine.BusyError)])
      expect((await first.sessionRuns(session.id)).map((run) => run.id)).toEqual([won[0]!.id])

      // A run that is still going refuses too, and queues nothing. Another agent is a different conflict.
      await expect(second.start(start)).rejects.toThrow(Engine.BusyError)
      const mismatch = await second.start({ ...start, agentID: "other" }).catch((cause: unknown) => cause)
      expect(mismatch).toBeInstanceOf(Engine.ConflictError)
      expect(mismatch).not.toBeInstanceOf(Engine.BusyError)

      first.release()
      second.release()
      await until(() => !first.isActive(won[0]!.id) && !second.isActive(won[0]!.id))
      expect([...first.requests, ...second.requests]).toHaveLength(1)
      await first.close()
      await second.close()
    })

    for (const local of [true, false]) {
      test(`a request identity queues one message on a run ${local ? "here" : "of another process"}`, async () => {
        await using db = await make()
        const first = engine(await db.open())
        const second = engine(await db.open())
        const sender = local ? first : second
        const session = await first.createSession()
        const created = await first.begin({ task: "go", sessionID: session.id })
        expect(created.joined).toBe(false)
        await until(() => first.requests.length === 1)

        const request = { caller: "channel:one", id: "E1", digest: "d" }
        const start = { task: "more", sessionID: session.id, request }
        const settled = await Promise.allSettled([sender.begin(start), sender.begin(start)])
        const joined = settled.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []))
        const refused = settled.flatMap((result) => (result.status === "rejected" ? [result.reason] : []))
        expect(joined).toMatchObject([{ joined: true, info: { id: created.info.id } }])
        expect(refused).toEqual([expect.any(Store.DuplicateRequestError)])
        expect(await first.store.request("channel:one", "E1")).toEqual({ runID: created.info.id, digest: "d" })

        first.release()
        await until(() => !first.isActive(created.info.id))
        const sent = first.requests.at(-1)!.messages.filter((message) => message.content === "more")
        expect(sent).toHaveLength(1)
        // Once the run has ended, the identity is still taken.
        await expect(sender.start(start)).rejects.toThrow(Store.DuplicateRequestError)
        expect(await first.sessionRuns(session.id)).toHaveLength(1)
        await first.close()
        await second.close()
      })
    }

    test("a message the store refuses binds no request identity", async () => {
      await using db = await make()
      const store = await db.open()
      await store.create({ ...created, id: "run_a" })
      const request = { caller: "channel:one", id: "E1", digest: "d" }
      expect(await store.sendMessage("run_a", "unattended", 0, false, request)).toBe(false)
      expect(await store.request("channel:one", "E1")).toBeUndefined()

      await store.heartbeat("proc_1", 1_000)
      expect(await store.sendMessage("run_a", "first", 1_000, false, request)).toBe(true)
      await expect(store.sendMessage("run_a", "again", 1_000, true, request)).rejects.toThrow(
        Store.DuplicateRequestError,
      )
      expect(await store.queuedMessages("run_a", "proc_1")).toMatchObject([{ text: "first", tainted: false }])
    })

    test("watchers of another process hear of stored events, cancels and live text", async () => {
      await using db = await make()
      const store = await db.open()
      const other = await db.open()
      const heard: Store.Signal[] = []
      const stop = await other.watch((signal) => void (signal.kind !== "resync" && heard.push(signal)))
      await store.create({ ...created, id: "run_a" })
      await store.heartbeat("proc_1", 1_000)
      await store.append("run_a", { type: "run.started", task: "t", agent: "a", model: "m" })
      const live = { kind: "live" as const, runID: "run_a", from: "proc_1" }
      await store.relay({ ...live, events: [{ type: "text.delta", step: 1, delta: "hi" }] })
      await store.requestCancel("run_a", 1_000)

      await until(() => heard.length === 3)
      expect(heard).toEqual([
        { kind: "event", runID: "run_a" },
        { ...live, events: [{ type: "text.delta", step: 1, delta: "hi" }] },
        { kind: "cancel", runID: "run_a" },
      ])
      await stop()
    })

    for (const lost of [false, true]) {
      test(`an engine follows, messages and cancels another's run${lost ? " with every signal lost" : ""}`, async () => {
        await using db = await make()
        const deaf = (store: Store.Store): Store.Store =>
          lost ? { ...store, watch: async () => async () => {}, relay: async () => {} } : store
        const first = engine(deaf(await db.open()))
        const second = engine(deaf(await db.open()))
        const run = await first.start({ task: "go" })
        await until(() => first.requests.length === 1)
        const seen: Event.Streamed[] = []
        const stop = await second.subscribe(run.id, 0, (event) => void seen.push(event))
        expect(second.isFollowing(run.id)).toBe(true)

        expect(await second.send(run.id, "no")).toBe(false)
        expect(await second.sendAnywhere(run.id, "more")).toBe(true)
        expect(await second.cancelAnywhere(run.id)).toBe(true)

        await until(() => seen.some((event) => event.type === "run.finished"))
        expect(seen.at(-1)).toMatchObject({ type: "run.finished", status: "aborted" })
        expect(seen.map((event) => ("seq" in event ? event.seq : 0))).toEqual(seen.map((_, index) => index + 1))
        expect(second.isFollowing(run.id)).toBe(false)
        expect(await second.cancelAnywhere(run.id)).toBe(false)
        expect(await second.sendAnywhere(run.id, "late")).toBe(false)
        stop()
        await first.close()
        await second.close()
      })
    }

    test("a former holder's cancel reaches the process that took the run over", async () => {
      await using db = await make()
      const time = { now: 1_000_000 }
      const options = { now: () => time.now, leaseMs: 1_000 }
      const store = await db.open()
      const first = engine(store, { ...options, owner: "proc_1" })
      const second = engine(await db.open(), { ...options, owner: "proc_2" })
      const run = await first.start({ task: "go" })
      await until(() => first.requests.length === 1)
      // The first process has not noticed: its loop still waits for the model.
      time.now += 5_000
      expect(await store.adopt(run.id, "proc_1", "proc_2")).toBe(true)
      await second.heartbeat()

      expect(await first.cancelAnywhere(run.id)).toBe(true)
      expect(await store.cancelRequested([run.id])).toEqual([run.id])
      await until(() => !first.isActive(run.id))
      await first.close()
      await second.close()
    })

    test("a cancel accepted for a process that then died closes the run instead of resuming it", async () => {
      await using db = await make()
      const time = { now: 1_000_000 }
      const options = { now: () => time.now, leaseMs: 1_000 }
      const store = await db.open()
      // The first process stops listening and never looks, as one that hangs.
      const first = engine(
        { ...store, watch: async () => async () => {}, cancelRequested: async () => [] },
        { ...options, followPollMs: 60_000 },
      )
      const second = engine(await db.open(), options)
      const run = await first.start({ task: "go" })
      await until(() => first.requests.length === 1)

      expect(await second.cancelAnywhere(run.id)).toBe(true)
      time.now += 5_000
      expect(await second.recover({ resume: true })).toEqual({ resumed: [], interrupted: [run.id] })
      expect(await store.get(run.id)).toMatchObject({ status: "aborted", stopReason: "cancelled" })
      expect(second.requests).toEqual([])
      first.release()
      await until(() => !first.isActive(run.id))
      await first.close()
      await second.close()
    })
  })
}
