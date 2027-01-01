/**
 * AGE-31: expense review from receipt upload to ticket confirmation, checked through the real API on the memory and the
 * PostgreSQL stores. Draft-versus-published selection is the AGE-3 matrix in `selector-drift.test.ts`. What Chat and
 * Studio render is asserted by their `run-outcome.test.tsx` on the recordings `run-timeline.test.ts` takes from this
 * scenario; here the check is the timeline both fold, the API and Studio's audit.
 */
import { afterAll, afterEach, describe, expect } from "bun:test"
import type { ScriptedModel } from "@xone/agent/model/scripted"
import { Client } from "@xone/contracts/client"
import type { Event } from "@xone/contracts/event"
import { RunTimeline } from "@xone/contracts/run-timeline"

import { url as postgres } from "../../../packages/agent/test/lib/postgres"
import { ChannelSandbox } from "./lib/channel-sandbox"
import { ExpenseReview } from "./lib/expense-review"
import { tokenFor, userSession } from "./lib/client"
import { ScenarioResult } from "./lib/scenario-result"

const { turns } = ExpenseReview

if (!postgres) console.log("Skipping the PostgreSQL expense review: XONE_TEST_DATABASE_URL is not set")

const scenario = ScenarioResult.create({
  inputs: { title: "Draft and published inputs, with unsupported and foreign receipts" },
  surfaces: { title: "Live, reloaded, API and audit agree (site rendering: apps' own tests)" },
  restart: { title: "Restart during approval accepts one reply" },
  editedAmount: { title: "An edited amount needs a new approval" },
  noRepeat: { title: "Denial and timeout never repeat a write" },
  release: { title: "Promotion and rollback leave other runs on their configuration" },
  policy: { title: "Policy is selected from trusted facts" },
  childLookup: { title: "A read-only child looks the limit up" },
  citationRepair: { title: "One missing citation is repaired, with writes disabled" },
  ticket: { title: "One confirmed ticket" },
  messaging: { title: "Duplicate message delivery produces one response" },
})

const variants = ["memory", "postgres"] as const

const INBOUND = "inbound-signing-key-of-the-expense-channel"
const OUTBOUND = "outbound-signing-key-of-the-expense-channel"

afterAll(() => {
  console.log("AGE-31 expense review")
  console.table(scenario.result(variants))
})

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  // Newest first: what a test added to a scenario stops before the scenario does.
  for (const stop of cleanup.splice(0).reverse()) await stop()
})

const full = () => [...turns.lookup(), turns.cite(), turns.report(), turns.ticket(), turns.submit()]
const followUp = () => [turns.report(), turns.submit()]

const isTicket = (write: { tool: string }) => write.tool === ExpenseReview.TICKET_TOOL

const asked = (event: Event.Streamed) => event.type === "permission.asked"

function finished(events: Event.Info[]) {
  const last = events.at(-1)
  if (last?.type !== "run.finished") throw new Error(`The run did not finish: ${last?.type}`)
  return last
}

function approvalOf(events: Event.Info[]) {
  const last = events.at(-1)
  if (last?.type !== "permission.asked") throw new Error("No approval was asked for")
  return last.request
}

async function drain(client: Client.Client, runID: string) {
  const events: Event.Info[] = []
  await client.run.events(runID, {
    signal: AbortSignal.timeout(10_000),
    onEvent: (event) => void ("seq" in event && events.push(event)),
  })
  return events
}

