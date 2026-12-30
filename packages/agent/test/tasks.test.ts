/** AGE-80: a session's task list, kept by `update_tasks` and shown to the model as a late notice. */
import { describe, expect, test } from "bun:test"
import { z } from "zod"

import type { Event } from "@xone/contracts/event"
import { RunTimeline } from "@xone/contracts/run-timeline"
import type { TaskList } from "@xone/contracts/task-list"

import { Agent } from "../src/agent"
import { Engine } from "../src/engine"
import type { Guard } from "../src/guard"
import { Model } from "../src/model"
import { ScriptedModel } from "../src/model/scripted"
import { Prompts } from "../src/prompts"
import { Store } from "../src/store"
import { PostgresStore } from "../src/store/postgres"
import { Tool } from "../src/tool"
import { tmpDatabase, url } from "./lib/postgres"

if (!url) console.log("Skipping the PostgreSQL task list tests: XONE_TEST_DATABASE_URL is not set")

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

const items: TaskList.Item[] = [
  { text: "Draft the plan", status: "doing" },
  { text: "Send it", status: "open" },
]
const value = { objective: "Ship the report", items }
const update = (input: object = value) => ({ calls: [{ name: "update_tasks", arguments: input }] })

const publish = Tool.define({
  name: "publish",
  description: "Publish.",
  input: z.object({}),
  execute: async () => "published",
})

const agent = (options: Partial<Agent.Input> = {}) =>
  Agent.define({ name: "worker", description: "Works.", prompt: "Work.", tools: [], taskList: true, ...options })

const base = { ruleset: {}, permissionTimeoutMs: 60_000 }

function setup(script: ScriptedModel.Reply[], options: Partial<Engine.Options> = {}, info = agent()) {
  const scripted = ScriptedModel.create(script)
  const store = options.store ?? Store.memory()
  const engine = Engine.create({ ...base, model: scripted.model, agents: Agent.registry([info]), ...options, store })
  return { engine, scripted, store }
}

const notices = (request: Model.Request) => request.messages.filter(Model.isTaskList).map((message) => message.taskList)
const toolResults = (events: Event.Info[]) =>
  events.flatMap((event) => (event.type === "tool.finished" ? [[event.tool, event.isError, event.output]] : []))

