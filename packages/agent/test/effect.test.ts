import { describe, expect, test } from "bun:test"
import { z } from "zod"

import type { Event } from "@xone/contracts/event"

import { Loop } from "../src/loop"
import { ScriptedModel } from "../src/model/scripted"
import { Permission } from "../src/permission"
import { Tool } from "../src/tool"

function askGate(onAsk: (gate: Permission.Gate, requestID: string) => void, published: Event.Input[] = []) {
  let gate: Permission.Gate
  gate = Permission.create({
    ruleset: { "*": "allow" },
    timeoutMs: 1000,
    publish: (_runID, event) => {
      published.push(event)
      if (event.type === "permission.asked") onAsk(gate, event.request.id)
    },
  })
  return { gate, published }
}

function allow() {
  return Permission.create({ ruleset: { "*": "allow" }, timeoutMs: 1000, publish: () => {} })
}

async function crashDuringUnsafe() {
  let runs = 0
  const charge = Tool.define({
    name: "charge",
    description: "Charge a card.",
    input: z.object({}),
    effect: "unsafe",
    async execute() {
      runs++
      return "charged"
    },
  })
  const tools = Tool.registry([charge])
  let durable: Loop.Checkpoint | undefined
  await Loop.execute({
    runID: "run_1",
    agent: "test",
    task: "charge",
    tools,
    permission: allow(),
    maxSteps: 3,
    model: ScriptedModel.create([{ calls: [{ name: "charge", arguments: {} }] }]).model,
    publish: () => {},
    checkpoint: async (snapshot) => {
      if (snapshot.started?.length) durable = structuredClone(snapshot)
      else if (snapshot.messages.some((message) => message.role === "tool"))
        throw new Error("crash before the result checkpoint")
    },
  })
  if (!durable) throw new Error("Expected a checkpoint with a started marker")
  return { runs: () => runs, durable, tools }
}

