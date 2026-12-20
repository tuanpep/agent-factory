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
import { IdentityStore } from "@xone/builder/identity-store"
import { RegistryStore } from "@xone/builder/registry-store"
import { SecretStore } from "@xone/builder/secret-store"
import { ToolboxStore } from "@xone/builder/toolbox-store"
import { Api } from "@xone/contracts/api"
import { Client } from "@xone/contracts/client"
import { Id } from "@xone/contracts/id"
import type { Event } from "@xone/contracts/event"
import { AgentSpec } from "@xone/contracts/agent-spec"
import { Toolbox } from "@xone/contracts/toolbox"
import type { ToolboxManifest } from "@xone/contracts/toolbox-manifest"

import { Server } from "../src/server"
import { httpMcp } from "../../../packages/builder/test/lib/http-mcp"
import { adminActor } from "../../../packages/builder/test/lib/native"
import { adminSession, userSession } from "./lib/client"

const token = "orders-secret-token"
const cleanup: (() => unknown)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((stop) => stop()))
})

/** Legacy stored agents may still carry registry MCP refs, which API input refuses. */
const legacySpec = (input: object) => AgentSpec.Info.parse({ id: Id.agent(), ...input })

async function setup(script: ScriptedModel.Reply[] = [], model?: Model.Info) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-toolbox-server-"))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const artifacts = Artifacts.create({ store: ArtifactStore.memory(), files, writes: true })
  const identity = IdentityStore.memory()
  const application = await Server.compose(config, {
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    secretStore: SecretStore.memory(),
    identity,
    toolboxes: ToolboxStore.memory(),
    files,
    artifacts,
    env: { ORDERS_TOKEN: token },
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
  const admin = await adminSession(server.url.origin, identity)
  return {
    app,
    config,
    identity,
    files,
    token: admin.token,
    url: server.url.origin,
    client: admin.client,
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
  const catalogTool = (await ctx.client.catalog.tools()).find((tool) => tool.name === "orders_create_order")!
  expect(catalogTool.source.type === "toolbox" && catalogTool.source.toolboxVersion).toBe(5)
  expect(catalogTool.review.state).toBe("approved")
  const versionTwo = await ctx.client.toolbox.version(created.id, 2)
  expect(versionTwo.references).toContainEqual({
    agentID: agent.id,
    agentName: "creator",
    version: 2,
    tools: ["create_order"],
  })
  expect((await ctx.client.run.get(run.id)).pins).toEqual([
    expect.objectContaining({ toolboxID: created.id, toolboxVersion: 2 }),
  ])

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

test("validate-then-publish uses one draft version and unchanged saves do not add versions", async () => {
  const api = serve()
  const ctx = await setup()
  const created = await ctx.client.toolbox.create(input(api.url))
  const unchanged = await ctx.client.toolbox.update(created.id, {
    ...input(api.url),
    expectedDraftVersion: 1,
  })
  expect(unchanged.draftVersion).toBe(1)
  expect((await ctx.client.toolbox.versions(created.id)).map((version) => version.version)).toEqual([1])
  expect(await ctx.client.toolbox.validate(created.id)).toMatchObject({ ok: true, errors: [] })
  const published = await ctx.client.toolbox.publish(created.id, {
    expectedDraftVersion: unchanged.draftVersion,
    expectedPublishedVersion: unchanged.publishedVersion,
  })
  expect(published.publishedVersion).toBe(2)
  expect((await ctx.client.toolbox.versions(created.id)).map((version) => version.version)).toEqual([1, 2])
})

test("publish detects a concurrent publish while the editor kept its loaded published version", async () => {
  const api = serve()
  const ctx = await setup()
  const created = await ctx.client.toolbox.create(input(api.url))
  const edited = await ctx.client.toolbox.update(created.id, {
    ...input(api.url, [getOrder({ description: "Draft two." })]),
    expectedDraftVersion: 1,
  })
  expect(edited).toMatchObject({ draftVersion: 2, publishedVersion: null })
  const other = await ctx.client.toolbox.publish(created.id, {})
  expect(other.publishedVersion).toBe(3)
  const saved = await ctx.client.toolbox.update(created.id, {
    ...input(api.url, [getOrder({ description: "Draft two." })]),
    expectedDraftVersion: 2,
  })
  expect(saved).toMatchObject({ draftVersion: 2, publishedVersion: 3 })
  await expect(
    ctx.client.toolbox.publish(created.id, {
      expectedDraftVersion: saved.draftVersion,
      expectedPublishedVersion: null,
    }),
  ).rejects.toMatchObject({
    status: 409,
    fields: [{ path: ["expectedPublishedVersion"] }],
    current: expect.objectContaining({ publishedVersion: 3 }),
  })
})

test("concurrent toolbox edits, publishes and rollbacks return typed 409 conflicts with current state", async () => {
  const api = serve()
  const ctx = await setup()
  const created = await ctx.client.toolbox.create(input(api.url))
  const updated = await ctx.client.toolbox.update(created.id, {
    ...input(api.url, [getOrder({ description: "Version two." })]),
    expectedDraftVersion: 1,
  })
  expect(updated.draftVersion).toBe(2)
  await expect(
    ctx.client.toolbox.update(created.id, { ...input(api.url), expectedDraftVersion: 1 }),
  ).rejects.toMatchObject({
    status: 409,
    message: expect.stringContaining("expectedDraftVersion"),
    fields: [{ path: ["expectedDraftVersion"], message: expect.stringContaining("Draft is at version 2") }],
    current: expect.objectContaining({ id: created.id, draftVersion: 2, publishedVersion: null }),
  })
  const published = await ctx.client.toolbox.publish(created.id, {
    expectedDraftVersion: 2,
    expectedPublishedVersion: null,
  })
  expect(published.publishedVersion).toBe(3)
  await expect(
    ctx.client.toolbox.publish(created.id, { expectedDraftVersion: 2, expectedPublishedVersion: null }),
  ).rejects.toMatchObject({
    status: 409,
    fields: [{ path: ["expectedPublishedVersion"] }],
    current: expect.objectContaining({ publishedVersion: 3 }),
  })
  await expect(
    ctx.client.toolbox.rollback(created.id, { version: 3, expectedPublishedVersion: null }),
  ).rejects.toMatchObject({
    status: 409,
    fields: [{ path: ["expectedPublishedVersion"] }],
    current: expect.objectContaining({ publishedVersion: 3 }),
  })
  const rolled = await ctx.client.toolbox.rollback(created.id, { version: 3, expectedPublishedVersion: 3 })
  expect(rolled.publishedVersion).toBe(4)
})

test("MCP toolbox source routes test a live connection and sync the draft over HTTP", async () => {
  let tools = [
    { name: "ping", description: "Old." },
    { name: "add", description: "Add numbers." },
  ]
  await using remote = httpMcp({ tools: () => tools })
  const ctx = await setup()
  const created = await ctx.client.toolbox.create({
    name: "echo",
    prefix: "echo",
    sources: [
      {
        type: "mcp",
        id: "mcp",
        name: "Echo MCP",
        transport: { type: "http", url: remote.url, headers: {} },
      },
    ],
  })
  const tested = await ctx.client.toolbox.testSource(created.id, { sourceID: "mcp" })
  expect(tested.tools.map((tool) => tool.name)).toEqual(["echo_ping", "echo_add"])
  expect((await ctx.client.toolbox.get(created.id)).draftVersion).toBe(1)
  await expect(ctx.client.toolbox.testSource(created.id, { sourceID: "missing" })).rejects.toMatchObject({
    status: 400,
    message: expect.stringContaining("Unknown MCP source"),
  })

  await ctx.client.toolbox.publish(created.id)
  tools = [
    { name: "ping", description: "New." },
    { name: "new", description: "New tool." },
  ]
  const synced = await ctx.client.toolbox.sync(created.id, { sourceID: "mcp", expectedDraftVersion: 1 })
  expect(synced.detail.draftVersion).toBe(3)
  expect(synced.diff.tools.map((entry) => entry.toolName)).toEqual(["echo_add", "echo_new", "echo_ping"])
  expect(synced.diff.tools.find((entry) => entry.toolName === "echo_add")?.after).toBeNull()
  expect(synced.diff.tools.find((entry) => entry.toolName === "echo_new")?.before).toBeNull()

  await expect(ctx.client.toolbox.sync(created.id, { sourceID: "mcp", expectedDraftVersion: 1 })).rejects.toMatchObject(
    {
      status: 409,
      fields: [{ path: ["expectedDraftVersion"] }],
    },
  )
})

test("MCP review routes gate new agent selection and expose provenance in the catalog", async () => {
  let annotations: Record<string, unknown> = { readOnlyHint: true }
  let outputSchema: Record<string, unknown> = { type: "object" }
  await using remote = httpMcp({ annotations: () => annotations, outputSchema: () => outputSchema })
  const ctx = await setup()
  const created = await ctx.client.registry.create({
    kind: "mcp",
    name: "echo",
    spec: { prefix: "echo", transport: { type: "http", url: remote.url, headers: {} } },
  })
  const initial = await ctx.client.registry.reviews(created.id)
  const ping = initial.find((record) => record.toolName === "echo_ping")!
  expect(ping).toMatchObject({
    state: "approved",
    baselineHash: ping.currentHash,
    current: { outputSchema: { type: "object" } },
  })
  expect((await ctx.client.registry.reviews(created.id))[0]?.toolName).toBe("echo_add")

  annotations = { readOnlyHint: true, title: "Changed" }
  outputSchema = { type: "object", properties: { ok: { type: "boolean" } } }
  await ctx.client.registry.update(created.id, {
    kind: "mcp",
    name: "echo",
    spec: { prefix: "echo", transport: { type: "http", url: remote.url, headers: {} } },
    revision: created.revision,
  })
  const changed = (await ctx.client.registry.reviews(created.id)).find((record) => record.toolName === "echo_ping")!
  expect(changed.state).toBe("changed")
  expect(changed.baselineHash).toBe(ping.baselineHash)
  expect(changed.currentHash).not.toBe(ping.baselineHash)
  const catalogEntry = (await ctx.client.catalog.tools()).find((tool) => tool.name === "echo_ping")!
  expect(catalogEntry).toMatchObject({
    source: { type: "mcp", mcpID: created.id, mcpName: "echo", prefix: "echo", remoteName: "ping" },
    version: null,
    review: { state: "changed", baselineHash: ping.baselineHash, currentHash: changed.currentHash },
  })
  await expect(
    ctx.client.agent.create({ name: "blocked", tools: [{ mcp: created.id, tools: ["ping"] }] }),
  ).rejects.toMatchObject({
    status: 400,
    message: expect.stringContaining("MCP refs are read-only"),
  })

  const accepted = await ctx.client.registry.acceptReview(created.id, "echo_ping", { note: "Checked." })
  expect(accepted).toMatchObject({
    state: "approved",
    baselineHash: changed.currentHash,
    note: "Checked.",
  })
  expect((await ctx.client.catalog.tools()).find((tool) => tool.name === "echo_ping")?.review.state).toBe("approved")
  const saved = await ctx.app.agents.create(
    legacySpec({ name: "allowed", tools: [{ mcp: created.id, tools: ["ping"] }] }),
    adminActor,
  )
  if (!("spec" in saved)) throw new Error(JSON.stringify(saved))
  expect((await ctx.client.agent.get(saved.spec.id)).effective?.tools).toEqual(["echo_ping"])
})
test("OpenAPI import preview and apply route adds selected operations without publishing and returns typed errors", async () => {
  const api = serve()
  const ctx = await setup()
  const created = await ctx.client.toolbox.create(input(api.url))
  const document = {
    openapi: "3.0.0",
    info: { title: "Orders API", version: "1.0" },
    servers: [{ url: api.url }],
    paths: {
      "/orders": {
        get: {
          operationId: "listOrders",
          description: "List orders.",
          tags: ["orders"],
          parameters: [{ name: "status", in: "query", schema: { type: "string" } }],
        },
      },
      "/bulk": {
        post: {
          operationId: "bulkUpdate",
          parameters: [{ name: "q", in: "query", schema: { type: "string" } }],
        },
      },
    },
  }
  const preview = await ctx.client.toolbox.import(created.id, { document })
  expect(preview).toMatchObject({
    imported: [],
    detail: { draftVersion: 1, publishedVersion: null },
    info: { title: "Orders API", version: "1.0", baseUrl: api.url },
  })
  expect(preview.operations.find((candidate) => candidate.key === "GET /orders")).toMatchObject({
    name: "list_orders",
    category: "orders",
    compatible: true,
    operation: { name: "list_orders", category: "orders" },
  })
  expect(preview.operations.find((candidate) => candidate.key === "POST /bulk")).toMatchObject({
    compatible: false,
    operation: null,
  })
  expect((await ctx.client.toolbox.get(created.id)).draftVersion).toBe(1)

  await expect(ctx.client.toolbox.import(created.id, { document, operations: ["POST /bulk"] })).rejects.toMatchObject({
    status: 400,
    message: expect.stringContaining("operations.0"),
  })
  await expect(ctx.client.toolbox.import(created.id, { document: "nope" })).rejects.toMatchObject({
    status: 400,
    message: expect.stringContaining("document"),
  })
  await expect(
    ctx.client.toolbox.import("tbx_00000000-0000-7000-8000-000000000099", { document }),
  ).rejects.toMatchObject({ status: 404 })
  await expect(
    ctx.client.toolbox.import(created.id, { document, operations: ["GET /orders"], expectedDraftVersion: 9 }),
  ).rejects.toMatchObject({
    status: 409,
    fields: [{ path: ["expectedDraftVersion"] }],
    current: expect.objectContaining({ draftVersion: 1 }),
  })

  const applied = await ctx.client.toolbox.import(created.id, {
    document,
    operations: ["GET /orders"],
    expectedDraftVersion: 1,
  })
  expect(applied.imported).toEqual(["GET /orders"])
  expect(applied.detail).toMatchObject({ draftVersion: 2, publishedVersion: null })
  const appliedSource = applied.detail.spec.sources[0]!
  if (appliedSource.type !== "api") throw new Error("Expected an API source")
  expect(appliedSource.operations.map((operation) => operation.name)).toEqual(["get_order", "list_orders"])
  expect(applied.operations.find((candidate) => candidate.key === "GET /orders")?.operation).toMatchObject({
    category: "orders",
  })

  const published = await ctx.client.toolbox.publish(created.id, { expectedDraftVersion: 2 })
  expect(published.publishedVersion).toBe(3)
  const filtered = await ctx.client.catalog.tools({ q: "list orders", category: "orders" })
  expect(filtered.map((tool) => tool.name)).toEqual(["orders_list_orders"])
  expect(filtered[0]?.category).toBe("orders")
  expect(await ctx.client.catalog.tools({ category: "missing" })).toEqual([])
  expect(await ctx.client.catalog.categories()).toEqual(
    expect.arrayContaining([
      { name: "orders", count: 1 },
      { name: "travel", count: 1 },
    ]),
  )
})

test("OpenAPI source sync re-reads a document, reapplies its overlay and returns the new draft and diff", async () => {
  const ctx = await setup()
  const baseUrl = "https://catalog.example"
  const overlay = Toolbox.OpenApiOverlay.parse({
    actions: [
      {
        target: "$.paths['/items'].get",
        update: { "x-xone-name": "browse_items", "x-xone-select": ["id"] },
      },
      { target: "$.paths['/items'].post", update: { "x-xone-include": false } },
    ],
  })
  const first = {
    openapi: "3.0.0",
    info: { title: "Catalog API", version: "1.0" },
    paths: {
      "/items": {
        get: {
          operationId: "listItems",
          description: "List catalog items.",
          tags: ["items"],
          parameters: [{ name: "status", in: "query", schema: { type: "string" } }],
        },
        post: {
          operationId: "createItem",
          description: "Create a catalog item.",
          tags: ["items"],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: { title: { type: "string" } },
                  required: ["title"],
                },
              },
            },
          },
        },
      },
      "/items/{id}": {
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        get: { operationId: "getItem", description: "Get one catalog item." },
      },
    },
  }
  const firstRef = await FileStore.putOpenApiDocument(ctx.files, first)
  const created = await ctx.client.toolbox.create(
    Toolbox.Input.parse({
      name: "catalog",
      description: "Catalog operations.",
      category: "travel",
      prefix: "catalog",
      enabled: true,
      sources: [
        {
          type: "openapi",
          id: "catalog-openapi",
          name: "Catalog API",
          baseUrl,
          credentials: [],
          allowHosts: ["catalog.example"],
          limits: {},
          document: firstRef,
          overlay,
        },
      ],
    }),
  )
  const initialSource = created.spec.sources[0]
  if (initialSource?.type !== "openapi") throw new Error("Expected an OpenAPI source")
  expect(created.draftVersion).toBe(1)
  expect(initialSource.document).toEqual(firstRef)
  expect(initialSource.operations.map((operation) => operation.name)).toEqual(["browse_items", "get_item"])

  const second = {
    ...first,
    info: { title: "Catalog API", version: "2.0" },
    paths: {
      "/items": {
        get: {
          ...first.paths["/items"].get,
          description: "Browse catalog items.",
        },
        post: first.paths["/items"].post,
      },
      "/items/{id}/history": {
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        get: { operationId: "getItemHistory", description: "List item history." },
      },
    },
  }
  const syncURL = `${ctx.url}/api/toolboxes/${created.id}/sources/catalog-openapi/sync`
  const request = (document: unknown, token = ctx.token, extra: object = {}) =>
    fetch(syncURL, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ document, ...extra }),
    })

  const response = await request(second)
  expect(response.status).toBe(200)
  const synced = Api.routes.toolbox.sync.response.parse(await response.json())
  expect(synced.detail).toMatchObject({ id: created.id, draftVersion: 2, publishedVersion: null })
  const source = synced.detail.spec.sources[0]
  if (source?.type !== "openapi") throw new Error("Expected an OpenAPI source")
  expect(source.document).not.toEqual(firstRef)
  expect(source.overlay).toEqual(overlay)
  expect(source.operations.map((operation) => operation.name)).toEqual(["browse_items", "get_item_history"])
  expect(source.operations[0]?.response).toEqual({ select: ["id"] })
  expect(synced.diff.map((change) => change.name)).toEqual(["browse_items", "get_item", "get_item_history"])
  const changed = synced.diff[0]!
  expect(changed.before?.description).toContain("List catalog items.")
  expect(changed.after?.description).toContain("Browse catalog items.")
  expect(synced.diff[1]?.after).toBeNull()
  expect(synced.diff[2]?.before).toBeNull()
  expect(await FileStore.getOpenApiDocument(ctx.files, firstRef)).toMatchObject({ document: first })

  const stored = await ctx.client.toolbox.get(created.id)
  expect(stored).toMatchObject({ draftVersion: 2 })
  expect(stored.spec.sources[0]).toMatchObject({ type: "openapi", overlay })

  const unchanged = await request(second)
  expect(unchanged.status).toBe(200)
  const same = Api.routes.toolbox.sync.response.parse(await unchanged.json())
  expect(same.detail.draftVersion).toBe(2)
  expect(same.diff).toEqual([])

  const invalid = await request({ openapi: "2.0" })
  expect(invalid.status).toBe(400)
  expect(await invalid.json()).toMatchObject({ error: { message: expect.stringContaining("document") } })
  expect((await ctx.client.toolbox.get(created.id)).draftVersion).toBe(2)

  const unknownSource = await fetch(`${ctx.url}/api/toolboxes/${created.id}/sources/missing/sync`, {
    method: "POST",
    headers: { authorization: `Bearer ${ctx.token}`, "content-type": "application/json" },
    body: JSON.stringify({ document: second }),
  })
  expect(unknownSource.status).toBe(400)
  expect(await unknownSource.json()).toMatchObject({ error: { message: expect.stringContaining("sourceID") } })

  const conflict = await request(second, ctx.token, { expectedDraftVersion: 1 })
  expect(conflict.status).toBe(409)
  expect(await conflict.json()).toMatchObject({
    error: {
      code: "conflict",
      fields: [{ path: ["expectedDraftVersion"] }],
      current: { draftVersion: 2 },
    },
  })

  const anonymous = await fetch(syncURL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ document: second }),
  })
  expect(anonymous.status).toBe(401)

  const api = serve()
  const plain = await ctx.client.toolbox.create(input(api.url))
  const notOpenApi = await fetch(`${ctx.url}/api/toolboxes/${plain.id}/sources/orders-api/sync`, {
    method: "POST",
    headers: { authorization: `Bearer ${ctx.token}`, "content-type": "application/json" },
    body: JSON.stringify({ document: second }),
  })
  expect(notOpenApi.status).toBe(400)
  expect(await notOpenApi.json()).toMatchObject({ error: { message: expect.stringContaining("openapi") } })

  const missingToolbox = await fetch(
    `${ctx.url}/api/toolboxes/tbx_00000000-0000-7000-8000-000000000099/sources/catalog-openapi/sync`,
    {
      method: "POST",
      headers: { authorization: `Bearer ${ctx.token}`, "content-type": "application/json" },
      body: JSON.stringify({ document: second }),
    },
  )
  expect(missingToolbox.status).toBe(404)
})

