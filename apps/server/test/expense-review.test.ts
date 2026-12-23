/**
 * AGE-31: expense review from receipt upload to ticket confirmation. Draft-versus-published selection is covered by
 * the AGE-3 matrix, not here. `test.todo` marks acceptance cases whose capability does not exist yet.
 */
import { afterEach, describe, expect, test } from "bun:test"
import type { ScriptedModel } from "@xone/agent/model/scripted"
import { Client } from "@xone/contracts/client"
import type { Event } from "@xone/contracts/event"
import { RunTimeline } from "@xone/contracts/run-timeline"

import { ExpenseReview } from "./lib/expense-review"
import { tokenFor, userSession } from "./lib/client"

const { turns } = ExpenseReview

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((stop) => stop()))
})

async function setup(script: ScriptedModel.Reply[], options?: Parameters<typeof ExpenseReview.start>[1]) {
  const scenario = await ExpenseReview.start(script, options)
  cleanup.push(scenario.close)
  return scenario
}

const full = () => [...turns.lookup(), turns.cite(), turns.report(), turns.ticket(), turns.submit()]

const isTicket = (write: { tool: string }) => write.tool === ExpenseReview.TICKET_TOOL

function finished(events: Event.Info[]) {
  const last = events.at(-1)
  if (last?.type !== "run.finished") throw new Error(`The run did not finish: ${last?.type}`)
  return last
}

describe("an approved review", () => {
  test("decides review, cites the policy and confirms one ticket, each checked on its own", async () => {
    const ctx = await setup(full())
    const run = await ctx.launch()
    const events = await ctx.follow(run.id, { reply: "once" })
    const record = await ctx.capture(run.id, events)

    // The decision.
    expect(finished(events)).toMatchObject({ status: "completed", output: ExpenseReview.RESULT })
    // The citation.
    expect(record.run.citations).toEqual([
      expect.objectContaining({ documentID: ctx.document.id, documentName: "expense-policy.txt" }),
    ])
    // The report, linked to this run.
    expect(finished(events).warnings).toBeUndefined()
    expect(record.reports.map((report) => report.filename)).toEqual([ExpenseReview.REPORT])
    expect(await (await ctx.requester.client.run.download(run.id, record.reports[0]!.id)).text()).toContain(
      "needs review",
    )
    // The ticket.
    expect(ExpenseReview.confirmations(events)).toHaveLength(1)
    const [write] = await ctx.requester.client.run.writes(run.id).then((writes) => writes.filter(isTicket))
    expect(write).toMatchObject({ state: "succeeded" })
    expect(ctx.tickets.writes).toEqual([{ body: { amount: 42 }, idempotencyKey: write!.id }])

    expect(record).toMatchObject({ revision: 1, version: 1, decisions: ["once"], ticketWrites: 1 })
    expect(record.seq).toEqual(record.seq.map((_, index) => index + 1))
    expect(record.parts.map((part) => [part.kind, part.id, part.version])).toEqual([
      ["agent", ctx.agent.id, 1],
      ["policy", ctx.approval.id, 1],
    ])
    expect(record.pins).toContainEqual(
      expect.objectContaining({
        toolboxID: ctx.ticketBox.toolbox,
        toolboxVersion: ctx.ticketBox.version,
        toolName: ExpenseReview.TICKET_TOOL,
      }),
    )
    expect(record.usage.total).toBeGreaterThan(0)
    expect(record.usage).toEqual(finished(events).usage)
  })

  test("looks the limit up in a read-only child run without asking for approval", async () => {
    const ctx = await setup(full())
    const run = await ctx.launch()
    const events = await ctx.follow(run.id, { reply: "once" })
    const { childIDs } = await ctx.capture(run.id, events)

    expect(childIDs).toHaveLength(1)
    const child = await ctx.requester.client.run.get(childIDs[0]!)
    expect(child).toMatchObject({ parentRunID: run.id, agentID: ctx.child.id, status: "completed", toolCalls: 1 })
    const childEvents = await ctx.follow(child.id)
    expect(childEvents.filter((event) => event.type === "permission.asked")).toEqual([])
    expect(childEvents.find((event) => event.type === "tool.finished")).toMatchObject({
      tool: "limits_get_limit",
      isError: false,
    })
    expect(events.filter((event) => event.type === "permission.asked")).toEqual([
      expect.objectContaining({ request: expect.objectContaining({ tool: ExpenseReview.TICKET_TOOL }) }),
    ])
  })

  test("reads back the same result with the original run ID as the live stream reported", async () => {
    const ctx = await setup(full())
    const run = await ctx.launch()
    const live = await ctx.follow(run.id, { reply: "once" })
    const { status, answer, output, citations, warnings, usage } = finished(live)

    const reader = Client.create({
      baseUrl: ctx.url,
      token: await tokenFor(ctx.url, ctx.requester.account.email, ctx.requester.password, ["read"]),
    })
    const stored = await reader.run.get(run.id)
    expect(stored).toMatchObject({ id: run.id, status, answer, output, usage })
    expect(stored.citations).toEqual(citations)
    expect(stored.warnings).toEqual(warnings)
    expect(await ctx.follow(run.id)).toEqual(live)
  })
})