describe("task list", () => {
  test("saves the list, shows it late, reports it and continues from it in a follow-up", async () => {
    const ctx = setup([update(), { text: "Noted." }, { text: "Still there." }])
    const session = await ctx.engine.createSession()
    const first = await ctx.engine.run({ task: "plan", sessionID: session.id })

    expect(first.status).toBe("completed")
    expect(await ctx.store.getTaskList(session.id)).toEqual({ ...value, revision: 1, by: "agent", tainted: false })
    const [before, after] = ctx.scripted.requests
    expect(before!.tools!.map((tool) => tool.name)).toContain("update_tasks")
    expect(notices(before!)).toEqual([])
    // Appended at the end: what was sent before is an unchanged prefix, and the system prompt does not hold the list.
    expect(after!.messages.slice(0, before!.messages.length)).toEqual(before!.messages)
    expect(after!.messages.at(-1)).toEqual({ role: "system", content: "", taskList: { ...value, revision: 1 } })
    expect(String(after!.messages[0]!.content)).not.toContain("Ship the report")

    const events = await ctx.store.events(first.runID)
    expect(events.find((event) => event.type === "tasks.updated")).toMatchObject({
      ...value,
      revision: 1,
      by: "agent",
      tainted: false,
    })
    expect(toolResults(events)).toEqual([["update_tasks", false, "Saved as revision 1."]])
    expect(events.some((event) => event.type === "permission.asked")).toBe(false)
    const view = RunTimeline.fold((await ctx.store.get(first.runID))!, events)
    expect(view.tasks).toEqual({ ...value, revision: 1, by: "agent", tainted: false })

    await ctx.engine.run({ task: "go on", sessionID: session.id })
    expect(notices(ctx.scripted.requests[2]!)).toEqual([{ ...value, revision: 1 }])
    expect(ctx.scripted.requests[2]!.messages.at(-1)).toMatchObject({ taskList: { revision: 1 } })
  })

  test("leaves an agent that did not opt in with the requests it always sent", async () => {
    const ask = async (saved: boolean) => {
      const ctx = setup([{ text: "Hello." }], {}, agent({ taskList: undefined }))
      const session = await ctx.engine.createSession()
      if (saved) await ctx.store.saveTaskList(session.id, 0, { ...value, by: "person", tainted: true })
      await ctx.engine.run({ task: "hi", sessionID: session.id })
      return ctx.scripted.requests[0]!
    }
    const [plain, saved] = [await ask(false), await ask(true)]

    expect(saved.messages).toEqual(plain.messages)
    expect(saved.tools).toEqual(plain.tools)
    expect(plain.tools!.map((tool) => tool.name)).not.toContain("update_tasks")
  })

  test("offers no list to a run without a session", async () => {
    const ctx = setup([{ text: "Hello." }])
    await ctx.engine.run({ task: "hi" })
    expect(ctx.scripted.requests[0]!.tools!.map((tool) => tool.name)).not.toContain("update_tasks")
  })

  test("refuses a save against a list a person has changed since, and shows theirs", async () => {
    const person = { objective: "Only send it", items: [], by: "person" as const, tainted: false }
    const scripted = ScriptedModel.create([update(), update({ objective: "Mine", items }), { text: "Fine." }])
    const store = Store.memory()
    let calls = 0
    let sessionID = ""
    const model: Model.Info = {
      id: "scripted",
      async generate(request) {
        // The person edits while the model writes its second save, after it saw revision 1.
        if (++calls === 2) await store.saveTaskList(sessionID, 1, person)
        return scripted.model.generate(request)
      },
    }
    const engine = Engine.create({ ...base, model, agents: Agent.registry([agent()]), store })
    sessionID = (await engine.createSession()).id
    const result = await engine.run({ task: "plan", sessionID })

    expect(await store.getTaskList(sessionID)).toEqual({ ...person, revision: 2 })
    expect(toolResults(await store.events(result.runID)).at(-1)).toEqual([
      "update_tasks",
      true,
      expect.stringContaining("changed since you last saw it"),
    ])
    expect(notices(scripted.requests[2]!).at(-1)).toEqual({ objective: "Only send it", items: [], revision: 2 })
  })

  test("shows a cleared list, so the next save builds on the clear", async () => {
    const ctx = setup([update({ objective: "Again", items: [] }), { text: "Done." }])
    const session = await ctx.engine.createSession()
    await ctx.store.saveTaskList(session.id, 0, { ...value, by: "agent", tainted: false })
    await ctx.store.saveTaskList(session.id, 1, { objective: "", items: [], by: "person", tainted: false })
    await ctx.engine.run({ task: "again", sessionID: session.id })

    expect(notices(ctx.scripted.requests[0]!)).toEqual([{ objective: "", items: [], revision: 2 }])
    expect(await ctx.store.getTaskList(session.id)).toMatchObject({ objective: "Again", revision: 3 })
  })

  test("screens the list it saves and shows, and keeps its taint", async () => {
    const guard: Guard.Guard = {
      id: "watch",
      stages: ["output"],
      onError: "block",
      perValue: true,
      check: ({ content }) =>
        content.includes("PRIVATE")
          ? { action: "redact", content: content.replaceAll("PRIVATE", "***") }
          : { action: "allow" },
    }
    const ctx = setup([update({ objective: "Use hunter2-token and PRIVATE", items }), { text: "Done." }], {
      guards: [guard],
      knownSecrets: () => ["hunter2-token"],
    })
    const session = await ctx.engine.createSession()
    const result = await ctx.engine.run({ task: "plan", sessionID: session.id, tainted: true })

    expect(await ctx.store.getTaskList(session.id)).toMatchObject({ objective: "Use *** and ***", tainted: true })
    const events = JSON.stringify(await ctx.store.events(result.runID))
    expect(events).not.toContain("hunter2-token")
    expect(notices(ctx.scripted.requests[1]!)).toMatchObject([{ objective: "Use *** and ***" }])
  })

  test("a tainted list taints the run that reads it", async () => {
    const ctx = setup([update(), { text: "Done." }])
    const session = await ctx.engine.createSession()
    await ctx.store.saveTaskList(session.id, 0, { ...value, by: "agent", tainted: true })
    await ctx.engine.run({ task: "go", sessionID: session.id })

    expect(await ctx.store.getTaskList(session.id)).toMatchObject({ revision: 2, tainted: true })
  })

  test("a guardrail that blocks the text stores nothing, and one that trips ends the run", async () => {
    for (const action of ["block", "trip"] as const) {
      const guard: Guard.Guard = {
        id: "stop",
        stages: ["output"],
        onError: "block",
        check: ({ content }) => (content.includes("forbidden") ? { action } : { action: "allow" }),
      }
      const ctx = setup([update({ objective: "forbidden", items }), { text: "Done." }], { guards: [guard] })
      const session = await ctx.engine.createSession()
      const result = await ctx.engine.run({ task: "plan", sessionID: session.id })

      expect(result.status).toBe(action === "trip" ? "blocked" : "completed")
      expect(await ctx.store.getTaskList(session.id)).toBeUndefined()
    }
  })

  test("a rule that denies the tool still applies", async () => {
    const ctx = setup([update(), { text: "Done." }], {}, agent({ permission: { update_tasks: "deny" } }))
    const session = await ctx.engine.createSession()
    await ctx.engine.run({ task: "plan", sessionID: session.id })

    expect(await ctx.store.getTaskList(session.id)).toBeUndefined()
  })

  test("sends the same list after compaction summarized the earlier steps", async () => {
    const summary = Prompts.SUMMARY_SECTIONS.map((section) => `## ${section}\nnone`).join("\n")
    const big = "x".repeat(2000)
    const ctx = setup([{ text: big }, { text: big }, { text: summary }, { text: "Done." }], {
      compaction: { triggerTokens: 100, keepRecent: 1 },
    })
    const session = await ctx.engine.createSession()
    await ctx.store.saveTaskList(session.id, 0, { ...value, by: "person", tainted: false })
    // The earlier runs show the list; the last one summarizes what came before it.
    await ctx.engine.run({ task: "one", sessionID: session.id })
    await ctx.engine.run({ task: "two", sessionID: session.id })
    const third = await ctx.engine.run({ task: big, sessionID: session.id })

    expect((await ctx.store.events(third.runID)).some((event) => event.type === "context.compacted")).toBe(true)
    const sent = ctx.scripted.requests.at(-1)!
    expect(JSON.stringify(sent.messages)).toContain("[Summary of earlier steps]")
    expect(notices(sent)).toEqual([{ ...value, revision: 1 }])
  })
})