test("an agent with a discover toolbox exposes tool_search over HTTP and records deferred pins", async () => {
  const api = serve()
  const ctx = await setup([
    { calls: [{ name: "tool_search", arguments: { query: "order", category: "travel" } }] },
    { calls: [{ name: "orders_get_order", arguments: { id: "42" } }] },
    { text: "Order 42 is paid." },
  ])
  const created = await ctx.client.toolbox.create(input(api.url))
  await ctx.client.toolbox.publish(created.id)
  const agent = await ctx.client.agent.create({
    name: "discoverer",
    prompt: "Use tool search.",
    tools: [{ toolbox: created.id, version: 2, discover: true }],
  })
  expect(agent.tools).toEqual([{ toolbox: created.id, version: 2, discover: true }])
  expect((await ctx.client.agent.get(agent.id)).effective?.tools).toEqual(["tool_search"])

  const run = await ctx.client.run.create({ task: "Look up order 42", agentID: agent.id })
  const events = await follow(ctx.client, run.id)
  expect(events.find((event) => event.type === "run.finished")).toMatchObject({
    status: "completed",
    answer: "Order 42 is paid.",
  })
  const toolSearch = events.find((event) => event.type === "tool.finished" && event.tool === "tool_search")
  expect(toolSearch).toMatchObject({
    type: "tool.finished",
    isError: false,
    output: expect.stringContaining("- orders_get_order (travel, read): Look up one order."),
  })
  const executed = events.find(
    (event) => event.type === "tool.finished" && event.tool === "orders_get_order" && !event.isError,
  )
  expect(executed).toMatchObject({
    type: "tool.finished",
    output: JSON.stringify({ id: "42", status: "paid", items: [{ sku: "a" }] }),
  })
  const stored = await ctx.client.run.get(run.id)
  expect(stored.pins).toEqual([
    expect.objectContaining({ toolboxID: created.id, toolboxVersion: 2, toolName: "orders_get_order" }),
  ])
})

