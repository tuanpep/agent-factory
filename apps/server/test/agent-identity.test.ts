/** AGE-115: a shared agent can act with its own account and its own connections. */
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
import { ConnectionStore } from "@xone/builder/connection-store"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { RegistryStore } from "@xone/builder/registry-store"
import { SecretStore } from "@xone/builder/secret-store"
import { ToolboxStore } from "@xone/builder/toolbox-store"
import { McpEndpoint } from "@xone/contracts/mcp-endpoint"
import { Run } from "@xone/contracts/run"
import { Toolbox } from "@xone/contracts/toolbox"

import { Server } from "../src/server"
import { CERT, KEY } from "./fixtures/tls"
import { adminSession } from "./lib/client"
import { enableMcp } from "./lib/mcp"

process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((stop) => stop()))
})

const KEYRING = { active: "k1", keys: { k1: Buffer.alloc(32, 7).toString("base64") } }

function ordersApi() {
  const seen: (string | null)[] = []
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    tls: { cert: CERT, key: KEY },
    fetch(request) {
      const url = new URL(request.url)
      if (!url.pathname.startsWith("/orders/")) return new Response("not found", { status: 404 })
      seen.push(request.headers.get("authorization"))
      return Response.json({ id: url.pathname.slice("/orders/".length), status: "paid" })
    },
  })
  cleanup.push(() => server.stop(true))
  return { url: `https://127.0.0.1:${server.port}`, seen }
}

async function setup(script: ScriptedModel.Reply[]) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-agent-identity-"))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const identity = IdentityStore.memory()
  const application = await Server.compose(config, {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    agentRecords: AgentRecordStore.memory(),
    toolboxes: ToolboxStore.memory(),
    connections: ConnectionStore.memory(),
    secretStore: SecretStore.memory(),
    identity,
    secretKeyring: KEYRING,
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
    runs: Store.memory(),
    model: ScriptedModel.create(script).model,
  })
  const app = application.builder
  await app.settings.update({
    ...app.settings.get(),
    permission: { "*": "allow" },
    egress: { approvedInternalHosts: ["127.0.0.1"] },
  })
  const server = Server.listen(application, { port: 0 })
  cleanup.push(
    () => server.stop(true),
    () => app.close(),
    () => rm(directory, { recursive: true, force: true }),
  )
  const admin = await adminSession(server.url.origin, identity)
  return { app, identity, admin, url: server.url.origin }
}

async function publishReader(
  ctx: Awaited<ReturnType<typeof setup>>,
  api: string,
  name: string,
  auth: "agent" | "per-user",
) {
  const parsed = new URL(api)
  const box = await ctx.admin.client.toolbox.create(
    Toolbox.Input.parse({
      name,
      description: "Read orders.",
      category: "travel",
      prefix: name,
      enabled: true,
      auth: [{ id: "orders_auth", type: "bearer", hosts: [parsed.host], scheme: "https" }],
      sources: [
        {
          type: "api",
          id: "orders-api",
          name: "Orders API",
          baseUrl: api,
          credentials: [],
          allowHosts: [parsed.hostname],
          limits: { rateLimitPerMinute: 0, timeoutMs: 5000 },
          operations: [
            {
              name: "get_order",
              description: "Look up one order.",
              method: "GET",
              path: "/orders/{id}",
              parameters: {
                type: "object",
                additionalProperties: false,
                required: ["id"],
                properties: { id: { type: "string" } },
              },
              fixed: { query: {} },
              response: { select: ["id", "status"], maxBytes: 2000 },
              risk: "read",
            },
          ],
        },
      ],
    }),
  )
  const published = await ctx.admin.client.toolbox.publish(box.id, {})
  const agent = await ctx.admin.client.agent.create({
    name,
    description: "Reads orders.",
    prompt: "Read the order.",
    tools: [
      {
        toolbox: box.id,
        version: published.publishedVersion!,
        tools: ["get_order"],
        auth: { orders_auth: auth },
      },
    ],
  })
  await ctx.admin.client.agent.publish(agent.id, {})
  return { box, agent, tool: `${name}_get_order` }
}

