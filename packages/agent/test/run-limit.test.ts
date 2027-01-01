import { describe, expect, test } from "bun:test"

import { Agent } from "../src/agent"
import { Engine } from "../src/engine"
import type { Model } from "../src/model"
import { ScriptedModel } from "../src/model/scripted"
import { Store } from "../src/store"
import { testTools } from "./lib/tools"

const helper = Agent.define({ name: "helper", description: "Helps.", prompt: "Help.", tools: [], mode: "subagent" })
const lead = Agent.define({
  name: "lead",
  description: "Delegates.",
  prompt: "Lead.",
  tools: testTools().list,
  subagents: ["helper"],
  maxSteps: 5,
})

function setup(
  limits: { perUser?: number; total?: number },
  script: ScriptedModel.Reply[] = Array.from({ length: 10 }, () => ({ text: "Done." })),
  store: Store.Store = Store.memory(),
) {
  const scripted = ScriptedModel.create(script)
  const held = Promise.withResolvers<void>()
  const model: Model.Info = {
    id: scripted.model.id,
    async generate(request) {
      await held.promise
      return scripted.model.generate(request)
    },
  }
  const engine = Engine.create({
    model,
    agents: Agent.registry([lead, helper]),
    store,
    ruleset: { "*": "allow" },
    permissionTimeoutMs: 60_000,
    runLimits: limits,
  })
  return { engine, scripted, release: held.resolve, store }
}

function finished(engine: Engine.Engine, runID: string) {
  return new Promise<void>((resolve) =>
    engine.subscribe(runID, 0, (event) => {
      if (event.type === "run.finished") resolve()
    }),
  )
}

describe("run limits", () => {
  test("refuses a user's run over their limit and nothing is stored, until one finishes", async () => {
    const ctx = setup({ perUser: 1 })
    const first = await ctx.engine.start({ task: "One", userID: "user_a" })
    await expect(ctx.engine.start({ task: "Two", userID: "user_a" })).rejects.toThrow(
      "You already have 1 run in progress",
    )
    const other = await ctx.engine.start({ task: "Theirs", userID: "user_b" })
    expect((await ctx.store.listPage({ userID: "user_a" })).items).toHaveLength(1)

    ctx.release()
    await Promise.all([finished(ctx.engine, first.id), finished(ctx.engine, other.id)])
    await ctx.engine.run({ task: "Three", userID: "user_a" })
  })

  test("the total limit holds across users, also for starts that race", async () => {
    const ctx = setup({ total: 2 })
    const results = await Promise.allSettled(
      ["a", "b", "c", "d"].map((userID) => ctx.engine.start({ task: "Go", userID })),
    )
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(2)
    expect(results.flatMap((result) => (result.status === "rejected" ? [result.reason] : []))).toEqual([
      expect.any(Engine.RunLimitError),
      expect.any(Engine.RunLimitError),
    ])
    ctx.release()
  })

  test("a delegated run works in its parent's place", async () => {
    const ctx = setup({ perUser: 1, total: 1 }, [
      { calls: [{ name: "task", arguments: { agent: "helper", description: "Help", prompt: "Help me" } }] },
      { text: "Helped." },
      { text: "All done." },
    ])
    ctx.release()
    const outcome = await ctx.engine.run({ task: "Go", agentID: lead.id, userID: "user_a" })
    expect(outcome.answer).toBe("All done.")
    expect(await ctx.store.children(outcome.runID)).toMatchObject([{ status: "completed" }])
  })

  test("a follow-up to a running session takes no place", async () => {
    const ctx = setup({ total: 1 })
    const session = await ctx.engine.createSession()
    const first = await ctx.engine.start({ task: "One", sessionID: session.id })
    expect((await ctx.engine.start({ task: "And", sessionID: session.id })).id).toBe(first.id)
    ctx.release()
  })

  test("a waiting run gives back its place so another run can start", async () => {
    const store = Store.memory()
    const scripted = ScriptedModel.create([
      { calls: [{ name: "write_file", arguments: { filename: "r.md", content: "hi" } }] },
      { text: "Done." },
      { text: "Other." },
    ])
    const engine = Engine.create({
      model: scripted.model,
      agents: Agent.registry([lead, helper]),
      store,
      ruleset: { "*": "allow", write_file: "ask" },
      permissionTimeoutMs: 60_000,
      runLimits: { total: 1 },
    })
    const waiting = await engine.start({ task: "Write", userID: "user_a" })
    let asked = ""
    for (let attempt = 0; attempt < 100 && !asked; attempt++) {
      asked = (await engine.pendingWaits({ id: "user_a", admin: false }))[0]?.id ?? ""
      if (!asked) await Bun.sleep(5)
    }
    expect(asked).not.toBe("")
    const other = await engine.start({ task: "Other", userID: "user_b" })
    expect(other.id).not.toBe(waiting.id)
    await engine.answer(asked, { action: "once" }, { id: "user_a", admin: false })
    await Promise.all([finished(engine, waiting.id), finished(engine, other.id)])
  })

  test("a resumed run is not refused when every place is taken, and takes one itself", async () => {
    const store = Store.memory()
    // A process that stops after its first step: the model never answers the second call.
    const first = ScriptedModel.create([{ calls: [{ name: "list_files", arguments: {} }] }])
    let calls = 0
    const dead = Engine.create({
      model: {
        id: first.model.id,
        generate: (request) => (calls++ === 0 ? first.model.generate(request) : new Promise<never>(() => {})),
      },
      agents: Agent.registry([lead, helper]),
      store,
      ruleset: { "*": "allow" },
      permissionTimeoutMs: 1000,
      runLimits: { total: 1 },
    })
    const orphan = await dead.start({ task: "Survive" })
    while (!(await store.lastCheckpoint(orphan.id))) await Bun.sleep(5)

    const held = Promise.withResolvers<void>()
    const script = ScriptedModel.create([{ text: "Back." }, { text: "Back." }])
    const survivor = Engine.create({
      model: {
        id: script.model.id,
        generate: (request) => held.promise.then(() => script.model.generate(request)),
      },
      agents: Agent.registry([lead, helper]),
      store,
      ruleset: {},
      permissionTimeoutMs: 1000,
      runLimits: { total: 1 },
      // Far enough ahead that the other process's lease has expired.
      now: () => Date.now() + 60_000,
    })
    const own = await survivor.start({ task: "Already here" })
    expect((await survivor.recover({ resume: true })).resumed).toEqual([orphan.id])
    held.resolve()
    await finished(survivor, own.id)
    await finished(survivor, orphan.id)
    expect((await store.get(orphan.id))?.status).toBe("completed")
  })
})
