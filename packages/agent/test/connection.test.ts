import { describe, expect, test } from "bun:test"
import { z } from "zod"

import type { Event } from "@xone/contracts/event"

import { Agent } from "../src/agent"
import { Connection } from "../src/connection"
import { Engine } from "../src/engine"
import { ScriptedModel } from "../src/model/scripted"
import { Store } from "../src/store"
import { Tool } from "../src/tool"

const toolboxID = "tbx_00000000-0000-7000-8000-000000000001"
const connectionID = "con_00000000-0000-7000-8000-000000000001"
const need = { toolboxID, toolbox: "Orders", authSchemeID: "orders_auth" }
const input = {
  runID: "run_1",
  callID: "c1",
  tool: "orders_get_order",
  arguments: "{}",
  ...need,
}

function setupGate(timeoutMs = 60_000) {
  const published: Event.Input[] = []
  const gate = Connection.create({ timeoutMs, publish: (_, event) => published.push(event) })
  return { gate, published }
}

describe("Connection gate", () => {
  test("publishes connection.required, waits, and resolves connected with its connection", async () => {
    const { gate, published } = setupGate()
    const decision = gate.ask(input)
    await Bun.sleep(0)
    expect(published.map((event) => event.type)).toEqual(["connection.required"])
    expect(gate.list()).toHaveLength(1)
    expect(gate.list("run_1")[0]).toMatchObject({ ...need, callID: "c1", tool: "orders_get_order" })

    expect(gate.reply(gate.list()[0]!.id, "connected", connectionID)).toBe(true)
    expect(await decision).toEqual({ connected: true, connectionID })
    expect(published.at(-1)).toMatchObject({
      type: "connection.resolved",
      callID: "c1",
      outcome: "connected",
      connectionID,
    })
    expect(gate.list()).toEqual([])
  })

  test("a synchronous reply inside publish is not lost", async () => {
    const published: Event.Input[] = []
    const gate: Connection.Gate = Connection.create({
      timeoutMs: 60_000,
      publish(_, event) {
        published.push(event)
        if (event.type === "connection.required") gate.reply(event.request.id, "connected", connectionID)
      },
    })
    expect(await gate.ask(input)).toEqual({ connected: true, connectionID })
    expect(published.map((event) => event.type)).toEqual(["connection.required", "connection.resolved"])
  })

  test("no connection in time counts as timed out, and says so", async () => {
    const { gate, published } = setupGate(10)
    expect(await gate.ask(input)).toEqual({ connected: false, outcome: "timed_out" })
    expect(published.at(-1)).toMatchObject({ type: "connection.resolved", outcome: "timed_out" })
    expect(gate.list()).toEqual([])
  })

  test("aborting the signal or releasing a run cancels the wait", async () => {
    const { gate, published } = setupGate()
    const controller = new AbortController()
    const aborted = gate.ask(input, controller.signal)
    await Bun.sleep(0)
    controller.abort()
    expect(await aborted).toEqual({ connected: false, outcome: "cancelled" })
    expect(published.at(-1)).toMatchObject({ type: "connection.resolved", outcome: "cancelled" })

    const released = gate.ask({ ...input, runID: "run_2", callID: "c2" })
    await Bun.sleep(0)
    expect(gate.list("run_2")).toHaveLength(1)
    gate.release("run_2")
    expect(await released).toEqual({ connected: false, outcome: "cancelled" })
    expect(gate.list()).toEqual([])
  })

  test("one pending ask covers concurrent calls for the same run and scheme", async () => {
    const { gate, published } = setupGate()
    const first = gate.ask(input)
    const second = gate.ask({ ...input, callID: "c2", tool: "orders_update_order" })
    await Bun.sleep(0)
    expect(published.filter((event) => event.type === "connection.required")).toHaveLength(1)
    expect(gate.list()).toHaveLength(1)
    gate.reply(gate.list()[0]!.id, "rejected")
    expect(await first).toEqual({ connected: false, outcome: "rejected" })
    expect(await second).toEqual({ connected: false, outcome: "rejected" })
    expect(published.filter((event) => event.type === "connection.resolved")).toHaveLength(1)
  })

  test("a connected event only answers asks of its own user", async () => {
    const { gate } = setupGate()
    const alice = gate.scoped(60_000, "usr_alice").ask({ ...input, runID: "run_alice" })
    const bob = gate.scoped(60_000, "usr_bob").ask({ ...input, runID: "run_bob" })
    await Bun.sleep(0)
    expect(gate.connected({ ...need, userID: "usr_carol" }, connectionID)).toBe(0)
    expect(gate.list()).toHaveLength(2)
    expect(gate.connected({ ...need, userID: "usr_alice" }, connectionID)).toBe(1)
    expect(await alice).toEqual({ connected: true, connectionID })
    expect(gate.list().map((request) => request.runID)).toEqual(["run_bob"])
    gate.release("run_bob")
    expect(await bob).toEqual({ connected: false, outcome: "cancelled" })
  })

  test("a connection saved just before the ask is pending answers it", async () => {
    const { gate, published } = setupGate()
    expect(await gate.ask(input, undefined, async () => connectionID)).toEqual({ connected: true, connectionID })
    expect(published.map((event) => event.type)).toEqual(["connection.required", "connection.resolved"])
  })
})

