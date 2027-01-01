import { describe, expect, test } from "bun:test"
import { SQL } from "bun"
import { Spend } from "@xone/contracts/spend"
import { TokenUsage } from "@xone/contracts/token-usage"

import { Store } from "../src/store"
import { Migrations } from "../src/store/migrations"
import { PostgresStore } from "../src/store/postgres"
import { tmpDatabase, url } from "./lib/postgres"

if (!url) console.log("Skipping the PostgreSQL run store tests: XONE_TEST_DATABASE_URL is not set")

/** An empty store of each kind, closed and gone after the test. */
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

// One suite, run against every adapter: the port's contract, not an implementation.
for (const [name, make] of Object.entries(adapters)) {
  describe.skipIf(name === "postgres" && !url)(`Store (${name})`, () => {
    test("keeps results for their run and its session only, within the limits, until deleted", async () => {
      await using made = await make()
      const store = made.store
      const session = await store.createSession({ id: "ses_a", agentID: "a", agent: "a", title: "t" })
      const run = { task: "t", agentID: "a", agent: "a", model: "m", owner: "proc_1" }
      await store.continueSession({ ...run, id: "run_a", sessionID: session.id }, null)
      await store.continueSession({ ...run, id: "run_b", sessionID: session.id }, "run_a")
      await store.create({ ...run, id: "run_c" })
      const result = { id: "res_1", runID: "run_a", tool: "big", trust: "untrusted" as const, content: "a\u0000é" }

      expect(await store.saveResult("proc_2", result)).toBeUndefined()
      expect(await store.hasResults("run_a")).toBe(false)
      expect(await store.saveResult("proc_1", result)).toEqual({ kept: 3, total: 3 })
      expect(await store.readResult("run_a", "res_1")).toEqual({ ...result, total: 3 })
      expect(await store.readResult("run_b", "res_1")).toEqual({ ...result, total: 3 })
      expect(await store.hasResults("run_b")).toBe(true)
      expect(await store.readResult("run_c", "res_1")).toBeUndefined()
      expect(await store.hasResults("run_c")).toBe(false)
      expect(await store.readResult("run_a", "res_missing")).toBeUndefined()

      // Per result, then per run, without splitting a surrogate pair.
      const long = `${"x".repeat(Store.RESULT_CHARS - 1)}😀`
      const save = (id: string, content = long) => store.saveResult("proc_1", { ...result, id, content })
      expect(await save("res_2")).toEqual({ kept: Store.RESULT_CHARS - 1, total: Store.RESULT_CHARS + 1 })
      for (const id of ["res_3", "res_4", "res_5"]) await save(id, "y".repeat(Store.RESULT_CHARS))
      expect(await save("res_6", "z".repeat(Store.RESULT_CHARS))).toEqual({ kept: 0, total: Store.RESULT_CHARS })
      expect(await store.readResult("run_a", "res_6")).toBeUndefined()

      // A run without a session sees its own.
      await store.saveResult("proc_1", { ...result, id: "res_c", runID: "run_c" })
      expect(await store.readResult("run_c", "res_c")).toBeDefined()

      const ended = {
        status: "completed" as const,
        answer: "",
        steps: 1,
        toolCalls: 1,
        toolErrors: 0,
        usage: TokenUsage.empty(),
        messages: [],
      }
      await store.finish("run_a", "proc_1", ended)
      await store.finish("run_b", "proc_1", ended)
      expect(await store.readResult("run_a", "res_1")).toBeDefined()
      await store.deleteSession(session.id)
      expect(await store.readResult("run_a", "res_1")).toBeUndefined()
    })

    test("deletes one run outside a session with what it delegated, once none of them is running", async () => {
      await using made = await make()
      const store = made.store
      const input = { agentID: "a", agent: "a", task: "t", model: "m", owner: "proc_1" }
      await store.create({ ...input, id: "run_a" })
      await store.create({ ...input, id: "run_b", parentRunID: "run_a" })
      await expect(store.deleteRun("run_a")).rejects.toBeInstanceOf(Store.SessionActiveError)
      const ended = {
        status: "completed" as const,
        answer: "",
        steps: 0,
        toolCalls: 0,
        toolErrors: 0,
        usage: TokenUsage.empty(),
        messages: [],
      }
      await store.finish("run_a", "proc_1", ended)
      await store.finish("run_b", "proc_1", ended)
      expect(await store.deleteRun("run_a")).toBe(true)
      expect(await store.get("run_a")).toBeUndefined()
      expect(await store.get("run_b")).toBeUndefined()
      expect(await store.deleteRun("run_a")).toBe(false)
    })

    test("saves a session's task list by compare-and-swap, keeping the revision through a clear", async () => {
      await using made = await make()
      const store = made.store
      await store.createSession({ id: "ses_a", agentID: "a", agent: "a", title: "t" })
      const value = {
        objective: "Ship it",
        items: [
          { text: "Write", status: "doing" as const },
          { text: "Test", status: "open" as const },
        ],
        by: "agent" as const,
        tainted: false,
      }
      const cleared = { objective: "", items: [], by: "person" as const, tainted: false }

      expect(await store.getTaskList("ses_a")).toBeUndefined()
      expect(await store.saveTaskList("ses_a", 1, value)).toEqual({ kind: "conflict", current: undefined })
      expect(await store.saveTaskList("ses_a", 0, value)).toEqual({ kind: "ok", list: { ...value, revision: 1 } })
      expect(await store.getTaskList("ses_a")).toEqual({ ...value, revision: 1 })
      expect(await store.saveTaskList("ses_a", 0, cleared)).toEqual({
        kind: "conflict",
        current: { ...value, revision: 1 },
      })

      expect(await store.saveTaskList("ses_a", 1, cleared)).toEqual({ kind: "ok", list: { ...cleared, revision: 2 } })
      expect(await store.getTaskList("ses_a")).toEqual({ ...cleared, revision: 2 })
      // A writer from before the first save does not get in again after a clear.
      expect(await store.saveTaskList("ses_a", 0, value)).toMatchObject({ kind: "conflict" })
      expect(await store.saveTaskList("ses_a", 2, value)).toMatchObject({ kind: "ok", list: { revision: 3 } })
    })

    test("of two concurrent writers of a task list, one wins and the other sees its list", async () => {
      await using made = await make()
      const store = made.store
      await store.createSession({ id: "ses_a", agentID: "a", agent: "a", title: "t" })
      // The first round inserts the row, the second updates it.
      for (const revision of [0, 1]) {
        const results = await Promise.all(
          ["one", "two"].map((objective) =>
            store.saveTaskList("ses_a", revision, { objective, items: [], by: "agent", tainted: false }),
          ),
        )
        const stored = await store.getTaskList("ses_a")
        expect(stored?.revision).toBe(revision + 1)
        expect(results.map((result) => result.kind).toSorted()).toEqual(["conflict", "ok"])
        expect(results.find((result) => result.kind === "ok")).toEqual({ kind: "ok", list: stored! })
        expect(results.find((result) => result.kind === "conflict")).toEqual({ kind: "conflict", current: stored })
      }
    })

    test("saves a run's task list only while its owner holds the running run", async () => {
      await using made = await make()
      const store = made.store
      await store.createSession({ id: "ses_a", agentID: "a", agent: "a", title: "t" })
      const run = { task: "t", agentID: "a", agent: "a", model: "m", owner: "proc_1", sessionID: "ses_a" }
      await store.continueSession({ ...run, id: "run_a" }, null)
      const value = { objective: "o", items: [], by: "agent" as const, tainted: true }
      const save = (revision: number, owner: string) =>
        store.saveTaskList("ses_a", revision, value, { runID: "run_a", owner })

      expect(await save(0, "proc_2")).toEqual({ kind: "lost" })
      expect(await save(0, "proc_1")).toMatchObject({ kind: "ok" })
      expect(await store.adopt("run_a", "proc_1", "proc_2")).toBe(true)
      expect(await save(1, "proc_1")).toEqual({ kind: "lost" })
      expect(await store.getTaskList("ses_a")).toEqual({ ...value, revision: 1 })
      expect(await save(1, "proc_2")).toMatchObject({ kind: "ok" })

      await store.finish("run_a", "proc_2", {
        status: "completed",
        answer: "",
        steps: 1,
        toolCalls: 0,
        toolErrors: 0,
        usage: TokenUsage.empty(),
        messages: [],
      })
      expect(await save(2, "proc_2")).toEqual({ kind: "lost" })
    })

    test("keeps any text in a task list and deletes it with its session", async () => {
      await using made = await make()
      const store = made.store
      await store.createSession({ id: "ses_a", agentID: "a", agent: "a", title: "t" })
      const value = {
        objective: "a\u0000b \ud800 \\u0000",
        items: [{ text: "nul \u0000", status: "done" as const }],
        by: "person" as const,
        tainted: false,
      }
      await store.saveTaskList("ses_a", 0, value)
      expect(await store.getTaskList("ses_a")).toEqual({ ...value, revision: 1 })

      expect(await store.deleteSession("ses_a")).toBe(true)
      expect(await store.getTaskList("ses_a")).toBeUndefined()
      await expect(store.saveTaskList("ses_a", 0, value)).rejects.toThrow()
      expect(await store.getTaskList("ses_a")).toBeUndefined()
    })

    test("a session once tainted stays tainted", async () => {
      await using made = await make()
      const store = made.store
      const run = { task: "t", agentID: "a", agent: "a", model: "m", owner: "proc_1", sessionID: "ses_a" }
      await store.createSession({ id: "ses_a", agentID: "a", agent: "a", title: "t" })
      await store.continueSession({ ...run, id: "run_a" }, null)
      expect(await store.getSession("ses_a")).not.toHaveProperty("tainted")
      await store.continueSession({ ...run, id: "run_b", tainted: true }, "run_a")
      await store.continueSession({ ...run, id: "run_c", tainted: false }, "run_b")
      expect(await store.getSession("ses_a")).toMatchObject({ tainted: true })
      expect(await store.updateSession("ses_a", { title: "u" })).toMatchObject({ tainted: true })
      expect((await store.listSessions()).items).toMatchObject([{ tainted: true }])

      const made_b = { id: "ses_b", agentID: "a", agent: "a", title: "t", tainted: true }
      expect(await store.createSession(made_b)).toMatchObject({ tainted: true })
      await store.createSession({ id: "ses_c", agentID: "a", agent: "a", title: "t" })
      await store.taintSession("ses_c")
      expect(await store.getSession("ses_c")).toMatchObject({ tainted: true })
    })

    test("numbers events per run and replays after a seq", async () => {
      await using made = await make()
      const store = made.store
      await store.create({ id: "run_a", task: "t", agentID: "a", agent: "a", model: "m", owner: "proc_1" })
      await store.append("run_a", { type: "run.started", task: "t", agent: "a", model: "m" })
      await store.append("run_a", { type: "run.failed", message: "x" })
      expect((await store.events("run_a")).map((event) => event.seq)).toEqual([1, 2])
      expect((await store.events("run_a", 1)).map((event) => event.type)).toEqual(["run.failed"])
    })

    test("finish records the outcome and the messages", async () => {
      await using made = await make()
      const store = made.store
      await store.create({ id: "run_a", task: "t", agentID: "a", agent: "a", model: "m", owner: "proc_1" })
      await store.finish("run_a", "proc_1", {
        status: "completed",
        answer: "done",
        steps: 2,
        toolCalls: 1,
        toolErrors: 0,
        usage: { input: 1, output: 2, total: 3, cached: 0, cost: 0 },
        messages: [{ role: "user", content: "t" }],
      })
      expect(await store.get("run_a")).toMatchObject({ status: "completed", answer: "done", steps: 2 })
      expect(await store.messages("run_a")).toEqual([{ role: "user", content: "t" }])
    })

    test("costSince counts a delegated run's own usage once for users and per agent", async () => {
      await using made = await make()
      const store = made.store
      const outcome = (input: number, output: number, cost: number): Store.Outcome => ({
        status: "completed",
        answer: "ok",
        steps: 1,
        toolCalls: 0,
        toolErrors: 0,
        usage: { input, output, total: input + output, cached: 0, cost },
        messages: [],
      })
      const create = (id: string, agentID: string, parentRunID?: string) =>
        store.create({
          id,
          task: "t",
          agentID,
          agent: agentID,
          model: "m",
          owner: "proc_1",
          userID: "usr_alice",
          ...(parentRunID ? { parentRunID } : {}),
        })
      // lead own 1.0, researcher own 0.3, helper own 0.2. Each parent's recorded usage includes its direct child.
      await create("run_lead", "lead")
      await create("run_researcher", "researcher", "run_lead")
      await create("run_helper", "helper", "run_researcher")
      await store.finish("run_helper", "proc_1", outcome(10, 0, 0.2))
      await store.finish("run_researcher", "proc_1", outcome(20, 0, 0.5))
      await store.finish("run_lead", "proc_1", outcome(40, 0, 1.5))

      const since = "1970-01-01T00:00:00.000Z"
      expect(await store.costSince({ since, userID: "usr_alice" })).toBeCloseTo(1.5)
      expect(await store.costSince({ since, agentID: "lead" })).toBeCloseTo(1)
      expect(await store.costSince({ since, agentID: "researcher" })).toBeCloseTo(0.3)
      expect(await store.costSince({ since, agentID: "helper" })).toBeCloseTo(0.2)
      expect(await store.costSince({ since, userID: "usr_alice", excludeRunID: "run_lead" })).toBeCloseTo(0.5)
    })

    test("money spent outside a run counts for the person and no agent", async () => {
      await using made = await make()
      const store = made.store
      await store.charge({ userID: "usr_a", cost: 0.25, at: "2030-01-02T00:00:00.000Z" })
      await store.charge({ userID: "usr_b", cost: 1, at: "2030-01-02T00:00:00.000Z" })
      await store.charge({ userID: "usr_a", cost: 5, at: "2029-01-01T00:00:00.000Z" })
      const since = "2030-01-01T00:00:00.000Z"
      expect(await store.costSince({ since, userID: "usr_a" })).toBeCloseTo(0.25)
      expect(await store.costSince({ since, userIDs: ["usr_a", "usr_b"] })).toBeCloseTo(1.25)
      expect(await store.costSince({ since })).toBeCloseTo(1.25)
      expect(await store.costSince({ since, agentID: "lead" })).toBe(0)
      expect(Spend.total(await store.spending(since), { userID: "usr_b" })).toBeCloseTo(1)
    })

    test("spending limits see delegated work, running runs and the people of a team, in one way", async () => {
      await using made = await make()
      const store = made.store
      const usage = (cost: number) => ({ input: 1, output: 1, total: 2, cached: 0, cost })
      const finished = (cost: number): Store.Outcome => ({
        status: "completed",
        answer: "ok",
        steps: 1,
        toolCalls: 0,
        toolErrors: 0,
        usage: usage(cost),
        messages: [],
      })
      const create = (id: string, agentID: string, userID?: string, parentRunID?: string) =>
        store.create({
          id,
          task: "t",
          agentID,
          agent: agentID,
          model: "m",
          owner: "proc_1",
          ...(userID ? { userID } : {}),
          ...(parentRunID ? { parentRunID } : {}),
        })
      // lead delegated to researcher, which delegated to helper: own 1.0, 0.3 and 0.2.
      await create("run_lead", "lead", "usr_a")
      await create("run_researcher", "researcher", "usr_a", "run_lead")
      await create("run_helper", "helper", "usr_a", "run_researcher")
      await store.finish("run_helper", "proc_1", finished(0.2))
      await store.finish("run_researcher", "proc_1", finished(0.5))
      await store.finish("run_lead", "proc_1", finished(1.5))
      // Nobody signed in for this one, and this one is still running with 0.7 spent so far.
      await create("run_cron", "lead")
      await store.finish("run_cron", "proc_1", finished(0.1))
      await create("run_live", "helper", "usr_b")
      await store.checkpoint("run_live", {
        format: 1,
        messages: [],
        steps: 1,
        toolCalls: 0,
        toolErrors: 0,
        usage: usage(0.7),
      } as never)

      const since = "1970-01-01T00:00:00.000Z"
      expect(await store.costSince({ since })).toBeCloseTo(2.3)
      expect(await store.costSince({ since, userIDs: ["usr_a", "usr_b"] })).toBeCloseTo(2.2)
      expect(await store.costSince({ since, userIDs: [] })).toBe(0)
      expect(await store.costSince({ since, userID: "usr_b" })).toBeCloseTo(0.7)
      expect(await store.costSince({ since, excludeRunID: "run_live" })).toBeCloseTo(1.6)
      expect(await store.costSince({ since, agentID: "lead" })).toBeCloseTo(1.1)
      expect(await store.costSince({ since, agentID: "lead", delegated: true })).toBeCloseTo(1.6)
      expect(await store.costSince({ since, agentID: "researcher", delegated: true })).toBeCloseTo(0.5)
      expect(await store.costSince({ since, agentID: "helper", delegated: true })).toBeCloseTo(0.9)
      // A later period holds only what is still running.
      expect(await store.costSince({ since: "2999-01-01T00:00:00.000Z" })).toBeCloseTo(0.7)

      const entries = await store.spending(since)
      for (const query of [
        {},
        { userID: "usr_a" },
        { userIDs: ["usr_b"] },
        { agentID: "lead" },
        { agentID: "lead", delegated: true },
        { agentID: "helper", delegated: true },
      ])
        expect(Spend.total(entries, query)).toBeCloseTo(await store.costSince({ since, ...query }))
    })

    test("stores tool and part pins on the run record", async () => {
      await using made = await make()
      const store = made.store
      const pins = [{ sourceID: "src", toolName: "tool", definitionHash: "0".repeat(64) }]
      const parts = [
        { kind: "agent" as const, id: "agt_00000000-0000-7000-8000-000000000001", version: 2, hash: "1".repeat(64) },
        { kind: "prompt" as const, id: "prm_00000000-0000-7000-8000-000000000001", version: 1, hash: "2".repeat(64) },
      ]
      await store.create({
        id: "run_pins",
        task: "t",
        agentID: parts[0]!.id,
        agent: "a",
        model: "m",
        owner: "proc_1",
        pins,
        parts,
      })
      expect(await store.get("run_pins")).toMatchObject({ pins, parts })
    })

    test("records the server-set origin on the run record", async () => {
      await using made = await make()
      const store = made.store
      const origin = { kind: "webhook" as const, triggerID: "trg_1" }
      await store.create({
        id: "run_origin",
        task: "t",
        agentID: "a",
        agent: "a",
        model: "m",
        owner: "proc_1",
        origin,
      })
      expect(await store.get("run_origin")).toMatchObject({ origin })
      // Recovery reads whether the caller can be asked, so both values survive storage.
      for (const canAnswer of [true, false]) {
        const asking = { kind: "a2a" as const, canAnswer }
        await store.create({
          id: `run_answers_${canAnswer}`,
          task: "t",
          agentID: "a",
          agent: "a",
          model: "m",
          owner: "proc_1",
          origin: asking,
        })
        expect((await store.get(`run_answers_${canAnswer}`))?.origin).toEqual(asking)
      }
    })

    test("records the agent and the parent run", async () => {
      await using made = await make()
      const store = made.store
      await store.create({ id: "run_a", task: "t", agentID: "planner", agent: "planner", model: "m", owner: "proc_1" })
      await store.create({
        id: "run_b",
        task: "t",
        agentID: "worker",
        agent: "worker",
        model: "m",
        owner: "proc_1",
        parentRunID: "run_a",
      })
      expect(await store.get("run_a")).toMatchObject({ agent: "planner", parentRunID: null })
      expect(await store.get("run_b")).toMatchObject({ agent: "worker", parentRunID: "run_a" })
      expect((await store.list()).map((run) => run.agent)).toEqual(["worker", "planner"])
    })

    test("lists a run's direct children", async () => {
      await using made = await make()
      const store = made.store
      await store.create({ id: "run_a", task: "t", agentID: "planner", agent: "planner", model: "m", owner: "proc_1" })
      await store.create({
        id: "run_b",
        task: "t",
        agentID: "worker",
        agent: "worker",
        model: "m",
        owner: "proc_1",
        parentRunID: "run_a",
      })
      await store.create({
        id: "run_c",
        task: "t",
        agentID: "helper",
        agent: "helper",
        model: "m",
        owner: "proc_1",
        parentRunID: "run_b",
      })
      expect((await store.children("run_a")).map((run) => run.id)).toEqual(["run_b"])
      expect((await store.children("run_b")).map((run) => run.id)).toEqual(["run_c"])
      expect(await store.children("run_c")).toEqual([])
    })

    test("lists one user's runs newest first and leaves legacy runs out", async () => {
      await using made = await make()
      const store = made.store
      await store.create({
        id: "run_a",
        task: "a",
        agentID: "a",
        agent: "a",
        model: "m",
        owner: "proc_1",
        userID: "usr_alice",
      })
      await store.create({
        id: "run_b",
        task: "b",
        agentID: "a",
        agent: "a",
        model: "m",
        owner: "proc_1",
        userID: "usr_bob",
      })
      await store.create({
        id: "run_c",
        task: "c",
        agentID: "a",
        agent: "a",
        model: "m",
        owner: "proc_1",
        userID: "usr_alice",
      })
      await store.create({ id: "run_legacy", task: "l", agentID: "a", agent: "a", model: "m", owner: "proc_1" })
      expect((await store.listByUser("usr_alice")).map((run) => run.id)).toEqual(["run_c", "run_a"])
      expect((await store.listByUser("usr_bob")).map((run) => run.id)).toEqual(["run_b"])
      expect(await store.listByUser("usr_none")).toEqual([])
    })

    test("an agent scope limits run pages, session pages and session counts", async () => {
      await using made = await make()
      const store = made.store
      await store.createSession({ id: "session_a", agentID: "a", agent: "a", title: "A" })
      await store.createSession({ id: "session_b", agentID: "b", agent: "b", title: "B" })
      const run = (id: string, agentID: string) => ({ id, task: "t", agentID, agent: agentID, model: "m", owner: "p" })
      await store.create(run("run_1", "a"))
      await store.create(run("run_2", "b"))
      await store.create(run("run_3", "b"))
      for (const scope of [{ agentIDs: ["a"] }, { agentIDs: ["b"], exclude: true }]) {
        const page = await store.listPage({ scope, limit: 1 })
        expect(page.items.map((item) => item.id)).toEqual(["run_1"])
        expect(page.nextCursor).toBeNull()
        const sessions = await store.listSessions({ scope, limit: 1 })
        expect(sessions.items.map((item) => item.id)).toEqual(["session_a"])
        expect(sessions).toMatchObject({ total: 1, counts: { active: 1, archived: 0 } })
      }
      expect((await store.listPage({ scope: { agentIDs: [] } })).items).toEqual([])
      expect((await store.listSessions({ scope: { agentIDs: [] } })).counts.active).toBe(0)
    })

    test("sessions: create, list newest first, touch, and their runs oldest first", async () => {
      await using made = await make()
      const store = made.store
      const a = await store.createSession({ id: "session_a", agentID: "x", agent: "x", title: "A" })
      expect(a).toMatchObject({ id: "session_a", agent: "x", title: "A", lastRunID: null })
      await Bun.sleep(5)
      await store.createSession({ id: "session_b", agentID: "x", agent: "x", title: "B" })
      expect((await store.listSessions()).items.map((session) => session.id)).toEqual(["session_b", "session_a"])

      const run = (id: string) => ({ id, task: "t", agentID: "x", agent: "x", model: "m", owner: "proc_1" })
      const inA = (id: string) => ({ ...run(id), sessionID: "session_a" })
      await Bun.sleep(5)
      expect(await store.continueSession(inA("run_1"), null, "Renamed")).toMatchObject({ sessionID: "session_a" })
      await store.create(run("run_2"))
      expect((await store.get("run_2"))?.sessionID).toBeNull()
      expect(await store.getSession("session_a")).toMatchObject({ lastRunID: "run_1", title: "Renamed" })
      expect((await store.listSessions()).items.map((session) => session.id)).toEqual(["session_a", "session_b"])

      // Two requests saw run_1 as the last run: only one continues from it, and the other leaves nothing behind.
      const both = await Promise.all([
        store.continueSession(inA("run_3"), "run_1"),
        store.continueSession(inA("run_4"), "run_1"),
      ])
      const won = both.filter((info) => info !== undefined)
      expect(won).toHaveLength(1)
      expect((await store.runs("session_a")).map((info) => info.id)).toEqual(["run_1", won[0]!.id])
      expect(await store.getSession("session_a")).toMatchObject({ lastRunID: won[0]!.id, title: "Renamed" })
      expect(await store.getSession("session_none")).toBeUndefined()
    })

    test("sessions: a continuing run binds its request identity in the same write", async () => {
      await using made = await make()
      const store = made.store
      await store.createSession({ id: "session_a", agentID: "x", agent: "x", title: "A" })
      const run = (id: string) => ({
        id,
        task: "t",
        agentID: "x",
        agent: "x",
        model: "m",
        owner: "proc_1",
        sessionID: "session_a",
        request: { caller: "channel:one", id: "E1", digest: "d" },
      })
      expect(await store.continueSession(run("run_1"), null)).toMatchObject({ request: { id: "E1" } })
      expect(await store.request("channel:one", "E1")).toEqual({ runID: "run_1", digest: "d" })

      // A taken identity creates nothing and leaves the session as it was.
      await expect(store.continueSession(run("run_2"), "run_1")).rejects.toThrow(Store.DuplicateRequestError)
      expect(await store.getSession("session_a")).toMatchObject({ lastRunID: "run_1" })
      expect((await store.runs("session_a")).map((info) => info.id)).toEqual(["run_1"])
    })

    test("client threads keep one session and their run IDs, per caller", async () => {
      await using made = await make()
      const store = made.store
      await store.createSession({ id: "session_a", agentID: "x", agent: "x", title: "A" })
      await store.createSession({ id: "session_b", agentID: "x", agent: "x", title: "B" })
      expect(await store.thread("ann", "t")).toBeUndefined()
      expect(await store.bindThread("ann", "t", "session_a")).toBe("session_a")
      expect(await store.bindThread("ann", "t", "session_b")).toBe("session_a")
      expect(await store.thread("ann", "t")).toBe("session_a")
      expect(await store.thread("bob", "t")).toBeUndefined()

      const client = { caller: "ann", threadID: "t", clientRunID: "c1", after: 0, digest: "d" }
      const run = (id: string) => ({
        id,
        task: "t",
        agentID: "x",
        agent: "x",
        model: "m",
        owner: "proc_1",
        sessionID: "session_a",
        client,
      })
      const first = await store.continueSession(run("run_1"), null)
      expect(first).not.toHaveProperty("client")
      expect(await store.bindClientRun({ ...client, clientRunID: "c2", runID: "run_1", after: 4 })).toBe(true)
      expect(await store.bindClientRun({ ...client, runID: "run_9" })).toBe(false)

      // A taken run ID creates nothing, continuing a session or not.
      await expect(store.continueSession(run("run_2"), "run_1")).rejects.toThrow(Store.DuplicateRequestError)
      await expect(store.create({ ...run("run_3"), sessionID: undefined })).rejects.toThrow(Store.DuplicateRequestError)
      expect(await store.getSession("session_a")).toMatchObject({ lastRunID: "run_1" })
      expect(await store.get("run_3")).toBeUndefined()
      expect(await store.clientRuns("ann", "t")).toEqual([
        { ...client, runID: "run_1" },
        { ...client, clientRunID: "c2", runID: "run_1", after: 4 },
      ])
      expect(await store.clientRuns("bob", "t")).toEqual([])

      // A deleted session frees its thread; its run IDs stay taken.
      await store.finish("run_1", "proc_1", {
        status: "completed",
        answer: "",
        steps: 0,
        toolCalls: 0,
        toolErrors: 0,
        usage: TokenUsage.empty(),
        messages: [],
      })
      expect(await store.deleteSession("session_a")).toBe(true)
      expect(await store.thread("ann", "t")).toBeUndefined()
      expect(await store.clientRuns("ann", "t")).toHaveLength(2)
    })

    test("sessions: pins the resolved agent version and policies", async () => {
      await using made = await make()
      const store = made.store
      const policyPins = [
        {
          kind: "policy" as const,
          id: "pol_00000000-0000-7000-8000-000000000001",
          version: 2,
          label: "production",
          hash: "a".repeat(64),
        },
        {
          kind: "policy" as const,
          id: "pol_00000000-0000-7000-8000-000000000002",
          version: 1,
          hash: "b".repeat(64),
        },
      ]
      const created = await store.createSession({
        id: "session_pins",
        agentID: "agent_a",
        agent: "Assistant",
        agentVersion: 5,
        policyPins,
        title: "Pinned",
      })
      expect(created).toMatchObject({ agentVersion: 5, policyPins })
      // Stored pins do not share mutable input arrays.
      policyPins[0]!.version = 99
      expect(await store.getSession("session_pins")).toMatchObject({
        agentVersion: 5,
        policyPins: [
          { id: "pol_00000000-0000-7000-8000-000000000001", version: 2, label: "production" },
          { id: "pol_00000000-0000-7000-8000-000000000002", version: 1 },
        ],
      })
      expect((await store.listSessions()).items.find((session) => session.id === "session_pins")).toMatchObject({
        agentVersion: 5,
        policyPins: [{ version: 2 }, { version: 1 }],
      })

      const legacy = await store.createSession({
        id: "session_old",
        agentID: "agent_a",
        agent: "Assistant",
        title: "Old",
      })
      expect(legacy).not.toHaveProperty("agentVersion")
      expect(legacy).not.toHaveProperty("policyPins")
      expect(legacy).not.toHaveProperty("tainted")
      expect(await store.getSession("session_old")).not.toHaveProperty("policyPins")
    })

    test("sessions: filter, search, paginate and count", async () => {
      await using made = await make()
      const store = made.store
      await store.createSession({ id: "session_a", agentID: "agent_a", agent: "Assistant", title: "Fix login" })
      await Bun.sleep(5)
      await store.createSession({ id: "session_b", agentID: "agent_b", agent: "Researcher", title: "Research notes" })
      await Bun.sleep(5)
      await store.createSession({ id: "session_c", agentID: "agent_a", agent: "Assistant", title: "Archived report" })
      await store.updateSession("session_c", { archived: true })
      await store.updateSession("session_b", { pinned: true })
      const all = await store.listSessions()
      expect(all.total).toBe(3)
      expect(all.counts).toEqual({ active: 2, archived: 1 })
      expect(all.items.map((session) => session.id)).toEqual(["session_b", "session_c", "session_a"])
      const active = await store.listSessions({ archived: false, limit: 1, offset: 0 })
      expect(active.items.map((session) => session.id)).toEqual(["session_b"])
      expect(active.total).toBe(2)
      expect(active.counts).toEqual({ active: 2, archived: 1 })
      expect(
        (await store.listSessions({ archived: false, limit: 1, offset: 1 })).items.map((session) => session.id),
      ).toEqual(["session_a"])
      expect((await store.listSessions({ q: "research" })).items.map((session) => session.id)).toEqual(["session_b"])
      expect((await store.listSessions({ agentIDs: ["agent_a"] })).items.map((session) => session.id)).toEqual([
        "session_c",
        "session_a",
      ])
      const future = new Date(Date.now() + 60_000).toISOString()
      expect((await store.listSessions({ since: future })).total).toBe(0)
    })

    test("sessions: record their owner and filter the list by owner", async () => {
      await using made = await make()
      const store = made.store
      const alice = await store.createSession({
        id: "session_a",
        agentID: "x",
        agent: "x",
        title: "A",
        userID: "usr_alice",
      })
      expect(alice).toMatchObject({ userID: "usr_alice" })
      await Bun.sleep(5)
      await store.createSession({ id: "session_b", agentID: "x", agent: "x", title: "B", userID: "usr_bob" })
      await Bun.sleep(5)
      await store.createSession({ id: "session_legacy", agentID: "x", agent: "x", title: "Legacy" })
      expect(await store.getSession("session_a")).toMatchObject({ userID: "usr_alice" })
      expect((await store.getSession("session_legacy"))?.userID).toBeUndefined()
      const all = await store.listSessions()
      expect(all.total).toBe(3)
      expect(all.counts).toEqual({ active: 3, archived: 0 })
      const own = await store.listSessions({ userID: "usr_alice" })
      expect(own.items.map((session) => session.id)).toEqual(["session_a"])
      expect(own.total).toBe(1)
      expect(own.counts).toEqual({ active: 1, archived: 0 })
      await store.updateSession("session_b", { archived: true })
      const bob = await store.listSessions({ userID: "usr_bob" })
      expect(bob.items.map((session) => session.id)).toEqual(["session_b"])
      expect(bob.total).toBe(1)
      expect(bob.counts).toEqual({ active: 0, archived: 1 })
    })

    test("renameSession swaps the title only while it is still the one given", async () => {
      await using made = await make()
      const store = made.store
      await store.createSession({ id: "session_a", agentID: "x", agent: "x", title: "First words" })
      const before = (await store.getSession("session_a"))!.updatedAt
      expect(await store.renameSession("session_a", "Other", "Nope")).toBe(false)
      expect(await store.renameSession("session_none", "First words", "Nope")).toBe(false)
      expect(await store.renameSession("session_a", "First words", "A better title")).toBe(true)
      expect(await store.renameSession("session_a", "First words", "Again")).toBe(false)
      expect(await store.getSession("session_a")).toMatchObject({ title: "A better title", updatedAt: before })
    })

    test("keeps the latest checkpoint and hands a run to a new owner", async () => {
      await using made = await make()
      const store = made.store
      await store.create({ id: "run_a", task: "t", agentID: "a", agent: "a", model: "m", owner: "proc_1" })
      expect(await store.lastCheckpoint("run_a")).toBeUndefined()
      const snapshot = { messages: [{ role: "user" as const, content: "t" }], steps: 1, toolCalls: 0, toolErrors: 0 }
      await store.checkpoint("run_a", { ...snapshot, usage: { input: 1, output: 1, total: 2, cached: 0, cost: 0 } })
      await store.checkpoint("run_a", {
        ...snapshot,
        steps: 2,
        usage: { input: 2, output: 2, total: 4, cached: 0, cost: 0 },
      })
      expect(await store.lastCheckpoint("run_a")).toMatchObject({ steps: 2, usage: { total: 4 } })
      await store.heartbeat("proc_7", 1000)
      expect(await store.adopt("run_a", "proc_1", "proc_7")).toBe(true)
      expect(await store.orphans(500)).toEqual([])
      expect(await store.orphans(1500)).toEqual([{ runID: "run_a", owner: "proc_7" }])
    })

    test("adopt takes a run only from the owner the caller saw", async () => {
      await using made = await make()
      const store = made.store
      await store.create({ id: "run_a", task: "t", agentID: "a", agent: "a", model: "m", owner: "proc_1" })
      expect(await store.adopt("run_a", "proc_1", "proc_2")).toBe(true)
      // A second process that found the same orphan still believes proc_1 owns it.
      expect(await store.adopt("run_a", "proc_1", "proc_3")).toBe(false)
      expect(await store.orphans(1)).toEqual([{ runID: "run_a", owner: "proc_2" }])
      expect(await store.adopt("run_none", "proc_1", "proc_3")).toBe(false)
    })

    test("keeps saved rules until they are deleted", async () => {
      await using made = await make()
      const store = made.store
      const rule = {
        id: "rul_1",
        agentID: "a",
        tool: "write_file",
        pattern: "*",
        action: "allow" as const,
        createdAt: "2026-01-01T00:00:00.000Z",
      }
      expect(await store.savedRules()).toEqual([])
      await store.saveRule(rule)
      await store.saveRule({ ...rule, id: "rul_2", agentID: null, pattern: "x.md" })
      expect(await store.savedRules()).toEqual([rule, { ...rule, id: "rul_2", agentID: null, pattern: "x.md" }])
      expect(await store.deleteRule("rul_1")).toBe(true)
      expect(await store.deleteRule("rul_1")).toBe(false)
      expect((await store.savedRules()).map((saved) => saved.id)).toEqual(["rul_2"])
    })

    test("pages runs newest first behind a cursor, with filters that combine", async () => {
      await using made = await make()
      const store = made.store
      const create = (id: string, extra: Partial<Parameters<typeof store.create>[0]> = {}) =>
        store.create({ id, task: "t", agentID: "a", agent: "a", model: "m", owner: "proc_1", ...extra })
      // A NUL or a backslash anywhere in a run must not stop its lookup fields being read.
      await create("run_a", { userID: "usr_a", task: "nul \u0000, lone \ud800 and \\u0000 text \\" })
      await create("run_b", { userID: "usr_b", agentID: "b" })
      await create("run_c", { userID: "usr_a", parentRunID: "run_a", triggerID: "trg_1" })
      await create("run_d", { userID: "usr_a", origin: { kind: "agent_key", keyID: "key_1" } })
      await store.finish("run_a", "proc_1", {
        status: "completed",
        answer: "a \u0000 b",
        steps: 1,
        toolCalls: 0,
        toolErrors: 0,
        usage: { input: 0, output: 0, total: 0, cached: 0, cost: 2 },
        messages: [],
      })
      const ids = async (query: Parameters<typeof store.listPage>[0]) =>
        (await store.listPage(query)).items.map((run) => run.id)

      const first = await store.listPage({ limit: 3 })
      expect(first.items.map((run) => run.id)).toEqual(["run_d", "run_c", "run_b"])
      expect(first.nextCursor).toBe("run_b")
      // A run started between pages neither repeats nor shifts the next one.
      await create("run_e", { userID: "usr_a" })
      const rest = await store.listPage({ limit: 3, cursor: first.nextCursor! })
      expect(rest.items.map((run) => run.id)).toEqual(["run_a"])
      expect(rest.nextCursor).toBeNull()
      expect((await store.listPage({ limit: 1, cursor: "run_b" })).nextCursor).toBeNull()

      expect(await ids({ userID: "usr_a" })).toEqual(["run_e", "run_d", "run_c", "run_a"])
      expect(await ids({ userID: "usr_a", topLevel: true, cursor: "run_e" })).toEqual(["run_d", "run_a"])
      expect(await ids({ agentID: "b" })).toEqual(["run_b"])
      expect(await ids({ agentKeyID: "key_1" })).toEqual(["run_d"])
      expect(await ids({ userID: "usr_a", status: "completed" })).toEqual(["run_a"])
      expect(await ids({ status: "running", sessionless: true, topLevel: true })).toEqual(["run_e", "run_d", "run_b"])
      expect(await store.runIDsByUser("usr_a")).toEqual(["run_e", "run_d", "run_c", "run_a"])
      expect(await store.runningForTrigger("trg_1")).toBe(1)
      expect((await store.children("run_a")).map((run) => run.id)).toEqual(["run_c"])
      expect(await store.costSince({ since: "2000-01-01T00:00:00.000Z", userID: "usr_a" })).toBe(2)
    })

    test("lists newest first and finds running runs whose owner's lease is stale or missing", async () => {
      await using made = await make()
      const store = made.store
      const run = async (id: string, owner: string) =>
        await store.create({ id, task: id, agentID: "a", agent: "a", model: "m", owner })
      await run("run_a", "proc_1")
      await run("run_b", "proc_2")
      await run("run_c", "proc_3")
      await run("run_d", "proc_1")
      await store.heartbeat("proc_1", 100)
      await store.heartbeat("proc_2", 100)
      await store.heartbeat("proc_2", 900)
      await store.finish("run_d", "proc_1", {
        status: "completed",
        answer: "",
        steps: 1,
        toolCalls: 0,
        toolErrors: 0,
        usage: { input: 0, output: 0, total: 0, cached: 0, cost: 0 },
        messages: [],
      })
      expect((await store.list()).map((info) => info.id)).toEqual(["run_d", "run_c", "run_b", "run_a"])
      // proc_1 is stale, proc_2 renewed, proc_3 never took a lease; a finished run is never an orphan.
      expect((await store.orphans(500)).map((orphan) => orphan.runID)).toEqual(["run_a", "run_c"])
    })

    test("concurrent appends get one seq each, with no gap", async () => {
      await using made = await make()
      const store = made.store
      await store.create({ id: "run_a", task: "t", agentID: "a", agent: "a", model: "m", owner: "proc_1" })
      await Promise.all(
        Array.from({ length: 20 }, (_, index) => store.append("run_a", { type: "run.failed", message: `${index}` })),
      )
      expect((await store.events("run_a")).map((event) => event.seq)).toEqual(
        Array.from({ length: 20 }, (_, index) => index + 1),
      )
      await expect(store.append("run_none", { type: "run.failed", message: "x" })).rejects.toThrow("Unknown run")
    })

    test("finish happens once, and only for the run's owner", async () => {
      await using made = await make()
      const store = made.store
      await store.create({ id: "run_a", task: "t", agentID: "a", agent: "a", model: "m", owner: "proc_1" })
      const outcome: Store.Outcome = {
        status: "completed",
        answer: "done",
        steps: 1,
        toolCalls: 0,
        toolErrors: 0,
        usage: { input: 0, output: 0, total: 0, cached: 0, cost: 0 },
        messages: [],
      }
      expect(await store.finish("run_a", "proc_2", outcome)).toBeUndefined()
      expect((await store.get("run_a"))?.status).toBe("running")
      const first = await store.finish("run_a", "proc_1", outcome)
      expect(first).toMatchObject({ type: "run.finished", seq: 1, answer: "done" })
      expect(await store.finish("run_a", "proc_1", { ...outcome, answer: "again" })).toEqual(first!)
      expect(await store.events("run_a")).toEqual([first!])
    })

    test("batches run lookups and omits unknown IDs", async () => {
      await using made = await make()
      const store = made.store
      const makeRun = (id: string) =>
        store.create({ id, task: id, agentID: "a", agent: "a", model: "m", owner: "proc_1" })
      await makeRun("run_a")
      await makeRun("run_b")
      const found = await store.getRuns(["run_a", "run_missing", "run_b"])
      expect(found.size).toBe(2)
      expect(found.get("run_a")).toMatchObject({ id: "run_a", task: "run_a" })
      expect(found.get("run_b")).toMatchObject({ id: "run_b", task: "run_b" })
      expect(found.has("run_missing")).toBe(false)
      expect((await store.getRuns([])).size).toBe(0)
    })

    test("refuses to delete a session with a running run, then deletes idle runs", async () => {
      await using made = await make()
      const store = made.store
      await store.createSession({ id: "session_a", agentID: "a", agent: "a", title: "A" })
      await store.create({
        id: "run_a",
        task: "t",
        agentID: "a",
        agent: "a",
        model: "m",
        owner: "proc_1",
        sessionID: "session_a",
      })
      await expect(store.deleteSession("session_a")).rejects.toBeInstanceOf(Store.SessionActiveError)
      expect(await store.getSession("session_a")).toBeDefined()
      await store.finish("run_a", "proc_1", {
        status: "completed",
        answer: "",
        steps: 1,
        toolCalls: 0,
        toolErrors: 0,
        usage: { input: 0, output: 0, total: 0, cached: 0, cost: 0 },
        messages: [],
      })
      expect(await store.deleteSession("session_a")).toBe(true)
      expect(await store.getSession("session_a")).toBeUndefined()
      expect(await store.get("run_a")).toBeUndefined()
    })

    test("deletes what a session's runs delegated with it, and refuses while one of those runs", async () => {
      await using made = await make()
      const store = made.store
      await store.createSession({ id: "session_a", agentID: "a", agent: "a", title: "A" })
      const run = { task: "t", agentID: "a", agent: "a", model: "m", owner: "proc_1" }
      const ended = {
        status: "completed" as const,
        answer: "",
        steps: 1,
        toolCalls: 0,
        toolErrors: 0,
        usage: { input: 0, output: 0, total: 0, cached: 0, cost: 0 },
        messages: [],
      }
      await store.create({ ...run, id: "run_a", sessionID: "session_a" })
      await store.create({ ...run, id: "run_b", parentRunID: "run_a" })
      await store.create({ ...run, id: "run_c", parentRunID: "run_b" })
      await store.create({ ...run, id: "run_other" })
      await store.finish("run_a", "proc_1", ended)
      await store.finish("run_b", "proc_1", ended)
      await expect(store.deleteSession("session_a")).rejects.toBeInstanceOf(Store.SessionActiveError)
      await store.finish("run_c", "proc_1", ended)
      expect(await store.deleteSession("session_a")).toBe(true)
      expect([...(await store.getRuns(["run_a", "run_b", "run_c", "run_other"])).keys()]).toEqual(["run_other"])
    })

    test("keeps any text a model or tool can produce", async () => {
      await using made = await make()
      const store = made.store
      const odd = "nul \0, lone surrogate \ud800, quote ' \" \\ and tiếng Việt"
      await store.create({ id: "run_a", task: odd, agentID: "a", agent: "a", model: "m", owner: "proc_1" })
      await store.append("run_a", { type: "run.failed", message: odd })
      const messages = [{ role: "user" as const, content: odd }]
      const usage = { input: 0, output: 0, total: 0, cached: 0, cost: 0 }
      await store.checkpoint("run_a", { messages, steps: 1, toolCalls: 0, toolErrors: 0, usage })
      await store.finish("run_a", "proc_1", {
        status: "failed",
        answer: odd,
        steps: 1,
        toolCalls: 0,
        toolErrors: 0,
        usage,
        messages,
      })
      expect(await store.get("run_a")).toMatchObject({ task: odd, answer: odd })
      expect((await store.events("run_a"))[0]).toMatchObject({ message: odd })
      expect(await store.messages("run_a")).toEqual(messages)
      expect((await store.lastCheckpoint("run_a"))?.messages).toEqual(messages)
      await store.createSession({ id: "session_a", agentID: "a", agent: "a", title: odd })
      expect((await store.getSession("session_a"))?.title).toContain("tiếng Việt")
    })
  })
}

