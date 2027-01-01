/** AGE-143: an action earns the right to run unasked, and loses it. AGE-144: test budget, forecast and portfolio. */
import { afterEach, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentRecordStore } from "@xone/builder/agent-record-store"
import { AgentStore } from "@xone/builder/agent-store"
import { Artifacts } from "@xone/builder/artifacts"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { AuditStore } from "@xone/builder/audit-store"
import { AutonomyStore } from "@xone/builder/autonomy-store"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { RegistryStore } from "@xone/builder/registry-store"
import { SecretStore } from "@xone/builder/secret-store"
import { TestSpendStore } from "@xone/builder/test-spend-store"
import { ToolboxStore } from "@xone/builder/toolbox-store"
import { Toolbox } from "@xone/contracts/toolbox"

import { Server } from "../src/server"
import { CERT, KEY } from "./fixtures/tls"
import { adminSession } from "./lib/client"

process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  for (const stop of cleanup.splice(0).reverse()) await stop()
})

const ADD = "orders_add_order"
const DROP = "orders_drop_order"
const write = (id: string) => ({ calls: [{ name: ADD, arguments: { id } }] })
const operation = (name: string, method: "POST" | "DELETE", risk: "write" | "destructive") => ({
  name,
  description: `${name}.`,
  method,
  path: "/orders/{id}",
  parameters: {
    type: "object" as const,
    additionalProperties: false,
    required: ["id"],
    properties: { id: { type: "string" as const } },
  },
  fixed: { query: {} },
  response: { maxBytes: 2000 },
  risk,
})

async function setup(script: ScriptedModel.Reply[]) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-autonomy-"))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const identity = IdentityStore.memory()
  const written: string[] = []
  const api = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    tls: { cert: CERT, key: KEY },
    async fetch(request) {
      written.push(new URL(request.url).pathname)
      return Response.json({ ok: true })
    },
  })
  cleanup.push(
    () => rm(directory, { recursive: true, force: true }),
    () => api.stop(true),
  )
  const application = await Server.compose(config, {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    agentRecords: AgentRecordStore.memory(),
    autonomy: AutonomyStore.memory(),
    testSpend: TestSpendStore.memory(),
    audit: AuditStore.memory(),
    toolboxes: ToolboxStore.memory(),
    secretStore: SecretStore.memory(),
    identity,
    files,
    runs: Store.memory(),
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
    model: ScriptedModel.create(script).model,
  })
  const app = application.builder
  cleanup.push(() => app.close())
  await app.settings.update({
    ...app.settings.get(),
    permission: { "*": "allow" },
    egress: { approvedInternalHosts: ["127.0.0.1"] },
  })
  const server = Server.listen(application, { port: 0 })
  cleanup.push(() => server.stop(true))
  const admin = await adminSession(server.url.origin, identity)
  const second = await adminSession(server.url.origin, identity, { email: "second@example.test" })

  const box = await admin.client.toolbox.create(
    Toolbox.Input.parse({
      name: "orders",
      description: "Orders.",
      category: "travel",
      prefix: "orders",
      enabled: true,
      sources: [
        {
          type: "api",
          id: "orders-api",
          name: "Orders API",
          baseUrl: `https://127.0.0.1:${api.port}`,
          credentials: [],
          allowHosts: ["127.0.0.1"],
          limits: { rateLimitPerMinute: 0, timeoutMs: 5000 },
          operations: [operation("add_order", "POST", "write"), operation("drop_order", "DELETE", "destructive")],
        },
      ],
    }),
  )
  const published = await admin.client.toolbox.publish(box.id, {})
  const enable = async (autonomy: boolean) =>
    app.settings.update({
      ...app.settings.get(),
      governance: {
        mode: "enforce",
        ...(autonomy
          ? { autonomy: { enabled: true, minApprovals: 2, minRuns: 2, maxReversals: 0, windowDays: 30 } }
          : {}),
      },
    })
  /** An agent released by the second admin, in tier 2 unless asked otherwise. */
  const release = async (autonomy: boolean) => {
    await enable(autonomy)
    const agent = await admin.client.agent.create({
      name: "orders",
      prompt: "Add orders.",
      permission: { [ADD]: "allow", [DROP]: "allow" },
      tools: [{ toolbox: box.id, version: published.publishedVersion!, tools: ["add_order", "drop_order"] }],
      ownerID: admin.account.id,
      purpose: "Add orders.",
    })
    await app.approvals.approve(`${agent.id}.1`, {}, { ...second.account, name: "Second", role: "admin" })
    const record = await admin.client.agent.record(agent.id)
    await admin.client.agent.tierRecord(agent.id, { riskTier: "assisted", expectedRevision: record.revision })
    await admin.client.agent.publish(agent.id, {})
    return agent
  }
  return { app, admin, second, written, release, enable, identity }
}

type Context = Awaited<ReturnType<typeof setup>>

async function until<T>(read: () => Promise<T | undefined | false>): Promise<T> {
  for (let attempt = 0; attempt < 300; attempt++) {
    const value = await read()
    if (value !== undefined && value !== false) return value
    await Bun.sleep(10)
  }
  throw new Error("Timed out")
}

/** Starts a run, approves what it asks, and answers whether it asked. */
async function order(ctx: Context, agentID: string) {
  const run = await ctx.admin.client.run.create({ task: "add", agentID })
  const asked = await until(async () => {
    const [wait] = await ctx.admin.client.wait.list(run.id)
    if (wait) return { wait }
    return (await ctx.admin.client.run.get(run.id)).status !== "running" && { wait: undefined }
  })
  if (asked.wait) await ctx.admin.client.wait.reply(asked.wait.id, { action: "once" })
  await until(async () => (await ctx.admin.client.run.get(run.id)).status !== "running")
  return { runID: run.id, asked: asked.wait !== undefined }
}