function engineSetup(script: ScriptedModel.Reply[], tools: Tool.Info[], options: Partial<Engine.Options> = {}) {
  const scripted = ScriptedModel.create(script)
  const engine = Engine.create({
    model: scripted.model,
    agents: Agent.registry([
      Agent.define({
        name: "assistant",
        description: "Does tasks.",
        prompt: "You help.",
        tools,
        maxSteps: 5,
      }),
    ]),
    store: Store.memory(),
    ruleset: { "*": "allow" },
    permissionTimeoutMs: 60_000,
    ...options,
  })
  const events: Event.Info[] = []
  engine.subscribeAll((event) => {
    if ("seq" in event) events.push(event)
  })
  return { engine, scripted, events }
}

const call = { calls: [{ name: "orders_get_order", arguments: { id: "1" } }] }

function ordersTool() {
  return Tool.define({
    name: "orders_get_order",
    description: "Look up one order.",
    input: z.object({ id: z.string() }),
    async execute(_input, context) {
      if (!context.connection) throw new Tool.Error("No connection gate is available.")
      const decision = await context.connection(need)
      if (!decision.connected) throw new Tool.Error(`Connection for ${need.toolbox} was ${decision.outcome}.`)
      return `Order 1 via ${decision.connectionID ?? "connection"}`
    },
  })
}

function waitFor(engine: Engine.Engine, matches: (event: Event.Info) => boolean) {
  return new Promise<Event.Info>((resolve) =>
    engine.subscribeAll((event) => {
      if ("seq" in event && matches(event)) resolve(event)
    }),
  )
}

describe("Engine connection pause", () => {
  test("waits on connection.required and resumes the call after it is connected", async () => {
    const ctx = engineSetup([call, { text: "Done." }], [ordersTool()])
    const info = await ctx.engine.start({ task: "look up order", userID: "usr_alice" })
    const asked = await waitFor(ctx.engine, (event) => event.type === "connection.required")
    if (asked.type !== "connection.required") throw new Error("Expected a connection request")
    expect(asked.request).toMatchObject({
      ...need,
      runID: info.id,
      tool: "orders_get_order",
      arguments: '{"id":"1"}',
    })
    const callID = ctx.events.find((event) => event.type === "tool.called")!.callID
    expect(asked.request.callID).toBe(callID)
    expect(ctx.engine.isActive(info.id)).toBe(true)
    expect(ctx.engine.connection.list(info.id)).toHaveLength(1)

    expect(ctx.engine.connection.reply(asked.request.id, "connected", connectionID)).toBe(true)
    await waitFor(ctx.engine, (event) => event.type === "run.finished" && event.runID === info.id)

    expect((await ctx.engine.store.get(info.id))?.status).toBe("completed")
    expect(ctx.events.map((event) => event.type)).toEqual([
      "run.started",
      "step.finished",
      "tool.called",
      "connection.required",
      "connection.resolved",
      "tool.finished",
      "step.finished",
      "run.finished",
    ])
    expect(ctx.events.find((event) => event.type === "connection.resolved")).toMatchObject({
      callID,
      outcome: "connected",
      connectionID,
    })
    expect(ctx.events.find((event) => event.type === "tool.finished")).toMatchObject({
      output: `Order 1 via ${connectionID}`,
      isError: false,
    })
  })

  test("an unattended run rejects a connection ask immediately", async () => {
    const ctx = engineSetup([call, { text: "Handled." }], [ordersTool()], { permissionTimeoutMs: 50 })
    const result = await ctx.engine.run({
      task: "look up order",
      userID: "usr_alice",
      origin: { kind: "webhook", triggerID: "trg_1" },
    })

    expect(result).toMatchObject({ status: "completed", toolErrors: 1 })
    expect(ctx.events.find((event) => event.type === "connection.resolved")).toMatchObject({ outcome: "rejected" })
    expect(ctx.events.find((event) => event.type === "tool.finished")).toMatchObject({
      isError: true,
      output: expect.stringContaining("was rejected"),
    })
  })

  test("a rejected connection turns the call into an error the model reads", async () => {
    const ctx = engineSetup([call, { text: "Handled." }], [ordersTool()])
    ctx.engine.subscribeAll((event) => {
      if (event.type === "connection.required") ctx.engine.connection.reply(event.request.id, "rejected")
    })
    const result = await ctx.engine.run({ task: "look up order", userID: "usr_alice" })

    expect(result).toMatchObject({ status: "completed", toolErrors: 1 })
    expect(ctx.events.find((event) => event.type === "connection.resolved")).toMatchObject({ outcome: "rejected" })
    expect(ctx.events.find((event) => event.type === "tool.finished")).toMatchObject({
      isError: true,
      output: expect.stringContaining("was rejected"),
    })
  })

  test("cancelling the run cancels the pending connection ask and frees the gate", async () => {
    const ctx = engineSetup([call], [ordersTool()])
    const info = await ctx.engine.start({ task: "look up order", userID: "usr_alice" })
    await waitFor(ctx.engine, (event) => event.type === "connection.required" && event.runID === info.id)
    expect(ctx.engine.connection.list(info.id)).toHaveLength(1)
    expect(ctx.engine.cancel(info.id)).toBe(true)
    await waitFor(ctx.engine, (event) => event.type === "run.finished" && event.runID === info.id)

    expect((await ctx.engine.store.get(info.id))?.status).toBe("aborted")
    expect(ctx.engine.connection.list()).toEqual([])
    expect(ctx.events.find((event) => event.type === "connection.resolved")).toMatchObject({ outcome: "cancelled" })
  })
})