test.skipIf(!url)("PostgreSQL upgrades sessions with agent version and policy pin columns", async () => {
  await using database = await tmpDatabase()
  const sql = new SQL(database.url)
  try {
    await Migrations.applyAll(sql, [
      { scope: PostgresStore.migration.scope, steps: PostgresStore.migration.steps.slice(0, 4) },
    ])
    await sql`INSERT INTO session (id, agent_id, agent, title) VALUES ('session_legacy', 'a', 'A', 'Old')`
    await Migrations.applyAll(sql, [PostgresStore.migration])
    const store = PostgresStore.connect(sql)
    const legacy = await store.getSession("session_legacy")
    expect(legacy).toMatchObject({ id: "session_legacy", title: "Old" })
    expect(legacy).not.toHaveProperty("agentVersion")
    expect(legacy).not.toHaveProperty("policyPins")

    const policyPins = [
      { kind: "policy" as const, id: "pol_00000000-0000-7000-8000-000000000001", version: 3, hash: "c".repeat(64) },
    ]
    const created = await store.createSession({
      id: "session_new",
      agentID: "a",
      agent: "A",
      agentVersion: 4,
      policyPins,
      title: "New",
    })
    expect(created).toMatchObject({ agentVersion: 4, policyPins })
    expect(await store.getSession("session_new")).toMatchObject({ agentVersion: 4, policyPins })
  } finally {
    await sql.close()
  }
})

