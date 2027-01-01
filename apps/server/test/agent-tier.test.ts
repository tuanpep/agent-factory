/** AGE-126: what a risk tier holds a live agent to. */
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
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { RegistryStore } from "@xone/builder/registry-store"
import { SecretStore } from "@xone/builder/secret-store"
import { ToolboxStore } from "@xone/builder/toolbox-store"
import { Id } from "@xone/contracts/id"
import { Toolbox } from "@xone/contracts/toolbox"

import { Server } from "../src/server"
import { CERT, KEY } from "./fixtures/tls"
import { adminSession } from "./lib/client"

process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  for (const stop of cleanup.splice(0).reverse()) await stop()
})

const TOOL = "orders_add_order"
const saved = (agentID: string) => ({
  id: Id.create("permission"),
  agentID,
  tool: TOOL,
  pattern: "*",
  action: "allow" as const,
  createdAt: new Date().toISOString(),
})
const write = (id: string) => ({ calls: [{ name: TOOL, arguments: { id } }] })

async function setup(script: ScriptedModel.Reply[]) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-agent-tier-"))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const identity = IdentityStore.memory()
  const runs = Store.memory()
  const stores = {
    // The agent is released by a second person below, then the tier tests run enforced.
    newInstallMode: "observe" as const,
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    agentRecords: AgentRecordStore.memory(),
    toolboxes: ToolboxStore.memory(),
    secretStore: SecretStore.memory(),
    identity,
    files,
    // A lease that lapses at once, so the next process takes the run over without waiting.
    runs: { ...runs, heartbeat: (owner: string) => runs.heartbeat(owner, 0) },
  }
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
  /** One server process over the shared stores. */
  const boot = async (replies: ScriptedModel.Reply[]) => {
    const application = await Server.compose(config, {
      ...stores,
      artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
      model: ScriptedModel.create(replies).model,
    })
    cleanup.push(() => application.builder.close())
    return application
  }
  const application = await boot(script)
  const app = application.builder
  await app.settings.update({
    ...app.settings.get(),
    permission: { "*": "allow" },
    egress: { approvedInternalHosts: ["127.0.0.1"] },
  })
  const server = Server.listen(application, { port: 0 })
  cleanup.push(() => server.stop(true))
  const admin = await adminSession(server.url.origin, identity)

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
          operations: [
            {
              name: "add_order",
              description: "Add an order.",
              method: "POST",
              path: "/orders/{id}",
              parameters: {
                type: "object",
                additionalProperties: false,
                required: ["id"],
                properties: { id: { type: "string" } },
              },
              fixed: { query: {} },
              response: { maxBytes: 2000 },
              risk: "write",
            },
          ],
        },
      ],
    }),
  )
  const published = await admin.client.toolbox.publish(box.id, {})
  const agent = await admin.client.agent.create({
    name: "orders",
    prompt: "Add orders.",
    permission: { [TOOL]: "allow" },
    tools: [{ toolbox: box.id, version: published.publishedVersion!, tools: ["add_order"] }],
    ownerID: admin.account.id,
    purpose: "Add orders.",
  })
  const second = { id: Id.create("user"), email: "second@example.test", name: "Second", role: "admin" as const }
  const release = (version: number) => app.approvals.approve(`${agent.id}.${version}`, {}, second)
  await release(1)
  await app.settings.update({ ...app.settings.get(), governance: { mode: "enforce" } })
  const tier = async (riskTier: "read-only" | "assisted") => {
    const record = await admin.client.agent.record(agent.id)
    return admin.client.agent.tierRecord(agent.id, { riskTier, expectedRevision: record.revision })
  }
  return { app, admin, agent, written, tier, release, boot, runs: stores.runs }
}

async function until<T>(read: () => Promise<T | undefined>): Promise<T> {
  for (let attempt = 0; attempt < 300; attempt++) {
    const value = await read()
    if (value !== undefined) return value
    await Bun.sleep(10)
  }
  throw new Error("Timed out")
}

type Context = Awaited<ReturnType<typeof setup>>
const asked = (ctx: Context, runID: string, not?: string) =>
  until(async () => (await ctx.admin.client.wait.list(runID)).find((wait) => wait.id !== not))
const ended = (ctx: Context, runID: string) =>
  until(async () => {
    const run = await ctx.runs.get(runID)
    return run && run.status !== "running" ? run : undefined
  })

