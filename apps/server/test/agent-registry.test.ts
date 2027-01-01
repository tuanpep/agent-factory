/** AGE-111: every agent on one admin page, and MCP or A2A switched off for one of them. */
import { afterEach, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentStore } from "@xone/builder/agent-store"
import { Artifacts } from "@xone/builder/artifacts"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { RegistryStore } from "@xone/builder/registry-store"
import { SecretStore } from "@xone/builder/secret-store"
import { Api } from "@xone/contracts/api"
import { AgentRegistry } from "@xone/contracts/agent-registry"
import { McpEndpoint } from "@xone/contracts/mcp-endpoint"

import { Server } from "../src/server"
import { adminSession, userSession } from "./lib/client"
import { enableMcp } from "./lib/mcp"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((stop) => stop()))
})

async function setup() {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-agent-registry-"))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const identity = IdentityStore.memory()
  const agents = AgentStore.memory()
  const application = await Server.compose(config, {
    newInstallMode: "observe",
    agents,
    registry: RegistryStore.memory(),
    secretStore: SecretStore.memory(),
    identity,
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
    runs: Store.memory(),
    model: ScriptedModel.create(
      Array.from({ length: 5 }, () => ({
        text: "Done.",
        usage: { input: 10, output: 5, total: 15, cached: 0, cost: 0.25 },
      })),
    ).model,
  })
  await enableMcp(application.builder)
  const settings = application.builder.settings.get()
  await application.builder.settings.update({ ...settings, a2aServer: { ...settings.a2aServer, enabled: true } })
  const server = Server.listen(application, { port: 0 })
  cleanup.push(
    () => server.stop(true),
    () => application.builder.close(),
    () => rm(directory, { recursive: true, force: true }),
  )
  const url = server.url.origin
  const admin = await adminSession(url, identity)
  const create = (name: string) => admin.client.agent.create({ name, description: `Does ${name}.`, prompt: "Work." })
  return { url, identity, admin, agents, create, app: application.builder }
}

type Ctx = Awaited<ReturnType<typeof setup>>

const post = (ctx: Ctx, path: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(`${ctx.url}${path}`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${ctx.admin.token}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...headers,
    },
    body: JSON.stringify(body),
  })

async function mcpTools(ctx: Ctx) {
  const initialized = await post(ctx, "/api/mcp", {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } },
  })
  const session = initialized.headers.get("mcp-session-id")!
  await initialized.text()
  const send = async (id: number, method: string, params?: object) => {
    const response = await post(
      ctx,
      "/api/mcp",
      { jsonrpc: "2.0", id, method, ...(params ? { params } : {}) },
      { "mcp-session-id": session },
    )
    const text = await response.text()
    const data = text
      .split("\n")
      .filter((line) => line.startsWith("data: "))
      .at(-1)
    return JSON.parse(data ? data.slice(6) : text).result
  }
  await post(ctx, "/api/mcp", { jsonrpc: "2.0", method: "notifications/initialized" }, { "mcp-session-id": session })
  return {
    names: async () => ((await send(2, "tools/list")).tools as { name: string }[]).map((tool) => tool.name),
    call: (name: string) => send(3, "tools/call", { name, arguments: { task: "hi" } }),
  }
}

test("one row for each stored agent, with spend equal to the usage report", async () => {
  const ctx = await setup()
  const first = await ctx.create("orders")
  await ctx.create("billing")
  const run = await ctx.admin.client.run.create({ task: "hi", agentID: first.id })
  while ((await ctx.admin.client.run.get(run.id)).status === "running") await Bun.sleep(10)

  const report = await ctx.admin.client.agent.registry()
  expect(report.items.map((row) => row.agentID).toSorted()).toEqual(
    (await ctx.agents.list()).map((agent) => agent.id).toSorted(),
  )
  const usage = await ctx.admin.client.usage.get({ groupBy: "agent", since: report.since })
  const row = report.items.find((item) => item.agentID === first.id)!
  expect(row.spendMonth).toBe(usage.rows.find((item) => item.key === first.id)!.usage.cost)
  expect(row.spendMonth).toBeGreaterThan(0)
  expect(row.ownerName).toBe(ctx.admin.account.name)
  expect(row.lastUsedAt).not.toBeNull()
  expect(Date.now() - Date.parse(row.createdAt)).toBeLessThan(60_000)
})