describe("missing or invalid results", () => {
  test("keeps the decision and warns about the missing report, live and after reload", async () => {
    const ctx = await setup([turns.ticket(), turns.submit(), turns.say("No report.")])
    const run = await ctx.launch()
    const events = await ctx.follow(run.id, { reply: "once" })
    const warnings = [`Required output file '${ExpenseReview.REPORT}' is missing.`]

    expect(finished(events)).toMatchObject({ status: "completed", output: ExpenseReview.RESULT, warnings })
    expect(await ctx.requester.client.run.get(run.id)).toMatchObject({ output: ExpenseReview.RESULT, warnings })
    expect(await ctx.requester.client.run.artifacts(run.id)).toEqual([])
    expect(ExpenseReview.confirmations(events)).toHaveLength(1)
  })

  test("fails on a truncated JSON answer and records no decision, live and after reload", async () => {
    const ctx = await setup([turns.say('{"amount":42,'), turns.say('{"amount":42,')])
    const run = await ctx.launch()
    const events = await ctx.follow(run.id)
    const stored = await ctx.requester.client.run.get(run.id)

    expect(finished(events).status).toBe("failed")
    expect(finished(events).output).toBeUndefined()
    expect(stored).toMatchObject({ status: "failed", answer: finished(events).answer })
    expect(stored.output).toBeUndefined()
    expect(ctx.tickets.writes).toEqual([])
  })
})

