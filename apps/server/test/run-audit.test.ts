/** AGE-16: what an operator can learn about a run afterwards, and what they cannot. */
import { afterEach, describe, expect, test } from "bun:test"
import { Model } from "@xone/agent/model"
import type { ScriptedModel } from "@xone/agent/model/scripted"
import { Client } from "@xone/contracts/client"
import type { RunAudit } from "@xone/contracts/run-audit"
import { TokenUsage } from "@xone/contracts/token-usage"

import { ExpenseReview } from "./lib/expense-review"
import { adminSession, tokenFor, userSession } from "./lib/client"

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

const nodes = (node: RunAudit.Node): RunAudit.Node[] => [node, ...node.children.flatMap(nodes)]
const sum = (usages: readonly TokenUsage.Info[]) => usages.reduce(TokenUsage.add, TokenUsage.empty())
const stepUsage = (run: RunAudit.Node) => sum(nodes(run).flatMap((node) => node.steps.flatMap((s) => s.usage ?? [])))

/** A lookup by a child run, a ticket the reviewer refuses, then one whose answer is lost. */
async function expense() {
  const ctx = await setup([
    ...turns.lookup(),
    turns.ticket(41),
    turns.ticket(42),
    turns.report(),
    turns.say("The claim needs review."),
    { text: "The claim needs review.", calls: [{ name: "submit_result", arguments: ExpenseReview.RESULT }] },
  ])
  ctx.tickets.hold()
  const run = await ctx.launch()
  const asked = async (count: number) => {
    const events = await ctx.follow(run.id, {
      until: (event) =>
        event.type === "permission.asked" && event.request.arguments === `{"amount":${count}}`,
    })
    const last = events.at(-1)
    if (last?.type !== "permission.asked") throw new Error("No approval was asked for")
    return last.request.id
  }
  await ctx.reviewer.permission.reply(await asked(41), "reject")
  await ctx.reviewer.permission.reply(await asked(42), "once")
  await ctx.follow(run.id)
  return { ctx, run: await ctx.requester.client.run.get(run.id) }
}

