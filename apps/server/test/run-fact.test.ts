/** AGE-135: deleting a chat removes its text and keeps what happened. */
import { afterEach, describe, expect, test } from "bun:test"
import type { ScriptedModel } from "@xone/agent/model/scripted"

import { ExpenseReview } from "./lib/expense-review"

const { turns } = ExpenseReview
const MARKER = "ZEBRAMARKER"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((stop) => stop()))
})

/** A delegated lookup, a call to a tool that does not exist and a ticket whose answer is lost, all in one chat. */
async function chat() {
  const script: ScriptedModel.Reply[] = [
    ...turns.lookup(),
    { text: `${MARKER} thinking`, calls: [{ name: MARKER, arguments: { note: MARKER } }] },
    turns.ticket(),
    turns.report(),
    turns.say(`${MARKER} answer`),
    { text: `${MARKER} answer`, calls: [{ name: "submit_result", arguments: ExpenseReview.RESULT }] },
  ]
  const ctx = await ExpenseReview.start(script)
  cleanup.push(ctx.close)
  ctx.tickets.hold()
  const upload = await ctx.upload()
  const run = await ctx.requester.client.run.create({ task: `Review ${MARKER}`, ...upload })
  const events = await ctx.follow(run.id, { reply: "once" })
  const childID = events.flatMap((event) => (event.type === "subagent.started" ? [event.childRunID] : []))[0]!
  const [write] = (await ctx.requester.client.run.writes(run.id)).filter(
    (found) => found.tool === ExpenseReview.TICKET_TOOL,
  )
  const facts = async (runID?: string) => (await ctx.admin.client.audit.runs(runID ? { runID } : {})).items
  const settled = async () => (await ctx.admin.client.audit.config({ type: "config.run.write_settled" })).items
  return { ctx, run, childID, write: write!, sessionID: upload.sessionID, facts, settled }
}

describe("run facts", () => {
  test("remain after the chat is deleted, without any of its text", async () => {
    const { ctx, run, childID, write, sessionID, facts } = await chat()
    const before = await facts()
    await ctx.requester.client.session.remove(sessionID)

    await expect(ctx.requester.client.run.get(run.id)).rejects.toThrow()
    await expect(ctx.requester.client.run.get(childID)).rejects.toThrow()
    const after = await facts()
    expect(after).toEqual(before)
    const [parent] = await facts(run.id)
    expect(parent).toMatchObject({
      revision: 1,
      sessionID,
      agentID: ctx.agent.id,
      userID: run.userID,
      accountID: run.userID,
      workClass: "interactive",
      origin: { kind: "api" },
      status: "completed",
      target: { kind: "version", number: 1 },
      usage: { total: expect.any(Number) },
    })
    expect(parent!.actions.map((action) => action.tool)).toEqual(
      expect.arrayContaining(["task", "unknown", ExpenseReview.TICKET_TOOL, "write_file"]),
    )
    expect(parent!.approvals).toEqual([
      expect.objectContaining({ status: "resolved", decidedBy: run.userID, tool: ExpenseReview.TICKET_TOOL }),
    ])
    expect(parent!.writes.find((found) => found.id === write.id)).toMatchObject({ state: "unknown" })
    expect((await facts(childID))[0]).toMatchObject({ parentRunID: run.id, actions: [{ outcome: "ok" }] })
    const text = JSON.stringify(after)
    for (const hidden of [MARKER, "supplies", "Read the limit", "receipt", ExpenseReview.PROMPT])
      expect(text).not.toContain(hidden)
  })

  test("get a new revision and an audit record when a write is settled later", async () => {
    const { ctx, run, write, sessionID, facts, settled } = await chat()
    await ctx.requester.client.run.review(run.id, write.id, { outcome: "applied", reference: MARKER })

    const revisions = await facts(run.id)
    expect(revisions.map((fact) => fact.revision)).toEqual([1, 2])
    expect(revisions[0]!.writes.find((found) => found.id === write.id)!.reconciliation).toBeUndefined()
    expect(revisions[1]!.writes.find((found) => found.id === write.id)).toMatchObject({
      state: "unknown",
      reconciliation: { outcome: "applied", source: "person", by: run.userID },
    })
    expect(await settled()).toEqual([expect.objectContaining({ target: run.id, actor: run.userID, version: 2 })])

    await ctx.requester.client.session.remove(sessionID)
    expect(await facts(run.id)).toEqual(revisions)
    expect(JSON.stringify(revisions)).not.toContain(MARKER)
  })

  test("keep the outcome unknown when the chat is deleted first", async () => {
    const { ctx, run, write, sessionID, facts, settled } = await chat()
    await ctx.requester.client.session.remove(sessionID)
    await expect(ctx.requester.client.run.review(run.id, write.id, { outcome: "not_applied" })).rejects.toThrow()

    const [fact, ...more] = await facts(run.id)
    expect(more).toEqual([])
    const kept = fact!.writes.find((found) => found.id === write.id)!
    expect(kept.state).toBe("unknown")
    expect(kept.reconciliation).toBeUndefined()
    expect(await settled()).toEqual([])
  })

  test("are read by admins only", async () => {
    const ctx = await ExpenseReview.start([])
    cleanup.push(ctx.close)
    await expect(ctx.requester.client.audit.runs()).rejects.toMatchObject({ status: 403 })
  })
})
