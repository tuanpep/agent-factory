import { afterEach, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import type { Model } from "@xone/agent/model"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentStore } from "@xone/builder/agent-store"
import { Artifacts } from "@xone/builder/artifacts"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { FileStore } from "@xone/builder/file-store"
import { RegistryStore } from "@xone/builder/registry-store"
import { ToolboxStore } from "@xone/builder/toolbox-store"
import { Client } from "@xone/contracts/client"
import type { Event } from "@xone/contracts/event"
import { Toolbox } from "@xone/contracts/toolbox"

import { Server } from "../src/server"

const token = "orders-secret-token"
const cleanup: (() => unknown)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((stop) => stop()))
})

async function setup(script: ScriptedModel.Reply[] = [], model?: Model.Info) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-toolbox-server-"))
  const config = await Config.load({ directory, env: { OPENAI_API_KEY: "sk-test" } })
  const files = FileStore.memory()
  const artifacts = Artifacts.create({ store: ArtifactStore.memory(), files, writes: true })
  const application = await Server.compose(config, {
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    toolboxes: ToolboxStore.memory(),
    files,
    artifacts,
    env: { ORDERS_TOKEN: token },
    packs: [],
    runs: Store.memory(),
    model: model ?? ScriptedModel.create(script).model,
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
  return {
    app,
    config,
    url: server.url.origin,
    client: Client.create({ baseUrl: server.url.origin }),
  }
}

function serve() {
  const seen: { method: string; url: string; auth: string | null; body: string }[] = []
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const url = new URL(request.url)
      const body = request.method === "GET" ? "" : await request.text()
      seen.push({ method: request.method, url: request.url, auth: request.headers.get("authorization"), body })
      if (url.pathname === "/orders" && request.method === "POST") {
        const parsed = JSON.parse(body) as { title: string }
        return Response.json({ id: "new", title: parsed.title, token: request.headers.get("authorization") })
      }
      if (url.pathname.startsWith("/orders/")) {
        const id = decodeURIComponent(url.pathname.slice("/orders/".length))
        return Response.json({
          id,
          status: "paid",
          items: [{ sku: "a" }],
          extra: "hidden",
          token: request.headers.get("authorization"),
        })
      }
      return new Response("ok")
    },
  })
  cleanup.push(() => server.stop(true))
  return { server, seen, url: `http://127.0.0.1:${server.port}` }
}

function input(baseUrl: string, operations: object[] = [getOrder()], overrides: object = {}) {
  const host = new URL(baseUrl).hostname
  return Toolbox.Input.parse({
    name: "orders",
    description: "Read orders.",
    category: "travel",
    prefix: "orders",
    enabled: true,
    sources: [
      {
        type: "api",
        id: "orders-api",
        name: "Orders API",
        baseUrl,
        credentials: [{ secret: "ORDERS_TOKEN", header: "Authorization", prefix: "Bearer ", host, scheme: "http" }],
        allowHosts: [host],
        limits: {
          timeoutMs: 5000,
          maxRequestBytes: 4096,
          maxResponseBytes: 2000,
          maxRedirects: 3,
          retries: 0,
          rateLimitPerMinute: 0,
        },
        operations,
      },
    ],
    ...overrides,
  })
}

function getOrder(overrides: object = {}) {
  return {
    name: "get_order",
    description: "Look up one order.",
    method: "GET",
    path: "/orders/{id}",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["id"],
      properties: { id: { type: "string", description: "Order ID" } },
    },
    fixed: { query: { expand: "items" } },
    response: { select: ["id", "status", "items"], maxBytes: 2000 },
    risk: "read",
    ...overrides,
  }
}

function createOrder() {
  return {
    name: "create_order",
    description: "Create one order.",
    method: "POST",
    path: "/orders",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["title"],
      properties: { title: { type: "string" } },
    },
    fixed: { query: {} },
    response: { select: ["id"], maxBytes: 2000 },
    risk: "write",
  }
}

async function follow(client: Client.Client, runID: string, onEvent?: (event: Event.Streamed) => void) {
  const seen: Event.Streamed[] = []
  await client.run.events(runID, {
    onEvent(event) {
      seen.push(event)
      onEvent?.(event)
    },
  })
  return seen
}

