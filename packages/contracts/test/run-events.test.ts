import { expect, test } from "bun:test"

import { Api } from "../src/api"
import { Client } from "../src/client"
import { Event } from "../src/event"
import { Run } from "../src/run"
import { Sse } from "../src/sse"

const base = { runID: "run_1", time: "2026-12-14T00:00:00.000Z" }
const failed = (seq: number) => ({ ...base, seq, type: "run.failed", message: `${seq}` })

/** A client whose n-th event stream holds the n-th list, and the `after` of each stream it asked for. */
function streams(...lists: object[][]) {
  const asked: number[] = []
  const serve = async (input: string | URL | Request) => {
    asked.push(Number(new URL(String(input)).searchParams.get("after")))
    const events = lists.shift() ?? []
    return new Response(events.map((event) => Sse.encode(Api.STREAM_EVENT, event)).join(""))
  }
  const client = Client.create({
    baseUrl: "http://localhost",
    fetch: Object.assign(serve, { preconnect: fetch.preconnect }),
  })
  return { client, asked }
}

async function received(client: Client.Client, after?: number) {
  const events: Event.Streamed[] = []
  await client.run.events("run_1", { after, onEvent: (event) => events.push(event) })
  return events.map((event) => ("seq" in event ? event.seq : event.type))
}

test("a replay of 1, 2, 2, 4 fetches 3 and delivers each event once, in order", async () => {
  const ctx = streams([failed(1), failed(2), failed(2), failed(4)], [failed(3), failed(4)])
  expect(await received(ctx.client)).toEqual([1, 2, 3, 4])
  expect(ctx.asked).toEqual([0, 2])
})

test("live deltas pass through, and a resumed stream starts from the given seq", async () => {
  const delta = { runID: "run_1", type: "text.delta", step: 1, delta: "a" }
  const ctx = streams([failed(3), delta, failed(4)])
  expect(await received(ctx.client, 3)).toEqual(["text.delta", 4])
})

test("an event type newer than the client is skipped, not taken for a gap", async () => {
  const ctx = streams([failed(1), { ...base, seq: 2, type: "run.paused" }, failed(3)])
  expect(await received(ctx.client)).toEqual([1, 3])
  expect(ctx.asked).toEqual([0])
})

test("a gap the server cannot fill is an error, never a silent skip", async () => {
  const ctx = streams([failed(1), failed(3)], [failed(3)])
  await expect(received(ctx.client)).rejects.toThrow("event 2 is missing")
  expect(ctx.asked).toEqual([0, 1])
})

test("events and runs stored without the new fields read as stating nothing", () => {
  const finished = {
    ...base,
    seq: 1,
    type: "run.finished",
    status: "budget_exceeded",
    answer: "",
    steps: 1,
    toolCalls: 0,
    toolErrors: 0,
    usage: { input: 0, output: 0, total: 0, cached: 0, cost: 0 },
  }
  const call = { ...base, seq: 2, type: "tool.finished", step: 1, callID: "c", tool: "t", output: "o" }
  const done = { ...call, isError: false, durationMs: 0 }
  expect(Event.Info.parse(finished)).not.toHaveProperty("stopReason")
  expect(Event.Info.parse(done)).not.toHaveProperty("notRun")
  // A value added later must not make an older client drop the event, nor read a call that never ran as one that did.
  expect(Event.Info.parse({ ...finished, stopReason: "new" })).toMatchObject({ status: "budget_exceeded" })
  expect((Event.Info.parse({ ...finished, stopReason: "new" }) as Event.Of<"run.finished">).stopReason).toBeUndefined()
  expect(Event.Info.parse({ ...done, notRun: "new" })).toMatchObject({ notRun: "stopped" })
  const info = {
    id: "run_1",
    task: "t",
    agentID: "a",
    agent: "a",
    model: "m",
    parentRunID: null,
    sessionID: null,
    status: "completed",
    createdAt: base.time,
    finishedAt: base.time,
    answer: "ok",
    steps: 1,
    toolCalls: 0,
    toolErrors: 0,
    usage: finished.usage,
  }
  expect(Run.Info.parse(info)).not.toHaveProperty("stopReason")
})