test("a write asks despite platform, agent, saved and run-wide always rules", async () => {
  const ctx = await setup([write("one"), write("two"), { text: "Done." }])
  await ctx.tier("assisted")
  await ctx.runs.saveRule(saved(ctx.agent.id))
  const run = await ctx.admin.client.run.create({ task: "add", agentID: ctx.agent.id })
  const first = await asked(ctx, run.id)
  expect(ctx.written).toEqual([])
  await ctx.admin.client.wait.reply(first.id, { action: "always", data: { remember: true } })
  const second = await asked(ctx, run.id, first.id)
  expect(ctx.written).toEqual(["/orders/one"])
  await ctx.admin.client.wait.reply(second.id, { action: "reject" })
  await ended(ctx, run.id)
  expect(ctx.written).toEqual(["/orders/one"])
})

test("the observe report names an agent whose write runs unasked only because of a saved rule", async () => {
  const ctx = await setup([])
  await ctx.app.settings.update({ ...ctx.app.settings.get(), governance: { mode: "observe" } })
  const record = await ctx.admin.client.agent.record(ctx.agent.id)
  const draft = await ctx.admin.client.agent.draft(ctx.agent.id)
  await ctx.admin.client.agent.saveDraft(ctx.agent.id, {
    ...draft.spec,
    permission: { [TOOL]: "ask" },
    expectedRevision: draft.revision,
  })
  await ctx.admin.client.agent.publish(ctx.agent.id, {})
  const report = async () =>
    (await ctx.admin.client.agent.tierObserve()).find((row) => row.agentID === record.agentID)?.changes
  expect(await report()).toEqual([])
  await ctx.runs.saveRule(saved(ctx.agent.id))
  expect(await report()).toEqual([{ tool: TOOL, from: "allow", to: "ask" }])
})

test("tightening a tier stops a write a running agent is still waiting on", async () => {
  const ctx = await setup([write("one"), { text: "Done." }])
  await ctx.tier("assisted")
  const run = await ctx.admin.client.run.create({ task: "add", agentID: ctx.agent.id })
  const wait = await asked(ctx, run.id)
  await ctx.tier("read-only")
  await ctx.admin.client.wait.reply(wait.id, { action: "once" })
  await ended(ctx, run.id)
  expect(ctx.written).toEqual([])
})

test("loosening a tier waits for a release", async () => {
  const ctx = await setup([write("one"), { text: "No." }, write("two"), { text: "Done." }])
  await ctx.tier("read-only")
  expect(await ctx.tier("assisted")).toMatchObject({ riskTier: "assisted", liveTier: "read-only" })
  const held = await ctx.admin.client.run.create({ task: "add", agentID: ctx.agent.id })
  await ended(ctx, held.id)
  expect(await ctx.admin.client.wait.list(held.id)).toEqual([])
  expect(ctx.written).toEqual([])

  await ctx.admin.client.agent.publish(ctx.agent.id, {})
  expect(await ctx.admin.client.agent.record(ctx.agent.id)).toMatchObject({ liveTier: "assisted" })
  const released = await ctx.admin.client.run.create({ task: "add", agentID: ctx.agent.id })
  await ctx.admin.client.wait.reply((await asked(ctx, released.id)).id, { action: "once" })
  await ended(ctx, released.id)
  expect(ctx.written).toEqual(["/orders/two"])
})

test("a run continued after a restart still asks before a write somebody saved an always for", async () => {
  const ctx = await setup([write("one")])
  await ctx.tier("assisted")
  const run = await ctx.admin.client.run.create({ task: "add", agentID: ctx.agent.id })
  const first = await asked(ctx, run.id)
  await ctx.runs.saveRule(saved(ctx.agent.id))
  await ctx.app.close()

  const next = await ctx.boot([write("two"), { text: "Done." }])
  expect(await next.builder.engine.recover({ resume: true })).toMatchObject({ resumed: [run.id] })
  const server = Server.listen(next, { port: 0 })
  cleanup.push(() => server.stop(true))
  const admin = await adminSession(server.url.origin, next.identity, { email: "second@example.test" })
  await admin.client.wait.reply((await asked({ ...ctx, admin }, run.id)).id, { action: "once" })
  const second = await until(async () => (await admin.client.wait.list(run.id)).find((wait) => wait.id !== first.id))
  expect(ctx.written).toEqual(["/orders/one"])
  await admin.client.wait.reply(second.id, { action: "reject" })
})