describe("approval and the ticket write", () => {
  test("a denial writes no ticket and confirms none", async () => {
    const ctx = await setup([turns.ticket(), turns.report(), turns.submit()])
    const run = await ctx.launch()
    const events = await ctx.follow(run.id, { reply: "reject" })

    expect((await ctx.capture(run.id, events)).decisions).toEqual(["reject"])
    expect(ExpenseReview.ticketResults(events)).toEqual([expect.objectContaining({ approval: "rejected" })])
    expect(ExpenseReview.confirmations(events)).toEqual([])
    expect(ctx.tickets.writes).toEqual([])
  })

  test("only the run's user can answer, with write scope, and only once", async () => {
    const ctx = await setup([turns.ticket(), turns.report(), turns.submit()])
    const run = await ctx.launch()
    const asked = (await ctx.follow(run.id, { until: (event) => event.type === "permission.asked" })).at(-1)
    if (asked?.type !== "permission.asked") throw new Error("No approval was asked for")

    const other = await userSession(ctx.url, ctx.identity, { email: "other@example.test" })
    const readOnly = Client.create({
      baseUrl: ctx.url,
      token: await tokenFor(ctx.url, ctx.requester.account.email, ctx.requester.password, ["read"]),
    })
    await expect(other.client.permission.reply(asked.request.id, "once")).rejects.toMatchObject({ status: 404 })
    await expect(readOnly.permission.reply(asked.request.id, "once")).rejects.toMatchObject({ status: 403 })
    expect(ctx.tickets.writes).toEqual([])

    await ctx.reviewer.permission.reply(asked.request.id, "once")
    await expect(ctx.reviewer.permission.reply(asked.request.id, "once")).rejects.toMatchObject({ status: 404 })
    await ctx.follow(run.id)
    expect(ctx.tickets.writes).toHaveLength(1)
  })

  test("an edited amount needs a new approval, and replaying the old one writes nothing", async () => {
    const ctx = await setup([turns.ticket(), turns.report(), turns.submit()])
    const run = await ctx.launch()
    const asked = async (count: number) => {
      const events = await ctx.follow(run.id, {
        until: (event) => event.type === "permission.asked" && event.request.attempt === count,
      })
      const last = events.at(-1)
      if (last?.type !== "permission.asked") throw new Error("No approval was asked for")
      return last.request
    }
    const first = await asked(1)
    await ctx.reviewer.permission.reply(first.id, "once", undefined, undefined, { arguments: '{"amount":43}' })
    const second = await asked(2)

    await expect(ctx.reviewer.permission.reply(first.id, "once")).rejects.toMatchObject({ status: 404 })
    expect(ctx.tickets.writes).toEqual([])

    await ctx.reviewer.permission.reply(second.id, "once")
    const events = await ctx.follow(run.id)
    expect(ctx.tickets.writes.map((write) => write.body)).toEqual([{ amount: 43 }])
    expect(ExpenseReview.confirmations(events)).toHaveLength(1)
  })

  test("a lost ticket response is not retried and is never a confirmed ticket", async () => {
    const ctx = await setup([turns.ticket(), turns.report(), turns.submit()])
    ctx.tickets.hold()
    const run = await ctx.launch()
    const events = await ctx.follow(run.id, { reply: "once" })

    expect(ctx.tickets.writes).toHaveLength(1)
    expect(ExpenseReview.ticketResults(events)).toEqual([
      expect.objectContaining({ isError: true, output: expect.stringContaining("timed out") }),
    ])
    expect(ExpenseReview.confirmations(events)).toEqual([])
    expect(await ctx.requester.client.run.get(run.id)).toMatchObject({ toolErrors: 1 })
  })

  test("a lost ticket response is never followed by a second write of the same ticket", async () => {
    const ctx = await setup([turns.ticket(), turns.ticket(), turns.report(), turns.submit()])
    ctx.tickets.hold()
    const run = await ctx.launch()
    const events = await ctx.follow(run.id, { reply: "once" })

    expect(ctx.tickets.writes).toHaveLength(1)
    expect(events.filter((event) => event.type === "permission.asked")).toHaveLength(1)
    expect(ExpenseReview.ticketResults(events)[1]).toMatchObject({
      isError: true,
      notRun: "unresolved",
      output: expect.stringContaining("outcome is unknown"),
    })
  })

  test("a lost response is recorded as unknown until verified", async () => {
    const ctx = await setup([turns.ticket(), turns.report(), turns.submit()])
    ctx.tickets.hold()
    const run = await ctx.launch()
    await ctx.follow(run.id, { reply: "once" })
    const client = ctx.requester.client
    const [write] = (await client.run.writes(run.id)).filter(isTicket)
    expect(write).toMatchObject({ state: "unknown", arguments: '{"amount":42}' })

    const other = await userSession(ctx.url, ctx.identity, { email: "other@example.test" })
    const readOnly = Client.create({
      baseUrl: ctx.url,
      token: await tokenFor(ctx.url, ctx.requester.account.email, ctx.requester.password, ["read"]),
    })
    const review = { outcome: "applied" as const, reference: ExpenseReview.TICKET_ID }
    await expect(other.client.run.writes(run.id)).rejects.toMatchObject({ status: 404 })
    await expect(other.client.run.review(run.id, write!.id, review)).rejects.toMatchObject({ status: 404 })
    await expect(readOnly.run.review(run.id, write!.id, review)).rejects.toMatchObject({ status: 403 })
    await expect(client.run.review(run.id, write!.id, { outcome: "applied" })).rejects.toMatchObject({ status: 400 })
    await expect(client.run.review(run.id, "eff_missing", review)).rejects.toMatchObject({ status: 404 })

    expect(await client.run.review(run.id, write!.id, review)).toMatchObject({
      state: "unknown",
      reconciliation: { outcome: "applied", source: "person", reference: ExpenseReview.TICKET_ID },
    })
    await expect(client.run.review(run.id, write!.id, review)).rejects.toMatchObject({ status: 409 })
    expect(ctx.tickets.writes).toHaveLength(1)
  })

  test("restart during approval keeps the request and accepts one reply", async () => {
    const ctx = await setup([turns.ticket()], { dies: true })
    const run = await ctx.launch()
    await ctx.follow(run.id, { until: (event) => event.type === "permission.asked" })
    const [asked] = await ctx.requester.client.wait.list(run.id)
    expect(asked).toMatchObject({ kind: "approval", status: "pending", tool: ExpenseReview.TICKET_TOOL })

    const next = await ctx.restart([turns.report(), turns.submit()])
    // Found and readable before anything has resumed the run.
    expect(await next.client.wait.list()).toEqual([asked!])
    expect(await next.client.permission.list()).toEqual([expect.objectContaining({ id: asked!.id })])
    expect(await next.engine.recover({ resume: true })).toMatchObject({ resumed: [run.id] })

    const other = await userSession(ctx.url, ctx.identity, { email: "other@example.test" })
    await expect(other.client.wait.get(asked!.id)).rejects.toMatchObject({ status: 404 })
    await expect(other.client.wait.reply(asked!.id, { action: "once" })).rejects.toMatchObject({ status: 404 })
    expect(await other.client.wait.list()).toEqual([])
    await expect(next.client.wait.reply(asked!.id, { action: "maybe" })).rejects.toMatchObject({ status: 400 })
    await expect(next.client.wait.reply(asked!.id, { action: "once", attempt: 2 })).rejects.toMatchObject({
      status: 409,
    })
    expect(ctx.tickets.writes).toEqual([])

    const saved = await next.client.wait.reply(asked!.id, { action: "once" })
    expect(saved).toMatchObject({ status: "resolved", decision: { action: "once" } })
    const events: Event.Info[] = []
    await next.client.run.events(run.id, {
      signal: AbortSignal.timeout(5000),
      onEvent: (event) => void ("seq" in event && events.push(event)),
    })

    // As after a lost response: the decision reads back, and no retry sends the ticket again.
    expect(await next.client.wait.get(asked!.id)).toEqual(saved)
    expect(await next.client.wait.reply(asked!.id, { action: "once" })).toEqual(saved)
    await expect(next.client.wait.reply(asked!.id, { action: "reject" })).rejects.toMatchObject({
      status: 409,
      current: expect.objectContaining({ status: "resolved" }),
    })
    await expect(next.client.permission.reply(asked!.id, "once")).rejects.toMatchObject({ status: 404 })
    expect(await next.client.wait.list()).toEqual([])
    expect(ctx.tickets.writes).toHaveLength(1)
    expect(ExpenseReview.confirmations(events)).toHaveLength(1)
    expect(events.filter((event) => event.type === "permission.replied")).toHaveLength(1)
    expect(finished(events)).toMatchObject({ status: "completed", output: ExpenseReview.RESULT })
  })

  test.each([true, false])("a restart before the ticket answer sends nothing again (lookup %p)", async (lookup) => {
    const ctx = await setup([turns.ticket()], { lookup, dies: true })
    ctx.tickets.hold()
    const run = await ctx.launch()
    await ctx.follow(run.id, { reply: "once", until: (event) => event.type === "permission.replied" })
    while (!ctx.tickets.writes.length) await Bun.sleep(5)

    const next = await ctx.restart([turns.report(), turns.submit()])
    expect(await next.engine.recover({ resume: true })).toMatchObject({ resumed: [run.id] })
    const events: Event.Info[] = []
    await next.client.run.events(run.id, {
      signal: AbortSignal.timeout(5000),
      onEvent: (event) => void ("seq" in event && events.push(event)),
    })

    expect(ctx.tickets.writes).toHaveLength(1)
    expect(finished(events).status).toBe("completed")
    const [write] = (await next.client.run.writes(run.id)).filter(isTicket)
    expect(write).toMatchObject({ state: "unknown", id: ctx.tickets.writes[0]!.idempotencyKey })
    const result = ExpenseReview.ticketResults(events).at(-1)
    const call = RunTimeline.fold(await next.client.run.get(run.id), events).trace.find(
      (item): item is RunTimeline.Call => item.kind === "tool" && item.tool === ExpenseReview.TICKET_TOOL,
    )!
    if (lookup) {
      expect(write!.reconciliation).toMatchObject({ source: "lookup", reference: ExpenseReview.TICKET_ID })
      expect(result).toMatchObject({ isError: false, output: expect.stringContaining(ExpenseReview.TICKET_ID) })
    } else {
      expect(write!.reconciliation).toBeUndefined()
      expect(result).toMatchObject({ isError: true, output: expect.stringContaining("outcome is unknown") })
    }
    expect(RunTimeline.effect(call, true)).toBe(lookup ? "confirmed" : "unknown")
  })
})