describe.skipIf(!url)("Migrations", () => {
  test("each step runs once, servers starting together included, and a newer database is refused", async () => {
    await using database = await tmpDatabase()
    const sql = new SQL(database.url)
    const steps = ["CREATE TABLE a (id INT); INSERT INTO a VALUES (1);", "INSERT INTO a VALUES (2);"]
    const initial = [{ scope: "x", steps: steps.slice(0, 1) }]
    const upgrade = [{ scope: "x", steps }]
    await Migrations.applyAll(sql, initial)
    await Promise.all([Migrations.applyAll(sql, upgrade), Migrations.applyAll(sql, upgrade)])
    const rows: { id: number }[] = await sql`SELECT id FROM a ORDER BY id`
    expect(rows.map((row) => row.id)).toEqual([1, 2])
    await expect(Migrations.applyAll(sql, initial)).rejects.toThrow("newer than this server")
    await sql.close()
  })

  test("a failing step leaves nothing behind", async () => {
    await using database = await tmpDatabase()
    const sql = new SQL(database.url)
    const failed = await Migrations.applyAll(sql, [
      { scope: "x", steps: ["CREATE TABLE a (id INT);", "SELECT nope;"] },
    ]).catch(() => "failed")
    expect(failed).toBe("failed")
    await Migrations.applyAll(sql, [{ scope: "x", steps: ["CREATE TABLE a (id INT);"] }])
    await sql.close()
  })

  test("a newer later scope prevents changes to an earlier scope", async () => {
    await using database = await tmpDatabase()
    const sql = new SQL(database.url)
    try {
      await Migrations.applyAll(sql, [
        { scope: "run", steps: ["CREATE TABLE history (id INT);"] },
        { scope: "registry", steps: ["SELECT 1;", "SELECT 2;"] },
      ])
      await expect(
        Migrations.applyAll(sql, [
          { scope: "run", steps: ["CREATE TABLE history (id INT);", "INSERT INTO history VALUES (1);"] },
          { scope: "registry", steps: ["SELECT 1;"] },
        ]),
      ).rejects.toThrow("'registry' is at version 2")
      expect(await sql`SELECT id FROM history`).toEqual([])
      expect(await sql`SELECT version FROM schema_migration WHERE scope = 'run'`).toEqual([{ version: 1 }])
    } finally {
      await sql.close()
    }
  })

  test("a failing later scope rolls back the earlier scope", async () => {
    await using database = await tmpDatabase()
    const sql = new SQL(database.url)
    try {
      await expect(
        Migrations.applyAll(sql, [
          { scope: "run", steps: ["CREATE TABLE history (id INT);"] },
          { scope: "registry", steps: ["SELECT * FROM nonexistent;"] },
        ]),
      ).rejects.toThrow("nonexistent")
      expect(await sql`SELECT to_regclass('history') AS table_name, to_regclass('schema_migration') AS ledger`).toEqual(
        [{ table_name: null, ledger: null }],
      )
    } finally {
      await sql.close()
    }
  })

  test("reopening a store keeps its data", async () => {
    await using database = await tmpDatabase()
    const first = await PostgresStore.open(database.url)
    await first.create({ id: "run_a", task: "t", agentID: "a", agent: "a", model: "m", owner: "proc_1" })
    await first.close()
    const second = await PostgresStore.open(database.url)
    expect((await second.list()).map((run) => run.id)).toEqual(["run_a"])
    await second.close()
  })
})

test.skipIf(!url)("PostgreSQL listSessions keeps page, total and counts aligned", async () => {
  await using database = await tmpDatabase()
  const store = await PostgresStore.open(database.url)
  try {
    await store.createSession({ id: "session_a", agentID: "agent_a", agent: "Assistant", title: "First" })
    await Bun.sleep(5)
    await store.createSession({ id: "session_b", agentID: "agent_a", agent: "Assistant", title: "Second" })
    await Bun.sleep(5)
    await store.createSession({ id: "session_c", agentID: "agent_b", agent: "Researcher", title: "Third" })
    await store.updateSession("session_c", { archived: true })
    const page = await store.listSessions({ archived: false, limit: 1, offset: 1 })
    expect(page.items.map((session) => session.id)).toEqual(["session_a"])
    expect(page.total).toBe(2)
    expect(page.counts).toEqual({ active: 2, archived: 1 })
    expect((await store.listSessions({ agentIDs: ["agent_a"] })).items.map((session) => session.id)).toEqual([
      "session_b",
      "session_a",
    ])
  } finally {
    await store.close()
  }
})