test("filters pick out ownerless, disabled, unconfirmed, paused and unused agents", async () => {
  const ctx = await setup()
  const agent = await ctx.create("orders")
  const ada = await userSession(ctx.url, ctx.identity, { email: "ada@example.test", name: "Ada" })
  const record = await ctx.admin.client.agent.record(agent.id)
  await ctx.admin.client.agent.updateRecord(agent.id, {
    ownerID: ada.account.id,
    expectedRevision: record.revision,
  })
  const row = async () => (await ctx.admin.client.agent.registry()).items[0]!
  expect(AgentRegistry.matches(await row(), "unconfirmed", new Date())).toBe(true)
  expect(AgentRegistry.matches(await row(), "noOwner", new Date())).toBe(false)
  expect(AgentRegistry.matches(await row(), "unused", new Date())).toBe(false)
  expect(AgentRegistry.matches(await row(), "unused", new Date(Date.now() + 91 * 86_400_000))).toBe(true)
  const account = (await ctx.identity.user(ada.account.id))!
  await ctx.identity.updateUser({ ...account, disabled: true })
  expect(AgentRegistry.matches(await row(), "disabledOwner", new Date())).toBe(true)
})

test("a person who is not an admin is refused", async () => {
  const ctx = await setup()
  const agent = await ctx.create("orders")
  const bob = await userSession(ctx.url, ctx.identity, { email: "bob@example.test" })
  await expect(bob.client.agent.registry()).rejects.toMatchObject({ status: 403 })
  await expect(bob.client.agent.exposureRecord(agent.id, { mcp: false, expectedRevision: 1 })).rejects.toMatchObject({
    status: 403,
  })
})

test("an agent with MCP or A2A switched off is absent there and refused, and keeps the other", async () => {
  const ctx = await setup()
  const orders = await ctx.create("orders")
  await ctx.create("billing")
  const mcp = await mcpTools(ctx)
  const card = () =>
    fetch(`${ctx.url}${Api.path(Api.routes.a2a.card.path, { agentID: orders.id })}`, {
      headers: { authorization: `Bearer ${ctx.admin.token}` },
    })
  const ask = McpEndpoint.toolName("orders")
  expect(await mcp.names()).toContain(ask)
  expect((await card()).status).toBe(200)

  const record = await ctx.admin.client.agent.record(orders.id)
  const off = await ctx.admin.client.agent.exposureRecord(orders.id, {
    mcp: false,
    expectedRevision: record.revision,
  })
  expect(off).toMatchObject({ mcp: false, a2a: true })
  expect(await mcp.names()).not.toContain(ask)
  expect(await mcp.names()).toContain(McpEndpoint.toolName("billing"))
  expect((await mcp.call(ask)).isError).toBe(true)
  expect((await card()).status).toBe(200)

  await ctx.admin.client.agent.exposureRecord(orders.id, { mcp: true, a2a: false, expectedRevision: off.revision })
  expect(await mcp.names()).toContain(ask)
  expect((await card()).status).toBe(404)
  const rpc = await post(
    ctx,
    Api.path(Api.routes.a2a.rpc.path, { agentID: orders.id }),
    { jsonrpc: "2.0", id: 1, method: "GetTask", params: { id: "run_x" } },
    { "a2a-version": "1.0" },
  )
  expect(rpc.status).toBe(404)
  const audit = await ctx.admin.client.audit.config()
  expect(audit.items.filter((item) => item.type === "config.agent.exposure_changed")).toHaveLength(2)
})
