import { describe, expect, test } from "bun:test"

import { Event } from "../src/event"
import { Run } from "../src/run"

// A client built before a reason was added meets it as a word it does not know, as `later_reason` is here.
describe("a stop reason added later", () => {
  const usage = { input: 0, output: 0, total: 0, cached: 0, cost: 0 }
  const run = {
    id: "run_1",
    task: "Review.",
    agentID: "agent_1",
    agent: "reviewer",
    model: "scripted",
    parentRunID: null,
    sessionID: null,
    status: "failed",
    createdAt: "2026-01-01T00:00:00.000Z",
    finishedAt: "2026-01-01T00:00:01.000Z",
    answer: "The model refused to answer.",
    steps: 1,
    toolCalls: 0,
    toolErrors: 0,
    usage,
  }
  const finished = {
    type: "run.finished",
    runID: "run_1",
    seq: 3,
    time: "2026-01-01T00:00:01.000Z",
    status: "failed",
    answer: "The model refused to answer.",
    steps: 1,
    toolCalls: 0,
    toolErrors: 0,
    usage,
  }

  test("reads as absent on the run and the event, which stay readable", () => {
    expect(Run.Info.parse({ ...run, stopReason: "later_reason" })).toMatchObject({ status: "failed" })
    expect(Run.Info.parse({ ...run, stopReason: "later_reason" }).stopReason).toBeUndefined()
    const event = Event.Info.parse({ ...finished, stopReason: "later_reason" })
    expect(event).toMatchObject({ type: "run.finished", status: "failed" })
    expect(event).toHaveProperty("stopReason", undefined)
  })

  test("reads as itself for a client that knows it", () => {
    expect(Run.Info.parse({ ...run, stopReason: "refusal" }).stopReason).toBe("refusal")
    expect(Event.Info.parse({ ...finished, stopReason: "refusal" })).toHaveProperty("stopReason", "refusal")
  })
})

// A step stored before provider finish reasons were normalized keeps reading as what the provider meant.
describe("a provider finish reason", () => {
  const usage = { input: 0, output: 0, total: 0, cached: 0, cost: 0 }
  const step = (finishReason: string | null) => ({
    type: "step.finished",
    runID: "run_1",
    seq: 1,
    time: "2026-01-01T00:00:00.000Z",
    step: 1,
    text: "Let me look.",
    finishReason,
    usage,
  })

  test("normalizes stored provider words and unknown ones", () => {
    expect(Event.Info.parse(step("end_turn"))).toHaveProperty("finishReason", "stop")
    expect(Event.Info.parse(step("tool_use"))).toHaveProperty("finishReason", "tool_calls")
    expect(Event.Info.parse(step("max_tokens"))).toHaveProperty("finishReason", "length")
    expect(Event.Info.parse(step("later_reason"))).toHaveProperty("finishReason", "other")
    expect(Event.Info.parse(step(null))).toHaveProperty("finishReason", null)
  })
})