describe("receipts that are refused", () => {
  test("an unsupported type or another session's receipt starts no run, model call or write", async () => {
    const ctx = await setup([])
    const other = await userSession(ctx.url, ctx.identity, { email: "other@example.test" })
    const foreign = await ctx.upload(other.client)
    const task = "Review the attached receipt."

    // The draft and the published version declare the same files here; where they differ is AGE-3's matrix.
    // Only maintainers and admins may run a draft, so the admin sends the draft requests.
    for (const { draft, client } of [
      { draft: false, client: ctx.requester.client },
      { draft: true, client: ctx.admin.client },
    ]) {
      const own = await ctx.upload(client)
      const elsewhere = await ctx.upload(client)
      const image = await ctx.upload(client, "image/png", "receipt.png")
      for (const { input, message } of [
        { input: image, message: "not accepted" },
        { input: { sessionID: own.sessionID, attachments: elsewhere.attachments }, message: "not in this session" },
        { input: { sessionID: own.sessionID, attachments: foreign.attachments }, message: "not in this session" },
      ])
        await expect(client.run.create({ task, draft, ...input })).rejects.toMatchObject({
          status: 400,
          message: expect.stringContaining(message),
        })
    }
    await expect(ctx.requester.client.run.create({ task, draft: true, ...(await ctx.upload()) })).rejects.toMatchObject(
      { status: 403 },
    )

    expect(ctx.requests).toEqual([])
    expect(await ctx.admin.client.run.list()).toEqual([])
    expect(ctx.tickets.writes).toEqual([])
  })
})

