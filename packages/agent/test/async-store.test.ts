import { describe, expect, test } from "bun:test"

import type { Event } from "@xone/contracts/event"

import { Agent } from "../src/agent"
import { Engine } from "../src/engine"
import { ScriptedModel } from "../src/model/scripted"
import { Store } from "../src/store"
import { PostgresStore } from "../src/store/postgres"
import { tmpDatabase, url } from "./lib/postgres"
import { testTools } from "./lib/tools"

const usage = { input: 1, output: 1, total: 2 }
const list = { calls: [{ name: "list_files", arguments: {} }], usage }
const write = { calls: [{ name: "write_file", arguments: { filename: "r.md", content: "x" } }], usage }

function setup(script: ScriptedModel.Reply[], store: Store.Store, options: Partial<Engine.Options> = {}) {
  const tools = testTools()
  const engine = Engine.create({
    model: ScriptedModel.create(script).model,
    agents: Agent.registry([
      Agent.define({ name: "a", description: "d", prompt: "p", tools: tools.list, maxSteps: 20 }),
    ]),
    store,
    ruleset: { "*": "allow" },
    permissionTimeoutMs: 60_000,
    ...options,
  })
  return { engine, files: tools.files }
}

/** The memory store answering late, as a database does, so work that should wait for it can overtake it. */
function slow(store: Store.Store): Store.Store {
  return new Proxy(store, {
    get: (target, key) => {
      const method = Reflect.get(target, key) as (...args: unknown[]) => Promise<unknown>
      return async (...args: unknown[]) => {
        await Bun.sleep(Math.random() * 3)
        const result = await method(...args)
        await Bun.sleep(Math.random() * 3)
        return result
      }
    },
  })
}

function finished(engine: Engine.Engine, runID: string) {
  const done = Promise.withResolvers<Event.Info>()
  void engine.subscribe(runID, 0, (event) => event.type === "run.finished" && done.resolve(event))
  return done.promise
}

/** Joins a run at many moments; every reader must see every event once, in order. */
async function joinAtEveryMoment(store: Store.Store) {
  const { engine } = setup([...Array.from({ length: 8 }, () => list), { text: "Done.", usage }], store)
  const info = await engine.start({ task: "t" })
  const readers: number[][] = []
  while (engine.isActive(info.id)) {
    const seen: number[] = []
    readers.push(seen)
    await engine.subscribe(info.id, 0, (event) => "seq" in event && seen.push(event.seq))
  }
  await Bun.sleep(50)
  const all = (await store.events(info.id)).map((event) => event.seq)
  expect(all.length).toBeGreaterThan(20)
  expect(readers.length).toBeGreaterThan(5)
  readers.forEach((seen) => expect(seen).toEqual(all))
}

describe("an engine on a store that takes time", () => {
  test("a reader that joins at any moment misses and repeats nothing", () => joinAtEveryMoment(slow(Store.memory())))

  test.skipIf(!url)("the same on PostgreSQL", async () => {
    await using database = await tmpDatabase()
    const store = await PostgresStore.open(database.url)
    await joinAtEveryMoment(store)
    await store.close()
  })

  test("two requests continuing a session at once start one run", async () => {
    const memory = slow(Store.memory())
    // Neither write goes ahead until both requests have read the session. A request that reads late sees the other's
    // run, and may rightly join it instead of being refused.
    const both = Promise.withResolvers<void>()
    let writing = 0
    const store: Store.Store = {
      ...memory,
      continueSession: async (...args) => {
        if (++writing === 2) both.resolve()
        await both.promise
        return memory.continueSession(...args)
      },
    }
    const { engine } = setup([{ text: "one" }, { text: "two" }], store)
    const session = await engine.createSession()
    const results = await Promise.allSettled([
      engine.start({ task: "x", sessionID: session.id }),
      engine.start({ task: "y", sessionID: session.id }),
    ])
    const refused = results.filter((result) => result.status === "rejected")
    expect(refused).toHaveLength(1)
    expect(refused[0]!.reason).toBeInstanceOf(Engine.ConflictError)
    expect(await engine.sessionRuns(session.id)).toHaveLength(1)
  })

  test("cancelling while saved approvals are read ends the run instead of waiting for an answer", async () => {
    const memory = Store.memory()
    const reading = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const store = {
      ...memory,
      savedRules: async () => {
        reading.resolve()
        await release.promise
        return memory.savedRules()
      },
    }
    const { engine, files } = setup([write], store, { ruleset: { "*": "ask" } })
    const info = await engine.start({ task: "t" })
    const done = finished(engine, info.id)
    await reading.promise
    engine.cancel(info.id)
    release.resolve()
    expect(await done).toMatchObject({ status: "aborted" })
    expect(engine.permission.list()).toEqual([])
    expect(files.has("r.md")).toBe(false)
  })

  test("an outcome the store could not take is recorded by the next recover", async () => {
    const memory = Store.memory()
    const state = { down: true }
    const store: Store.Store = {
      ...memory,
      finish: (...args) => (state.down ? Promise.reject(new Error("connection lost")) : memory.finish(...args)),
    }
    const { engine } = setup([{ text: "Done.", usage }], store)
    const result = await engine.run({ task: "t" })
    expect(result.status).toBe("completed")
    expect((await memory.get(result.runID))?.status).toBe("running")
    const done = finished(engine, result.runID)
    state.down = false
    expect(await engine.recover()).toEqual({ resumed: [], interrupted: [] })
    expect(await done).toMatchObject({ status: "completed", answer: "Done." })
    expect(engine.isActive(result.runID)).toBe(false)
  })

  test("a store that fails from the first event fails the run and nothing else", async () => {
    const store: Store.Store = { ...Store.memory(), append: () => Promise.reject(new Error("connection lost")) }
    const { engine } = setup([{ text: "Done." }], store)
    const result = await engine.run({ task: "t" })
    expect(result).toMatchObject({ status: "failed", answer: expect.stringContaining("connection lost") })
    expect((await store.get(result.runID))?.status).toBe("failed")
  })

  test("cancelling a parent while its child is being stored stops the child", async () => {
    const memory = Store.memory()
    const storing = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const store: Store.Store = {
      ...memory,
      create: async (input) => {
        if (input.parentRunID) {
          storing.resolve()
          await release.promise
        }
        return memory.create(input)
      },
    }
    const tools = testTools()
    const { engine } = setup(
      [{ calls: [{ name: "task", arguments: { agent: "child", description: "w", prompt: "go" } }], usage }, write],
      store,
      {
        agents: Agent.registry([
          Agent.define({ name: "lead", description: "d", prompt: "p", tools: [], subagents: ["child"], maxSteps: 5 }),
          Agent.define({
            name: "child",
            description: "d",
            prompt: "c",
            tools: tools.list,
            mode: "subagent",
            maxSteps: 5,
          }),
        ]),
      },
    )
    const info = await engine.start({ task: "t" })
    const done = finished(engine, info.id)
    await storing.promise
    engine.cancel(info.id)
    release.resolve()
    expect(await done).toMatchObject({ status: "aborted" })
    const child = (await memory.list()).find((run) => run.parentRunID === info.id)
    expect(child?.status).toBe("aborted")
    expect(tools.files.has("r.md")).toBe(false)
  })
})