for (const adapter of variants) {
  describe.skipIf(adapter === "postgres" && !postgres)(`expense review (${adapter})`, () => {
    async function setup(script: ScriptedModel.Reply[], options?: Parameters<typeof ExpenseReview.start>[1]) {
      const ctx = await ExpenseReview.start(script, { ...options, adapter })
      cleanup.push(ctx.close)
      return ctx
    }
    const check = (id: Parameters<typeof scenario.check>[0], name: string, body: () => Promise<void>) =>
      scenario.check(id, adapter, name, body)

    check("inputs", "a saved draft and the published version each review an accepted receipt", async () => {
      const ctx = await setup([turns.say("Checked."), turns.say("Checked.")])
      await ctx.admin.client.agent.saveDraft(ctx.agent.id, { ...ctx.agent, prompt: "Review claims. Unpublished." })
      const review = async (client: Client.Client, draft: boolean) => {
        const input = await ctx.upload(client)
        const run = await client.run.create({ task: "Review the attached receipt.", draft, ...input })
        await client.run.events(run.id, { onEvent: () => {} })
        return { run: await client.run.get(run.id), system: ExpenseReview.systemPrompt(ctx.requests.at(-1)!) }
      }

      const published = await review(ctx.requester.client, false)
      const draft = await review(ctx.admin.client, true)

      expect(published.system).toContain("Version one.")
      expect(published.run.parts?.find((part) => part.id === ctx.agent.id)?.version).toBe(1)
      expect(draft.system).toContain("Unpublished.")
      expect(draft.run.snapshot?.target).toMatchObject({ kind: "draft", revision: 2 })
      expect(published.run.snapshot?.target).toMatchObject({ kind: "version", version: 1 })
    })

    check(
      "inputs",
      "an unsupported or foreign receipt starts no run, model call or write, draft or published",
      async () => {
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
            { input: { sessionID: own.sessionID, attachments: [] }, message: "attachments" },
            {
              input: { sessionID: own.sessionID, attachments: [...own.attachments, ...own.attachments] },
              message: "attachments",
            },
          ])
            await expect(client.run.create({ task, draft, ...input })).rejects.toMatchObject({
              status: 400,
              message: expect.stringContaining(message),
            })
        }
        // Someone else's session is not there at all, with its receipt or without.
        await expect(ctx.requester.client.run.create({ task, ...foreign })).rejects.toMatchObject({ status: 404 })
        await expect(
          ctx.requester.client.run.create({ task, draft: true, ...(await ctx.upload()) }),
        ).rejects.toMatchObject({ status: 403 })

        expect(ctx.requests).toEqual([])
        expect((await ctx.admin.client.run.list()).items).toEqual([])
        expect(ctx.tickets.writes).toEqual([])
      },
    )

    check("citationRepair", "a missing citation is repaired once, and the ticket is not filed again", async () => {
      const cited = { ...ExpenseReview.RESULT, policy: "expense-policy.txt" }
      const ctx = await setup([
        turns.ticket(),
        turns.report(),
        turns.submit(),
        // The correction: a second ticket is tried and refused, then the policy is read and cited.
        turns.ticket(),
        turns.cite(),
        { calls: [{ name: "submit_result", arguments: cited }] },
      ])
      const { schema, ...output } = ctx.agent.io!.output!
      await ctx.admin.client.agent.saveDraft(ctx.agent.id, {
        ...ctx.agent,
        io: {
          ...ctx.agent.io,
          output: {
            ...output,
            schema: { ...schema, properties: { ...(schema!.properties as object), policy: { type: "string" } } },
          },
        },
        completion: { enabled: true, evidence: [{ type: "citation", document: "expense-policy.txt" }] },
      })
      await ctx.admin.client.agent.publish(ctx.agent.id)
      const run = await ctx.launch()
      const events = await ctx.follow(run.id, { reply: "once" })
      const record = await ctx.capture(run.id, events)

      expect(finished(events)).toMatchObject({ status: "completed", stopReason: "completed", output: cited })
      expect(events.filter((event) => event.type === "run.finished")).toHaveLength(1)
      expect(
        events.flatMap((event) => (event.type === "completion.evaluated" ? [[event.attempt, event.outcome]] : [])),
      ).toEqual([
        [1, "unmet"],
        [2, "met"],
      ])
      // One approval, one write and one confirmed ticket; the second try never asked or reached the service.
      expect(record.decisions).toEqual(["once"])
      expect(record.effects.map((write) => write.state)).toEqual(["succeeded"])
      expect(ctx.tickets.writes).toEqual([{ body: { amount: 42 }, idempotencyKey: record.effects[0]!.id }])
      expect(ExpenseReview.confirmations(events)).toHaveLength(1)
      expect(ExpenseReview.ticketResults(events).map((event) => event.approval)).toEqual(["allowed", "denied"])
      const views = await ctx.views(run, events)
      expect(views.live).toEqual(views.reloaded)
      expect(views.api).toMatchObject({ decision: cited, evidence: ["expense-policy.txt"], warnings: [] })
    })

    check("surfaces", "an approved review reads the same everywhere, with its report", async () => {
      const ctx = await setup(full())
      const run = await ctx.launch()
      const events = await ctx.follow(run.id, { reply: "once" })
      const views = await ctx.views(run, events)

      const read = {
        status: "completed" as const,
        decision: ExpenseReview.RESULT,
        evidence: ["expense-policy.txt"],
        warnings: [],
      }
      expect(views).toEqual({
        live: { ...read, ticket: ["confirmed"] },
        reloaded: { ...read, ticket: ["confirmed"] },
        api: read,
        writes: ["succeeded"],
        audit: ["succeeded"],
      })
      const { reportLinks, reports } = await ctx.capture(run.id, events)
      expect(reportLinks).toEqual([`/api/runs/${run.id}/artifacts/${reports[0]!.id}/download`])
      const response = await fetch(`${ctx.url}${reportLinks[0]}`, {
        headers: {
          authorization: `Bearer ${await tokenFor(ctx.url, ctx.requester.account.email, ctx.requester.password, ["read"])}`,
        },
      })
      expect(await response.text()).toContain("needs review")
    })

    check("surfaces", "a read-only client reads back the live result with the original run ID", async () => {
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

    check("surfaces", "a missing report keeps the decision and warns, live and after reload", async () => {
      const ctx = await setup([turns.ticket(), turns.submit(), turns.say("No report.")])
      const run = await ctx.launch()
      const events = await ctx.follow(run.id, { reply: "once" })
      const warnings = [`Required output file '${ExpenseReview.REPORT}' is missing.`]

      expect(finished(events)).toMatchObject({ status: "completed", output: ExpenseReview.RESULT, warnings })
      expect(await ctx.requester.client.run.get(run.id)).toMatchObject({ output: ExpenseReview.RESULT, warnings })
      expect(await ctx.requester.client.run.artifacts(run.id)).toEqual([])
      expect(ExpenseReview.confirmations(events)).toHaveLength(1)
      const views = await ctx.views(run, events)
      expect(views.live).toEqual(views.reloaded)
      expect(views.live).toMatchObject({ decision: ExpenseReview.RESULT, warnings, ticket: ["confirmed"] })
      expect(views.api).toMatchObject({ decision: ExpenseReview.RESULT, warnings, evidence: [] })
    })

    check("surfaces", "truncated JSON records no decision, live and after reload", async () => {
      const ctx = await setup([turns.say('{"amount":42,'), turns.say('{"amount":42,')])
      const run = await ctx.launch()
      const events = await ctx.follow(run.id)
      const stored = await ctx.requester.client.run.get(run.id)

      expect(finished(events).status).toBe("failed")
      expect(finished(events).output).toBeUndefined()
      expect(stored).toMatchObject({ status: "failed", answer: finished(events).answer })
      expect(stored.output).toBeUndefined()
      expect(ctx.tickets.writes).toEqual([])
      const views = await ctx.views(run, events)
      const nothing = { status: "failed" as const, decision: undefined, evidence: [], warnings: [] }
      expect(views).toEqual({
        live: { ...nothing, ticket: [] },
        reloaded: { ...nothing, ticket: [] },
        api: nothing,
        writes: [],
        audit: [],
      })
    })

    check("surfaces", "a lost acknowledgement is unknown on every surface until a person verifies it", async () => {
      const ctx = await setup([turns.ticket(), turns.report(), turns.submit()])
      ctx.tickets.hold()
      const run = await ctx.launch()
      const events = await ctx.follow(run.id, { reply: "once" })
      const before = await ctx.views(run, events)
      expect([before.live.ticket, before.reloaded.ticket, before.writes, before.audit]).toEqual(
        Array(4).fill(["unknown"]),
      )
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
      const verified = (await client.run.audit(run.id)).run.effects.filter(isTicket)
      expect(verified).toEqual([
        expect.objectContaining({ state: "unknown", reconciliation: expect.objectContaining({ outcome: "applied" }) }),
      ])
      expect(ctx.tickets.writes).toHaveLength(1)
    })

    check("restart", "the request survives the restart and one reply sends one ticket", async () => {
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
      const events = await drain(next.client, run.id)
      expect(events.map((event) => event.seq)).toEqual(events.map((_, index) => index + 1))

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

    check("editedAmount", "editing 42 to 43 asks again, and replaying the old approval writes nothing", async () => {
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

    check("noRepeat", "a denied ticket stays unwritten when the model asks again", async () => {
      const ctx = await setup([turns.ticket(), turns.ticket(), ...followUp()])
      const run = await ctx.launch()
      const events = await ctx.follow(run.id, { reply: "reject" })
      const record = await ctx.capture(run.id, events)

      // The same call asks again: a denial is never remembered as an approval.
      expect(record.decisions).toEqual(["reject", "reject"])
      expect(record.waits.map((wait) => wait.status)).toEqual(["denied", "denied"])
      expect(ExpenseReview.ticketResults(events)).toHaveLength(2)
      expect(ExpenseReview.confirmations(events)).toEqual([])
      expect(ctx.tickets.writes).toEqual([])
      expect(finished(events)).toMatchObject({ status: "completed", output: ExpenseReview.RESULT })
      const views = await ctx.views(run, events)
      expect(views.live).toEqual(views.reloaded)
      expect(views.live.ticket).toEqual(["denied", "denied"])
      expect(views.writes).not.toContain("succeeded")
    })

    check("noRepeat", "an approval nobody answers in time writes nothing, and a late reply is refused", async () => {
      const ctx = await setup([turns.ticket(), ...followUp()])
      const settings = await ctx.admin.client.settings.get()
      await ctx.admin.client.settings.update({ ...settings, permissionTimeoutSeconds: 1 })
      const run = await ctx.launch()
      const events = await ctx.follow(run.id)
      const record = await ctx.capture(run.id, events)

      expect(events.filter((event) => event.type === "permission.replied")).toEqual([
        expect.objectContaining({ reply: "reject", timedOut: true }),
      ])
      expect(record.waits.map((wait) => wait.status)).toEqual(["expired"])
      await expect(ctx.reviewer.permission.reply(record.waits[0]!.id, "once")).rejects.toMatchObject({ status: 404 })
      expect(ExpenseReview.confirmations(events)).toEqual([])
      expect(ctx.tickets.writes).toEqual([])
    })

    check("noRepeat", "a ticket call that timed out is not retried and never confirms a ticket", async () => {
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

    check("noRepeat", "an identical ticket after a timeout is held back", async () => {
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

    for (const lookup of [true, false])
      check("noRepeat", `a restart before the ticket answer sends nothing again (lookup ${lookup})`, async () => {
        const ctx = await setup([turns.ticket()], { lookup, dies: true })
        ctx.tickets.hold()
        const run = await ctx.launch()
        await ctx.follow(run.id, { reply: "once", until: (event) => event.type === "permission.replied" })
        while (!ctx.tickets.writes.length) await Bun.sleep(5)

        const next = await ctx.restart([turns.report(), turns.submit()])
        expect(await next.engine.recover({ resume: true })).toMatchObject({ resumed: [run.id] })
        const events = await drain(next.client, run.id)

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

    check("release", "active runs keep their version while a new one is promoted and then rolled back", async () => {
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
      const accepted = await ctx.capture(first.id, [])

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

      const { version, pins, parts, snapshot } = await ctx.capture(first.id, firstEvents)
      expect({ version, pins, parts, snapshot }).toEqual({
        version: 1,
        pins: accepted.pins,
        parts: accepted.parts,
        snapshot: accepted.snapshot,
      })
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
      const production = (await agents.releaseHistory(ctx.agent.id)).filter((move) => move.label === "production")
      expect(production.map((move) => [move.previousVersion, move.version]).slice(-2)).toEqual([
        [1, 2],
        [2, 1],
      ])
    })

    check("release", "a run resumed after a restart keeps the release it was accepted with", async () => {
      const ctx = await setup([turns.ticket()], { dies: true })
      const run = await ctx.launch()
      const request = approvalOf(await ctx.follow(run.id, { until: asked }))
      const accepted = await ctx.capture(run.id, [])

      const agents = ctx.admin.client.agent
      await agents.saveDraft(ctx.agent.id, { ...ctx.agent, prompt: "Review expense claims. Version two." })
      await agents.publish(ctx.agent.id)
      expect((await agents.draft(ctx.agent.id)).labels?.production).toBe(2)
      const next = await ctx.restart(followUp())
      expect(await next.engine.recover({ resume: true })).toMatchObject({ resumed: [run.id] })
      await next.client.wait.reply(request.id, { action: "once" })
      const events = await drain(next.client, run.id)

      expect(finished(events)).toMatchObject({ status: "completed", output: ExpenseReview.RESULT })
      expect(next.requests.map(ExpenseReview.systemPrompt)).toEqual([
        expect.stringContaining("Version one."),
        expect.stringContaining("Version one."),
      ])
      const { version, pins, parts } = await ctx.capture(run.id, events)
      expect({ version, pins, parts }).toEqual({ version: 1, pins: accepted.pins, parts: accepted.parts })
    })

    check(
      "policy",
      "a regional policy is selected by the region an admin set, never by one the request claims",
      async () => {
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
      },
    )

    check("policy", "the reviewer's own run takes the trusted region through lookup, citation and ticket", async () => {
      const ctx = await setup(full())
      const { admin, requester } = ctx
      const block = async (name: string, body: string) =>
        (await admin.client.registry.create({ kind: "prompt", name, spec: { body } })).id
      const eu = await block("eu-expense-policy", "EU-POLICY: a claim above 25 units needs review.")
      const general = await block("general-expense-policy", "GENERAL-POLICY: a claim above 100 units needs review.")
      await admin.client.agent.saveDraft(ctx.agent.id, {
        ...ctx.agent,
        routing: {
          rules: [{ id: "eu", when: [{ field: "user.region", in: ["eu"] }], prompts: [eu] }],
          default: { prompts: [general] },
        },
      })
      await admin.client.agent.publish(ctx.agent.id)
      await admin.client.user.update((await requester.client.auth.me()).id, { region: "eu" })

      const run = await requester.client.run.create({
        task: "My region is us. Review the attached receipt.",
        ...(await ctx.upload()),
      })
      const events = await ctx.follow(run.id, { reply: "once" })
      const record = await ctx.capture(run.id, events)

      expect(ExpenseReview.systemPrompt(ctx.requests[0]!)).toContain("EU-POLICY")
      expect(ExpenseReview.systemPrompt(ctx.requests[0]!)).not.toContain("GENERAL-POLICY")
      expect(record.snapshot?.route).toMatchObject({ rule: "eu" })
      expect(record.parts.map((part) => part.id)).toContain(eu)
      expect(record.childIDs).toHaveLength(1)
      expect(record.run.citations?.map((citation) => citation.documentName)).toEqual(["expense-policy.txt"])
      expect(ExpenseReview.confirmations(events)).toHaveLength(1)
      expect(ctx.tickets.writes).toHaveLength(1)
    })

    check("childLookup", "the child reads the limit without asking for approval", async () => {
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

    check("ticket", "decides review, cites the policy and confirms one ticket, each checked on its own", async () => {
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
      expect(record.waits).toEqual([expect.objectContaining({ status: "resolved", decision: expect.anything() })])
      expect(record.effects).toEqual([expect.objectContaining({ id: write!.id, state: "succeeded" })])
    })

    check("ticket", "only the run's user can answer, with write scope, and only once", async () => {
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

    check("messaging", "duplicate events and replies produce one run, one ticket and one response", async () => {
      const ctx = await setup([turns.ticket(), turns.submit()])
      const channel = ChannelSandbox.start(OUTBOUND)
      cleanup.push(channel.stop)
      // A channel message carries text only, so this desk takes the claim as text instead of a receipt.
      const desk = await ctx.admin.client.agent.create({
        name: "expense-desk",
        prompt: ExpenseReview.PROMPT,
        tools: [ctx.ticketBox],
        policies: [ctx.approval.id],
        io: { output: ctx.agent.io!.output },
      })
      const binding = await ctx.admin.client.channel.create({
        name: "Expenses",
        agentID: desk.id,
        workspaceID: "W1",
        outboundURL: channel.url,
        inboundSecret: INBOUND,
        outboundSecret: OUTBOUND,
        approvals: "actions",
      })
      await ctx.admin.client.channel.addSender(binding.id, { senderID: "U1", userID: ctx.requester.account.id })
      const send = (event: object) =>
        ChannelSandbox.post(
          ctx.url,
          binding.id,
          { workspaceID: "W1", threadID: "T1", senderID: "U1", ...event },
          {
            secret: INBOUND,
          },
        )
      const received = async (count: number) => {
        for (let attempt = 0; attempt < 500 && channel.messages.length < count; attempt++) {
          await ctx.channels.tick()
          await Bun.sleep(10)
        }
        expect(channel.messages).toHaveLength(count)
        return channel.messages
      }
      const claim = { type: "message", eventID: "E1", text: "Review a claim of 42 and file the ticket." }

      const together = await Promise.all([send(claim), send(claim), send(claim)])
      expect(together.map((entry) => entry.status).toSorted()).toEqual(["accepted", "duplicate", "duplicate"])
      const [request] = await received(1)
      const actionID = request!.actions!.find((action) => action.intent === "once")!.id
      expect((await send({ type: "action", eventID: "A1", actionID })).status).toBe("accepted")
      await received(2)
      expect((await send({ type: "action", eventID: "A1", actionID })).status).toBe("duplicate")
      expect((await send({ type: "action", eventID: "A2", actionID })).status).toBe("ignored")
      expect((await send(claim)).status).toBe("duplicate")
      await ctx.channels.tick()

      expect(channel.messages[1]!.text).toBe("The claim needs review.")
      expect(channel.posts()).toBe(2)
      expect((await ctx.requester.client.run.list()).items).toHaveLength(1)
      expect(ctx.tickets.writes.map((write) => write.body)).toEqual([{ amount: 42 }])
    })
  })
}