describe("the audit of one expense", () => {
  test("traces parent and child, the refused write and the uncertain one, without inputs or payloads", async () => {
    const { ctx, run } = await expense()
    const { run: audit } = await ctx.requester.client.run.audit(run.id)

    expect(audit).toMatchObject({
      runID: run.id,
      initiator: { userID: run.userID, name: expect.any(String) },
      origin: { kind: "api" },
      status: "completed",
      phase: "terminal",
      requestedModel: "scripted",
      release: { target: { kind: "version", version: 1 }, digest: expect.any(String) },
      outcome: { answered: true, structuredResult: true },
      input: { taskCharacters: run.task.length, fields: [], hiddenFields: 0 },
    })
    expect(audit.latencyMs).toBeGreaterThanOrEqual(0)
    expect(audit.dependencies.map((entry) => entry.kind)).toEqual(
      expect.arrayContaining(["agent", "policy", "tool", "knowledge"]),
    )

    expect(audit.resources.length).toBeGreaterThan(0)
    const [child] = audit.children
    expect(child).toMatchObject({ parentRunID: run.id, agentID: ctx.child.id, initiator: audit.initiator })
    expect(child!.actions).toEqual([expect.objectContaining({ tool: "limits_get_limit", state: "done" })])
    expect(audit.actions.find((action) => action.tool === "task")).toMatchObject({ childRunID: child!.runID })

    const tickets = audit.actions.filter((action) => action.tool === ExpenseReview.TICKET_TOOL)
    expect(tickets).toEqual([
      expect.objectContaining({ approval: "rejected", state: "rejected", notRun: "rejected" }),
      expect.objectContaining({ approval: "allowed", state: "unknown", effectID: expect.any(String) }),
    ])
    expect(audit.approvals.map((wait) => [wait.status, wait.action, wait.decidedBy])).toEqual([
      ["denied", "reject", run.userID],
      ["resolved", "once", run.userID],
    ])
    expect(audit.effects.filter((effect) => effect.state === "unknown")).toEqual([
      expect.objectContaining({ id: tickets[1]!.effectID, tool: ExpenseReview.TICKET_TOOL }),
    ])

    // Nothing of the task, the model's text, or any call's arguments or output, parent or child.
    const text = JSON.stringify(audit)
    const hidden = [run.task, "amount", "supplies", "Read the limit", "needs review", ExpenseReview.PROMPT]
    hidden.forEach((value) => expect(text).not.toContain(value))

    // A review recorded afterwards shows on the next read, beside the original outcome.
    await ctx.requester.client.run.review(run.id, tickets[1]!.effectID!, { outcome: "not_applied" })
    const again = (await ctx.requester.client.run.audit(run.id)).run
    expect(again.effects.find((effect) => effect.id === tickets[1]!.effectID)).toMatchObject({
      state: "unknown",
      reconciliation: { outcome: "not_applied", source: "person", by: run.userID },
    })
    expect(JSON.stringify(again)).not.toContain(run.task)
  })

  test("totals are the recorded usage, the child counted once, however often it is read", async () => {
    const { ctx, run } = await expense()
    const { run: audit } = await ctx.requester.client.run.audit(run.id)
    const [child] = audit.children

    expect(audit.usage.total).toEqual(run.usage)
    expect(child!.usage.total.total).toBeGreaterThan(0)
    expect(sum(nodes(audit).map((node) => node.usage.own))).toEqual(run.usage)
    expect(stepUsage(audit)).toEqual(run.usage)
    // The scripted model has no price: tokens are recorded, what they cost is not known.
    expect(audit.usage).toMatchObject({ tokens: "recorded", cost: "unpriced" })
    expect((await ctx.requester.client.run.audit(run.id)).run.usage).toEqual(audit.usage)
    expect((await ctx.requester.client.run.audit(child!.runID)).run.usage).toEqual(child!.usage)
  })

  test("a run resumed after a restart is not counted twice", async () => {
    const ctx = await setup([...turns.lookup(), turns.ticket()], { dies: true })
    const run = await ctx.launch()
    await ctx.follow(run.id, { until: (event) => event.type === "permission.asked" })
    const next = await ctx.restart([turns.report(), turns.submit()])
    expect(await next.engine.recover({ resume: true })).toMatchObject({ resumed: [run.id] })
    const [asked] = await next.client.wait.list(run.id)
    await next.client.wait.reply(asked!.id, { action: "once" })
    await next.client.run.events(run.id, { signal: AbortSignal.timeout(5000), onEvent: () => undefined })

    const { run: audit } = await next.client.run.audit(run.id)
    expect(audit.notes).toContainEqual(expect.objectContaining({ kind: "resumed" }))
    expect(audit.usage.total).toEqual((await next.client.run.get(run.id)).usage)
    expect(sum(nodes(audit).map((node) => node.usage.own))).toEqual(audit.usage.total)
    expect(stepUsage(audit)).toEqual(audit.usage.total)
  })

  test("usage a provider did not report is missing or partial, never zero", async () => {
    const silent = { input: 0, output: 0, total: 0 }
    const ctx = await setup([
      { text: "Checked." },
      { text: "Checked.", usage: silent },
    ])
    const agent = await ctx.admin.client.agent.create({ name: "plain", prompt: "Answer." })
    const ask = async () => {
      const run = await ctx.requester.client.run.create({ task: "Say something.", agentID: agent.id })
      await ctx.follow(run.id)
      return (await ctx.requester.client.run.audit(run.id)).run
    }
    expect((await ask()).usage.tokens).toBe("recorded")
    // A reply with all-zero usage is what the provider recorded: zero tokens, and zero cost.
    expect((await ask()).usage).toMatchObject({ tokens: "recorded", cost: "estimated" })
    // A run whose model call failed reported nothing at all.
    expect((await ask()).usage).toMatchObject({ tokens: "missing", cost: "missing" })
  })
})