describe("Tool effects", () => {
  test("an empty ruleset defaults by tool effect: read allows, idempotent and unsafe ask", async () => {
    const make = (name: string, effect: Tool.Effect) =>
      Tool.define({
        name,
        description: name,
        input: z.object({}),
        effect,
        execute: async () => name,
      })
    const tools = Tool.registry([make("inspect", "read"), make("sync", "idempotent"), make("charge", "unsafe")])
    const asked: string[] = []
    let gate: Permission.Gate
    gate = Permission.create({
      ruleset: {},
      timeoutMs: 1000,
      publish: (_runID, event) => {
        if (event.type !== "permission.asked") return
        asked.push(event.request.tool)
        void gate.reply(event.request.id, "reject")
      },
    })
    const result = await Loop.execute({
      runID: "run_1",
      agent: "test",
      task: "run",
      tools,
      permission: gate,
      maxSteps: 2,
      model: ScriptedModel.create([
        {
          calls: [
            { name: "inspect", arguments: {} },
            { name: "sync", arguments: {} },
            { name: "charge", arguments: {} },
          ],
        },
        { text: "Done." },
      ]).model,
      publish: () => {},
    })
    expect(result.status).toBe("completed")
    expect(asked).toEqual(["sync", "charge"])
  })

  test("define exposes effect, defaults to unsafe and keeps readOnly derived", () => {
    const base = { name: "t", description: "t", input: z.object({}), execute: async () => "" }
    expect(Tool.define({ ...base, effect: "read" })).toMatchObject({ effect: "read", readOnly: true })
    expect(Tool.define({ ...base, effect: "idempotent" })).toMatchObject({
      effect: "idempotent",
      readOnly: false,
    })
    expect(Tool.define({ ...base, effect: "unsafe" })).toMatchObject({ effect: "unsafe", readOnly: false })
    expect(Tool.define({ ...base, readOnly: true })).toMatchObject({ effect: "read", readOnly: true })
    expect(Tool.define(base)).toMatchObject({ effect: "unsafe", readOnly: false })
  })

  test("the registry passes idempotencyKey = runID:callID in the tool context", async () => {
    let seen: string | undefined
    const tool = Tool.define({
      name: "lookup",
      description: "Look something up.",
      input: z.object({}),
      effect: "read",
      async execute(_input, context) {
        seen = context.idempotencyKey
        return "ok"
      },
    })
    const registry = Tool.registry([tool])
    const prepared = registry.prepare("lookup", "{}")
    if ("error" in prepared) throw new Error(prepared.error)
    await registry.execute(prepared, { runID: "run_1", callID: "call_2", step: 1 })
    expect(seen).toBe("run_1:call_2")
  })

  test("idempotent calls wait for each other instead of running in parallel", async () => {
    let running = 0
    let peak = 0
    const update = Tool.define({
      name: "update",
      description: "Update one record.",
      input: z.object({}),
      effect: "idempotent",
      async execute() {
        peak = Math.max(peak, ++running)
        await Bun.sleep(10)
        running--
        return "updated"
      },
    })
    const result = await Loop.execute({
      runID: "run_1",
      agent: "test",
      task: "update",
      tools: Tool.registry([update]),
      permission: allow(),
      maxSteps: 2,
      model: ScriptedModel.create([
        {
          calls: [
            { name: "update", arguments: {} },
            { name: "update", arguments: {} },
          ],
        },
        { text: "Done." },
      ]).model,
      publish: () => {},
    })
    expect(result.status).toBe("completed")
    expect(peak).toBe(1)
  })

  test("an unsafe call that started before a crash asks permission again, even when policy allows it", async () => {
    const first = await crashDuringUnsafe()
    const charge = Tool.define({
      name: "charge",
      description: "Charge a card.",
      input: z.object({}),
      effect: "unsafe",
      async execute() {
        return "charged"
      },
    })
    let resumedRuns = 0
    const tools = Tool.registry([
      {
        ...charge,
        execute: async (input, context) => {
          resumedRuns++
          return charge.execute(input, context)
        },
      },
    ])
    const events: Event.Input[] = []
    let asked = 0
    const { gate } = askGate((permission, requestID) => {
      asked++
      permission.reply(requestID, "once")
    }, events)
    const model = ScriptedModel.create([{ text: "Done." }])
    const result = await Loop.execute({
      runID: "run_1",
      agent: "test",
      task: "charge",
      tools,
      permission: gate,
      maxSteps: 3,
      model: model.model,
      resume: first.durable,
      publish: (event) => events.push(event),
    })
    expect(result.status).toBe("completed")
    expect(first.runs()).toBe(1)
    expect(resumedRuns).toBe(1)
    expect(asked).toBe(1)
    expect(events.find((event) => event.type === "permission.asked")).toMatchObject({
      type: "permission.asked",
      request: { runID: "run_1", callID: "call_1_0", tool: "charge" },
    })
    expect(events.some((event) => event.type === "tool.finished" && event.output === Loop.INTERRUPTED)).toBe(false)
    expect(model.requests[0]!.messages.at(-1)).toMatchObject({ role: "tool", content: "charged" })
  })

  test("an unsafe call denied by the current policy at resume stays denied and never asks", async () => {
    const first = await crashDuringUnsafe()
    const events: Event.Input[] = []
    let asked = 0
    const { gate } = askGate((permission, requestID) => {
      asked++
      permission.reply(requestID, "once")
    }, events)
    // The engine gives the loop a scoped gate carrying the run's governing ruleset; a tightened deny must survive.
    const governing = gate.scoped({ charge: "deny" }, "test-agent")
    let resumedRuns = 0
    const charge = Tool.define({
      name: "charge",
      description: "Charge a card.",
      input: z.object({}),
      effect: "unsafe",
      async execute() {
        resumedRuns++
        return "charged"
      },
    })
    const model = ScriptedModel.create([{ text: "Done." }])
    const result = await Loop.execute({
      runID: "run_1",
      agent: "test",
      task: "charge",
      tools: Tool.registry([charge]),
      permission: governing,
      maxSteps: 3,
      model: model.model,
      resume: first.durable,
      publish: (event) => events.push(event),
    })
    expect(result.status).toBe("completed")
    expect(first.runs()).toBe(1)
    expect(resumedRuns).toBe(0)
    expect(asked).toBe(0)
    expect(events.some((event) => event.type === "permission.asked")).toBe(false)
    expect(model.requests[0]!.messages.at(-1)).toMatchObject({
      role: "tool",
      content: "Error: The permission policy does not allow charge on this input.",
    })
  })

  test("a rejected unsafe retry does not run the tool again", async () => {
    const first = await crashDuringUnsafe()
    const events: Event.Input[] = []
    const { gate } = askGate((permission, requestID) => permission.reply(requestID, "reject"), events)
    const model = ScriptedModel.create([{ text: "Done." }])
    const result = await Loop.execute({
      runID: "run_1",
      agent: "test",
      task: "charge",
      tools: first.tools,
      permission: gate,
      maxSteps: 3,
      model: model.model,
      resume: first.durable,
      publish: (event) => events.push(event),
    })
    expect(result.status).toBe("completed")
    expect(first.runs()).toBe(1)
    expect(model.requests[0]!.messages.at(-1)).toMatchObject({ role: "tool", content: Loop.REJECTED })
  })
})
