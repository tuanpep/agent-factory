import { describe, expect, test } from "bun:test"

import { Event } from "../src/event"
import { Run } from "../src/run"

describe("guardrail events and run status", () => {
  const base = { runID: "run_1", seq: 1, time: "2026-12-20T00:00:00.000Z" }
  const event = {
    ...base,
    type: "guardrail.tripped",
    stage: "tool.output",
    guardrailID: "dlp",
    version: 2,
    action: "redact",
    reason: "masked a secret",
    callID: "call_1",
  }

  test("parses a guardrail.tripped event with and without callID", () => {
    expect(Event.Info.parse(event)).toMatchObject(event)
    const { callID: _callID, ...withoutCall } = event
    expect(Event.Info.safeParse(withoutCall).success).toBe(true)
    expect(Event.Info.safeParse({ ...event, stage: "memory.read" }).success).toBe(false)
    expect(Event.Info.safeParse({ ...event, action: "allow" }).success).toBe(false)
    expect(Event.Info.safeParse({ ...event, version: 0 }).success).toBe(false)
  })

  test("Run.Status includes blocked", () => {
    expect(Run.Status.parse("blocked")).toBe("blocked")
  })
})