for (const [name, make] of Object.entries(adapters)) {
  describe.skipIf(name === "postgres" && !url)(`task list across a restart (${name})`, () => {
    /** An engine whose lease is already over when `dies`, so the next one takes its runs. */
    const boot = (store: Store.Store, scripted: ReturnType<typeof ScriptedModel.create>, dies: boolean) =>
      Engine.create({
        ...base,
        model: scripted.model,
        agents: Agent.registry([agent({ tools: [publish] })]),
        store: dies ? { ...store, heartbeat: (id: string) => store.heartbeat(id, 0) } : store,
        waitPollMs: 20,
      })
    const until = async (done: () => Promise<boolean>) => {
      for (let tries = 0; !(await done()); tries++) {
        if (tries > 1000) throw new Error("Timed out")
        await Bun.sleep(5)
      }
    }

    test("goes on with the same list while the run waits", async () => {
      await using made = await make()
      const store = made.store
      const scripted = ScriptedModel.create([update(), { calls: [{ name: "publish", arguments: {} }] }, { text: "Ok" }])
      const first = boot(store, scripted, true)
      const session = await first.createSession()
      const run = await first.start({ task: "plan", sessionID: session.id, userID: "usr_a" })
      const admin = { id: "usr_admin", admin: true }
      await until(async () => (await first.pendingWaits(admin)).length > 0)
      const [wait] = await first.pendingWaits(admin)
      first.close()
      const second = boot(store, scripted, false)
      await second.recover({ resume: true })
      await second.answer(wait!.id, { action: "once" }, { id: "usr_a", admin: false })
      await until(async () => (await store.get(run.id))!.status !== "running")

      expect((await store.get(run.id))!.status).toBe("completed")
      expect(await store.getTaskList(session.id)).toMatchObject({ ...value, revision: 1 })
      expect(notices(scripted.requests[2]!)).toEqual([{ ...value, revision: 1 }])
      expect(scripted.requests[2]!.messages.slice(0, scripted.requests[1]!.messages.length)).toEqual(
        scripted.requests[1]!.messages,
      )
    })

    test("saves once when the process dies between the save and the call's result", async () => {
      await using made = await make()
      const store = made.store
      const scripted = ScriptedModel.create([update(), { text: "Ok" }])
      const saved = Promise.withResolvers<void>()
      const stuck: Store.Store = {
        ...store,
        async saveTaskList(...args) {
          await store.saveTaskList(...args)
          saved.resolve()
          return new Promise(() => {})
        },
      }
      const first = boot(stuck, scripted, true)
      const session = await first.createSession()
      const run = await first.start({ task: "plan", sessionID: session.id })
      await saved.promise
      const second = boot(store, scripted, false)
      await second.recover({ resume: true })
      await until(async () => (await store.get(run.id))!.status !== "running")

      expect((await store.get(run.id))!.status).toBe("completed")
      expect(await store.getTaskList(session.id)).toMatchObject({ ...value, revision: 1 })
      expect(notices(scripted.requests[1]!)).toEqual([{ ...value, revision: 1 }])
    })
  })
}
