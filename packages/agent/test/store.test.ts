import { describe, expect, test } from "bun:test"

import { Store } from "../src/store"
import { SqliteStore } from "../src/store/sqlite"

const adapters = { memory: () => Store.memory(), sqlite: () => SqliteStore.open(":memory:") }

// One suite, run against every adapter: the port's contract, not an implementation.
for (const [name, make] of Object.entries(adapters)) {
  describe(`Store (${name})`, () => {
    test("numbers events per run and replays after a seq", () => {
      const store = make()
      store.create({ id: "run_a", task: "t", agentID: "a", agent: "a", model: "m", owner: "proc_1" })
      store.append("run_a", { type: "run.started", task: "t", agent: "a", model: "m" })
      store.append("run_a", { type: "run.failed", message: "x" })
      expect(store.events("run_a").map((event) => event.seq)).toEqual([1, 2])
      expect(store.events("run_a", 1).map((event) => event.type)).toEqual(["run.failed"])
    })

    test("finish records the outcome and the messages", () => {
      const store = make()
      store.create({ id: "run_a", task: "t", agentID: "a", agent: "a", model: "m", owner: "proc_1" })
      store.finish("run_a", {
        status: "completed",
        answer: "done",
        steps: 2,
        toolCalls: 1,
        toolErrors: 0,
        usage: { input: 1, output: 2, total: 3 },
        messages: [{ role: "user", content: "t" }],
      })
      expect(store.get("run_a")).toMatchObject({ status: "completed", answer: "done", steps: 2 })
      expect(store.messages("run_a")).toEqual([{ role: "user", content: "t" }])
    })

    test("records the agent and the parent run", () => {
      const store = make()
      store.create({ id: "run_a", task: "t", agentID: "planner", agent: "planner", model: "m", owner: "proc_1" })
      store.create({
        id: "run_b",
        task: "t",
        agentID: "worker",
        agent: "worker",
        model: "m",
        owner: "proc_1",
        parentRunID: "run_a",
      })
      expect(store.get("run_a")).toMatchObject({ agent: "planner", parentRunID: null })
      expect(store.get("run_b")).toMatchObject({ agent: "worker", parentRunID: "run_a" })
      expect(store.list().map((run) => run.agent)).toEqual(["worker", "planner"])
    })

    test("sessions: create, list newest first, touch, and their runs oldest first", async () => {
      const store = make()
      const a = store.createSession({ id: "session_a", agentID: "x", agent: "x", title: "A" })
      expect(a).toMatchObject({ id: "session_a", agent: "x", title: "A", lastRunID: null })
      await Bun.sleep(5)
      store.createSession({ id: "session_b", agentID: "x", agent: "x", title: "B" })
      expect(store.listSessions().map((session) => session.id)).toEqual(["session_b", "session_a"])

      store.create({
        id: "run_1",
        task: "t",
        agentID: "x",
        agent: "x",
        model: "m",
        owner: "proc_1",
        sessionID: "session_a",
      })
      store.create({ id: "run_2", task: "t", agentID: "x", agent: "x", model: "m", owner: "proc_1" })
      store.create({
        id: "run_3",
        task: "t",
        agentID: "x",
        agent: "x",
        model: "m",
        owner: "proc_1",
        sessionID: "session_a",
      })
      expect(store.get("run_2")?.sessionID).toBeNull()
      expect(store.runs("session_a").map((run) => run.id)).toEqual(["run_1", "run_3"])

      await Bun.sleep(5)
      store.touchSession("session_a", "run_3", "Renamed")
      expect(store.getSession("session_a")).toMatchObject({ lastRunID: "run_3", title: "Renamed" })
      store.touchSession("session_a", "run_3")
      expect(store.getSession("session_a")?.title).toBe("Renamed")
      expect(store.listSessions().map((session) => session.id)).toEqual(["session_a", "session_b"])
      expect(store.getSession("session_none")).toBeUndefined()
    })

    test("keeps the latest checkpoint and hands a run to a new owner", () => {
      const store = make()
      store.create({ id: "run_a", task: "t", agentID: "a", agent: "a", model: "m", owner: "proc_1" })
      expect(store.lastCheckpoint("run_a")).toBeUndefined()
      const snapshot = { messages: [{ role: "user" as const, content: "t" }], steps: 1, toolCalls: 0, toolErrors: 0 }
      store.checkpoint("run_a", { ...snapshot, usage: { input: 1, output: 1, total: 2 } })
      store.checkpoint("run_a", { ...snapshot, steps: 2, usage: { input: 2, output: 2, total: 4 } })
      expect(store.lastCheckpoint("run_a")).toMatchObject({ steps: 2, usage: { total: 4 } })
      store.heartbeat("proc_7", 1000)
      store.adopt("run_a", "proc_7")
      expect(store.orphans(500)).toEqual([])
      expect(store.orphans(1500)).toEqual(["run_a"])
    })

    test("keeps saved rules until they are deleted", () => {
      const store = make()
      const rule = {
        id: "rul_1",
        agentID: "a",
        tool: "write_file",
        pattern: "*",
        action: "allow" as const,
        createdAt: "2026-01-01T00:00:00.000Z",
      }
      expect(store.savedRules()).toEqual([])
      store.saveRule(rule)
      store.saveRule({ ...rule, id: "rul_2", agentID: null, pattern: "x.md" })
      expect(store.savedRules()).toEqual([rule, { ...rule, id: "rul_2", agentID: null, pattern: "x.md" }])
      expect(store.deleteRule("rul_1")).toBe(true)
      expect(store.deleteRule("rul_1")).toBe(false)
      expect(store.savedRules().map((saved) => saved.id)).toEqual(["rul_2"])
    })

    test("lists newest first and finds running runs whose owner's lease is stale or missing", () => {
      const store = make()
      const run = (id: string, owner: string) =>
        store.create({ id, task: id, agentID: "a", agent: "a", model: "m", owner })
      run("run_a", "proc_1")
      run("run_b", "proc_2")
      run("run_c", "proc_3")
      run("run_d", "proc_1")
      store.heartbeat("proc_1", 100)
      store.heartbeat("proc_2", 100)
      store.heartbeat("proc_2", 900)
      store.finish("run_d", {
        status: "completed",
        answer: "",
        steps: 1,
        toolCalls: 0,
        toolErrors: 0,
        usage: { input: 0, output: 0, total: 0 },
        messages: [],
      })
      expect(store.list().map((info) => info.id)).toEqual(["run_d", "run_c", "run_b", "run_a"])
      // proc_1 is stale, proc_2 renewed, proc_3 never took a lease; a finished run is never an orphan.
      expect(store.orphans(500)).toEqual(["run_a", "run_c"])
    })
  })
}