function manifest(overrides: object = {}) {
  return {
    apiVersion: "xone.dev/toolbox/v1",
    name: "orders",
    prefix: "orders",
    title: "Orders API",
    description: "Read orders.",
    category: "travel",
    sources: [
      {
        type: "api",
        id: "orders-api",
        name: "Orders API",
        baseUrl: "http://127.0.0.1:1",
        credentials: [],
        allowHosts: ["127.0.0.1"],
        operations: [getOrder()],
      },
    ],
    ...overrides,
  }
}

function manifestRequest(
  ctx: { url: string; token: string },
  body: string,
  contentType: string,
  headers?: HeadersInit,
) {
  return fetch(`${ctx.url}/api/toolboxes/import`, {
    method: "POST",
    headers: { ...headers, authorization: `Bearer ${ctx.token}`, "content-type": contentType },
    body,
  })
}

test("manifest import accepts JSON and YAML and export downloads JSON or YAML attachments", async () => {
  const ctx = await setup()
  const imported = await manifestRequest(ctx, JSON.stringify({ manifest: manifest() }), "application/json")
  expect(imported.status).toBe(201)
  const detail = (await imported.json()) as Toolbox.Detail
  expect(detail).toMatchObject({
    draftVersion: 1,
    publishedVersion: null,
    ownerName: "Admin",
    spec: { name: "orders", prefix: "orders", enabled: true },
  })

  const exported = await fetch(`${ctx.url}/api/toolboxes/${detail.id}/export`, {
    headers: { authorization: `Bearer ${ctx.token}` },
  })
  expect(exported.status).toBe(200)
  expect(exported.headers.get("content-type")).toStartWith("application/json")
  expect(exported.headers.get("content-disposition")).toBe('attachment; filename="orders.json"')
  expect(await exported.json()).toMatchObject({
    apiVersion: "xone.dev/toolbox/v1",
    name: "orders",
    prefix: "orders",
    version: "1",
  })

  await ctx.client.toolbox.publish(detail.id)
  const yamlExport = await fetch(`${ctx.url}/api/toolboxes/${detail.id}/export?version=2`, {
    headers: { authorization: `Bearer ${ctx.token}`, accept: "application/yaml" },
  })
  expect(yamlExport.status).toBe(200)
  expect(yamlExport.headers.get("content-type")).toStartWith("application/yaml")
  expect(yamlExport.headers.get("content-disposition")).toBe('attachment; filename="orders.yaml"')
  const exportedYaml = Bun.YAML.parse(await yamlExport.text()) as ToolboxManifest.Info
  expect(exportedYaml).toMatchObject({
    apiVersion: "xone.dev/toolbox/v1",
    name: "orders",
    prefix: "orders",
    version: "2",
  })

  const yamlImported = await manifestRequest(
    ctx,
    Bun.YAML.stringify(manifest({ name: "yamlbox", prefix: "yamlbox" }), null, 2),
    "application/yaml",
  )
  expect(yamlImported.status).toBe(201)
  expect((await yamlImported.json()) as Toolbox.Detail).toMatchObject({
    draftVersion: 1,
    publishedVersion: null,
    ownerName: "Admin",
    spec: { name: "yamlbox", prefix: "yamlbox" },
  })

  const roundTrip = await manifestRequest(
    ctx,
    Bun.YAML.stringify(
      {
        manifest: { ...exportedYaml, description: "Round-tripped." },
        toolboxID: detail.id,
        expectedDraftVersion: 1,
      },
      null,
      2,
    ),
    "application/yaml",
  )
  expect(roundTrip.status).toBe(200)
  expect((await roundTrip.json()) as Toolbox.Detail).toMatchObject({
    id: detail.id,
    draftVersion: 3,
    publishedVersion: 2,
  })
})