async function connect(
  ctx: Awaited<ReturnType<typeof setup>>,
  toolboxID: string,
  scope: "personal" | "agent",
  secret: string,
  agentID?: string,
) {
  const response = await fetch(`${ctx.url}/api/connections`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${ctx.admin.token}`,
      "content-type": "application/json",
      origin: ctx.url,
    },
    body: JSON.stringify({ toolboxID, authSchemeID: "orders_auth", scope, secret, ...(agentID ? { agentID } : {}) }),
  })
  if (!response.ok) throw new Error(`${response.status} ${await response.text()}`)
  return (await response.json()) as { id: string; disabled: boolean; ownerID: string | null }
}

async function finished(ctx: Awaited<ReturnType<typeof setup>>, runID: string) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const run = await ctx.app.engine.store.get(runID)
    if (run && run.status !== "running") return run
    await Bun.sleep(20)
  }
  throw new Error(`Run ${runID} did not finish`)
}

async function start(ctx: Awaited<ReturnType<typeof setup>>, agentID: string, task: string) {
  const run = await ctx.admin.client.run.create({ task, agentID })
  return finished(ctx, run.id)
}

test("an agent call uses only that agent's credential", async () => {
  const api = ordersApi()
  const ctx = await setup([
    { calls: [{ name: "orders_get_order", arguments: { id: "mine" } }] },
    { text: "Mine." },
    { calls: [{ name: "orders_get_order", arguments: { id: "scheduled" } }] },
    { text: "Scheduled." },
    { calls: [{ name: "billing_get_order", arguments: { id: "other" } }] },
    { text: "Other." },
  ])
  const orders = await publishReader(ctx, api.url, "orders", "agent")
  const billing = await publishReader(ctx, api.url, "billing", "agent")

  const before = await ctx.admin.client.agent.record(orders.agent.id)
  expect(before.actsAs).toBe("user")
  expect(before.principalID).toBeNull()
  const switched = await ctx.admin.client.agent.actsAsRecord(orders.agent.id, {
    actsAs: "agent",
    expectedRevision: before.revision,
  })
  expect(switched.actsAs).toBe("agent")
  expect(switched.principalID).toBeTruthy()
  const principalID = switched.principalID!
  const principal = await ctx.identity.user(principalID)
  expect(principal).toMatchObject({ service: true, agentID: orders.agent.id })

  await ctx.app.secrets.put(ctx.admin.account.id, "ADMIN_TOKEN", "admin-secret")
  await ctx.app.secrets.put(ctx.admin.account.id, "ORDERS_TOKEN", "orders-secret")
  await ctx.app.secrets.put(ctx.admin.account.id, "BILLING_TOKEN", "billing-secret")
  await connect(ctx, orders.box.id, "personal", "ADMIN_TOKEN")
  const ordersConnection = await connect(ctx, orders.box.id, "agent", "ORDERS_TOKEN", orders.agent.id)
  expect(ordersConnection.ownerID).toBe(principalID)

  const billingRecord = await ctx.admin.client.agent.record(billing.agent.id)
  await ctx.admin.client.agent.actsAsRecord(billing.agent.id, {
    actsAs: "agent",
    expectedRevision: billingRecord.revision,
  })
  await connect(ctx, billing.box.id, "agent", "BILLING_TOKEN", billing.agent.id)

  // A person is present, and this tool says agent access.
  const interactive = await start(ctx, orders.agent.id, "mine")
  expect(interactive.status).toBe("completed")
  expect(interactive.principalID).toBe(principalID)
  expect(interactive.userID).toBe(ctx.admin.account.id)
  expect(api.seen.at(-1)).toBe("Bearer orders-secret")

  await ctx.admin.client.trigger.create(orders.agent.id, {
    kind: "cron",
    schedule: "* * * * *",
    taskTemplate: "Scheduled order",
    runAs: ctx.admin.account.id,
  })
  const creator = await ctx.identity.user(ctx.admin.account.id)
  await ctx.identity.updateUser({ ...creator!, disabled: true, updatedAt: new Date().toISOString() })
  const due = await ctx.app.triggers.runDue(new Date(Date.now() + 120_000))
  expect(due.started).toHaveLength(1)
  const scheduled = await finished(ctx, due.started[0]!)
  expect(scheduled.status).toBe("completed")
  expect(scheduled.principalID).toBe(principalID)
  expect(scheduled.userID).toBe(ctx.admin.account.id)
  expect(api.seen.at(-1)).toBe("Bearer orders-secret")

  await ctx.identity.updateUser({ ...creator!, disabled: false, updatedAt: new Date().toISOString() })
  const other = await start(ctx, billing.agent.id, "other")
  expect(other.status).toBe("completed")
  expect(api.seen.at(-1)).toBe("Bearer billing-secret")

  const live = await ctx.admin.client.agent.record(orders.agent.id)
  await ctx.admin.client.agent.suspendRecord(orders.agent.id, {
    reason: "Stop the credential.",
    expectedRevision: live.revision,
  })
  const stopped = await fetch(`${ctx.url}/api/connections/${ordersConnection.id}`, {
    headers: { authorization: `Bearer ${ctx.admin.token}` },
  })
  expect(await stopped.json()).toMatchObject({ disabled: true })

  // Shutting down stops the credential too.
  const billed = await ctx.admin.client.agent.record(billing.agent.id)
  await ctx.admin.client.agent.shutdownRecord(billing.agent.id, {
    reason: "Retired.",
    expectedRevision: billed.revision,
  })
  const connections = await ctx.app.connections.list(ctx.admin.account)
  expect(connections.find((entry) => entry.ownerID === billed.principalID)).toMatchObject({ disabled: true })

  const stored = Run.Info.parse({
    id: "run_old",
    task: "old",
    agentID: orders.agent.id,
    agent: "orders",
    model: "scripted",
    parentRunID: null,
    sessionID: null,
    userID: ctx.admin.account.id,
    status: "completed",
    createdAt: new Date().toISOString(),
    finishedAt: new Date().toISOString(),
    answer: "Done.",
    steps: 1,
    toolCalls: 0,
    toolErrors: 0,
    usage: { input: 0, output: 0, total: 0, cached: 0, cost: 0 },
  })
  expect(stored.principalID).toBeUndefined()
})

test("a scheduled run cannot use a toolbox only its creator can use", async () => {
  const api = ordersApi()
  const ctx = await setup([
    { calls: [{ name: "orders_get_order", arguments: { id: "blocked" } }] },
    { text: "Blocked." },
  ])
  const orders = await publishReader(ctx, api.url, "orders", "per-user")
  const record = await ctx.admin.client.agent.record(orders.agent.id)
  await ctx.admin.client.agent.actsAsRecord(orders.agent.id, {
    actsAs: "agent",
    expectedRevision: record.revision,
  })
  await ctx.app.secrets.put(ctx.admin.account.id, "ADMIN_TOKEN", "admin-secret")
  await connect(ctx, orders.box.id, "personal", "ADMIN_TOKEN")
  await ctx.admin.client.trigger.create(orders.agent.id, {
    kind: "cron",
    schedule: "* * * * *",
    taskTemplate: "Scheduled order",
    runAs: ctx.admin.account.id,
  })
  const due = await ctx.app.triggers.runDue(new Date(Date.now() + 120_000))
  expect(due.started).toHaveLength(1)
  const runID = due.started[0]!
  let waiting = await ctx.admin.client.wait.list(runID)
  for (let attempt = 0; attempt < 100 && waiting.length === 0; attempt++) {
    await Bun.sleep(20)
    waiting = await ctx.admin.client.wait.list(runID)
  }
  expect(waiting).toHaveLength(1)
  expect(waiting[0]?.kind).toBe("connection")
  expect(api.seen).toEqual([])
  await ctx.admin.client.wait.reply(waiting[0]!.id, { action: "rejected" })
  const scheduled = await finished(ctx, runID)
  expect(scheduled.principalID).toBeTruthy()
  expect(api.seen).toEqual([])
})

test("an agent's scheduled run never borrows its creator's connection through a delegated agent", async () => {
  const api = ordersApi()
  const ctx = await setup([
    { calls: [{ name: "task", arguments: { agent: "orders", description: "read", prompt: "read" } }] },
    { calls: [{ name: "orders_get_order", arguments: { id: "borrowed" } }] },
    { text: "Child." },
    { text: "Parent." },
  ])
  const orders = await publishReader(ctx, api.url, "orders", "per-user")
  const spec = await ctx.admin.client.agent.draft(orders.agent.id)
  await ctx.admin.client.agent.saveDraft(orders.agent.id, {
    ...spec.spec,
    mode: "all",
    expectedRevision: spec.revision,
  })
  await ctx.admin.client.agent.publish(orders.agent.id, {})
  const desk = await ctx.admin.client.agent.create({ name: "desk", prompt: "Delegate.", subagents: [orders.agent.id] })
  const record = await ctx.admin.client.agent.record(desk.id)
  await ctx.admin.client.agent.actsAsRecord(desk.id, { actsAs: "agent", expectedRevision: record.revision })
  await ctx.app.secrets.put(ctx.admin.account.id, "ADMIN_TOKEN", "admin-secret")
  await connect(ctx, orders.box.id, "personal", "ADMIN_TOKEN")
  await ctx.admin.client.trigger.create(desk.id, {
    kind: "cron",
    schedule: "* * * * *",
    taskTemplate: "Scheduled order",
    runAs: ctx.admin.account.id,
  })
  const due = await ctx.app.triggers.runDue(new Date(Date.now() + 120_000))
  const runID = due.started[0]!
  // The child either waits for a connection of its own or ends. It never sends the creator's.
  for (let attempt = 0; attempt < 100; attempt++) {
    const [child] = await ctx.app.engine.store.children(runID)
    if (child && (child.status !== "running" || (await ctx.admin.client.wait.list(child.id)).length)) break
    await Bun.sleep(20)
  }
  expect(await ctx.app.engine.store.children(runID)).toHaveLength(1)
  expect(api.seen).toEqual([])
})

test("a call through an agent key never borrows the key owner's connection", async () => {
  const api = ordersApi()
  const ctx = await setup([{ calls: [{ name: "orders_get_order", arguments: { id: "keyed" } }] }, { text: "Done." }])
  await enableMcp(ctx.app)
  const orders = await publishReader(ctx, api.url, "orders", "per-user")
  const record = await ctx.admin.client.agent.record(orders.agent.id)
  await ctx.admin.client.agent.actsAsRecord(orders.agent.id, { actsAs: "agent", expectedRevision: record.revision })
  await ctx.app.secrets.put(ctx.admin.account.id, "ADMIN_TOKEN", "admin-secret")
  await connect(ctx, orders.box.id, "personal", "ADMIN_TOKEN")
  const key = await ctx.admin.client.agentKey.create(orders.agent.id, { name: "CI" })
  const post = async (body: object, session?: string) => {
    const response = await fetch(`${ctx.url}/api/mcp`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${key.key}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...(session ? { "mcp-session-id": session } : {}),
      },
      body: JSON.stringify({ jsonrpc: "2.0", ...body }),
    })
    return { session: response.headers.get("mcp-session-id") ?? undefined, text: await response.text() }
  }
  const { session } = await post({
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } },
  })
  await post({ method: "notifications/initialized" }, session)
  await post(
    { id: 2, method: "tools/call", params: { name: McpEndpoint.toolName("orders"), arguments: { task: "keyed" } } },
    session,
  )
  for (let attempt = 0; attempt < 100; attempt++) {
    const [run] = await ctx.app.engine.store.list(1)
    if (run && (run.status !== "running" || (await ctx.admin.client.wait.list(run.id)).length)) break
    await Bun.sleep(20)
  }
  expect(await ctx.app.engine.store.list(1)).toHaveLength(1)
  expect(api.seen).toEqual([])
})