const done = { text: "Done." }

test("with earned autonomy off, nothing changes and no grant can be made", async () => {
  const ctx = await setup([write("one"), done])
  const agent = await ctx.release(false)
  expect(await ctx.admin.client.agent.record(agent.id)).toMatchObject({ state: "active" })
  expect((await order(ctx, agent.id)).asked).toBe(true)
  const status = await ctx.admin.client.autonomy.status(agent.id)
  expect(status.enabled).toBe(false)
  expect(status.actions.find((item) => item.tool === ADD)?.blockers).toContain("disabled")
  await expect(ctx.second.client.autonomy.grant(agent.id, { tool: ADD })).rejects.toThrow()
})

test("probation, then one proven action runs unasked until a reversal takes the right back", async () => {
  const ctx = await setup(["a", "b", "c", "d"].flatMap((id) => [write(id), done]))
  const agent = await ctx.release(true)
  expect(await ctx.admin.client.agent.record(agent.id)).toMatchObject({ state: "probation" })

  // Too little history: neither probation nor the question can be lifted.
  await expect(ctx.second.client.autonomy.graduate(agent.id)).rejects.toThrow()
  expect((await order(ctx, agent.id)).asked).toBe(true)
  await expect(ctx.second.client.autonomy.grant(agent.id, { tool: ADD })).rejects.toThrow()
  const kept = await order(ctx, agent.id)
  expect(kept.asked).toBe(true)

  // The owner may not decide about their own agent.
  await expect(ctx.admin.client.autonomy.graduate(agent.id)).rejects.toThrow()
  expect(await ctx.second.client.autonomy.graduate(agent.id)).toMatchObject({ state: "active" })

  const before = await ctx.admin.client.autonomy.status(agent.id)
  expect(before.actions.find((item) => item.tool === ADD)).toMatchObject({ approved: 2, blockers: [] })
  expect(before.actions.find((item) => item.tool === DROP)?.blockers).toContain("destructive")
  await expect(ctx.second.client.autonomy.grant(agent.id, { tool: DROP })).rejects.toThrow()

  await ctx.second.client.autonomy.grant(agent.id, { tool: ADD })
  expect((await order(ctx, agent.id)).asked).toBe(false)
  expect(ctx.written).toEqual(["/orders/a", "/orders/b", "/orders/c"])

  await ctx.admin.client.autonomy.report(agent.id, { runID: kept.runID, tool: ADD, reason: "Wrong order." })
  expect((await order(ctx, agent.id)).asked).toBe(true)
  const after = await ctx.admin.client.autonomy.status(agent.id)
  expect(after.grants).toEqual([expect.objectContaining({ tool: ADD, revokedFor: "reversals" })])
  expect(after.actions.find((item) => item.tool === ADD)?.blockers).toEqual(["history", "reversals"])
  const audit = await ctx.admin.client.audit.config({ target: agent.id })
  expect(audit.items.map((item) => item.type)).toEqual(
    expect.arrayContaining([
      "config.agent.probation_passed",
      "config.agent.autonomy_granted",
      "config.agent.action_reversed",
      "config.agent.autonomy_revoked_reversals",
    ]),
  )
  expect(after.grants[0]!.id.startsWith("aug_")).toBe(true)
})

test("tests stop at the test budget, forecast the release and stay out of the agent's own spend", async () => {
  const usage = { input: 10, output: 5, total: 15, cost: 1 }
  const call = { calls: [{ name: ADD, arguments: { id: "t" } }], usage }
  const ctx = await setup([{ text: "Real.", usage }, { text: "Test.", usage }, call, { text: "Never.", usage }])
  const agent = await ctx.release(false)
  await order(ctx, agent.id)
  const testCase = await ctx.admin.client.agentTest.create(agent.id, {
    name: "smoke",
    task: "add",
    assertions: [{ type: "finished_ok" }],
  })
  const run = () =>
    ctx.admin.client.agentTest.run(agent.id, { caseID: testCase.id, candidate: { agent: { version: 1 } } })
  const budget = (daily: number) =>
    ctx.app.settings.update({ ...ctx.app.settings.get(), quotas: { user: {}, agent: {}, tests: { daily } } })

  expect((await run()).status).toBe("passed")
  // The next trial starts with half a dollar left and stops before its second model call.
  await budget(1.5)
  expect(await run()).toMatchObject({ status: "failed", error: "The test budget is used up" })
  // Nothing left: no trial starts.
  expect(await run()).toMatchObject({ status: "error", error: "The test budget is used up" })

  const spend = await ctx.admin.client.spend.get()
  expect(spend.agents.find((row) => row.id === agent.id)?.spent.month).toBe(1)
  const costs = await ctx.admin.client.portfolio.costs(agent.id)
  expect(costs.versions.find((item) => item.version === 1)).toMatchObject({
    forecastPerRun: 1,
    testRuns: 2,
    actualPerRun: 1,
    actualRuns: 1,
  })
  const report = await ctx.admin.client.portfolio.get({ days: 30 })
  expect(report.testCost).toBe(2)
  expect(report.rows.find((row) => row.agentID === agent.id)).toMatchObject({
    adoption: { people: 1, runs: 1 },
    quality: { completed: 1 },
    value: { cost: 1, costPerCompletedRun: 1 },
  })
})
