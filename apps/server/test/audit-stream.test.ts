/** AGE-108: one numbered stream of audit records, searched, pulled, and read with a token that can do nothing else. */
import { afterEach, expect, test } from "bun:test"
import type { ScriptedModel } from "@xone/agent/model/scripted"
import type { AuditStream } from "@xone/contracts/audit-stream"
import { Client } from "@xone/contracts/client"

import { Policy } from "../src/auth/policy"
import { tokenFor, userSession } from "./lib/client"
import { ExpenseReview } from "./lib/expense-review"

const { turns } = ExpenseReview

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((stop) => stop()))
})

async function start(script: ScriptedModel.Reply[] = []) {
  const ctx = await ExpenseReview.start(script)
  cleanup.push(ctx.close)
  return ctx
}

test("one approved write can be followed from who started it to who approved it and the result", async () => {
  const ctx = await start([
    ...turns.lookup(),
    turns.ticket(),
    turns.report(),
    turns.say("Done."),
    { text: "Done.", calls: [{ name: "submit_result", arguments: ExpenseReview.RESULT }] },
  ])
  const run = await ctx.requester.client.run.create({ task: "Review it.", ...(await ctx.upload()) })
  await ctx.follow(run.id, { reply: "once" })

  const { items } = await ctx.admin.client.audit.stream({ runID: run.id, after: 0 })
  const write = items.find((item) => item.category === "write")!
  expect(write).toMatchObject({ target: ExpenseReview.TICKET_TOOL, result: "ok", actor: run.userID })
  const approval = items.find((item) => item.category === "approval")!
  expect(approval).toMatchObject({
    action: "approval.resolved",
    actor: run.userID,
    target: ExpenseReview.TICKET_TOOL,
    result: "ok",
    detail: { askedFor: run.userID },
  })
  const call = items.find((item) => item.category === "tool_call" && item.detail.effectID === write.detail.effectID)
  expect(call).toMatchObject({ actor: run.userID, account: run.userID, result: "ok" })
  expect(items.find((item) => item.category === "run")).toMatchObject({ actor: run.userID, result: "ok" })
  expect(JSON.stringify(items)).not.toContain("Review it.")

  const search = await ctx.admin.client.audit.stream({ category: "write", target: ExpenseReview.TICKET_TOOL })
  expect(search.items.map((item) => item.seq)).toEqual([write.seq])
})

test("pulling in small pages while records arrive misses nothing and repeats nothing", async () => {
  const ctx = await start()
  const seen: AuditStream.Record[] = []
  let after = 0
  const pull = async () => {
    const page = await ctx.admin.client.audit.stream({ after, limit: 2 })
    seen.push(...page.items)
    after = page.next as number
    return page.items.length
  }
  for (let round = 0; round < 5; round++) {
    await tokenFor(ctx.url, ctx.admin.account.email, ctx.admin.password)
    await pull()
  }
  while (await pull()) {}

  const { items } = await ctx.admin.client.audit.stream({ after: 0, limit: 1000 })
  expect(seen.map((item) => item.seq)).toEqual(items.map((item) => item.seq))
  expect(new Set(seen.map((item) => item.seq)).size).toBe(seen.length)

  const first = await ctx.admin.client.audit.stream({ limit: 3 })
  const older = await ctx.admin.client.audit.stream({ limit: 1000, before: first.next as string })
  expect([...first.items, ...older.items].map((item) => item.seq).toSorted()).toEqual(
    items.map((item) => item.seq).toSorted(),
  )
})

test("an audit-only token reads the stream and is refused on every other route", async () => {
  const ctx = await start()
  const token = await tokenFor(ctx.url, ctx.admin.account.email, ctx.admin.password, ["audit"])
  const reader = Client.create({ baseUrl: ctx.url, token })
  expect((await reader.audit.stream({ after: 0 })).items.length).toBeGreaterThan(0)

  const refused = await Promise.all(
    Policy.all()
      .filter((route) => Policy.MATRIX[route.key] !== "public" && route.key !== "audit.stream")
      .map(async (route) => {
        const response = await fetch(`${ctx.url}${route.path.replaceAll(/:[A-Za-z]+/g, "x")}`, {
          method: route.method,
          headers: { authorization: `Bearer ${token}` },
        })
        await response.body?.cancel()
        return { route: route.key, status: response.status }
      }),
  )
  expect(refused.filter((item) => item.status !== 403 && item.status !== 401)).toEqual([])

  expect((await ctx.admin.client.audit.config()).items.length).toBeGreaterThan(0)
  expect((await ctx.admin.client.audit.auth()).items.length).toBeGreaterThan(0)
  await expect(ctx.requester.client.audit.stream()).rejects.toMatchObject({ status: 403 })
  const bob = await userSession(ctx.url, ctx.identity, { email: "bob@example.test" })
  await expect(bob.client.token.create({ name: "mine", scopes: ["audit"] })).rejects.toMatchObject({ status: 403 })
})
