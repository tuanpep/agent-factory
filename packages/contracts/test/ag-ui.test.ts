import { expect, test } from "bun:test"

import { AgUi } from "../src/ag-ui"
import { Api } from "../src/api"
import { Client } from "../src/client"
import { Sse } from "../src/sse"

const run = {
  id: "run_1",
  task: "Write a note",
  agent: "assistant",
  model: "test",
  sessionID: "session_1",
  parentRunID: null,
}

const base = { runID: run.id, time: "2026-12-29T00:00:00.000Z" }

test("a wait expands to an interrupt and the reply continues the same run", () => {
  const frames = AgUi.expand(run, [
    { ...base, seq: 1, type: "run.started", task: run.task, agent: run.agent, model: run.model },
    {
      ...base,
      seq: 2,
      type: "permission.asked",
      request: {
        id: "per_1",
        runID: run.id,
        callID: "call_1",
        tool: "write_file",
        resources: ["note.txt"],
        arguments: "{}",
      },
    },
    {
      ...base,
      seq: 3,
      type: "permission.replied",
      requestID: "per_1",
      callID: "call_1",
      reply: "once",
      timedOut: false,
    },
    {
      ...base,
      seq: 4,
      type: "run.finished",
      status: "completed",
      answer: "Done",
      steps: 1,
      toolCalls: 1,
      toolErrors: 0,
      usage: { input: 1, output: 1, total: 2, cached: 0, cost: 0 },
      presentation: { format: "openui", library: "chat", version: 1, document: "Card" },
    },
  ])
  const types = frames.map((frame) => frame.event.type)
  expect(types[0]).toBe("RUN_STARTED")
  expect(frames.some((frame) => frame.event.type === "RUN_FINISHED" && frame.event.outcome?.type === "interrupt")).toBe(
    true,
  )
  expect(AgUi.facts(frames.map((frame) => frame.event)).map((event) => event.type)).toEqual([
    "run.started",
    "permission.asked",
    "permission.replied",
    "run.finished",
  ])
  const finished = AgUi.facts(frames.map((frame) => frame.event)).at(-1)
  expect(finished).toMatchObject({
    type: "run.finished",
    presentation: { format: "openui", library: "chat", version: 1, document: "Card" },
  })
  expect(frames.at(-1)?.event.type).toBe("RUN_FINISHED")
  expect(AgUi.terminal(frames.find((frame) => frame.event.type === "RUN_FINISHED")!.event)).toBe(false)
})

test("a recovery after an interrupt still carries the native fact", () => {
  const frames = AgUi.expand(run, [
    { ...base, seq: 1, type: "run.started", task: run.task, agent: run.agent, model: run.model },
    {
      ...base,
      seq: 2,
      type: "permission.asked",
      request: {
        id: "per_1",
        runID: run.id,
        callID: "call_1",
        tool: "write_file",
        resources: ["note.txt"],
        arguments: "{}",
      },
    },
    { ...base, seq: 3, type: "run.resumed", fromStep: 1, interruptedCalls: ["call_1"] },
    {
      ...base,
      seq: 4,
      type: "run.finished",
      status: "aborted",
      answer: "",
      steps: 1,
      toolCalls: 1,
      toolErrors: 0,
      usage: { input: 0, output: 0, total: 0, cached: 0, cost: 0 },
    },
  ])
  expect(AgUi.facts(frames.map((frame) => frame.event)).map((event) => event.type)).toEqual([
    "run.started",
    "permission.asked",
    "run.resumed",
    "run.finished",
  ])
  expect(frames.at(-1)?.event).toMatchObject({ type: "RUN_FINISHED", outcome: { type: "cancelled" } })
})

test("tool errors stay in TOOL_CALL_RESULT content and do not add an error field", () => {
  const frames = AgUi.expand(run, [
    {
      ...base,
      seq: 1,
      type: "tool.finished",
      step: 1,
      callID: "call_1",
      tool: "write_file",
      output: "denied",
      isError: true,
      durationMs: 1,
    },
  ])
  const result = frames.find((frame) => frame.event.type === "TOOL_CALL_RESULT")?.event
  expect(result).toMatchObject({ type: "TOOL_CALL_RESULT", content: "denied" })
  expect(result).not.toHaveProperty("error")
})

test("the AG-UI client resumes from the SSE id and refetches a gap", async () => {
  const asked: number[] = []
  const lists = [
    [
      { seq: 1, event: { type: "RUN_STARTED", threadId: run.id, runId: run.id } },
      { seq: 3, event: { type: "STEP_STARTED", stepName: "step-1" } },
    ],
    [
      {
        seq: 2,
        event: { type: "CUSTOM", name: AgUi.FACT, value: { ...base, seq: 1, type: "run.failed", message: "x" } },
      },
      { seq: 3, event: { type: "STEP_STARTED", stepName: "step-1" } },
    ],
  ]
  const client = Client.create({
    baseUrl: "http://localhost",
    fetch: Object.assign(
      async (input: string | URL | Request) => {
        asked.push(Number(new URL(String(input)).searchParams.get("after")))
        const frames = lists.shift() ?? []
        return new Response(frames.map((frame) => Sse.encode(Api.STREAM_EVENT, frame.event, frame.seq)).join(""))
      },
      { preconnect: fetch.preconnect },
    ),
  })
  const seen: number[] = []
  await client.run.agUi(run.id, { onEvent: (frame) => frame.seq !== undefined && seen.push(frame.seq) })
  expect(seen).toEqual([1, 2, 3])
  expect(asked).toEqual([0, 1])
})

test("parserFrames keeps the SSE id beside the data", () => {
  const push = Sse.parserFrames()
  expect(push(Sse.encode("event", { type: "RUN_ERROR", message: "no" }, 4))).toEqual([
    { data: JSON.stringify({ type: "RUN_ERROR", message: "no" }), id: "4" },
  ])
})