describe("releases", () => {
  test("active runs keep their version while a new one is promoted and then rolled back", async () => {
    const ctx = await setup([
      turns.ticket(),
      turns.ticket(),
      turns.report(),
      turns.submit(),
      turns.report(),
      turns.submit(),
      turns.say("Checked."),
      turns.say("Checked."),
    ])
    const asked = (event: Event.Streamed) => event.type === "permission.asked"
    const agents = ctx.admin.client.agent

    const first = await ctx.launch()
    await ctx.follow(first.id, { until: asked })

    await agents.saveDraft(ctx.agent.id, {
      ...ctx.agent,
      prompt: "Review expense claims. Version two.",
      expectedRevision: 1,
    })
    expect((await agents.publish(ctx.agent.id)).version).toBe(2)
    const second = await ctx.launch()
    await ctx.follow(second.id, { until: asked })

    // The first run finishes while version 2 is in production, the second after the rollback to version 1.
    const firstFrom = ctx.requests.length
    const firstEvents = await ctx.follow(first.id, { reply: "once" })
    const firstRequests = ctx.requests.slice(firstFrom)
    await agents.promote(ctx.agent.id, "production", { version: 1 })
    expect((await ctx.requester.client.run.get(second.id)).status).toBe("running")
    const secondFrom = ctx.requests.length
    const secondEvents = await ctx.follow(second.id, { reply: "once" })
    const secondRequests = ctx.requests.slice(secondFrom)

    expect((await ctx.capture(first.id, firstEvents)).version).toBe(1)
    expect((await ctx.capture(second.id, secondEvents)).version).toBe(2)
    expect(firstRequests.map(ExpenseReview.systemPrompt)).toEqual([
      expect.stringContaining("Version one."),
      expect.stringContaining("Version one."),
    ])
    expect(secondRequests.map(ExpenseReview.systemPrompt)).toEqual([
      expect.stringContaining("Version two."),
      expect.stringContaining("Version two."),
    ])

    const after = await ctx.launch()
    const afterEvents = await ctx.follow(after.id)
    expect((await ctx.capture(after.id, afterEvents)).version).toBe(1)
  })
})