test("the toolbox routes drive draft, validate, test, publish, catalog, agent selection and a pinned run", async () => {
  const api = serve()
  const ctx = await setup([
    { calls: [{ name: "orders_get_order", arguments: { id: "42" } }] },
    { text: "Order 42 is paid." },
  ])
  const created = await ctx.client.toolbox.create(input(api.url))
  expect(created.id).toMatch(/^tbx_/)
  expect(created.draftVersion).toBe(1)
  expect(created.publishedVersion).toBeNull()

  expect((await ctx.client.toolbox.list()).map((entry) => entry.name)).toEqual(["orders"])
  expect(await ctx.client.toolbox.get(created.id)).toMatchObject({ id: created.id })

  const validation = await ctx.client.toolbox.validate(created.id)
  expect(validation).toMatchObject({ ok: true, errors: [] })
  expect(validation.tools.map((tool) => tool.toolName)).toEqual(["orders_get_order"])

  const tested = await ctx.client.toolbox.test(created.id, {
    operation: "get_order",
    arguments: { id: "42" },
    confirm: false,
  })
  expect(tested).toMatchObject({
    passed: true,
    confirmationRequired: false,
    output: JSON.stringify({ id: "42", status: "paid", items: [{ sku: "a" }] }),
  })
  expect(JSON.stringify(tested)).not.toContain(token)

  const published = await ctx.client.toolbox.publish(created.id, { note: "release" })
  expect(published.publishedVersion).toBe(2)
  expect(published.publishedHash).toBe(published.draftHash)
  const versions = await ctx.client.toolbox.versions(created.id)
  expect(versions.map((entry) => [entry.version, entry.status])).toEqual([
    [1, "draft"],
    [2, "published"],
  ])
  const version = await ctx.client.toolbox.version(created.id, 2)
  expect(version).toMatchObject({ version: 2, status: "published", note: "release" })
  expect(version.tools.map((tool) => tool.toolName)).toEqual(["orders_get_order"])

  const catalog = await ctx.client.catalog.tools()
  const entry = catalog.find((tool) => tool.name === "orders_get_order")!
  expect(entry).toMatchObject({
    name: "orders_get_order",
    source: {
      type: "toolbox",
      toolboxID: created.id,
      toolboxVersion: 2,
      toolboxName: "orders",
      sourceID: "orders-api",
    },
    risk: "read",
    permission: { default: "allow" },
  })
  expect(entry.pin.definitionHash).toHaveLength(64)

  const edited = await ctx.client.toolbox.update(
    created.id,
    input(api.url, [getOrder({ response: { select: ["id"], maxBytes: 2000 } })]),
  )
  expect(edited).toMatchObject({ draftVersion: 3, publishedVersion: 2 })
  expect(edited.draftHash).not.toBe(edited.publishedHash)

  const agent = await ctx.client.agent.create({
    name: "assistant",
    tools: [{ toolbox: created.id, version: 2, tools: ["get_order"] }],
  })
  expect((await ctx.client.agent.get(agent.id)).effective?.tools).toEqual(["orders_get_order"])

  const run = await ctx.client.run.create({ task: "look up order 42", agentID: agent.id })
  const events = await follow(ctx.client, run.id)
  expect(events.at(-1)).toMatchObject({ type: "run.finished", status: "completed", answer: "Order 42 is paid." })
  const finished = events.find((event) => event.type === "tool.finished")!
  expect(finished).toMatchObject({
    type: "tool.finished",
    tool: "orders_get_order",
    resources: ["127.0.0.1"],
    approval: "allowed",
    pin: { toolboxID: created.id, toolboxVersion: 2, toolName: "orders_get_order" },
  })
  expect(finished.type === "tool.finished" && finished.output).toBe(
    JSON.stringify({ id: "42", status: "paid", items: [{ sku: "a" }] }),
  )
  expect(api.seen.at(-1)?.auth).toBe(`Bearer ${token}`)
  expect((await ctx.client.run.get(run.id)).pins).toEqual([
    expect.objectContaining({ toolboxID: created.id, toolboxVersion: 2 }),
  ])
})

