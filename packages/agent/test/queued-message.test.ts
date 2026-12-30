import { describe, expect, test } from "bun:test"
import { z } from "zod"

import { Agent } from "../src/agent"
import { Engine } from "../src/engine"
import { ScriptedModel } from "../src/model/scripted"
import { Store } from "../src/store"
import { Tool } from "../src/tool"

/** Every user message `late` in a request of the model. */
const seen = (scripted: ReturnType<typeof ScriptedModel.create>) =>
  scripted.requests.at(-1)!.messages.filter((message) => message.role === "user" && message.content === "late")

const settings = { ruleset: { "*": "allow" as const }, permissionTimeoutMs: 60_000 }

describe("a queued message is never lost", () => {
  test("accepted while the answer is being completed, the run answers it", async () => {
    const store = Store.memory()
    const scripted = ScriptedModel.create([{ text: "First." }, { text: "Second." }, { text: "Third." }])
    let runID = ""
    let sent: Promise<boolean> | undefined
    const agent = Agent.define({
      name: "a",
      description: "a",
      prompt: "p",
      tools: [],
      // Called after the run's last read of its queue.
      presentAnswer: () => {
        sent ??= store.sendMessage(runID, "late", 0)
        return undefined
      },
    })
    const engine = Engine.create({ ...settings, model: scripted.model, agents: Agent.registry([agent]), store })
    engine.subscribeAll((event) => {
      if (event.type === "run.started") runID = event.runID!
    })
    const result = await engine.run({ task: "go" })

    expect(await sent).toBe(true)
    expect(result).toMatchObject({ status: "completed", answer: "Second." })
    expect(seen(scripted)).toHaveLength(1)
  })

  test("accepted just before the run is recorded as ended, it is refused or answered", async () => {
    const store = Store.memory()
    const scripted = ScriptedModel.create([{ text: "First." }, { text: "Second." }])
    let sent: Promise<boolean> | undefined
    const engine = Engine.create({
      ...settings,
      model: scripted.model,
      agents: Agent.registry([Agent.define({ name: "a", description: "a", prompt: "p", tools: [] })]),
      store,
      flushEphemeral: (runID) => {
        sent ??= store.sendMessage(runID, "late", 0)
        return undefined
      },
    })
    const session = await engine.createSession()
    await engine.run({ task: "go", sessionID: session.id })
    const accepted = await sent!
    await engine.run({ task: "next", sessionID: session.id })

    expect(seen(scripted)).toHaveLength(accepted ? 1 : 0)
  })

  test("a run that ends without reading it passes it to the session's next run, once", async () => {
    const scripted = ScriptedModel.create([
      { calls: [{ name: "note", arguments: {} }] },
      { text: "Next." },
      { text: "Last." },
    ])
    let engine: Engine.Engine
    let sent = false
    const note = Tool.define({
      name: "note",
      description: "note",
      input: z.object({}),
      effect: "read",
      execute: async () => {
        sent = await engine.sendAnywhere(running, "late")
        return "ok"
      },
    })
    let running = ""
    engine = Engine.create({
      ...settings,
      model: scripted.model,
      agents: Agent.registry([Agent.define({ name: "a", description: "a", prompt: "p", tools: [note], maxSteps: 1 })]),
      store: Store.memory(),
    })
    engine.subscribeAll((event) => {
      if (event.type === "run.started") running = event.runID!
    })
    const session = await engine.createSession()
    expect(await engine.run({ task: "go", sessionID: session.id })).toMatchObject({ status: "max_steps" })
    expect(sent).toBe(true)

    await engine.run({ task: "next", sessionID: session.id })
    expect(seen(scripted)).toHaveLength(1)
    await engine.run({ task: "last", sessionID: session.id })
    expect(seen(scripted)).toHaveLength(1)
  })

  test("taken but not checkpointed, it is passed on; checkpointed, it is not repeated", async () => {
    const store = Store.memory()
    const scripted = ScriptedModel.create([{ text: "Next." }, { text: "Last." }])
    let failing = true
    let accepted = false
    let engine: Engine.Engine
    const crashing: Store.Store = {
      ...store,
      // The process stops between taking the message and storing that it was taken.
      checkpoint: async (runID, snapshot, owner) => {
        if (failing && snapshot.messages.some((message) => message.content === "late")) {
          failing = false
          throw new Error("gone")
        }
        return store.checkpoint(runID, snapshot, owner)
      },
    }
    engine = Engine.create({
      ...settings,
      model: scripted.model,
      agents: Agent.registry([Agent.define({ name: "a", description: "a", prompt: "p", tools: [] })]),
      store: crashing,
    })
    engine.subscribeAll((event) => {
      if (event.type === "run.started" && failing && !accepted)
        void engine.send(event.runID!, "late").then((sent) => (accepted = sent))
    })
    const session = await engine.createSession()
    expect(await engine.run({ task: "go", sessionID: session.id })).toMatchObject({ status: "failed" })

    await engine.run({ task: "next", sessionID: session.id })
    expect(seen(scripted)).toHaveLength(1)
    await engine.run({ task: "last", sessionID: session.id })
    expect(seen(scripted)).toHaveLength(1)
  })
})
