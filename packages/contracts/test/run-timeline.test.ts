/**
 * The rules of `RunTimeline` that are about one call, on small hand-made calls. Whole runs from a real server are
 * checked in `apps/server/test/run-timeline.test.ts`.
 */
import { describe, expect, test } from "bun:test"

import { Event } from "../src/event"
import { Run } from "../src/run"
import { RunTimeline } from "../src/run-timeline"

const call = (patch: Partial<RunTimeline.Call> = {}): RunTimeline.Call => ({
  kind: "tool",
  step: 1,
  callID: "c",
  tool: "write_file",
  arguments: "{}",
  permission: null,
  ...patch,
})
const done = { output: "ok", isError: false }

describe("what a call did", () => {
  test.each([
    ["a result", done, false, null, "confirmed"],
    ["no result yet", {}, false, null, "proposed"],
    ["no result when the run ended", {}, true, "noResult", "unknown"],
    ["a failed read", { output: "Error: boom", isError: true, effect: "read" as const }, true, "readFailed", "none"],
    ["an error", { output: "Error: boom", isError: true }, true, "failed", "unknown"],
    ["a policy denial", { ...done, isError: true, approval: "denied" as const }, true, "blocked", "denied"],
    ["a rejection", { ...done, approval: "rejected" as const }, true, "declined", "denied"],
    ["a guardrail block before it ran", { ...done, notRun: "blocked" as const }, true, "blocked", "denied"],
    ["arguments that were refused", { ...done, isError: true, notRun: "invalid" as const }, true, "notRun", "notRun"],
    ["a cancel before it ran", { ...done, notRun: "cancelled" as const }, true, "notRun", "notRun"],
    [
      "a write the service refused",
      { output: "Error: 422", isError: true, write: { effectID: "eff_1", state: "failed" as const } },
      true,
      "readFailed",
      "none",
    ],
    [
      "a write without an answer",
      { output: "Error: timeout", isError: true, write: { effectID: "eff_1", state: "unknown" as const } },
      true,
      "failed",
      "unknown",
    ],
    [
      "a write held back by an earlier one",
      {
        ...done,
        isError: true,
        notRun: "unresolved" as const,
        write: { effectID: "eff_1", state: "unknown" as const },
      },
      true,
      "heldBack",
      "notRun",
    ],
    [
      "an older cancel, told only by its text",
      { ...done, output: "Cancelled: the run was cancelled before this call ran." },
      true,
      "notRun",
      "notRun",
    ],
  ])("%s", (_name, patch, ended, problem, effect) => {
    expect(RunTimeline.problem(call(patch), ended)).toBe(problem as RunTimeline.Problem | null)
    expect(RunTimeline.effect(call(patch), ended)).toBe(effect as RunTimeline.Effect)
  })

  test("after its process died, only a plain success settles it", () => {
    const lost = { uncertain: true as const }
    expect(RunTimeline.effect(call({ ...lost, ...done }), true)).toBe("confirmed")
    for (const patch of [
      {},
      { ...done, isError: true },
      { ...done, approval: "rejected" as const },
      { ...done, approval: "denied" as const },
      { ...done, notRun: "cancelled" as const },
    ])
      expect(RunTimeline.effect(call({ ...lost, ...patch }), true)).toBe("unknown")
  })
})

test("names only the run's own writes without an answer", () => {
  const base = Run.Info.parse({
    id: "run_1",
    task: "t",
    agentID: "a",
    agent: "a",
    model: "m",
    parentRunID: null,
    sessionID: null,
    status: "running",
    createdAt: "2026-12-23T00:00:00.000Z",
    finishedAt: null,
    answer: null,
    steps: 0,
    toolCalls: 0,
    toolErrors: 0,
    usage: { input: 0, output: 0, total: 0, cached: 0, cost: 0 },
  })
  const write = (effectID: string, state: "unknown" | "succeeded") => ({ write: { effectID, state } })
  const run = {
    ...RunTimeline.fromInfo(base),
    trace: [
      call(write("eff_1", "unknown")),
      call(write("eff_2", "succeeded")),
      call({ ...write("eff_1", "unknown"), notRun: "unresolved" }),
      call({ ...write("eff_3", "unknown") }),
    ],
  }
  expect(RunTimeline.unknownWrites(run)).toBe("eff_1,eff_3")
})