describe("who may read it", () => {
  test("its user and an admin read and export it; an unrelated user cannot tell it exists", async () => {
    const ctx = await setup([...turns.lookup(), turns.say("Checked."), turns.say("Checked.")])
    const run = await ctx.launch()
    await ctx.follow(run.id)
    const { run: own } = await ctx.requester.client.run.audit(run.id)

    for (const client of [ctx.requester.client, ctx.admin.client]) {
      expect((await client.run.audit(run.id)).run.runID).toBe(run.id)
      expect((await client.run.auditExport(run.id)).run.runID).toBe(run.id)
    }
    const headers = {
      Authorization: `Bearer ${await tokenFor(ctx.url, ctx.requester.account.email, ctx.requester.password, ["read"])}`,
    }
    const response = await fetch(`${ctx.url}/api/runs/${run.id}/audit/export`, { headers })
    expect(response.headers.get("content-disposition")).toContain(`run-audit-${run.id}.json`)
    expect(response.headers.get("cache-control")).toBe("no-store")

    const other = await userSession(ctx.url, ctx.identity, { email: "other@example.test" })
    for (const id of [run.id, own.children[0]!.runID]) {
      await expect(other.client.run.audit(id)).rejects.toMatchObject({ status: 404 })
      await expect(other.client.run.auditExport(id)).rejects.toMatchObject({ status: 404 })
    }
    await expect(ctx.requester.client.run.audit("run_missing")).rejects.toMatchObject({ status: 404 })
    await expect(
      Client.create({ baseUrl: ctx.url }).run.auditExport(run.id),
    ).rejects.toMatchObject({ status: 401 })
  })

  test("an export after access was revoked answers by the new permissions", async () => {
    const ctx = await setup([turns.say("Checked."), turns.say("Checked.")])
    const run = await ctx.launch()
    await ctx.follow(run.id)
    const auditor = await adminSession(ctx.url, ctx.identity, { email: "auditor@example.test" })
    const token = Client.create({
      baseUrl: ctx.url,
      token: await tokenFor(ctx.url, auditor.account.email, auditor.password, ["read"]),
    })
    expect((await auditor.client.run.audit(run.id)).run.runID).toBe(run.id)
    expect((await token.run.audit(run.id)).run.runID).toBe(run.id)

    await ctx.admin.client.user.update(auditor.account.id, { role: "contributor" })
    await expect(token.run.auditExport(run.id)).rejects.toMatchObject({ status: 404 })

    await ctx.admin.client.user.update(auditor.account.id, { disabled: true })
    await expect(token.run.auditExport(run.id)).rejects.toMatchObject({ status: 401 })
    await expect(auditor.client.run.auditExport(run.id)).rejects.toMatchObject({ status: 401 })
  })
})

describe("a failed run", () => {
  test("names what failed, and leaves the message to the run itself", async () => {
    const ctx = await setup([{ error: new Model.Error("bad_request", "Rejected: PRIVATE-REQUEST") }])
    const run = await ctx.launch()
    await ctx.follow(run.id)

    for (const read of [ctx.requester.client.run.audit, ctx.requester.client.run.auditExport]) {
      const audit = await read(run.id)
      expect(audit.run).toMatchObject({
        status: "failed",
        stopReason: "error",
        failure: { kind: "model", step: 1, reason: "bad_request" },
        outcome: { answered: false },
      })
      expect(JSON.stringify(audit)).not.toContain("PRIVATE-REQUEST")
    }

    expect((await ctx.requester.client.run.get(run.id)).answer).toContain("PRIVATE-REQUEST")
    const other = await userSession(ctx.url, ctx.identity, { email: "other@example.test" })
    await expect(other.client.run.get(run.id)).rejects.toMatchObject({ status: 404 })
  })
})

describe("quality and redaction", () => {
  test("links recorded scores without their reasons, and shows none rather than a pass", async () => {
    const ctx = await setup([turns.say("Checked."), turns.say("Checked.")])
    const run = await ctx.launch()
    await ctx.follow(run.id)
    expect((await ctx.requester.client.run.audit(run.id)).run.quality).toEqual({ scores: [], evaluations: [] })

    await ctx.requester.client.run.feedback(run.id, { rating: "up", reason: "PRIVATE-REASON" })
    const exported = await ctx.requester.client.run.auditExport(run.id)
    expect(exported.run.quality.scores).toEqual([expect.objectContaining({ scorerID: "feedback", value: 1 })])
    expect(JSON.stringify(exported)).not.toContain("PRIVATE-REASON")
  })

  test("names declared inputs only, on every read and export", async () => {
    const ctx = await setup([turns.say("Checked.")])
    const agent = await ctx.admin.client.agent.create({
      name: "claims",
      prompt: "Answer.",
      io: {
        input: { schema: { type: "object", properties: { employee: { type: "string" } } } },
      },
    })
    const inputs = { employee: "PRIVATE-EMPLOYEE", "PRIVATE KEY NAME": "PRIVATE-VALUE", PRIVATE_IDENTIFIER: 1 }
    const run = await ctx.requester.client.run.create({ agentID: agent.id, task: "PRIVATE-TASK", inputs })
    await ctx.follow(run.id)

    for (const read of [ctx.requester.client.run.audit, ctx.requester.client.run.auditExport]) {
      const audit = await read(run.id)
      expect(audit.run.input).toMatchObject({ fields: ["employee"], hiddenFields: 2 })
      expect(JSON.stringify(audit)).not.toContain("PRIVATE")
    }
  })
})