test("manifest import and export enforce typed errors, content types and access rules", async () => {
  const ctx = await setup()
  const admin = ctx.client
  const payload = manifest()
  const created = await manifestRequest(ctx, JSON.stringify({ manifest: payload }), "application/json")
  const detail = (await created.json()) as Toolbox.Detail

  const plain = await manifestRequest(ctx, JSON.stringify({ manifest: payload }), "text/plain")
  expect(plain.status).toBe(400)
  const broken = await manifestRequest(ctx, "apiVersion: [unclosed", "application/yaml")
  expect(broken.status).toBe(400)
  const invalid = await manifestRequest(
    ctx,
    JSON.stringify({ manifest: { ...payload, prefix: "Bad Prefix" } }),
    "application/json",
  )
  expect(invalid.status).toBe(400)
  expect(((await invalid.json()) as { error: { message: string } }).error.message).toContain("prefix")

  const conflict = await manifestRequest(
    ctx,
    JSON.stringify({ manifest: payload, toolboxID: detail.id, expectedDraftVersion: 9 }),
    "application/json",
  )
  expect(conflict.status).toBe(409)
  expect((await conflict.json()) as { error: { fields: unknown } }).toMatchObject({
    error: { fields: [{ path: ["expectedDraftVersion"] }] },
  })

  const alice = await userSession(ctx.url, ctx.identity, { email: "alice@example.test", name: "Alice" })
  const bob = await userSession(ctx.url, ctx.identity, { email: "bob@example.test", name: "Bob" })
  const aliceBox = await manifestRequest(
    { url: ctx.url, token: alice.token },
    JSON.stringify({ manifest: manifest({ name: "alicebox", prefix: "alicebox" }) }),
    "application/json",
  )
  expect(aliceBox.status).toBe(201)
  const aliceDetail = (await aliceBox.json()) as Toolbox.Detail
  expect(aliceDetail.ownerName).toBe("Alice")

  const stolen = await manifestRequest(
    { url: ctx.url, token: bob.token },
    JSON.stringify({ manifest: payload, toolboxID: aliceDetail.id }),
    "application/json",
  )
  expect(stolen.status).toBe(403)

  const aliceExport = await fetch(`${ctx.url}/api/toolboxes/${aliceDetail.id}/export`, {
    headers: { authorization: `Bearer ${alice.token}`, accept: "application/yaml" },
  })
  expect(aliceExport.status).toBe(200)
  const bobExport = await fetch(`${ctx.url}/api/toolboxes/${aliceDetail.id}/export`, {
    headers: { authorization: `Bearer ${bob.token}`, accept: "application/yaml" },
  })
  expect(bobExport.status).toBe(404)
  const anonymousImport = await fetch(`${ctx.url}/api/toolboxes/import`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ manifest: payload }),
  })
  expect(anonymousImport.status).toBe(401)
  expect((await fetch(`${ctx.url}/api/toolboxes/${detail.id}/export`)).status).toBe(401)

  const missingImport = await manifestRequest(
    ctx,
    JSON.stringify({
      manifest: payload,
      toolboxID: "tbx_00000000-0000-7000-8000-000000000099",
    }),
    "application/json",
  )
  expect(missingImport.status).toBe(404)
  expect(
    (
      await fetch(`${ctx.url}/api/toolboxes/tbx_00000000-0000-7000-8000-000000000099/export`, {
        headers: { authorization: `Bearer ${ctx.token}` },
      })
    ).status,
  ).toBe(404)
  expect(
    (
      await fetch(`${ctx.url}/api/toolboxes/${detail.id}/export?version=abc`, {
        headers: { authorization: `Bearer ${ctx.token}` },
      })
    ).status,
  ).toBe(400)
  expect(
    (
      await fetch(`${ctx.url}/api/toolboxes/${detail.id}/export?version=99`, {
        headers: { authorization: `Bearer ${ctx.token}` },
      })
    ).status,
  ).toBe(404)
  expect((await admin.toolbox.get(detail.id)).id).toBe(detail.id)
})