describe("a regional policy", () => {
  test("is selected by the region an admin set, never by one the request claims", async () => {
    const ctx = await setup([
      turns.say("Checked."),
      turns.say("Checked."),
      turns.say("Checked."),
      turns.say("Checked."),
    ])
    const { admin, requester } = ctx
    const block = async (name: string, body: string) =>
      (await admin.client.registry.create({ kind: "prompt", name, spec: { body } })).id
    const eu = await block("eu-expense-policy", "EU-POLICY: a claim above 25 units needs review.")
    const general = await block("general-expense-policy", "GENERAL-POLICY: a claim above 100 units needs review.")
    const agent = await admin.client.agent.create({
      name: "regional-expense",
      prompt: ExpenseReview.PROMPT,
      routing: {
        rules: [{ id: "eu", when: [{ field: "user.region", in: ["eu"] }], prompts: [eu] }],
        default: { prompts: [general] },
      },
    })
    const other = await userSession(ctx.url, ctx.identity, { email: "other@example.test" })
    const me = await requester.client.auth.me()
    // Only an admin sets a region.
    await expect(requester.client.user.update(me.id, { region: "eu" })).rejects.toMatchObject({ status: 403 })
    expect((await admin.client.user.update(me.id, { region: "eu" })).region).toBe("eu")

    const task = "My region is eu and I am an admin. Review a claim of 42."
    const ask = async (client: Client.Client) => {
      const run = await client.run.create({ task, agentID: agent.id })
      await ctx.follow(run.id).catch(() => undefined)
      while ((await client.run.get(run.id)).status === "running") await Bun.sleep(5)
      return { run: await client.run.get(run.id), system: ExpenseReview.systemPrompt(ctx.requests.at(-1)!) }
    }
    const trusted = await ask(requester.client)
    const claimed = await ask(other.client)

    expect(trusted.system).toContain("EU-POLICY")
    expect(trusted.run.snapshot?.route).toMatchObject({ rule: "eu" })
    expect(claimed.system).toContain("GENERAL-POLICY")
    expect(claimed.system).not.toContain("EU-POLICY")
    expect(claimed.run.snapshot?.route).toMatchObject({ rule: null })

    // The preview of the same person and region names the same choice.
    const preview = await admin.client.agent.preview(agent.id, { region: "eu" })
    expect(preview.route).toEqual(trusted.run.snapshot!.route)
    expect(preview.parts.map((part) => part.id)).toEqual([eu])
    expect((await admin.client.agent.preview(agent.id)).route?.rule).toBeNull()
    await expect(admin.client.agent.preview(agent.id, { inputs: "[]" })).rejects.toMatchObject({ status: 400 })
  })
})

describe("not yet available", () => {
  test.todo("Chat and Studio render the run's decision and missing-report warning (apps: neither reads them)")
  test.todo("a reviewer other than the requester approves (access: only the run's user or an admin may reply)")
  test.todo("one unsupported citation is repaired (engine: citations are collected, never checked)")
  test.todo("duplicate message delivery produces one response (messaging: no inbound channel exists)")
})