test("shows JSON answer text only when there is no validated result", () => {
  expect(RunTimeline.visibleAnswer('{"amount":1}', undefined)).toBe('{"amount":1}')
  expect(RunTimeline.visibleAnswer('```json\n{"amount":1}\n```', { amount: 2 })).toBeNull()
  expect(RunTimeline.visibleAnswer("Needs review.", { amount: 2 })).toBe("Needs review.")
})

test("a legacy provider tool_use step enters the trace as a plan, not the live answer", () => {
  const info = Run.Info.parse({
    id: "run_1",
    task: "t",
    agentID: "a",
    agent: "a",
    model: "m",
    parentRunID: null,
    sessionID: null,
    status: "running",
    createdAt: "2026-12-23T00:00:00.000Z",
    finishedAt: null,
    answer: null,
    steps: 0,
    toolCalls: 0,
    toolErrors: 0,
    usage: { input: 0, output: 0, total: 0, cached: 0, cost: 0 },
  })
  const step = Event.Info.parse({
    runID: "run_1",
    seq: 1,
    time: "2026-12-23T00:00:01.000Z",
    type: "step.finished",
    step: 1,
    text: "Let me look.",
    finishReason: "tool_use",
    usage: null,
  })
  const view = RunTimeline.apply(RunTimeline.fromInfo(info), step)
  expect(view.trace).toEqual([{ kind: "thought", step: 1, text: "Let me look.", usage: null }])
  expect(view.typing).toBeNull()
})

test("a snapshot of a running run adds nothing, and a finished one is taken once", () => {
  const running = Run.Info.parse({
    id: "run_1",
    task: "t",
    agentID: "a",
    agent: "a",
    model: "m",
    parentRunID: null,
    sessionID: null,
    status: "running",
    createdAt: "2026-12-23T00:00:00.000Z",
    finishedAt: null,
    answer: null,
    steps: 0,
    toolCalls: 0,
    toolErrors: 0,
    usage: { input: 0, output: 0, total: 0, cached: 0, cost: 0 },
  })
  const view = RunTimeline.fromInfo(running)
  expect(RunTimeline.update(view, running)).toBe(view)
  const ended = RunTimeline.update(view, { ...running, status: "completed", answer: "Done." })
  expect(RunTimeline.answerText(ended)).toBe("Done.")
  expect(RunTimeline.update(ended, { ...running, status: "failed", answer: "Other." })).toBe(ended)
})

test("child agents are running until each reports its end, and none once the run ends", () => {
  const view = RunTimeline.fromInfo(
    Run.Info.parse({
      id: "run_1",
      task: "t",
      agentID: "a",
      agent: "a",
      model: "m",
      parentRunID: null,
      sessionID: null,
      status: "running",
      createdAt: "2026-12-23T00:00:00.000Z",
      finishedAt: null,
      answer: null,
      steps: 0,
      toolCalls: 0,
      toolErrors: 0,
      usage: { input: 0, output: 0, total: 0, cached: 0, cost: 0 },
    }),
  )
  const base = { runID: "run_1", time: "2026-12-23T00:00:01.000Z", step: 1 }
  const event = (seq: number, patch: object) => Event.Info.parse({ ...base, seq, ...patch })
  const delegate = (seq: number, callID: string) => [
    event(seq, { type: "tool.called", callID, tool: "task", arguments: "{}" }),
    event(seq + 1, { type: "subagent.started", callID, childRunID: `run_${callID}`, agent: callID }),
  ]
  const agents = (run: RunTimeline.Info) => RunTimeline.runningChildren(run).map((item) => item.subagent.agent)

  const both = [...delegate(1, "reader"), ...delegate(3, "checker")].reduce(RunTimeline.apply, view)
  expect(agents(both)).toEqual(["reader", "checker"])
  const one = RunTimeline.apply(
    both,
    event(5, {
      type: "subagent.finished",
      callID: "reader",
      childRunID: "run_reader",
      status: "completed",
      usage: { input: 0, output: 0, total: 0, cached: 0, cost: 0 },
    }),
  )
  expect(agents(one)).toEqual(["checker"])
  // A call that has a result waits for no child, even when the child's end was never recorded.
  const answered = RunTimeline.apply(
    one,
    event(6, {
      type: "tool.finished",
      callID: "checker",
      tool: "task",
      output: "Error: interrupted",
      isError: true,
      durationMs: 0,
    }),
  )
  expect(agents(answered)).toEqual([])
  expect(agents({ ...both, status: "aborted" })).toEqual([])
})
