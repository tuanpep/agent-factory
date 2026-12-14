import { expect, test } from "bun:test"

import type { Event } from "@xone/contracts/event"

import { Printer } from "../src/printer"

const base = { runID: "run_1", seq: 1, time: "2026-12-14T00:00:00Z" }
const usage = { input: 10, output: 5, total: 15 }
const plain = () => Printer.create({ color: false })

test("run.started names the run, agent and model", () => {
  const event = { ...base, type: "run.started", task: "t", agent: "expense", model: "gpt" } satisfies Event.Info
  expect(plain().render(event)).toBe("run run_1 · agent expense · model gpt\n")
})

test("step text is printed, empty text is not", () => {
  const printer = plain()
  const step = { ...base, type: "step.finished", step: 1, finishReason: "stop", usage } as const
  expect(printer.render({ ...step, text: "  Plan.  " })).toBe("Plan.\n")
  expect(printer.render({ ...step, text: null })).toBe("")
})

test("tool calls show short arguments", () => {
  const event = {
    ...base,
    type: "tool.called",
    step: 1,
    callID: "c1",
    tool: "read_file",
    arguments: JSON.stringify({ filename: "expenses.csv", note: "x".repeat(100) }),
  } satisfies Event.Info
  const line = plain().render(event)
  expect(line.startsWith("→ read_file(filename=expenses.csv, note=")).toBe(true)
  expect(line).toContain("…")
  expect(line.length).toBeLessThan(140)
})

test("tool results show the first lines and mark errors", () => {
  const finished = { ...base, type: "tool.finished", step: 1, callID: "c1", tool: "read_file", durationMs: 7 } as const
  const output = ["a", "b", "c", "d", "e"].join("\n")
  expect(plain().render({ ...finished, output, isError: false })).toBe(
    "← read_file 7ms\n  a\n  b\n  c\n  ... 2 more lines\n",
  )
  expect(plain().render({ ...finished, output: "not found", isError: true })).toBe(
    "← read_file error 7ms\n  not found\n",
  )
})

test("permission replies, retries, hooks, subagents, budget, loops and compaction each have a line", () => {
  const printer = plain()
  const events: Event.Info[] = [
    { ...base, type: "permission.replied", requestID: "p", callID: "c", reply: "reject", timedOut: true },
    {
      ...base,
      type: "permission.replied",
      requestID: "p",
      callID: "c",
      reply: "reject",
      timedOut: false,
      message: "no",
    },
    { ...base, type: "model.retried", step: 1, attempt: 2, delayMs: 500, reason: "rate_limit", message: "slow down" },
    { ...base, type: "hook.applied", step: 1, hook: "guard", action: "denied", message: "blocked" },
    { ...base, type: "subagent.started", step: 1, callID: "c", childRunID: "run_2", agent: "helper" },
    { ...base, type: "subagent.finished", step: 1, callID: "c", childRunID: "run_2", status: "completed", usage },
    { ...base, type: "budget.exceeded", step: 1, limit: "tokens", used: 120, max: 100 },
    { ...base, type: "loop.detected", step: 3, repeats: 3, action: "nudged" },
    { ...base, type: "context.compacted", removedMessages: 8 },
    { ...base, type: "run.failed", message: "boom" },
  ]
  expect(events.map((event) => printer.render(event))).toEqual([
    "permission reject (timed out)\n",
    "permission reject: no\n",
    "retry 2 in 500ms: rate_limit: slow down\n",
    "hook guard denied: blocked\n",
    "subagent helper started (run_2)\n",
    "subagent run_2 completed · 15 tokens (10 in, 5 out)\n",
    "budget exceeded: tokens 120 of 100\n",
    "loop detected: 3 identical steps, nudged\n",
    "context compacted: 8 messages summarized\n",
    "run failed: boom\n",
  ])
})

test("permission.asked prints nothing: the prompt asks", () => {
  const request = { id: "p", runID: "run_1", callID: "c", tool: "write_file", resources: ["a.md"], arguments: "{}" }
  expect(plain().render({ ...base, type: "permission.asked", request })).toBe("")
})

test("run.finished prints the answer and totals", () => {
  const event = {
    ...base,
    type: "run.finished",
    status: "completed",
    answer: "Done.",
    steps: 2,
    toolCalls: 1,
    toolErrors: 0,
    usage,
  } satisfies Event.Info
  expect(plain().render(event)).toBe(
    "\nAnswer\nDone.\n\ncompleted · 2 steps · 1 tool calls (0 errors) · 15 tokens (10 in, 5 out)\n",
  )
})

test("text deltas stream inline, end the line before the next event, and the step text is not repeated", () => {
  const printer = plain()
  const out = [
    printer.render({ runID: "run_1", type: "text.delta", step: 1, delta: "Hel" }),
    printer.render({ runID: "run_1", type: "text.delta", step: 1, delta: "lo" }),
    printer.render({ ...base, type: "step.finished", step: 1, text: "Hello", finishReason: "stop", usage }),
    printer.render({ ...base, type: "tool.called", step: 2, callID: "c", tool: "t", arguments: "{}" }),
  ]
  expect(out.join("")).toBe("Hello\n→ t()\n")
})

test("tool.progress is dim text", () => {
  const event = { runID: "run_1", type: "tool.progress", step: 1, callID: "c", message: "50%" } as const
  expect(plain().render(event)).toBe("  ... 50%\n")
})

test("color is on only for a TTY without NO_COLOR", () => {
  expect(Printer.useColor(true, {})).toBe(true)
  expect(Printer.useColor(false, {})).toBe(false)
  expect(Printer.useColor(true, { NO_COLOR: "1" })).toBe(false)
  expect(Printer.create({ color: true }).paint("red", "x")).toBe("\x1b[31mx\x1b[0m")
})

test("table pads columns to the widest cell", () => {
  expect(Printer.table(["A", "BB"], [["xxx", "y"]])).toBe("A    BB\nxxx  y\n")
})
