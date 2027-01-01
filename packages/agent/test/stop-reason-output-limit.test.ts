import { describe, expect, test } from "bun:test"
import { z } from "zod"

import type { Event } from "@xone/contracts/event"
import { RunTimeline } from "@xone/contracts/run-timeline"

import { Agent } from "../src/agent"
import { Engine } from "../src/engine"
import { Loop } from "../src/loop"
import { ScriptedModel } from "../src/model/scripted"
import { Store } from "../src/store"
import { Tool } from "../src/tool"

async function run(script: ScriptedModel.Reply[], maxSteps = 10) {
  const executed: unknown[] = []
  const write = Tool.define({
    name: "write",
    description: "Write.",
    input: z.object({ content: z.string().nullish() }),
    execute: async (input) => {
      executed.push(input)
      return "ok"
    },
  })
  const scripted = ScriptedModel.create(script)
  const store = Store.memory()
  const engine = Engine.create({
    settings: () => ({ model: scripted.model, ruleset: { "*": "allow" }, permissionTimeoutMs: 1000 }),
    agents: Agent.registry([
      Agent.define({ id: "a", name: "a", description: "Answers.", prompt: "Answer.", tools: [write], maxSteps }),
    ]),
    store,
  })
  const started = await engine.run({ task: "Go.", agentID: "a" })
  const events = await store.events(started.runID)
  const info = (await store.get(started.runID))!
  return { info, events, executed, requests: scripted.requests }
}

const cut = (text: string): ScriptedModel.Reply => ({ text, finishReason: "length" })
const steps = (events: Event.Info[]) =>
  events.filter((event): event is Event.Of<"step.finished"> => event.type === "step.finished")

describe("a reply that reaches the output limit", () => {
  test("is continued, and the parts are recorded as one answer", async () => {
    const { info, events } = await run([cut("One, two, "), { text: "three." }])
    expect(info).toMatchObject({ status: "completed", stopReason: "completed", answer: "One, two, three." })
    expect(steps(events).map((step) => step.continues)).toEqual([true, undefined])
    const live = events.slice(0, -1).reduce(RunTimeline.apply, RunTimeline.fromInfo({ ...info, status: "running" }))
    expect(live.typing?.text).toBe("One, two, three.")
  })

  test("is recorded as incomplete once the attempts run out", async () => {
    const replies = Loop.MAX_CONTINUATIONS + 1
    const { info, requests } = await run([cut("a"), cut("b"), cut("c"), { text: "never asked" }])
    expect(requests).toHaveLength(replies)
    expect(info).toMatchObject({ status: "completed", stopReason: "output_limit", answer: "abc" })
    expect(info.warnings).toContain(Loop.CUT_OFF_WARNING)
  })

  test("is incomplete, not out of steps, when no step is left to continue it", async () => {
    const { info } = await run([cut("Half")], 1)
    expect(info).toMatchObject({ status: "completed", stopReason: "output_limit", answer: "Half" })
  })

  test("fails when nothing was written", async () => {
    const { info } = await run([cut(""), cut(""), cut("")])
    expect(info).toMatchObject({ status: "failed", stopReason: "output_limit" })
  })

  test("does not run its tool calls, even ones that parse", async () => {
    const call = { calls: [{ name: "write", arguments: {} }], finishReason: "length" as const }
    const { info, events, executed, requests } = await run([call, { text: "Done." }])
    expect(executed).toEqual([])
    expect(events.some((event) => event.type === "tool.called")).toBe(false)
    expect(JSON.stringify(requests[1]!.messages)).toContain("none of its tool calls ran")
    expect(info).toMatchObject({ status: "completed", stopReason: "completed", answer: "Done." })
  })

  test("fails when its tool call never fits", async () => {
    const call = { calls: [{ name: "write", arguments: {} }], finishReason: "length" as const }
    const { info, executed } = await run([call, call, call])
    expect(executed).toEqual([])
    expect(info).toMatchObject({ status: "failed", stopReason: "output_limit" })
  })
})
