/** AGE-6: a run's stop reason and its business result survive reconnects, gaps and reloads, over the real API. */
import { afterEach, expect, test } from "bun:test"
import { Client } from "@xone/contracts/client"
import { Event } from "@xone/contracts/event"
import { Sse } from "@xone/contracts/sse"

import { ExpenseReview } from "./lib/expense-review"
import { tokenFor } from "./lib/client"

const { turns } = ExpenseReview

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((stop) => stop()))
})

/** A client whose first event stream is rewritten on the way in, and the `after` of each stream it opens. */
async function tampering(ctx: ExpenseReview.Scenario, rewrite: (events: Event.Streamed[]) => Event.Streamed[]) {
  const asked: number[] = []
  const serve = async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input))
    const response = await fetch(url, init)
    if (!url.pathname.endsWith("/events")) return response
    asked.push(Number(url.searchParams.get("after")))
    if (asked.length > 1) return response
    const events = Sse.parser()(await response.text()).map((data) => Event.Streamed.parse(JSON.parse(data)))
    return new Response(
      rewrite(events)
        .map((event) => Sse.encode("run", event))
        .join(""),
    )
  }
  const client = Client.create({
    baseUrl: ctx.url,
    token: await tokenFor(ctx.url, ctx.requester.account.email, ctx.requester.password, ["read"]),
    fetch: Object.assign(serve, { preconnect: fetch.preconnect }),
  })
  return { client, asked }
}

async function read(client: Client.Client, runID: string, after = 0) {
  const events: Event.Info[] = []
  await client.run.events(runID, { after, onEvent: (event) => "seq" in event && events.push(event) })
  return events
}

const rejected = { amount: 42, decision: "review" }

test("a completed run with a rejected ticket replays through an overlap and a gap to a fresh read", async () => {
  const ctx = await ExpenseReview.start([
    ...turns.lookup(),
    turns.cite(),
    turns.report(),
    turns.ticket(),
    turns.submit(),
  ])
  cleanup.push(ctx.close)
  const run = await ctx.launch()
  await ctx.follow(run.id, { reply: "reject" })
  const fresh = await read(ctx.requester.client, run.id)

  // The first stream repeats event 2, loses event 3 and stops mid-run.
  const broken = await tampering(ctx, (events) => [events[0]!, events[1]!, events[1]!, ...events.slice(3, 6)])
  const replayed = await read(broken.client, run.id)

  expect(broken.asked).toEqual([0, 2])
  expect(replayed).toEqual(fresh)
  expect(replayed.map((event) => event.seq)).toEqual(replayed.map((_, index) => index + 1))

  // The reload after the finish.
  const info = await ctx.requester.client.run.get(run.id)
  expect(info).toMatchObject({ status: "completed", stopReason: "completed", output: rejected })
  const ends = replayed.filter((event) => event.type === "run.finished")
  expect(ends).toHaveLength(1)
  expect(ends[0]).toMatchObject({ stopReason: "completed", output: rejected, answer: info.answer! })
  expect(Event.phase(info.status, replayed)).toBe("terminal")
  // The ticket was asked for and refused: nothing confirms it.
  expect(ExpenseReview.ticketResults(replayed)).toEqual([expect.objectContaining({ notRun: "rejected" })])
  expect(ExpenseReview.confirmations(replayed)).toEqual([])
  expect(ctx.tickets.writes).toEqual([])
})

test("a run waiting for approval says so to a client that reloads", async () => {
  const ctx = await ExpenseReview.start([turns.ticket()])
  cleanup.push(ctx.close)
  const run = await ctx.launch()
  const seen = await ctx.follow(run.id, { until: (event) => event.type === "permission.asked" })
  const info = await ctx.requester.client.run.get(run.id)
  expect(info.status).toBe("running")
  expect(info).not.toHaveProperty("stopReason")
  expect(Event.phase(info.status, seen)).toBe("waiting")

  await ctx.requester.client.run.cancel(run.id)
  const events = await read(ctx.requester.client, run.id)
  expect(events.at(-1)).toMatchObject({ type: "run.finished", status: "aborted", stopReason: "cancelled" })
  expect(ExpenseReview.ticketResults(events)).toEqual([expect.objectContaining({ notRun: "cancelled" })])
  expect(events.reduce(Event.applyWaiting, [])).toEqual([])
})