test("write test confirmation, write permission ask, rollback, delete and typed errors over HTTP", async () => {
  const api = serve()
  const ctx = await setup([
    { calls: [{ name: "orders_create_order", arguments: { title: "Book" } }] },
    { text: "Created." },
  ])
  const created = await ctx.client.toolbox.create(input(api.url, [createOrder()]))
  const unconfirmed = await ctx.client.toolbox.test(created.id, {
    operation: "create_order",
    arguments: { title: "Book" },
    confirm: false,
  })
  expect(unconfirmed).toMatchObject({
    passed: false,
    confirmationRequired: true,
    request: {
      method: "POST",
      url: `${api.url}/orders`,
      headers: { Authorization: `Bearer \${secret:ORDERS_TOKEN}` },
      body: { title: "Book" },
    },
  })
  expect(api.seen).toEqual([])
  expect(unconfirmed.confirmationToken).toBeTruthy()
  await expect(
    ctx.client.toolbox.test(created.id, {
      operation: "create_order",
      arguments: { title: "Other" },
      confirm: true,
      confirmationToken: unconfirmed.confirmationToken,
    }),
  ).rejects.toMatchObject({
    status: 400,
    message: expect.stringContaining("confirmationToken"),
  })
  expect(api.seen).toEqual([])
  const confirmed = await ctx.client.toolbox.test(created.id, {
    operation: "create_order",
    arguments: { title: "Book" },
    confirm: true,
    confirmationToken: unconfirmed.confirmationToken,
  })
  expect(confirmed).toMatchObject({ passed: true, output: JSON.stringify({ id: "new" }) })
  expect(api.seen).toHaveLength(1)
  expect(JSON.stringify(confirmed)).not.toContain(token)
  expect(JSON.stringify(await ctx.client.toolbox.get(created.id))).not.toContain(token)

  const first = await ctx.client.toolbox.publish(created.id, { note: "first" })
  expect(first.publishedVersion).toBe(2)
  const agent = await ctx.client.agent.create({
    name: "creator",
    tools: [{ toolbox: created.id, version: 2, tools: ["create_order"] }],
  })
  expect((await ctx.client.agent.get(agent.id)).effective?.tools).toEqual(["orders_create_order"])

  const run = await ctx.client.run.create({ task: "create one", agentID: agent.id })
  const events: Event.Streamed[] = []
  await ctx.client.run.events(run.id, {
    onEvent(event) {
      events.push(event)
      if (event.type === "permission.asked") {
        expect(event.request.tool).toBe("orders_create_order")
        void ctx.client.permission.reply(event.request.id, "once")
      }
    },
  })
  expect(events.some((event) => event.type === "permission.asked")).toBe(true)
  expect(events.find((event) => event.type === "tool.finished")).toMatchObject({
    approval: "allowed",
    resources: ["127.0.0.1"],
    isError: false,
  })
  expect(api.seen.at(-1)?.method).toBe("POST")
  expect(JSON.parse(api.seen.at(-1)!.body)).toEqual({ title: "Book" })

  const changed = await ctx.client.toolbox.update(created.id, input(api.url, [getOrder()]))
  expect(changed.draftVersion).toBe(3)
  const second = await ctx.client.toolbox.publish(created.id)
  expect(second.publishedVersion).toBe(4)
  const rolled = await ctx.client.toolbox.rollback(created.id, { version: 2 })
  expect(rolled).toMatchObject({ publishedVersion: 5, publishedHash: first.publishedHash })
  const rolledVersion = await ctx.client.toolbox.version(created.id, 5)
  expect(rolledVersion).toMatchObject({ version: 5, status: "published", revertedFrom: 2, spec: created.spec })
  await expect(ctx.client.toolbox.rollback(created.id, { version: 1 })).rejects.toMatchObject({
    status: 400,
    message: expect.stringContaining("not a published version"),
  })
  expect(
    (await ctx.client.catalog.tools()).find((tool) => tool.name === "orders_create_order")?.source.toolboxVersion,
  ).toBe(5)

  await expect(ctx.client.toolbox.create({ ...input(api.url), name: "bad name" })).rejects.toMatchObject({
    status: 400,
  })
  await expect(ctx.client.toolbox.get("tbx_00000000-0000-7000-8000-000000000099")).rejects.toMatchObject({
    status: 404,
  })
  await expect(ctx.client.toolbox.validate("tbx_00000000-0000-7000-8000-000000000099")).rejects.toMatchObject({
    status: 404,
  })
  await expect(ctx.client.toolbox.remove(created.id)).rejects.toMatchObject({
    status: 400,
    message: "id: Used by: creator",
  })
  await ctx.client.agent.remove(agent.id)
  await ctx.client.toolbox.remove(created.id)
  await expect(ctx.client.toolbox.get(created.id)).rejects.toMatchObject({ status: 404 })
  await expect(ctx.client.toolbox.remove(created.id)).rejects.toMatchObject({ status: 404 })
})
