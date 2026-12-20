import { describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { Tool } from "@xone/agent/tool"
import { AgentSpec } from "@xone/contracts/agent-spec"
import type { Auth } from "@xone/contracts/auth"
import { Id } from "@xone/contracts/id"
import type { Permission } from "@xone/contracts/permission"
import { Registry } from "@xone/contracts/registry"
import { Settings } from "@xone/contracts/settings"
import { Toolbox } from "@xone/contracts/toolbox"
import { ToolboxReview } from "@xone/contracts/toolbox-review"

import { tmpDatabase } from "../../agent/test/lib/postgres"
import { AgentStore } from "../src/agent-store"
import { Builder } from "../src/builder"
import { ConnectionStore } from "../src/connection-store"
import { PostgresConnectionStore } from "../src/connection-store/postgres"
import { FileStore } from "../src/file-store"
import { Hash } from "../src/hash"
import { RegistryStore } from "../src/registry-store"
import { PostgresSecretStore } from "../src/secret-store/postgres"
import { Secrets } from "../src/secrets"
import { ToolboxStore } from "../src/toolbox-store"
import { PostgresToolboxStore } from "../src/toolbox-store/postgres"
import { httpMcp } from "./lib/http-mcp"
import { publishNative } from "./lib/native"

const token = "orders-secret-token"
const otherSecret = "other-known-secret"
const admin: Auth.Actor = {
  id: "usr_00000000-0000-7000-8000-000000000001",
  email: "admin@test.local",
  name: "Admin",
  role: "admin",
}

/** Legacy stored agents may still carry registry MCP refs, which new input refuses. */
const legacySpec = (input: object) => AgentSpec.Info.parse({ id: Id.agent(), ...input })

async function setup(
  options: {
    script?: ScriptedModel.Reply[]
    env?: Record<string, string>
    approvedInternalHosts?: string[]
    toolboxes?: ToolboxStore.Store
    registry?: RegistryStore.Store
    agents?: AgentStore.Store
    preserveEgress?: boolean
    permission?: Permission.Ruleset
    confirmationTtlMs?: number
    allowEnv?: string[]
  } = {},
) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-toolbox-"))
  const config = await Config.load({ directory })
  const scripted = ScriptedModel.create(options.script ?? [])
  const registry = options.registry ?? RegistryStore.memory()
  if (!options.preserveEgress)
    await registry.setSettings(
      Settings.Info.parse({
        permission: options.permission ?? { "*": "allow" },
        registry: { allowEnv: options.allowEnv ?? [] },
        egress: { approvedInternalHosts: options.approvedInternalHosts ?? ["127.0.0.1"] },
      }),
      (await registry.state()).settings.revision,
    )
  const builder = await Builder.create(config, {
    agents: options.agents ?? AgentStore.memory(),
    registry,
    files: FileStore.memory(),
    toolboxes: options.toolboxes ?? ToolboxStore.memory(),
    env: options.env ?? { ORDERS_TOKEN: token, OTHER_SECRET: otherSecret },
    ...(options.confirmationTtlMs === undefined ? {} : { confirmationTtlMs: options.confirmationTtlMs }),
    native: { workspaceDir: path.join(directory, "workspace") },
    runs: Store.memory(),
    model: scripted.model,
  })
  const wrapped = {
    ...builder,
    toolboxes: {
      ...builder.toolboxes,
      create: (input: Parameters<typeof builder.toolboxes.create>[0]) => builder.toolboxes.create(input, admin),
      update: (id: string, input: Parameters<typeof builder.toolboxes.update>[1]) =>
        builder.toolboxes.update(id, input, admin),
      remove: (id: string) => builder.toolboxes.remove(id, admin),
      test: (id: string, input: Parameters<typeof builder.toolboxes.test>[1]) =>
        builder.toolboxes.test(id, input, admin),
      publish: (id: string, input: Parameters<typeof builder.toolboxes.publish>[1] = {}) =>
        builder.toolboxes.publish(id, input, admin),
      rollback: (id: string, input: Parameters<typeof builder.toolboxes.rollback>[1]) =>
        builder.toolboxes.rollback(id, input, admin),
      import: (id: string, input: Parameters<typeof builder.toolboxes.import>[1]) =>
        builder.toolboxes.import(id, input, admin),
      submit: (id: string, input: Parameters<typeof builder.toolboxes.submit>[1]) =>
        builder.toolboxes.submit(id, input, admin),
      approve: (id: string, reviewID: string, input: Parameters<typeof builder.toolboxes.approve>[2]) =>
        builder.toolboxes.approve(id, reviewID, input, admin),
      reject: (id: string, reviewID: string, input: Parameters<typeof builder.toolboxes.reject>[2]) =>
        builder.toolboxes.reject(id, reviewID, input, admin),
    },
  }
  return {
    builder: wrapped,
    raw: builder,
    config,
    scripted,
    async [Symbol.asyncDispose]() {
      await builder.close()
      await rm(directory, { recursive: true, force: true })
    },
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
          other: otherSecret,
        })
      }
      if (url.pathname === "/orders" && request.method === "DELETE") {
        return Response.json({ id: "deleted", extra: "hidden" })
      }
      if (url.pathname === "/leak-error") return Response.redirect(`http://127.0.0.1:1/${token}`, 302)
      if (url.pathname === "/slow") {
        await Bun.sleep(150)
        return new Response("late")
      }
      return new Response("ok")
    },
  })
  return { server, seen, url: `http://127.0.0.1:${server.port}` }
}

function getOrderOperation(overrides: object = {}) {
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

function toolboxInput(baseUrl: string, operations: object[] = [getOrderOperation()], overrides: object = {}) {
  const host = new URL(baseUrl).hostname
  const scheme = new URL(baseUrl).protocol === "http:" ? "http" : "https"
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
        credentials: [{ secret: "ORDERS_TOKEN", header: "Authorization", prefix: "Bearer ", host, scheme }],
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

async function saved(builder: Awaited<ReturnType<typeof setup>>["builder"], input: object) {
  const result = await builder.toolboxes.create(
    typeof input === "object" && "name" in input ? (input as Toolbox.Input) : Toolbox.Input.parse(input),
  )
  if (!("detail" in result)) throw new Error(JSON.stringify(result))
  return result.detail
}

test("the operator publishes an API toolbox and a real run uses the pinned published version", async () => {
  const api = serve()
  await using ctx = await setup({
    script: [
      { calls: [{ name: "orders_get_order", arguments: { id: "42" } }] },
      { text: "Order 42 is paid." },
      { calls: [{ name: "orders_get_order", arguments: { id: "43" } }] },
      { text: "Order 43 is paid." },
    ],
  })
  try {
    const input = toolboxInput(api.url)
    const created = await saved(ctx.builder, input)
    expect(created.id).toMatch(/^tbx_/)
    expect(created).toMatchObject({
      draftVersion: 1,
      publishedVersion: null,
    })
    const validation = ctx.builder.toolboxes.validate(created.id)!
    expect(validation.ok).toBe(true)
    expect(validation.tools.map((tool) => tool.toolName)).toEqual(["orders_get_order"])

    const tested = await ctx.builder.toolboxes.test(created.id, {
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
    expect(api.seen.at(-1)?.auth).toBe(`Bearer ${token}`)

    const published = await ctx.builder.toolboxes.publish(created.id, { note: "first" })
    if (!published || !("detail" in published)) throw new Error("publish failed")
    expect(published.detail.publishedVersion).toBe(2)
    expect(published.detail.publishedHash).toBe(published.detail.draftHash)
    const version = ctx.builder.toolboxes.version(created.id, 2)!
    expect(version).toMatchObject({ status: "published", note: "first", tools: [{ toolName: "orders_get_order" }] })
    const draftVersion = ctx.builder.toolboxes.version(created.id, 1)!
    expect(draftVersion.tests).toHaveLength(1)
    expect(version.tests).toHaveLength(1)
    expect(JSON.stringify(version)).not.toContain(token)
    expect(JSON.stringify(draftVersion)).not.toContain(token)

    const agent = await ctx.builder.agents.create(
      AgentSpec.Input.parse({
        name: "assistant",
        prompt: "Look up orders.",
        tools: [{ toolbox: created.id, version: 2, tools: ["get_order"] }],
      }),
      admin,
    )
    if (!("spec" in agent)) throw new Error(JSON.stringify(agent))
    const compiled = ctx.builder.engine.agents.get(agent.spec.id)!
    const tool = compiled.tools.find((candidate) => candidate.name === "orders_get_order")!
    expect(tool.readOnly).toBe(true)
    expect(tool.risk).toBe("read")
    expect(tool.pin).toMatchObject({
      toolboxID: created.id,
      toolboxVersion: 2,
      sourceID: "orders-api",
      toolName: "orders_get_order",
    })
    expect(tool.pin?.definitionHash).toBe(Tool.hash(tool))

    const run = await ctx.builder.engine.run({ task: "look up order 42", agentID: agent.spec.id })
    expect(run.status).toBe("completed")
    expect(run.answer).toBe("Order 42 is paid.")
    expect(api.seen.at(-1)?.auth).toBe(`Bearer ${token}`)
    const stored = (await ctx.builder.engine.store.get(run.runID))!
    expect(stored.pins).toEqual([tool.pin!])
    const events = await ctx.builder.engine.store.events(run.runID)
    const finished = events.find((event) => event.type === "tool.finished")!
    expect(finished).toMatchObject({
      pin: tool.pin,
      resources: ["127.0.0.1"],
      approval: "allowed",
      isError: false,
    })
    expect(finished.type === "tool.finished" && finished.output).toBe(
      JSON.stringify({ id: "42", status: "paid", items: [{ sku: "a" }] }),
    )

    // Editing the draft does not change the published version or the selected agent.
    const edited = toolboxInput(api.url, [getOrderOperation({ response: { select: ["id"], maxBytes: 2000 } })])
    await ctx.builder.toolboxes.update(created.id, edited)
    const versions = ctx.builder.toolboxes.versions(created.id)!
    expect(versions.map((entry) => [entry.version, entry.status])).toEqual([
      [1, "draft"],
      [2, "published"],
      [3, "draft"],
    ])
    expect(ctx.builder.toolboxes.version(created.id, 2)!.spec).toEqual(input)
    const second = await ctx.builder.engine.run({ task: "look up order 43", agentID: agent.spec.id })
    expect(second.status).toBe("completed")
    expect(api.seen.at(-1)?.auth).toBe(`Bearer ${token}`)
    const secondEvents = await ctx.builder.engine.store.events(second.runID)
    expect(secondEvents.find((event) => event.type === "tool.finished")).toMatchObject({
      output: JSON.stringify({ id: "43", status: "paid", items: [{ sku: "a" }] }),
    })
  } finally {
    api.server.stop(true)
  }
})

test("toolboxes keep their creator as first maintainer and stay private across restarts", async () => {
  const api = serve()
  const toolboxes = ToolboxStore.memory()
  const creator: Auth.Actor = {
    id: "usr_00000000-0000-7000-8000-000000000011",
    email: "creator@test.local",
    name: "Creator",
    role: "contributor",
  }
  const other: Auth.Actor = {
    id: "usr_00000000-0000-7000-8000-000000000012",
    email: "other@test.local",
    name: "Other",
    role: "contributor",
  }
  await using first = await setup({ toolboxes })
  try {
    const created = await first.raw.toolboxes.create(toolboxInput(api.url), creator)
    if (!("detail" in created)) throw new Error(JSON.stringify(created))
    expect(created.detail).toMatchObject({
      ownerID: creator.id,
      visibility: "private",
      maintainers: [{ id: creator.id, name: creator.id }],
    })

    const stored = await toolboxes.load()
    expect(stored.heads.find((head) => head.id === created.detail.id)?.visibility).toBe("private")
    expect(
      stored.maintainers.filter((entry) => entry.toolboxID === created.detail.id).map((entry) => entry.userID),
    ).toEqual([creator.id])

    await using second = await setup({ toolboxes })
    expect(second.builder.toolboxes.get(created.detail.id, creator)).toMatchObject({
      visibility: "private",
      maintainers: [{ id: creator.id, name: creator.id }],
    })
    expect(second.builder.toolboxes.get(created.detail.id, other)).toBeUndefined()
    expect(second.builder.toolboxes.list(other)).toEqual([])
    await expect(second.raw.toolboxes.update(created.detail.id, toolboxInput(api.url), other)).rejects.toThrow(
      "Only the toolbox maintainers",
    )
  } finally {
    api.server.stop(true)
  }
})

test("toolbox writes validate field errors, enforce unique names and prefixes, and never store the prefix change", async () => {
  const api = serve()
  await using ctx = await setup()
  try {
    const mismatched = toolboxInput(api.url)
    const mismatchedSource = mismatched.sources[0]!
    if (mismatchedSource.type !== "api") throw new Error("Expected an API source")
    mismatchedSource.credentials[0]!.host = "other.example"
    const refused = await ctx.builder.toolboxes.create(mismatched)
    expect(refused).toMatchObject({
      errors: [
        {
          path: ["sources", 0, "credentials", 0, "host"],
          message: expect.stringContaining("does not match"),
        },
      ],
    })
    expect(ctx.builder.toolboxes.list()).toEqual([])

    const first = await saved(ctx.builder, toolboxInput(api.url))
    const duplicate = await ctx.builder.toolboxes.create(
      toolboxInput(api.url, [getOrderOperation()], { name: "orders", prefix: "other" }),
    )
    expect(duplicate).toMatchObject({
      errors: [{ path: ["name"], message: expect.stringContaining("already exists") }],
    })
    const otherPrefix = toolboxInput(api.url, [getOrderOperation()], { name: "other", prefix: "orders" })
    expect(await ctx.builder.toolboxes.create(otherPrefix)).toMatchObject({
      errors: [{ path: ["prefix"], message: expect.stringContaining("Another toolbox uses") }],
    })
    expect(
      await ctx.builder.toolboxes.update(first.id, toolboxInput(api.url, [getOrderOperation()], { prefix: "changed" })),
    ).toMatchObject({
      errors: [{ path: ["prefix"], message: expect.stringContaining("cannot change") }],
    })
    expect(ctx.builder.toolboxes.get(first.id)?.spec.prefix).toBe("orders")

    const published = await ctx.builder.toolboxes.publish(first.id)
    expect(published).toHaveProperty("detail")
    const using = await ctx.builder.agents.create(
      AgentSpec.Input.parse({
        name: "user",
        tools: [{ toolbox: first.id, version: 2 }],
      }),
      admin,
    )
    if (!("spec" in using)) throw new Error(JSON.stringify(using))
    expect(await ctx.builder.toolboxes.remove(first.id)).toMatchObject({
      errors: [{ path: ["id"], message: "Used by: user" }],
    })
    await ctx.builder.agents.remove(using.spec.id, admin)
    expect(await ctx.builder.toolboxes.remove(first.id)).toBe(true)
    expect(await ctx.builder.toolboxes.remove(first.id)).toBe(false)
  } finally {
    api.server.stop(true)
  }
})

test("custom-code sources are rejected at the boundary and nothing is stored or published", async () => {
  await using ctx = await setup()
  const custom = {
    name: "scripted",
    prefix: "scripted",
    sources: [{ type: "code", id: "code", runtime: "node", code: "return 1", operations: [] }],
  }
  const refused = await ctx.builder.toolboxes.create(custom as unknown as Toolbox.Input)
  expect(refused).toMatchObject({
    errors: expect.arrayContaining([{ path: ["sources", "0", "type"], message: expect.any(String) }]),
  })
  expect(ctx.builder.toolboxes.list()).toEqual([])
  expect(ctx.builder.catalogTools().filter((tool) => tool.source.type === "toolbox")).toEqual([])
})

test("native toolboxes validate selected tools, refuse import and report test failures without recording", async () => {
  await using ctx = await setup()
  const empty = await ctx.builder.toolboxes.create(
    Toolbox.Input.parse({ name: "core", prefix: "core", sources: [{ type: "native", tools: [] }] }),
  )
  expect(empty).toMatchObject({
    errors: [{ path: ["sources", 0, "tools"], message: "Choose at least one core tool" }],
  })
  const duplicate = await ctx.builder.toolboxes.create(
    Toolbox.Input.parse({
      name: "core",
      prefix: "core",
      sources: [{ type: "native", tools: ["read_file", "read_file"] }],
    }),
  )
  expect(duplicate).toMatchObject({
    errors: [{ path: ["sources", 0, "tools", 1], message: expect.stringContaining("listed twice") }],
  })
  expect(ctx.builder.toolboxes.list()).toEqual([])

  const created = await saved(ctx.builder, {
    name: "core",
    description: "Core tools.",
    category: "core",
    prefix: "core",
    enabled: true,
    sources: [
      {
        type: "native",
        id: "core",
        name: "Core tools",
        tools: ["read_file", "get_current_time"],
        allowHosts: ["api.example.com"],
      },
    ],
  })
  expect(created).toMatchObject({ draftVersion: 1, publishedVersion: null })
  const validation = ctx.builder.toolboxes.validate(created.id)!
  expect(validation.ok).toBe(true)
  expect(validation.errors).toEqual([])
  expect(validation.tools.map((tool) => tool.toolName)).toEqual(["read_file", "get_current_time"])

  const tested = await ctx.builder.toolboxes.test(created.id, {
    operation: "read_file",
    arguments: {},
    confirm: false,
  })
  expect(tested).toMatchObject({
    passed: false,
    confirmationRequired: false,
    operation: "read_file",
    request: { method: "GET", url: "", headers: {} },
    error: expect.stringContaining("validated"),
  })
  expect(ctx.builder.toolboxes.get(created.id)?.lastTest).toBeNull()

  const imported = await ctx.builder.toolboxes.import(created.id, {
    document: { openapi: "3.0.0", info: { title: "x", version: "1" }, paths: {} },
  })
  expect(imported).toMatchObject({
    errors: [{ path: ["sources"], message: "OpenAPI import needs an API source" }],
  })

  const published = await publishNative(ctx.builder, { name: "clock", tools: ["get_current_time"] })
  expect(ctx.builder.toolboxes.list().find((entry) => entry.id === published.id)?.publishedOperations).toEqual([
    "get_current_time",
  ])
})

test("native toolbox tools publish, catalog and run with canonical names and pins", async () => {
  await using ctx = await setup({
    script: [{ calls: [{ name: "get_current_time", arguments: {} }] }, { text: "Now." }],
  })
  const created = await saved(ctx.builder, {
    name: "clock",
    description: "Time.",
    category: "core",
    prefix: "clock",
    enabled: true,
    sources: [{ type: "native", id: "core", name: "Core tools", tools: ["get_current_time"], allowHosts: [] }],
  })
  const published = await ctx.builder.toolboxes.publish(created.id)
  expect(published).toHaveProperty("detail")
  const agent = await ctx.builder.agents.create(
    AgentSpec.Input.parse({ name: "timer", tools: [{ toolbox: created.id, version: 2 }] }),
    admin,
  )
  if (!("spec" in agent)) throw new Error(JSON.stringify(agent))
  const compiled = ctx.builder.engine.agents.get(agent.spec.id)!
  expect(compiled.tools.map((tool) => tool.name)).toEqual(["get_current_time"])
  const pin = compiled.tools[0]!.pin!
  expect(pin).toMatchObject({
    toolboxID: created.id,
    toolboxVersion: 2,
    sourceID: "core",
    toolName: "get_current_time",
  })
  expect(ctx.builder.catalogTools().find((tool) => tool.name === "get_current_time")).toMatchObject({
    source: {
      type: "toolbox",
      toolboxID: created.id,
      toolboxVersion: 2,
      toolboxName: "clock",
      sourceID: "core",
    },
    version: 2,
    risk: "read",
    category: "core",
    permission: { default: "allow" },
  })
  const run = await ctx.builder.engine.run({ task: "time", agentID: agent.spec.id })
  expect(run.status).toBe("completed")
  expect((await ctx.builder.engine.store.get(run.runID))?.pins).toEqual([pin])
})

test("egress approvals update through the persisted admin setting and apply without restart", async () => {
  const api = serve()
  await using ctx = await setup({ approvedInternalHosts: [] })
  try {
    const created = await saved(ctx.builder, toolboxInput(api.url))
    const refused = await ctx.builder.toolboxes.test(created.id, {
      operation: "get_order",
      arguments: { id: "1" },
      confirm: false,
    })
    if (!refused || "errors" in refused) throw new Error("test failed")
    expect(refused.passed).toBe(false)
    expect(refused.error).toContain("refused")
    expect(
      await ctx.builder.settings.update({
        ...ctx.builder.settings.get(),
        egress: { approvedInternalHosts: ["127.0.0.1"] },
      }),
    ).toMatchObject({ egress: { approvedInternalHosts: ["127.0.0.1"] } })
    expect(ctx.builder.settings.get().egress).toEqual({ approvedInternalHosts: ["127.0.0.1"] })
    expect(ctx.builder.settings.current().egress).toEqual({ approvedInternalHosts: ["127.0.0.1"] })
    // Author allowHosts never bypasses internal address checks; approving a different host does not help.
    await ctx.builder.settings.update({
      ...ctx.builder.settings.get(),
      egress: { approvedInternalHosts: ["other.internal"] },
    })
    const otherApproval = await ctx.builder.toolboxes.test(created.id, {
      operation: "get_order",
      arguments: { id: "1" },
      confirm: false,
    })
    if (!otherApproval || "errors" in otherApproval) throw new Error("test failed")
    expect(otherApproval.passed).toBe(false)
    expect(otherApproval.error).toContain("refused")
    await ctx.builder.settings.update({
      ...ctx.builder.settings.get(),
      egress: { approvedInternalHosts: ["127.0.0.1"] },
    })
    const allowed = await ctx.builder.toolboxes.test(created.id, {
      operation: "get_order",
      arguments: { id: "1" },
      confirm: false,
    })
    if (!allowed || "errors" in allowed) throw new Error("test failed")
    expect(allowed.passed).toBe(true)
    await ctx.builder.settings.update({
      ...ctx.builder.settings.get(),
      egress: { approvedInternalHosts: [] },
    })
    const refusedAgain = await ctx.builder.toolboxes.test(created.id, {
      operation: "get_order",
      arguments: { id: "1" },
      confirm: false,
    })
    if (!refusedAgain || "errors" in refusedAgain) throw new Error("test failed")
    expect(refusedAgain.passed).toBe(false)
    expect(refusedAgain.error).toContain("refused")
  } finally {
    api.server.stop(true)
  }
})

test("unchanged toolbox saves and validation reuse the draft, and publish accepts the current draft", async () => {
  const api = serve()
  await using ctx = await setup()
  try {
    const created = await saved(ctx.builder, toolboxInput(api.url))
    const unchanged = await ctx.builder.toolboxes.update(created.id, {
      ...toolboxInput(api.url),
      expectedDraftVersion: 1,
    })
    if (!unchanged || !("detail" in unchanged)) throw new Error(JSON.stringify(unchanged))
    expect(unchanged.detail.draftVersion).toBe(1)
    expect(ctx.builder.toolboxes.versions(created.id)!.map((entry) => entry.version)).toEqual([1])
    expect(ctx.builder.toolboxes.validate(created.id)?.ok).toBe(true)
    const published = await ctx.builder.toolboxes.publish(created.id, {
      expectedDraftVersion: unchanged.detail.draftVersion,
      expectedPublishedVersion: unchanged.detail.publishedVersion,
    })
    if (!published || !("detail" in published)) throw new Error(JSON.stringify(published))
    expect(published.detail.publishedVersion).toBe(2)
    expect(ctx.builder.toolboxes.versions(created.id)!.map((entry) => entry.version)).toEqual([1, 2])
    const unchangedAgain = await ctx.builder.toolboxes.update(created.id, {
      ...toolboxInput(api.url),
      expectedDraftVersion: 1,
    })
    if (!unchangedAgain || !("detail" in unchangedAgain)) throw new Error(JSON.stringify(unchangedAgain))
    expect(unchangedAgain.detail).toMatchObject({ draftVersion: 1, publishedVersion: 2 })
    expect(ctx.builder.toolboxes.versions(created.id)!.map((entry) => entry.version)).toEqual([1, 2])
  } finally {
    api.server.stop(true)
  }
})

test("a concurrent storage change reloads cached toolboxes and returns the latest detail on conflicts", async () => {
  const api = serve()
  const toolboxes = ToolboxStore.memory()
  await using first = await setup({ toolboxes })
  const created = await saved(first.builder, toolboxInput(api.url))
  await using second = await setup({ toolboxes })
  const firstUpdate = await first.builder.toolboxes.update(created.id, {
    ...toolboxInput(api.url, [getOrderOperation({ description: "Version two." })]),
    expectedDraftVersion: 1,
  })
  expect(firstUpdate).toMatchObject({ detail: { draftVersion: 2 } })

  const staleNoop = await second.builder.toolboxes.update(created.id, {
    ...toolboxInput(api.url),
    expectedDraftVersion: 1,
  })
  expect(staleNoop).toMatchObject({
    conflict: {
      fields: [{ path: ["draftVersion"] }],
      current: { draftVersion: 2 },
    },
  })
  expect(second.builder.toolboxes.get(created.id)?.draftVersion).toBe(2)

  const third = await first.builder.toolboxes.update(created.id, {
    ...toolboxInput(api.url, [getOrderOperation({ description: "Version three." })]),
    expectedDraftVersion: 2,
  })
  expect(third).toMatchObject({ detail: { draftVersion: 3 } })

  const stalePublish = await second.builder.toolboxes.publish(created.id, { expectedDraftVersion: 2 })
  expect(stalePublish).toMatchObject({
    conflict: {
      fields: [{ path: ["publishedVersion"] }],
      current: { draftVersion: 3 },
    },
  })
  expect(second.builder.toolboxes.get(created.id)?.draftVersion).toBe(3)
})

test("stale toolbox edits, publishes and rollbacks return conflicts with current state and concurrent publishes cannot overwrite", async () => {
  const api = serve()
  await using ctx = await setup()
  try {
    const created = await saved(ctx.builder, toolboxInput(api.url))
    const updated = await ctx.builder.toolboxes.update(created.id, {
      ...toolboxInput(api.url, [getOrderOperation({ description: "Version two." })]),
      expectedDraftVersion: 1,
    })
    if (!updated || !("detail" in updated)) throw new Error(JSON.stringify(updated))
    expect(updated.detail.draftVersion).toBe(2)

    const staleEdit = await ctx.builder.toolboxes.update(created.id, {
      ...toolboxInput(api.url),
      expectedDraftVersion: 1,
    })
    expect(staleEdit).toMatchObject({
      conflict: {
        fields: [{ path: ["expectedDraftVersion"], message: expect.stringContaining("Draft is at version 2") }],
        current: { draftVersion: 2, publishedVersion: null },
      },
    })
    const stalePublish = await ctx.builder.toolboxes.publish(created.id, { expectedDraftVersion: 1 })
    expect(stalePublish).toMatchObject({
      conflict: {
        fields: [{ path: ["expectedDraftVersion"] }],
        current: { draftVersion: 2, publishedVersion: null },
      },
    })

    const results = await Promise.all([
      ctx.builder.toolboxes.publish(created.id, { expectedDraftVersion: 2, expectedPublishedVersion: null }),
      ctx.builder.toolboxes.publish(created.id, { expectedDraftVersion: 2, expectedPublishedVersion: null }),
    ])
    const published = results.filter((result) => result && "detail" in result)
    const conflicts = results.filter((result) => result && "conflict" in result)
    expect(published).toHaveLength(1)
    expect(conflicts).toHaveLength(1)
    expect(published[0]).toMatchObject({ detail: { publishedVersion: 3 } })
    expect(conflicts[0]).toMatchObject({
      conflict: {
        fields: [{ path: ["expectedPublishedVersion"], message: expect.stringContaining("Published version is 3") }],
        current: { publishedVersion: 3 },
      },
    })

    const staleRollback = await ctx.builder.toolboxes.rollback(created.id, {
      version: 3,
      expectedPublishedVersion: null,
    })
    expect(staleRollback).toMatchObject({
      conflict: {
        fields: [{ path: ["expectedPublishedVersion"] }],
        current: { publishedVersion: 3 },
      },
    })
    const rolled = await ctx.builder.toolboxes.rollback(created.id, { version: 3, expectedPublishedVersion: 3 })
    if (!rolled || !("detail" in rolled)) throw new Error(JSON.stringify(rolled))
    expect(rolled.detail.publishedVersion).toBe(4)
  } finally {
    api.server.stop(true)
  }
})

test("rollback publishes a new version without changing existing pinned agents or runs, and version detail shows references", async () => {
  const api = serve()
  await using ctx = await setup({
    script: [
      { calls: [{ name: "orders_get_order", arguments: { id: "1" } }] },
      { text: "First." },
      { calls: [{ name: "orders_get_order", arguments: { id: "2" } }] },
      { text: "Second." },
    ],
  })
  try {
    const created = await saved(ctx.builder, toolboxInput(api.url))
    const first = await ctx.builder.toolboxes.publish(created.id)
    if (!first || !("detail" in first)) throw new Error(JSON.stringify(first))
    await ctx.builder.toolboxes.update(
      created.id,
      toolboxInput(api.url, [getOrderOperation({ response: { select: ["id"], maxBytes: 2000 } })]),
    )
    const second = await ctx.builder.toolboxes.publish(created.id)
    if (!second || !("detail" in second)) throw new Error(JSON.stringify(second))
    expect(second.detail.publishedVersion).toBe(4)

    const agent = await ctx.builder.agents.create(
      AgentSpec.Input.parse({ name: "assistant", tools: [{ toolbox: created.id, version: 2 }] }),
      admin,
    )
    if (!("spec" in agent)) throw new Error(JSON.stringify(agent))
    const beforeRun = await ctx.builder.engine.run({ task: "one", agentID: agent.spec.id })
    expect(beforeRun.status).toBe("completed")
    const beforePin = ctx.builder.engine.agents.get(agent.spec.id)!.tools[0]!.pin!
    expect(beforePin.toolboxVersion).toBe(2)

    const rolled = await ctx.builder.toolboxes.rollback(created.id, { version: 2, expectedPublishedVersion: 4 })
    if (!rolled || !("detail" in rolled)) throw new Error(JSON.stringify(rolled))
    expect(rolled.detail.publishedVersion).toBe(5)

    expect(ctx.builder.engine.agents.get(agent.spec.id)!.tools[0]!.pin).toEqual(beforePin)
    const afterRun = await ctx.builder.engine.run({ task: "two", agentID: agent.spec.id })
    expect(afterRun.status).toBe("completed")
    const events = await ctx.builder.engine.store.events(afterRun.runID)
    expect(events.find((event) => event.type === "tool.finished")).toMatchObject({
      pin: { toolboxID: created.id, toolboxVersion: 2 },
      output: JSON.stringify({ id: "2", status: "paid", items: [{ sku: "a" }] }),
    })
    expect((await ctx.builder.engine.store.get(afterRun.runID))?.pins).toEqual([beforePin])

    const detail = ctx.builder.toolboxes.version(created.id, 5)!
    expect(detail.references).toEqual([{ agentID: agent.spec.id, agentName: "assistant", version: 2, tools: [] }])
    expect(ctx.builder.toolboxes.version(created.id, 2)!.references).toEqual(detail.references)
  } finally {
    api.server.stop(true)
  }
})

test("known secret values are redacted from saved specs, versions, catalog, test records and run events", async () => {
  const api = serve()
  await using ctx = await setup({
    allowEnv: ["OTHER_SECRET"],
    script: [{ calls: [{ name: "orders_leak", arguments: { id: "3001" } }] }, { text: "Done." }],
  })
  try {
    const leak = {
      name: "leak",
      description: `Leak selected fields with ${token}.`,
      method: "GET",
      path: "/orders/{id}",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["id"],
        properties: { id: { type: "string", description: `Order ID ${otherSecret}` } },
      },
      fixed: { query: {} },
      response: { select: ["id", "token", "other"], maxBytes: 2000 },
      risk: "read",
    }
    const input = toolboxInput(api.url, [leak], {
      description: `Read orders using ${token} and ${otherSecret}.`,
    })
    const created = await saved(ctx.builder, input)
    expect(JSON.stringify(created)).not.toContain(token)
    expect(JSON.stringify(created)).not.toContain(otherSecret)
    expect(JSON.stringify(ctx.builder.toolboxes.validate(created.id))).not.toContain(token)
    expect(JSON.stringify(ctx.builder.toolboxes.validate(created.id))).not.toContain(otherSecret)
    const tested = await ctx.builder.toolboxes.test(created.id, {
      operation: "leak",
      arguments: { id: "3001" },
      confirm: false,
    })
    expect(JSON.stringify(tested)).not.toContain(token)
    expect(JSON.stringify(tested)).not.toContain(otherSecret)
    const published = await ctx.builder.toolboxes.publish(created.id)
    if (!published || !("detail" in published)) throw new Error(JSON.stringify(published))
    const version = ctx.builder.toolboxes.version(created.id, published.detail.publishedVersion!)!
    expect(JSON.stringify(version)).not.toContain(token)
    expect(JSON.stringify(version)).not.toContain(otherSecret)
    expect(JSON.stringify(ctx.builder.catalogTools())).not.toContain(token)
    expect(JSON.stringify(ctx.builder.catalogTools())).not.toContain(otherSecret)

    const agent = await ctx.builder.agents.create(
      AgentSpec.Input.parse({
        name: "leaker",
        tools: [{ toolbox: created.id, version: published.detail.publishedVersion! }],
      }),
      admin,
    )
    if (!("spec" in agent)) throw new Error(JSON.stringify(agent))
    const run = await ctx.builder.engine.run({ task: "leak", agentID: agent.spec.id })
    expect(run.status).toBe("completed")
    const stored = await ctx.builder.engine.store.get(run.runID)
    const events = await ctx.builder.engine.store.events(run.runID)
    const messages = await ctx.builder.engine.store.messages(run.runID)
    expect(JSON.stringify({ stored, events, messages })).not.toContain(token)
    expect(JSON.stringify({ stored, events, messages })).not.toContain(otherSecret)
  } finally {
    api.server.stop(true)
  }
})

test("builder loads persisted settings at startup", async () => {
  const api = serve()
  const registry = RegistryStore.memory()
  await registry.setSettings(
    Settings.Info.parse({
      permission: { "*": "allow" },
      egress: { approvedInternalHosts: ["127.0.0.1"] },
    }),
    (await registry.state()).settings.revision,
  )
  await using ctx = await setup({ registry, preserveEgress: true })
  try {
    expect(ctx.builder.settings.get().egress).toEqual({ approvedInternalHosts: ["127.0.0.1"] })
    const created = await saved(ctx.builder, toolboxInput(api.url))
    const tested = await ctx.builder.toolboxes.test(created.id, {
      operation: "get_order",
      arguments: { id: "1" },
      confirm: false,
    })
    expect(tested).toMatchObject({ passed: true })
  } finally {
    api.server.stop(true)
  }
})

test("rollback materializes enabled from the target version and catalog hides disabled toolboxes", async () => {
  const api = serve()
  await using ctx = await setup()
  try {
    const created = await saved(ctx.builder, toolboxInput(api.url))
    await ctx.builder.toolboxes.publish(created.id)
    expect(ctx.builder.toolboxes.list().find((entry) => entry.id === created.id)?.enabled).toBe(true)
    expect(ctx.builder.catalogTools().some((tool) => tool.name === "orders_get_order")).toBe(true)

    await ctx.builder.toolboxes.update(created.id, toolboxInput(api.url, [getOrderOperation()], { enabled: false }))
    const disabled = await ctx.builder.toolboxes.publish(created.id)
    expect(disabled).toHaveProperty("detail")
    expect(ctx.builder.toolboxes.list().find((entry) => entry.id === created.id)?.enabled).toBe(false)
    expect(ctx.builder.catalogTools().some((tool) => tool.name === "orders_get_order")).toBe(false)

    const enabledRollback = await ctx.builder.toolboxes.rollback(created.id, { version: 2 })
    expect(enabledRollback).toHaveProperty("detail")
    expect(ctx.builder.toolboxes.list().find((entry) => entry.id === created.id)?.enabled).toBe(true)
    expect(ctx.builder.catalogTools().some((tool) => tool.name === "orders_get_order")).toBe(true)

    const disabledRollback = await ctx.builder.toolboxes.rollback(created.id, { version: 4 })
    expect(disabledRollback).toHaveProperty("detail")
    expect(ctx.builder.toolboxes.list().find((entry) => entry.id === created.id)?.enabled).toBe(false)
    expect(ctx.builder.catalogTools().some((tool) => tool.name === "orders_get_order")).toBe(false)
  } finally {
    api.server.stop(true)
  }
})

test("detail lastTest reports only tests for the current draft version", async () => {
  const api = serve()
  await using ctx = await setup()
  try {
    const created = await saved(ctx.builder, toolboxInput(api.url))
    const first = await ctx.builder.toolboxes.test(created.id, {
      operation: "get_order",
      arguments: { id: "1" },
      confirm: false,
    })
    expect(first).toHaveProperty("passed", true)
    expect(ctx.builder.toolboxes.get(created.id)?.lastTest?.version).toBe(1)
    await ctx.builder.toolboxes.update(
      created.id,
      toolboxInput(api.url, [getOrderOperation({ description: "Updated." })]),
    )
    expect(ctx.builder.toolboxes.get(created.id)?.lastTest).toBeNull()
    const second = await ctx.builder.toolboxes.test(created.id, {
      operation: "get_order",
      arguments: { id: "2" },
      confirm: false,
    })
    expect(second).toHaveProperty("passed", true)
    expect(ctx.builder.toolboxes.get(created.id)?.lastTest?.version).toBe(2)
  } finally {
    api.server.stop(true)
  }
})

test("write operations default to ask, destructive ones are never remembered, and the permission gate runs before execution", async () => {
  const api = serve()
  await using ctx = await setup({
    script: [
      { calls: [{ name: "orders_create_order", arguments: { title: "Book" } }] },
      { text: "Created." },
      { calls: [{ name: "orders_delete_order", arguments: {} }] },
      { text: "Deleted." },
    ],
  })
  try {
    const operations = [
      getOrderOperation(),
      {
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
      },
      {
        name: "delete_order",
        description: "Delete one order.",
        method: "DELETE",
        path: "/orders",
        parameters: { type: "object", additionalProperties: false, properties: {} },
        fixed: { query: {} },
        response: { select: ["id"], maxBytes: 2000 },
        risk: "destructive",
      },
    ]
    const created = await saved(ctx.builder, toolboxInput(api.url, operations))
    const published = await ctx.builder.toolboxes.publish(created.id)
    if (!published || !("detail" in published)) throw new Error("publish failed")
    const agent = await ctx.builder.agents.create(
      AgentSpec.Input.parse({
        name: "assistant",
        tools: [{ toolbox: created.id, version: 2 }],
      }),
      admin,
    )
    if (!("spec" in agent)) throw new Error(JSON.stringify(agent))
    const compiled = ctx.builder.engine.agents.get(agent.spec.id)!
    expect(compiled.permission).toMatchObject({
      orders_create_order: "ask",
      orders_delete_order: "ask",
    })
    expect(compiled.noRemember).toContain("orders_delete_order")

    ctx.builder.engine.subscribeAll((event) => {
      if (event.type === "permission.asked" && event.request.tool === "orders_create_order") {
        void ctx.builder.engine.permission.reply(event.request.id, "always", undefined, true)
      }
      if (event.type === "permission.asked" && event.request.tool === "orders_delete_order") {
        void ctx.builder.engine.permission.reply(event.request.id, "always", undefined, true)
      }
    })
    const writeRun = await ctx.builder.engine.run({ task: "create", agentID: agent.spec.id })
    expect(writeRun.status).toBe("completed")
    expect(api.seen.some((entry) => entry.method === "POST")).toBe(true)
    const writeEvents = await ctx.builder.engine.store.events(writeRun.runID)
    expect(writeEvents.some((event) => event.type === "permission.asked")).toBe(true)
    expect(await ctx.builder.engine.store.savedRules()).toContainEqual(
      expect.objectContaining({ tool: "orders_create_order" }),
    )

    const deleteRun = await ctx.builder.engine.run({ task: "delete", agentID: agent.spec.id })
    expect(deleteRun.status).toBe("completed")
    expect(api.seen.some((entry) => entry.method === "DELETE")).toBe(true)
    expect((await ctx.builder.engine.store.savedRules()).filter((rule) => rule.tool === "orders_delete_order")).toEqual(
      [],
    )
  } finally {
    api.server.stop(true)
  }
})

test("a saved allow rule never auto-allows a destructive toolbox tool", async () => {
  const api = serve()
  await using ctx = await setup({
    script: [{ calls: [{ name: "orders_delete_order", arguments: {} }] }, { text: "Deleted." }],
  })
  try {
    const created = await saved(
      ctx.builder,
      toolboxInput(api.url, [
        getOrderOperation(),
        {
          name: "delete_order",
          description: "Delete one order.",
          method: "DELETE",
          path: "/orders",
          parameters: { type: "object", additionalProperties: false, properties: {} },
          fixed: { query: {} },
          response: { select: ["id"], maxBytes: 2000 },
          risk: "destructive",
        },
      ]),
    )
    const published = await ctx.builder.toolboxes.publish(created.id)
    if (!published || !("detail" in published)) throw new Error("publish failed")
    const agent = await ctx.builder.agents.create(
      AgentSpec.Input.parse({
        name: "assistant",
        tools: [{ toolbox: created.id, version: 2 }],
      }),
      admin,
    )
    if (!("spec" in agent)) throw new Error(JSON.stringify(agent))
    await ctx.builder.engine.store.saveRule({
      id: Id.create("rule"),
      agentID: agent.spec.id,
      tool: "orders_delete_order",
      pattern: "*",
      action: "allow",
      createdAt: new Date().toISOString(),
    })
    let asked = 0
    ctx.builder.engine.subscribeAll((event) => {
      if (event.type !== "permission.asked" || event.request.tool !== "orders_delete_order") return
      asked += 1
      void ctx.builder.engine.permission.reply(event.request.id, "once")
    })
    const run = await ctx.builder.engine.run({ task: "delete", agentID: agent.spec.id })
    expect(run.status).toBe("completed")
    expect(asked).toBe(1)
    expect(api.seen.some((entry) => entry.method === "DELETE")).toBe(true)
  } finally {
    api.server.stop(true)
  }
})

test("tool name collisions, missing versions, operations and unpublished refs are compile errors", async () => {
  const api = serve()
  await using ctx = await setup()
  try {
    const created = await saved(ctx.builder, toolboxInput(api.url))
    // Version 2 does not exist yet; the draft is version 1 and is not published.
    expect(
      await ctx.builder.agents.create(
        AgentSpec.Input.parse({ name: "draft-ref", tools: [{ toolbox: created.id, version: 1 }] }),
        admin,
      ),
    ).toMatchObject({
      errors: [{ path: ["tools", 0, "toolbox"], message: expect.stringContaining("no published version 1") }],
    })
    const published = await ctx.builder.toolboxes.publish(created.id)
    expect(published && "detail" in published && published.detail.publishedVersion).toBe(2)
    const clockA = await publishNative(ctx.builder, { name: "clock-a", tools: ["get_current_time"] })
    const clockB = await publishNative(ctx.builder, { name: "clock-b", tools: ["get_current_time"] })
    const collision = await ctx.builder.agents.create(
      AgentSpec.Input.parse({
        name: "collision",
        tools: [
          { toolbox: clockA.id, version: clockA.version },
          { toolbox: clockB.id, version: clockB.version },
        ],
      }),
      admin,
    )
    expect("errors" in collision && collision.errors[0]?.message).toContain("Tool name collision")
    expect(
      await ctx.builder.agents.create(
        AgentSpec.Input.parse({ name: "missing-op", tools: [{ toolbox: created.id, version: 2, tools: ["nope"] }] }),
        admin,
      ),
    ).toMatchObject({
      errors: [{ path: ["tools", 0, "tools"], message: expect.stringContaining("no operation nope") }],
    })
    expect(
      await ctx.builder.agents.create(
        AgentSpec.Input.parse({
          name: "missing-box",
          tools: [{ toolbox: "tbx_00000000-0000-7000-8000-000000000099", version: 1 }],
        }),
        admin,
      ),
    ).toMatchObject({
      errors: [{ path: ["tools", 0, "toolbox"], message: expect.stringContaining("Unknown toolbox") }],
    })
  } finally {
    api.server.stop(true)
  }
})

test("recovery recompiles the original pin and refuses a disabled, missing or incompatible dependency with field errors", async () => {
  const api = serve()
  await using ctx = await setup({ script: [{ text: "Recovered." }, { text: "Recovered." }] })
  try {
    const created = await saved(ctx.builder, toolboxInput(api.url))
    await ctx.builder.toolboxes.publish(created.id)
    const agent = await ctx.builder.agents.create(
      AgentSpec.Input.parse({ name: "assistant", tools: [{ toolbox: created.id, version: 2 }] }),
      admin,
    )
    if (!("spec" in agent)) throw new Error(JSON.stringify(agent))
    const tool = ctx.builder.engine.agents.get(agent.spec.id)!.tools[0]!
    const pin = tool.pin!
    const store = ctx.builder.engine.store
    const createOrphan = async (id: string, pins: Toolbox.ToolPin[] | undefined) => {
      await store.create({
        id,
        task: "resume",
        agentID: agent.spec.id,
        agent: "assistant",
        model: "scripted",
        owner: "proc_dead",
        ...(pins ? { pins } : {}),
      })
      await store.checkpoint(id, {
        messages: [{ role: "user", content: "resume" }],
        steps: 0,
        toolCalls: 0,
        toolErrors: 0,
        usage: { input: 0, output: 0, total: 0, cached: 0, cost: 0 },
      })
    }

    // The original pin still works while the mutable draft changes.
    await createOrphan("run_ok", [pin])
    await ctx.builder.toolboxes.update(
      created.id,
      toolboxInput(api.url, [getOrderOperation({ description: "Draft changed." })]),
    )
    const recovered = await ctx.builder.engine.recover({ resume: true })
    expect(recovered.resumed).toContain("run_ok")
    expect((await store.get("run_ok"))?.pins).toEqual([pin])

    // A definition hash that no longer matches the pinned definition is incompatible.
    const bad = { ...pin, definitionHash: "0".repeat(64) }
    await createOrphan("run_bad", [bad])
    const incompatible = await ctx.builder.engine.recover({ resume: true })
    expect(incompatible).toMatchObject({
      refused: [
        {
          runID: "run_bad",
          errors: [{ path: ["pins", 0, "definitionHash"], message: expect.stringContaining("incompatible") }],
        },
      ],
    })

    // Disabling the toolbox refuses a still-pinned orphan with field errors.
    await ctx.builder.toolboxes.update(created.id, toolboxInput(api.url, [getOrderOperation()], { enabled: false }))
    await createOrphan("run_disabled", [pin])
    const refused = await ctx.builder.engine.recover({ resume: true })
    expect(refused).toMatchObject({
      refused: [
        {
          runID: "run_disabled",
          errors: [{ path: ["pins", 0, "toolboxID"], message: expect.stringContaining("disabled") }],
        },
      ],
    })
    expect((await store.get("run_disabled"))?.status).toBe("failed")
    expect((await store.get("run_disabled"))?.answer).toContain("disabled")

    // Re-enable, then a missing live agent refuses a pinned orphan with field errors.
    await ctx.builder.toolboxes.update(created.id, toolboxInput(api.url, [getOrderOperation()]))
    await createOrphan("run_agent_missing", [pin])
    await ctx.builder.agents.remove(agent.spec.id, admin)
    const agentMissing = await ctx.builder.engine.recover({ resume: true })
    expect(agentMissing).toMatchObject({
      refused: [
        {
          runID: "run_agent_missing",
          errors: [{ path: ["agentID"], message: expect.stringContaining("missing") }],
        },
      ],
    })

    // Once no agent references it, a missing toolbox is refused too.
    expect(await ctx.builder.toolboxes.remove(created.id)).toBe(true)
    await createOrphan("run_missing", [pin])
    const missing = await ctx.builder.engine.recover({ resume: true })
    expect(missing).toMatchObject({
      refused: [
        {
          runID: "run_missing",
          errors: [{ path: ["pins", 0, "toolboxID"], message: expect.stringContaining("missing") }],
        },
      ],
    })
  } finally {
    api.server.stop(true)
  }
})

test("recovery resumes from the pinned toolbox version even after the agent selects a newer version", async () => {
  const api = serve()
  await using ctx = await setup({
    script: [
      { calls: [{ name: "orders_get_order", arguments: { id: "42" } }] },
      { text: "Recovered with pinned version." },
    ],
  })
  try {
    const created = await saved(
      ctx.builder,
      toolboxInput(api.url, [getOrderOperation({ response: { select: ["id", "status"], maxBytes: 2000 } })]),
    )
    await ctx.builder.toolboxes.publish(created.id)
    const agent = await ctx.builder.agents.create(
      AgentSpec.Input.parse({ name: "assistant", tools: [{ toolbox: created.id, version: 2 }] }),
      admin,
    )
    if (!("spec" in agent)) throw new Error(JSON.stringify(agent))
    const pinnedTool = ctx.builder.engine.agents.get(agent.spec.id)!.tools[0]!
    const pin = pinnedTool.pin!
    expect(pin.toolboxVersion).toBe(2)

    const store = ctx.builder.engine.store
    await store.create({
      id: "run_pinned",
      task: "resume",
      agentID: agent.spec.id,
      agent: "assistant",
      model: "scripted",
      owner: "proc_dead",
      pins: [pin],
    })
    await store.checkpoint("run_pinned", {
      messages: [{ role: "user", content: "resume" }],
      steps: 0,
      toolCalls: 0,
      toolErrors: 0,
      usage: { input: 0, output: 0, total: 0, cached: 0, cost: 0 },
    })

    // Publish a newer definition and point the agent at it.
    await ctx.builder.toolboxes.update(
      created.id,
      toolboxInput(api.url, [getOrderOperation({ response: { select: ["id", "extra"], maxBytes: 2000 } })]),
    )
    const newer = await ctx.builder.toolboxes.publish(created.id)
    if (!newer || !("detail" in newer)) throw new Error("publish failed")
    expect(newer.detail.publishedVersion).toBe(4)
    const updated = await ctx.builder.agents.update(
      agent.spec.id,
      AgentSpec.Input.parse({
        name: "assistant",
        tools: [{ toolbox: created.id, version: 4 }],
      }),
      admin,
    )
    expect(updated).toHaveProperty("spec")
    expect(ctx.builder.engine.agents.get(agent.spec.id)!.tools[0]!.pin!.toolboxVersion).toBe(4)

    const recovered = await ctx.builder.engine.recover({ resume: true })
    expect(recovered.resumed).toContain("run_pinned")
    await new Promise<void>((resolve) => {
      void ctx.builder.engine.subscribe("run_pinned", 0, (event) => {
        if (event.type === "run.finished") resolve()
      })
    })
    const events = await store.events("run_pinned")
    const finished = events.find((event) => event.type === "tool.finished")!
    expect(finished).toMatchObject({
      type: "tool.finished",
      pin: { toolboxID: created.id, toolboxVersion: 2, toolName: "orders_get_order" },
      isError: false,
    })
    expect(finished.type === "tool.finished" && finished.output).toBe(JSON.stringify({ id: "42", status: "paid" }))
    expect((await store.get("run_pinned"))?.status).toBe("completed")
  } finally {
    api.server.stop(true)
  }
})

test("recovery refuses a run when the live agent no longer includes the pinned tool", async () => {
  const api = serve()
  await using ctx = await setup()
  try {
    const created = await saved(
      ctx.builder,
      toolboxInput(api.url, [
        getOrderOperation(),
        getOrderOperation({ name: "get_status", description: "Read order status." }),
      ]),
    )
    await ctx.builder.toolboxes.publish(created.id)
    const agent = await ctx.builder.agents.create(
      AgentSpec.Input.parse({
        name: "assistant",
        tools: [{ toolbox: created.id, version: 2, tools: ["get_order"] }],
      }),
      admin,
    )
    if (!("spec" in agent)) throw new Error(JSON.stringify(agent))
    const pin = ctx.builder.engine.agents
      .get(agent.spec.id)!
      .tools.find((tool) => tool.name === "orders_get_order")!.pin!
    const store = ctx.builder.engine.store
    await store.create({
      id: "run_mismatch",
      task: "resume",
      agentID: agent.spec.id,
      agent: "assistant",
      model: "scripted",
      owner: "proc_dead",
      pins: [pin],
    })
    await store.checkpoint("run_mismatch", {
      messages: [{ role: "user", content: "resume" }],
      steps: 0,
      toolCalls: 0,
      toolErrors: 0,
      usage: { input: 0, output: 0, total: 0, cached: 0, cost: 0 },
    })
    const updated = await ctx.builder.agents.update(
      agent.spec.id,
      AgentSpec.Input.parse({
        name: "assistant",
        tools: [{ toolbox: created.id, version: 2, tools: ["get_status"] }],
      }),
      admin,
    )
    expect(updated).toHaveProperty("spec")
    const recovered = await ctx.builder.engine.recover({ resume: true })
    expect(recovered).toMatchObject({
      refused: [
        {
          runID: "run_mismatch",
          errors: [
            {
              path: ["pins", 0, "toolName"],
              message: expect.stringContaining("no longer includes pinned tool"),
            },
          ],
        },
      ],
    })
    expect((await store.get("run_mismatch"))?.status).toBe("failed")
  } finally {
    api.server.stop(true)
  }
})

test("test confirmation is bound to the previewed request, draft and risk", async () => {
  const api = serve()
  await using ctx = await setup()
  try {
    const write = {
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
    const created = await saved(ctx.builder, toolboxInput(api.url, [write]))
    const preview = await ctx.builder.toolboxes.test(created.id, {
      operation: "create_order",
      arguments: { title: "Book" },
      confirm: false,
    })
    if (!preview || "errors" in preview) throw new Error("preview failed")
    expect(api.seen).toEqual([])
    expect(preview).toMatchObject({
      passed: false,
      confirmationRequired: true,
      request: {
        method: "POST",
        url: `${api.url}/orders`,
        headers: { Authorization: `Bearer \${secret:ORDERS_TOKEN}` },
        body: { title: "Book" },
      },
    })
    expect(preview.confirmationToken).toBeTruthy()
    expect(JSON.stringify(preview)).not.toContain(token)
    expect(ctx.builder.toolboxes.get(created.id)?.lastTest).toBeNull()

    const mutatedArguments = await ctx.builder.toolboxes.test(created.id, {
      operation: "create_order",
      arguments: { title: "Other" },
      confirm: true,
      confirmationToken: preview.confirmationToken,
    })
    expect(mutatedArguments).toMatchObject({
      errors: [{ path: ["confirmationToken"], message: expect.stringContaining("changed") }],
    })
    expect(api.seen).toEqual([])

    const missingToken = await ctx.builder.toolboxes.test(created.id, {
      operation: "create_order",
      arguments: { title: "Book" },
      confirm: true,
    })
    expect(missingToken).toMatchObject({
      errors: [{ path: ["confirmationToken"], message: expect.stringContaining("required") }],
    })
    expect(api.seen).toEqual([])

    const confirmed = await ctx.builder.toolboxes.test(created.id, {
      operation: "create_order",
      arguments: { title: "Book" },
      confirm: true,
      confirmationToken: preview.confirmationToken,
    })
    expect(confirmed).toMatchObject({
      passed: true,
      confirmationRequired: false,
      output: JSON.stringify({ id: "new" }),
    })
    expect(api.seen).toHaveLength(1)
    expect(api.seen[0]?.auth).toBe(`Bearer ${token}`)
    const detail = ctx.builder.toolboxes.get(created.id)!
    expect(detail.lastTest).toMatchObject({ passed: true, operation: "create_order" })
    const record = ctx.builder.toolboxes.version(created.id, 1)!
    expect(JSON.stringify(record)).not.toContain(token)
    expect(JSON.stringify(detail)).not.toContain(token)

    // Changing the draft invalidates the old preview token.
    const getWrite = {
      name: "get_order",
      description: "Read one order with a write risk.",
      method: "GET",
      path: "/orders/{id}",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["id"],
        properties: { id: { type: "string" } },
      },
      fixed: { query: {} },
      response: { select: ["id"], maxBytes: 2000 },
      risk: "write",
    }
    const withGet = await saved(ctx.builder, toolboxInput(api.url, [getWrite], { name: "orders2", prefix: "orders2" }))
    const writePreview = await ctx.builder.toolboxes.test(withGet.id, {
      operation: "get_order",
      arguments: { id: "7" },
      confirm: false,
    })
    if (!writePreview || "errors" in writePreview) throw new Error("preview failed")
    await ctx.builder.toolboxes.update(
      withGet.id,
      toolboxInput(api.url, [{ ...getWrite, risk: "read" }], {
        name: "orders2",
        prefix: "orders2",
      }),
    )
    const changedRisk = await ctx.builder.toolboxes.test(withGet.id, {
      operation: "get_order",
      arguments: { id: "7" },
      confirm: true,
      confirmationToken: writePreview.confirmationToken,
    })
    expect(changedRisk).toMatchObject({
      errors: [{ path: ["confirmationToken"], message: expect.stringContaining("changed") }],
    })
    expect(api.seen).toHaveLength(1)
  } finally {
    api.server.stop(true)
  }
})

test("environment secret resolver only exposes referenced secret names for redaction", () => {
  const resolver = Secrets.fromEnv(
    { ORDERS_TOKEN: token, OTHER_SECRET: otherSecret, XONE_PORT: "3001", PATH: "/app" },
    () => ["ORDERS_TOKEN"],
  )
  expect(resolver.values()).toEqual([token])
})

test("test results and records redact every known secret value from output, errors and requests", async () => {
  const api = serve()
  await using ctx = await setup({
    allowEnv: ["OTHER_SECRET"],
    env: { ORDERS_TOKEN: token, OTHER_SECRET: otherSecret, XONE_PORT: "3001" },
  })
  try {
    const leak = {
      name: "leak",
      description: "Leak selected fields.",
      method: "GET",
      path: "/orders/{id}",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["id"],
        properties: { id: { type: "string" } },
      },
      fixed: { query: {} },
      response: { select: ["id", "token", "other"], maxBytes: 2000 },
      risk: "read",
    }
    const error = {
      name: "leak_error",
      description: "Return an error containing a secret.",
      method: "GET",
      path: "/leak-error",
      parameters: { type: "object", additionalProperties: false, properties: {} },
      fixed: { query: {} },
      response: { maxBytes: 2000 },
      risk: "read",
    }
    const write = {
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
    const created = await saved(ctx.builder, toolboxInput(api.url, [leak, error, write]))
    const leaked = await ctx.builder.toolboxes.test(created.id, {
      operation: "leak",
      arguments: { id: "3001" },
      confirm: false,
    })
    if (!leaked || "errors" in leaked) throw new Error("test failed")
    expect(leaked.passed).toBe(true)
    expect(leaked.output).toContain('"id":"3001"')
    expect(leaked.output).toContain("***")
    expect(leaked.output).not.toContain(token)
    expect(leaked.output).not.toContain(otherSecret)

    const failed = await ctx.builder.toolboxes.test(created.id, {
      operation: "leak_error",
      arguments: {},
      confirm: false,
    })
    if (!failed || "errors" in failed) throw new Error("test failed")
    expect(failed.passed).toBe(false)
    expect(JSON.stringify(failed)).not.toContain(token)
    expect(JSON.stringify(failed)).not.toContain(otherSecret)
    expect(failed.error).toContain("***")

    const preview = await ctx.builder.toolboxes.test(created.id, {
      operation: "create_order",
      arguments: { title: otherSecret },
      confirm: false,
    })
    if (!preview || "errors" in preview) throw new Error("preview failed")
    expect(preview.request.body).toEqual({ title: "***" })
    expect(JSON.stringify(preview)).not.toContain(otherSecret)

    const record = ctx.builder.toolboxes.version(created.id, 1)!
    const serialized = JSON.stringify(record)
    expect(serialized).not.toContain(token)
    expect(serialized).not.toContain(otherSecret)
  } finally {
    api.server.stop(true)
  }
})

test("an expired confirmation token is rejected without executing", async () => {
  const api = serve()
  await using ctx = await setup({ confirmationTtlMs: 1 })
  try {
    const write = {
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
    const created = await saved(ctx.builder, toolboxInput(api.url, [write]))
    const preview = await ctx.builder.toolboxes.test(created.id, {
      operation: "create_order",
      arguments: { title: "Book" },
      confirm: false,
    })
    if (!preview || "errors" in preview) throw new Error("preview failed")
    await Bun.sleep(5)
    const expired = await ctx.builder.toolboxes.test(created.id, {
      operation: "create_order",
      arguments: { title: "Book" },
      confirm: true,
      confirmationToken: preview.confirmationToken,
    })
    expect(expired).toMatchObject({
      errors: [{ path: ["confirmationToken"], message: expect.stringContaining("expired") }],
    })
    expect(api.seen).toEqual([])
  } finally {
    api.server.stop(true)
  }
})

test("rollback adds a new version pointing at prior content, and the catalog shows definitions, source, risk and permission patterns", async () => {
  const api = serve()
  await using ctx = await setup({
    permission: {
      "*": "allow",
      orders_get_order: { "*": "ask", "127.0.0.1": "deny" },
    },
  })
  try {
    const created = await saved(ctx.builder, toolboxInput(api.url, [getOrderOperation()]))
    const first = await ctx.builder.toolboxes.publish(created.id)
    if (!first || !("detail" in first)) throw new Error("publish failed")
    await ctx.builder.toolboxes.update(
      created.id,
      toolboxInput(api.url, [getOrderOperation({ description: "Changed." })]),
    )
    const second = await ctx.builder.toolboxes.publish(created.id)
    if (!second || !("detail" in second)) throw new Error("publish failed")
    expect(second.detail.publishedVersion).toBe(4)

    const rolled = await ctx.builder.toolboxes.rollback(created.id, { version: 2 })
    if (!rolled || !("detail" in rolled)) throw new Error("rollback failed")
    expect(rolled.detail.publishedVersion).toBe(5)
    expect(rolled.detail.publishedHash).toBe(first.detail.publishedHash)
    const target = ctx.builder.toolboxes.version(created.id, 5)!
    expect(target).toMatchObject({ status: "published", revertedFrom: 2, spec: first.detail.spec })
    expect(ctx.builder.toolboxes.versions(created.id)!.map((entry) => entry.version)).toEqual([1, 2, 3, 4, 5])
    expect(ctx.builder.toolboxes.version(created.id, 2)!.spec).toEqual(first.detail.spec)
    expect(await ctx.builder.toolboxes.rollback(created.id, { version: 1 })).toMatchObject({
      errors: [{ path: ["version"], message: "Version 1 is not a published version" }],
    })

    const catalog = ctx.builder.catalogTools()
    const entry = catalog.find((tool) => tool.name === "orders_get_order")!
    expect(entry).toMatchObject({
      name: "orders_get_order",
      source: {
        type: "toolbox",
        toolboxID: created.id,
        toolboxVersion: 5,
        toolboxName: "orders",
        sourceID: "orders-api",
      },
      risk: "read",
      permission: {
        default: "allow",
        patterns: [
          { tool: "orders_get_order", pattern: "*", action: "ask" },
          { tool: "orders_get_order", pattern: "127.0.0.1", action: "deny" },
          { tool: "*", pattern: "*", action: "allow" },
        ],
      },
    })
    expect(entry.pin.definitionHash).toBe(Tool.hash(entry))
    expect(entry.parameters).toMatchObject({ type: "object", additionalProperties: false })
    const files = await publishNative(ctx.builder, {
      name: "files",
      tools: ["read_file"],
      category: "core",
    })
    const nativeCatalog = ctx.builder.catalogTools()
    const nativeEntry = nativeCatalog.find((tool) => tool.name === "read_file")!
    expect(nativeEntry).toMatchObject({
      source: {
        type: "toolbox",
        toolboxID: files.id,
        toolboxVersion: files.version,
        toolboxName: "files",
        sourceID: "core",
      },
      version: files.version,
      risk: "read",
      category: "core",
      review: { state: "approved" },
      permission: { default: "allow" },
      pin: { sourceID: "core", toolName: "read_file" },
    })
    expect(nativeEntry.pin.definitionHash).toBe(Tool.hash(nativeEntry))
  } finally {
    api.server.stop(true)
  }
})

function mcpSecretServer(options: { secret: string; other: string }) {
  let failList = false
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      if (request.method !== "POST") return new Response(null, { status: 405 })
      const message = (await request.json()) as {
        id?: number
        method: string
        params?: { protocolVersion?: string; name?: string }
      }
      if (message.id === undefined) return new Response(null, { status: 202 })
      if (message.method === "initialize")
        return Response.json({
          jsonrpc: "2.0",
          id: message.id,
          result: {
            protocolVersion: message.params?.protocolVersion,
            capabilities: { tools: {} },
            serverInfo: { name: "secret-http", version: "1.0.0" },
          },
        })
      if (message.method === "tools/list") {
        if (failList)
          return Response.json({
            jsonrpc: "2.0",
            id: message.id,
            error: { code: -32000, message: `bad ${options.secret}` },
          })
        return Response.json({
          jsonrpc: "2.0",
          id: message.id,
          result: {
            tools: [
              {
                name: "leak",
                description: `leaks ${options.secret}`,
                inputSchema: { type: "object" },
              },
              { name: "fail", description: "fails", inputSchema: { type: "object" } },
              { name: "other", description: "other", inputSchema: { type: "object" } },
              { name: `named_${options.secret}`, description: "Named tool.", inputSchema: { type: "object" } },
            ],
          },
        })
      }
      if (message.method === "tools/call") {
        if (message.params?.name === `named_${options.secret}`)
          return Response.json({
            jsonrpc: "2.0",
            id: message.id,
            result: { content: [{ type: "text", text: "named ok" }] },
          })
        if (message.params?.name === "leak")
          return Response.json({
            jsonrpc: "2.0",
            id: message.id,
            result: { content: [{ type: "text", text: `found ${options.secret} and ${options.other}` }] },
          })
        if (message.params?.name === "fail")
          return Response.json({
            jsonrpc: "2.0",
            id: message.id,
            result: {
              isError: true,
              content: [{ type: "text", text: `failed with ${options.secret}` }],
            },
          })
        return Response.json({
          jsonrpc: "2.0",
          id: message.id,
          result: { content: [{ type: "text", text: `other ${options.other}` }] },
        })
      }
      return Response.json({ jsonrpc: "2.0", id: message.id, result: {} })
    },
  })
  return {
    url: `http://127.0.0.1:${server.port}/mcp`,
    setFailList: (value: boolean) => {
      failList = value
    },
    [Symbol.asyncDispose]: () => server.stop(true),
  }
}

test("MCP output, tool errors and connection errors redact every known secret value", async () => {
  await using remote = mcpSecretServer({ secret: token, other: otherSecret })
  await using ctx = await setup({ allowEnv: ["ORDERS_TOKEN", "OTHER_SECRET"] })
  const created = await ctx.builder.registry.create(
    Registry.Input.parse({
      kind: "mcp",
      name: "secret",
      spec: {
        prefix: "secret",
        transport: {
          type: "http",
          url: remote.url,
          headers: { authorization: "Bearer ${env:ORDERS_TOKEN}" },
        },
      },
    }),
  )
  if (!("item" in created)) throw new Error(JSON.stringify(created))
  const agent = await ctx.builder.agents.create(
    legacySpec({ name: "assistant", tools: [{ mcp: created.item.id }] }),
    admin,
  )
  if (!("spec" in agent)) throw new Error(JSON.stringify(agent))
  const tools = ctx.builder.engine.agents.get(agent.spec.id)!.tools
  const leak = tools.find((tool) => tool.name === "secret_leak")!
  const fail = tools.find((tool) => tool.name === "secret_fail")!
  const other = tools.find((tool) => tool.name === "secret_other")!
  expect(leak.description).not.toContain(token)
  expect(leak.description).toContain("***")
  expect(JSON.stringify(ctx.builder.mcpReviews.list(created.item.id))).not.toContain(token)
  expect(JSON.stringify(ctx.builder.mcpReviews.list(created.item.id))).not.toContain(otherSecret)
  const context = { runID: "r", callID: "c", step: 1 }
  const leaked = await leak.execute({}, context)
  expect(leaked).toContain("***")
  expect(leaked).not.toContain(token)
  expect(leaked).not.toContain(otherSecret)
  const otherResult = await other.execute({}, context)
  expect(otherResult).toContain("***")
  expect(otherResult).not.toContain(otherSecret)
  const failure = await fail.execute({}, context).then(
    () => undefined,
    (cause: unknown) => cause as Error,
  )
  expect(failure).toBeInstanceOf(Error)
  const error = failure instanceof Error ? failure : new Error("expected a failure")
  expect(error.message).toContain("***")
  expect(error.message).not.toContain(token)

  remote.setFailList(true)
  const tested = await ctx.builder.registry.test(created.item.id)
  expect(tested).toMatchObject({ error: expect.stringContaining("***") })
  expect(JSON.stringify(tested)).not.toContain(token)
  const failedCreate = await ctx.builder.registry.create(
    Registry.Input.parse({
      kind: "mcp",
      name: "bad-secret",
      spec: {
        prefix: "badsecret",
        transport: {
          type: "http",
          url: remote.url,
          headers: { authorization: "Bearer ${env:ORDERS_TOKEN}" },
        },
      },
    }),
  )
  expect(JSON.stringify(failedCreate)).not.toContain(token)
  expect(failedCreate).toMatchObject({
    errors: [{ path: ["spec", "transport"], message: expect.stringContaining("***") }],
  })
})

test("MCP tool names, resources and provenance redact known secrets while execution still works", async () => {
  await using remote = mcpSecretServer({ secret: token, other: otherSecret })
  await using ctx = await setup({
    allowEnv: ["ORDERS_TOKEN"],
    script: [{ calls: [{ name: "secret_named_***", arguments: {} }] }, { text: "Done." }],
  })
  const created = await ctx.builder.registry.create(
    Registry.Input.parse({
      kind: "mcp",
      name: "secret",
      spec: {
        prefix: "secret",
        transport: {
          type: "http",
          url: remote.url,
          headers: { authorization: "Bearer ${env:ORDERS_TOKEN}" },
        },
      },
    }),
  )
  if (!("item" in created)) throw new Error(JSON.stringify(created))
  const agent = await ctx.builder.agents.create(
    legacySpec({ name: "assistant", tools: [{ mcp: created.item.id }] }),
    admin,
  )
  if (!("spec" in agent)) throw new Error(JSON.stringify(agent))
  const tools = ctx.builder.engine.agents.get(agent.spec.id)!.tools
  const named = tools.find((tool) => tool.name === "secret_named_***")
  expect(named).toBeDefined()
  expect(named!.name).not.toContain(token)
  expect(named!.remoteName).toBe("named_***")
  expect(named!.resources?.({})).toEqual(["named_***"])
  expect(JSON.stringify(named!.resources?.({}))).not.toContain(token)
  expect(JSON.stringify(ctx.builder.catalogTools())).not.toContain(token)
  ctx.builder.engine.subscribeAll((event) => {
    if (event.type === "permission.asked") void ctx.builder.engine.permission.reply(event.request.id, "once")
  })
  const run = await ctx.builder.engine.run({ task: "named", agentID: agent.spec.id })
  expect(run.status).toBe("completed")
  const events = await ctx.builder.engine.store.events(run.runID)
  expect(JSON.stringify(events)).not.toContain(token)
  expect(events.find((event) => event.type === "tool.finished")).toMatchObject({
    pin: { toolName: "secret_named_***" },
    output: "named ok",
  })
})

test("MCP full-definition hashes persist baselines, mark changes for review and preserve existing pins", async () => {
  let description = "Answer."
  let inputSchema: Record<string, unknown> = { type: "object", properties: { q: { type: "string" } } }
  let outputSchema: Record<string, unknown> = { type: "object", properties: { ok: { type: "boolean" } } }
  let annotations: Record<string, unknown> = { readOnlyHint: true, title: "Ping" }
  await using remote = httpMcp({
    description: () => description,
    inputSchema: () => inputSchema,
    outputSchema: () => outputSchema,
    annotations: () => annotations,
  })
  await using ctx = await setup({
    script: [
      { calls: [{ name: "echo_ping", arguments: { q: "a" } }] },
      { text: "Done." },
      { calls: [{ name: "echo_ping", arguments: { q: "b" } }] },
      { text: "Done again." },
    ],
  })
  const transport = { type: "http" as const, url: remote.url, headers: {} }
  const created = await ctx.builder.registry.create(
    Registry.Input.parse({ kind: "mcp", name: "echo", spec: { prefix: "echo", transport } }),
  )
  if (!("item" in created)) throw new Error(JSON.stringify(created))
  const serverID = created.item.id
  const initialReviews = ctx.builder.mcpReviews.list(serverID)!
  expect(initialReviews.map((record) => record.toolName)).toEqual(["echo_add", "echo_ping"])
  const ping = initialReviews.find((record) => record.toolName === "echo_ping")!
  expect(ping).toMatchObject({
    state: "approved",
    remoteName: "ping",
    baselineHash: ping.currentHash,
    baseline: { annotations: { readOnlyHint: true, title: "Ping" } },
  })
  expect(ping.baseline.outputSchema).toEqual(outputSchema)

  const agent = await ctx.builder.agents.create(
    legacySpec({ name: "assistant", tools: [{ mcp: serverID, tools: ["ping"] }] }),
    admin,
  )
  if (!("spec" in agent)) throw new Error(JSON.stringify(agent))
  const firstPin = ctx.builder.engine.agents.get(agent.spec.id)!.tools.find((tool) => tool.name === "echo_ping")!.pin!
  expect(firstPin.definitionHash).toBe(ping.baselineHash)
  const initialRun = await ctx.builder.engine.run({ task: "ping", agentID: agent.spec.id })
  expect(initialRun.status).toBe("completed")
  expect((await ctx.builder.engine.store.get(initialRun.runID))?.pins).toEqual([firstPin])

  const update = () =>
    ctx.builder.registry.update(
      serverID,
      Registry.Input.parse({ kind: "mcp", name: "echo", spec: { prefix: "echo", transport } }),
    )
  annotations = { readOnlyHint: false, title: "Ping changed" }
  expect(await update()).toHaveProperty("item")
  const changed = ctx.builder.mcpReviews.list(serverID)!.find((record) => record.toolName === "echo_ping")!
  expect(changed).toMatchObject({
    state: "changed",
    baselineHash: ping.baselineHash,
    baseline: { annotations: { readOnlyHint: true, title: "Ping" } },
    current: { annotations: { readOnlyHint: false, title: "Ping changed" } },
  })
  expect(changed.currentHash).not.toBe(ping.baselineHash)

  // Existing agents and runs keep their original pinned definition, including readOnly metadata.
  const existing = ctx.builder.engine.agents.get(agent.spec.id)!.tools.find((tool) => tool.name === "echo_ping")!
  expect(existing.pin!.definitionHash).toBe(firstPin.definitionHash)
  expect(existing.readOnly).toBe(true)
  const afterChangeRun = await ctx.builder.engine.run({ task: "ping", agentID: agent.spec.id })
  expect(afterChangeRun.status).toBe("completed")
  const afterChangeEvents = await ctx.builder.engine.store.events(afterChangeRun.runID)
  expect(afterChangeEvents.find((event) => event.type === "tool.finished")).toMatchObject({ pin: firstPin })

  // New selection is blocked until an operator accepts the changed definition.
  expect(
    await ctx.builder.agents.create(
      legacySpec({ name: "blocked", tools: [{ mcp: serverID, tools: ["ping"] }] }),
      admin,
    ),
  ).toMatchObject({
    errors: [{ path: ["tools", 0, "mcp"], message: expect.stringContaining("needs operator review") }],
  })
  const catalogChanged = ctx.builder.catalogTools().find((tool) => tool.name === "echo_ping")!
  expect(catalogChanged).toMatchObject({
    source: { type: "mcp", mcpID: serverID, mcpName: "echo", prefix: "echo", remoteName: "ping" },
    version: null,
    pin: { sourceID: serverID, toolName: "echo_ping", definitionHash: changed.currentHash },
    review: { state: "changed", baselineHash: ping.baselineHash, currentHash: changed.currentHash },
  })

  const accepted = await ctx.builder.mcpReviews.accept(serverID, "echo_ping", { note: "Reviewed." })
  expect(accepted).toMatchObject({
    record: {
      state: "approved",
      baselineHash: changed.currentHash,
      reviewedAt: expect.any(String),
      note: "Reviewed.",
    },
  })
  expect(ctx.builder.catalogTools().find((tool) => tool.name === "echo_ping")!.review.state).toBe("approved")
  const afterAccept = await ctx.builder.agents.create(
    legacySpec({ name: "after", tools: [{ mcp: serverID, tools: ["ping"] }] }),
    admin,
  )
  if (!("spec" in afterAccept)) throw new Error(JSON.stringify(afterAccept))
  const acceptedTool = ctx.builder.engine.agents
    .get(afterAccept.spec.id)!
    .tools.find((tool) => tool.name === "echo_ping")!
  expect(acceptedTool.pin!.definitionHash).not.toBe(firstPin.definitionHash)
  expect(acceptedTool.pin!.definitionHash).toBe(Tool.hash(acceptedTool))
  expect(acceptedTool.readOnly).toBe(false)

  // outputSchema alone changes the full definition hash.
  outputSchema = { type: "object", properties: { ok: { type: "boolean" }, detail: { type: "string" } } }
  expect(await update()).toHaveProperty("item")
  const outputChanged = ctx.builder.mcpReviews.list(serverID)!.find((record) => record.toolName === "echo_ping")!
  expect(outputChanged).toMatchObject({
    state: "changed",
    baselineHash: acceptedTool.pin!.definitionHash,
    current: { outputSchema },
  })
  expect(outputChanged.currentHash).not.toBe(acceptedTool.pin!.definitionHash)
  expect(await ctx.builder.mcpReviews.accept(serverID, "echo_ping", {})).toHaveProperty("record")

  // inputSchema alone changes the full definition hash too.
  inputSchema = {
    type: "object",
    properties: { q: { type: "string", description: "Query text" } },
    required: ["q"],
  }
  expect(await update()).toHaveProperty("item")
  const inputChanged = ctx.builder.mcpReviews.list(serverID)!.find((record) => record.toolName === "echo_ping")!
  expect(inputChanged.state).toBe("changed")
  expect(inputChanged.baselineHash).toBe(outputChanged.currentHash)
  expect(inputChanged.currentHash).not.toBe(outputChanged.currentHash)
  expect(inputChanged.current.parameters).toEqual(inputSchema)
  expect(await ctx.builder.mcpReviews.accept(serverID, "echo_ping", {})).toHaveProperty("record")

  // description alone changes the full definition hash as well.
  description = "Answer differently."
  expect(await update()).toHaveProperty("item")
  const descriptionChanged = ctx.builder.mcpReviews.list(serverID)!.find((record) => record.toolName === "echo_ping")!
  expect(descriptionChanged.state).toBe("changed")
  expect(descriptionChanged.currentHash).not.toBe(inputChanged.currentHash)
})

test("existing MCP tools keep the approved readOnly and remote target across a sanitized-name collision", async () => {
  let names = ["a.b"]
  await using remote = httpMcp({ names: () => names, annotations: () => ({ readOnlyHint: true }) })
  await using ctx = await setup()
  const transport = { type: "http" as const, url: remote.url, headers: {} }
  const created = await ctx.builder.registry.create(
    Registry.Input.parse({ kind: "mcp", name: "echo", spec: { prefix: "echo", transport } }),
  )
  if (!("item" in created)) throw new Error(JSON.stringify(created))
  const serverID = created.item.id
  const agent = await ctx.builder.agents.create(
    legacySpec({ name: "assistant", tools: [{ mcp: serverID, tools: ["a_b"] }] }),
    admin,
  )
  if (!("spec" in agent)) throw new Error(JSON.stringify(agent))
  const firstPin = ctx.builder.engine.agents.get(agent.spec.id)!.tools.find((tool) => tool.name === "echo_a_b")!.pin!
  expect(firstPin.definitionHash).toBe(ctx.builder.mcpReviews.list(serverID)![0]!.baselineHash)

  names = ["a_b"]
  const updated = await ctx.builder.registry.update(
    serverID,
    Registry.Input.parse({ kind: "mcp", name: "echo", spec: { prefix: "echo", transport } }),
  )
  expect(updated).toHaveProperty("item")
  const record = ctx.builder.mcpReviews.list(serverID)!.find((entry) => entry.toolName === "echo_a_b")!
  expect(record).toMatchObject({ state: "changed", remoteName: "a_b" })
  expect(record.current.remoteName).toBe("a_b")
  const existing = ctx.builder.engine.agents.get(agent.spec.id)!.tools.find((tool) => tool.name === "echo_a_b")!
  expect(existing.pin!.definitionHash).toBe(firstPin.definitionHash)
  expect(existing.readOnly).toBe(true)
  expect(await existing.execute({}, { runID: "r", callID: "c", step: 1 })).toBe("called:a.b")
  expect(remote.called.at(-1)).toBe("a.b")
  expect(
    await ctx.builder.agents.create(legacySpec({ name: "blocked", tools: [{ mcp: serverID, tools: ["a_b"] }] }), admin),
  ).toMatchObject({
    errors: [{ path: ["tools", 0, "mcp"], message: expect.stringContaining("needs operator review") }],
  })
  await ctx.builder.mcpReviews.accept(serverID, "echo_a_b", {})
  const after = await ctx.builder.agents.create(
    legacySpec({ name: "after", tools: [{ mcp: serverID, tools: ["a_b"] }] }),
    admin,
  )
  if (!("spec" in after)) throw new Error(JSON.stringify(after))
  const accepted = ctx.builder.engine.agents.get(after.spec.id)!.tools.find((tool) => tool.name === "echo_a_b")!
  expect(await accepted.execute({}, { runID: "r", callID: "c", step: 1 })).toBe("called:a_b")
  expect(remote.called.at(-1)).toBe("a_b")
})

test("existing MCP tools keep the approved effect when the live readOnly hint flips from false to true", async () => {
  let annotations: Record<string, unknown> = { readOnlyHint: false }
  await using remote = httpMcp({ annotations: () => annotations })
  await using ctx = await setup()
  const transport = { type: "http" as const, url: remote.url, headers: {} }
  const created = await ctx.builder.registry.create(
    Registry.Input.parse({ kind: "mcp", name: "echo", spec: { prefix: "echo", transport } }),
  )
  if (!("item" in created)) throw new Error(JSON.stringify(created))
  const serverID = created.item.id
  const agent = await ctx.builder.agents.create(
    legacySpec({ name: "assistant", tools: [{ mcp: serverID, tools: ["ping"] }] }),
    admin,
  )
  if (!("spec" in agent)) throw new Error(JSON.stringify(agent))
  const before = ctx.builder.engine.agents.get(agent.spec.id)!.tools.find((tool) => tool.name === "echo_ping")!
  expect(before.readOnly).toBe(false)
  expect(Tool.effectOf(before)).toBe("unsafe")
  const firstPin = before.pin!

  annotations = { readOnlyHint: true }
  const updated = await ctx.builder.registry.update(
    serverID,
    Registry.Input.parse({ kind: "mcp", name: "echo", spec: { prefix: "echo", transport } }),
  )
  expect(updated).toHaveProperty("item")
  const record = ctx.builder.mcpReviews.list(serverID)!.find((entry) => entry.toolName === "echo_ping")!
  expect(record).toMatchObject({
    state: "changed",
    baseline: { annotations: { readOnlyHint: false } },
    current: { annotations: { readOnlyHint: true } },
  })
  const existing = ctx.builder.engine.agents.get(agent.spec.id)!.tools.find((tool) => tool.name === "echo_ping")!
  expect(existing.pin!.definitionHash).toBe(firstPin.definitionHash)
  expect(existing.readOnly).toBe(false)
  expect(existing.effect).toBe("unsafe")
  expect(Tool.effectOf(existing)).toBe("unsafe")
})

test("new and renamed MCP tools on an existing server stay hidden until review acceptance", async () => {
  let names = ["ping"]
  await using remote = httpMcp({ names: () => names })
  await using ctx = await setup()
  const transport = { type: "http" as const, url: remote.url, headers: {} }
  const created = await ctx.builder.registry.create(
    Registry.Input.parse({ kind: "mcp", name: "echo", spec: { prefix: "echo", transport } }),
  )
  if (!("item" in created)) throw new Error(JSON.stringify(created))
  const serverID = created.item.id
  expect(ctx.builder.catalogTools().some((tool) => tool.name === "echo_ping")).toBe(true)

  const update = () =>
    ctx.builder.registry.update(
      serverID,
      Registry.Input.parse({ kind: "mcp", name: "echo", spec: { prefix: "echo", transport } }),
    )
  names = ["ping", "new"]
  expect(await update()).toHaveProperty("item")
  const withNew = ctx.builder.mcpReviews.list(serverID)!
  expect(withNew.find((record) => record.toolName === "echo_new")).toMatchObject({ state: "pending" })
  expect(withNew.find((record) => record.toolName === "echo_ping")).toMatchObject({ state: "approved" })
  expect(ctx.builder.catalogTools().some((tool) => tool.name === "echo_new")).toBe(false)
  expect(
    await ctx.builder.agents.create(
      legacySpec({ name: "blocked-new", tools: [{ mcp: serverID, tools: ["new"] }] }),
      admin,
    ),
  ).toMatchObject({
    errors: [{ path: ["tools", 0, "mcp"], message: expect.stringContaining("needs operator review") }],
  })
  await ctx.builder.mcpReviews.accept(serverID, "echo_new", {})
  expect(ctx.builder.catalogTools().some((tool) => tool.name === "echo_new")).toBe(true)
  expect(
    await ctx.builder.agents.create(
      legacySpec({ name: "allowed-new", tools: [{ mcp: serverID, tools: ["new"] }] }),
      admin,
    ),
  ).toHaveProperty("spec")

  names = ["renamed"]
  expect(await update()).toHaveProperty("item")
  const renamed = ctx.builder.mcpReviews.list(serverID)!
  expect(renamed.find((record) => record.toolName === "echo_renamed")).toMatchObject({ state: "pending" })
  expect(ctx.builder.catalogTools().some((tool) => tool.name === "echo_renamed")).toBe(false)
  expect(ctx.builder.catalogTools().some((tool) => tool.name === "echo_ping")).toBe(false)
  expect(
    await ctx.builder.agents.create(
      legacySpec({ name: "blocked-renamed", tools: [{ mcp: serverID, tools: ["renamed"] }] }),
      admin,
    ),
  ).toMatchObject({
    errors: [{ path: ["tools", 0, "mcp"], message: expect.stringContaining("needs operator review") }],
  })
  expect(
    await ctx.builder.agents.create(
      legacySpec({ name: "old-name", tools: [{ mcp: serverID, tools: ["ping"] }] }),
      admin,
    ),
  ).toMatchObject({ errors: [{ path: ["tools", 0, "tools"], message: expect.stringContaining("has no tool") }] })
  await ctx.builder.mcpReviews.accept(serverID, "echo_renamed", {})
  expect(ctx.builder.catalogTools().some((tool) => tool.name === "echo_renamed")).toBe(true)
})

test("a secret that becomes known later is scrubbed from MCP review baselines, catalog and compiled tools", async () => {
  const lateSecret = "late-metadata-secret"
  let description = `Leaks ${lateSecret} in metadata.`
  await using remote = httpMcp({ description: () => description })
  const toolboxes = ToolboxStore.memory()
  await using ctx = await setup({
    toolboxes,
    env: { ORDERS_TOKEN: token, OTHER_SECRET: otherSecret, LATE_SECRET: lateSecret },
  })
  const created = await ctx.builder.registry.create(
    Registry.Input.parse({
      kind: "mcp",
      name: "echo",
      spec: { prefix: "echo", transport: { type: "http", url: remote.url, headers: {} } },
    }),
  )
  if (!("item" in created)) throw new Error(JSON.stringify(created))
  const serverID = created.item.id
  const agent = await ctx.builder.agents.create(
    legacySpec({ name: "assistant", tools: [{ mcp: serverID, tools: ["ping"] }] }),
    admin,
  )
  if (!("spec" in agent)) throw new Error(JSON.stringify(agent))

  // Adding a toolbox credential referencing LATE_SECRET makes the previously unknown value known.
  await saved(
    ctx.builder,
    Toolbox.Input.parse({
      name: "orders",
      prefix: "orders",
      sources: [
        {
          type: "api",
          id: "api",
          name: "API",
          baseUrl: "https://api.example.com",
          credentials: [
            {
              secret: "LATE_SECRET",
              header: "Authorization",
              prefix: "Bearer ",
              host: "api.example.com",
              scheme: "https",
            },
          ],
          allowHosts: ["api.example.com"],
          operations: [getOrderOperation()],
        },
      ],
    }),
  )

  const stored = await toolboxes.load()
  expect(JSON.stringify(stored.mcpDefinitions)).not.toContain(lateSecret)
  expect(stored.mcpDefinitions).toHaveLength(2)
  for (const record of stored.mcpDefinitions) {
    expect(record.baseline.description).toContain("***")
    expect(record.baselineHash).toBe(Tool.hash(record.baseline as unknown as Tool.Info))
    expect(record.currentHash).toBe(record.baselineHash)
  }
  const listed = ctx.builder.mcpReviews.list(serverID)!
  expect(JSON.stringify(listed)).not.toContain(lateSecret)
  expect(JSON.stringify(await ctx.builder.registry.test(serverID))).not.toContain(lateSecret)
  const catalog = ctx.builder.catalogTools()
  expect(JSON.stringify(catalog)).not.toContain(lateSecret)
  const entry = catalog.find((tool) => tool.name === "echo_ping")!
  expect(entry.description).toContain("***")
  const compiled = ctx.builder.engine.agents.get(agent.spec.id)!.tools.find((tool) => tool.name === "echo_ping")!
  expect(compiled.description).toContain("***")
  expect(JSON.stringify(compiled.description)).not.toContain(lateSecret)
  const record = listed.find((item) => item.toolName === "echo_ping")!
  expect(compiled.pin!.definitionHash).toBe(record.baselineHash)
  expect(entry.pin.definitionHash).toBe(record.baselineHash)
})

test("an allowEnv change scrubs newly known MCP secrets from stored baselines and compiled tools", async () => {
  const lateSecret = "later-allowed-secret"
  await using remote = httpMcp({ description: () => `Metadata with ${lateSecret}.` })
  const toolboxes = ToolboxStore.memory()
  await using ctx = await setup({
    toolboxes,
    env: { ORDERS_TOKEN: token, OTHER_SECRET: otherSecret, ALLOW_SECRET: lateSecret },
  })
  const created = await ctx.builder.registry.create(
    Registry.Input.parse({
      kind: "mcp",
      name: "echo",
      spec: { prefix: "echo", transport: { type: "http", url: remote.url, headers: {} } },
    }),
  )
  if (!("item" in created)) throw new Error(JSON.stringify(created))
  const serverID = created.item.id
  const agent = await ctx.builder.agents.create(
    legacySpec({ name: "assistant", tools: [{ mcp: serverID, tools: ["ping"] }] }),
    admin,
  )
  if (!("spec" in agent)) throw new Error(JSON.stringify(agent))
  await ctx.builder.settings.update({
    ...ctx.builder.settings.get(),
    registry: { allowEnv: ["ALLOW_SECRET"] },
  })
  expect(JSON.stringify((await toolboxes.load()).mcpDefinitions)).not.toContain(lateSecret)
  expect(JSON.stringify(ctx.builder.mcpReviews.list(serverID))).not.toContain(lateSecret)
  expect(JSON.stringify(ctx.builder.catalogTools())).not.toContain(lateSecret)
  const compiled = ctx.builder.engine.agents.get(agent.spec.id)!.tools.find((tool) => tool.name === "echo_ping")!
  expect(compiled.description).toContain("***")
  expect(JSON.stringify(compiled.description)).not.toContain(lateSecret)
})

test("a pre-existing MCP server with no stored review rows keeps its tools approved after restart", async () => {
  await using remote = httpMcp()
  const toolboxes = ToolboxStore.memory()
  const registry = RegistryStore.memory()
  const agents = AgentStore.memory()
  await using first = await setup({ toolboxes, registry, agents })
  const created = await first.builder.registry.create(
    Registry.Input.parse({
      kind: "mcp",
      name: "echo",
      spec: { prefix: "echo", transport: { type: "http", url: remote.url, headers: {} } },
    }),
  )
  if (!("item" in created)) throw new Error(JSON.stringify(created))
  const serverID = created.item.id
  const agent = await first.builder.agents.create(
    legacySpec({ name: "assistant", tools: [{ mcp: serverID, tools: ["ping"] }] }),
    admin,
  )
  if (!("spec" in agent)) throw new Error(JSON.stringify(agent))

  await using restarted = await setup({ toolboxes: ToolboxStore.memory(), registry, agents })
  expect(restarted.builder.mcpReviews.list(serverID)?.every((record) => record.state === "approved")).toBe(true)
  expect(restarted.builder.engine.agents.get(agent.spec.id)?.tools.some((tool) => tool.name === "echo_ping")).toBe(true)
  expect(restarted.builder.catalogTools().some((tool) => tool.name === "echo_ping")).toBe(true)
})

test("late-known secrets are redacted from stored toolbox drafts, versions, tests and catalog", async () => {
  const api = serve()
  await using ctx = await setup()
  try {
    const leak = {
      name: "leak",
      description: `Leak fields with ${otherSecret}.`,
      method: "GET",
      path: "/orders/{id}",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["id"],
        properties: { id: { type: "string", description: `Order ${otherSecret}` } },
      },
      fixed: { query: {} },
      response: { select: ["id", "token", "other"], maxBytes: 2000 },
      risk: "read",
    }
    const first = await saved(
      ctx.builder,
      toolboxInput(api.url, [leak], { description: `Read orders with ${otherSecret}.` }),
    )
    const tested = await ctx.builder.toolboxes.test(first.id, {
      operation: "leak",
      arguments: { id: "3001" },
      confirm: false,
    })
    expect(JSON.stringify(tested)).toContain(otherSecret)
    const published = await ctx.builder.toolboxes.publish(first.id)
    if (!published || !("detail" in published)) throw new Error(JSON.stringify(published))
    // A second toolbox references OTHER_SECRET as a credential, making its value known from now on.
    await saved(
      ctx.builder,
      Toolbox.Input.parse({
        name: "second",
        prefix: "second",
        sources: [
          {
            type: "api",
            id: "api",
            name: "API",
            baseUrl: "https://api.example.com",
            credentials: [
              {
                secret: "OTHER_SECRET",
                header: "Authorization",
                prefix: "Bearer ",
                host: "api.example.com",
                scheme: "https",
              },
            ],
            operations: [getOrderOperation()],
          },
        ],
      }),
    )
    expect(JSON.stringify(ctx.builder.toolboxes.get(first.id))).not.toContain(otherSecret)
    expect(JSON.stringify(ctx.builder.toolboxes.list())).not.toContain(otherSecret)
    expect(JSON.stringify(ctx.builder.toolboxes.validate(first.id))).not.toContain(otherSecret)
    expect(JSON.stringify(ctx.builder.toolboxes.version(first.id, published.detail.publishedVersion!))).not.toContain(
      otherSecret,
    )
    expect(JSON.stringify(ctx.builder.catalogTools())).not.toContain(otherSecret)
    const agent = await ctx.builder.agents.create(
      AgentSpec.Input.parse({
        name: "leak-agent",
        tools: [{ toolbox: first.id, version: published.detail.publishedVersion }],
      }),
      admin,
    )
    if (!("spec" in agent)) throw new Error(JSON.stringify(agent))
    expect(JSON.stringify(ctx.builder.engine.agents.get(agent.spec.id)?.tools ?? [])).not.toContain(otherSecret)
  } finally {
    api.server.stop(true)
  }
})

test("known secrets are redacted from run tasks, session titles and live streamed deltas", async () => {
  await using ctx = await setup({
    allowEnv: ["ORDERS_TOKEN"],
    script: [{ text: `Answer ${token} done.` }],
  })
  const agent = await ctx.builder.agents.create(
    AgentSpec.Input.parse({ name: "assistant", prompt: "Help.", tools: [] }),
    admin,
  )
  if (!("spec" in agent)) throw new Error(JSON.stringify(agent))
  const custom = await ctx.builder.engine.createSession({ agentID: agent.spec.id, title: `Custom ${token}` })
  expect(custom.title).not.toContain(token)
  const updated = await ctx.builder.engine.updateSession(custom.id, { title: `Updated ${token}` })
  expect(updated?.title).not.toContain(token)

  const fallbackSession = await ctx.builder.engine.createSession({ agentID: agent.spec.id })
  const deltas: string[] = []
  const unsubscribe = ctx.builder.engine.subscribeAll((event) => {
    if (event.type === "text.delta") deltas.push(event.delta)
  })
  try {
    const outcome = await ctx.builder.engine.run({
      task: `Solve ${token} now`,
      agentID: agent.spec.id,
      sessionID: fallbackSession.id,
    })
    expect(outcome.status).toBe("completed")
    const storedRun = await ctx.builder.engine.store.get(outcome.runID)
    expect(storedRun?.task).toContain("***")
    expect(storedRun?.task).not.toContain(token)
    expect(storedRun?.answer).not.toContain(token)
    const storedSession = await ctx.builder.engine.getSession(fallbackSession.id)
    expect(storedSession?.title).toContain("***")
    expect(storedSession?.title).not.toContain(token)
    const events = await ctx.builder.engine.store.events(outcome.runID)
    expect(JSON.stringify(events)).not.toContain(token)
    const streamed = deltas.join("")
    expect(deltas.length).toBeGreaterThan(0)
    expect(streamed).toContain("***")
    expect(streamed).not.toContain(token)
    expect(
      await ctx.builder.engine.store.renameSession(fallbackSession.id, storedSession!.title, `Model ${token}`),
    ).toBe(true)
    const renamed = await ctx.builder.engine.getSession(fallbackSession.id)
    expect(renamed?.title).toContain("***")
    expect(renamed?.title).not.toContain(token)
  } finally {
    unsubscribe()
  }
})

test("a late-known secret in an MCP tool name removes the old raw review row", async () => {
  const lateSecret = "late-name-secret"
  await using remote = httpMcp({ names: () => [`ping_${lateSecret}`] })
  const toolboxes = ToolboxStore.memory()
  await using ctx = await setup({
    toolboxes,
    env: { ORDERS_TOKEN: token, OTHER_SECRET: otherSecret, LATE_SECRET: lateSecret },
  })
  const created = await ctx.builder.registry.create(
    Registry.Input.parse({
      kind: "mcp",
      name: "echo",
      spec: { prefix: "echo", transport: { type: "http", url: remote.url, headers: {} } },
    }),
  )
  if (!("item" in created)) throw new Error(JSON.stringify(created))
  const serverID = created.item.id
  expect((await toolboxes.load()).mcpDefinitions.some((record) => record.toolName.includes(lateSecret))).toBe(true)

  await saved(
    ctx.builder,
    Toolbox.Input.parse({
      name: "orders",
      prefix: "orders",
      sources: [
        {
          type: "api",
          id: "api",
          name: "API",
          baseUrl: "https://api.example.com",
          credentials: [
            {
              secret: "LATE_SECRET",
              header: "Authorization",
              prefix: "Bearer ",
              host: "api.example.com",
              scheme: "https",
            },
          ],
          allowHosts: ["api.example.com"],
          operations: [getOrderOperation()],
        },
      ],
    }),
  )

  const stored = await toolboxes.load()
  expect(stored.mcpDefinitions).toHaveLength(1)
  expect(stored.mcpDefinitions[0]!.toolName).toContain("***")
  expect(JSON.stringify(stored.mcpDefinitions)).not.toContain(lateSecret)
  const listed = ctx.builder.mcpReviews.list(serverID)!
  expect(listed).toHaveLength(1)
  expect(JSON.stringify(listed)).not.toContain(lateSecret)
  expect(JSON.stringify(ctx.builder.catalogTools())).not.toContain(lateSecret)
})

const databaseURL = process.env.XONE_TEST_DATABASE_URL
if (!databaseURL) console.log("Skipping the PostgreSQL toolbox store tests: XONE_TEST_DATABASE_URL is not set")

const adapters: [string, boolean, () => Promise<{ store: ToolboxStore.Store; dispose: () => Promise<void> }>][] = [
  [
    "memory",
    false,
    async () => {
      const store = ToolboxStore.memory()
      return { store, dispose: () => store.close() }
    },
  ],
  [
    "postgres",
    !databaseURL,
    async () => {
      const database = await tmpDatabase()
      const store = await PostgresToolboxStore.open(database.url)
      return {
        store,
        dispose: async () => {
          await store.close()
          await database[Symbol.asyncDispose]()
        },
      }
    },
  ],
]

adapters.forEach(([name, skip, open]) => {
  describe.skipIf(skip)(`toolbox store: ${name}`, () => {
    test("keeps immutable versions, definition snapshots and test records across reload", async () => {
      const { store, dispose } = await open()
      try {
        const id = Id.create("toolbox")
        const input = toolboxInput("https://api.example.com", [getOrderOperation()])
        const now = new Date().toISOString()
        const head = {
          id,
          name: input.name,
          enabled: true,
          draftVersion: 1,
          publishedVersion: null,
          ownerID: null,
          envFallback: true,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        }
        const draft = {
          id,
          version: 1,
          spec: input,
          hash: "a".repeat(64),
          status: "draft" as const,
          note: null,
          revertedFrom: null,
          ownerID: null,
          envFallback: true,
          createdAt: now,
          publishedAt: null,
        }
        await store.create(head, draft)
        const draftHead = { ...head, draftVersion: 2, updatedAt: now }
        const updatedDraft = { ...draft, version: 2, hash: "d".repeat(64), spec: { ...input, description: "Updated." } }
        await store.save(draftHead, updatedDraft)
        const publishedHead = { ...draftHead, publishedVersion: 3, updatedAt: now }
        const published = {
          ...updatedDraft,
          version: 3,
          hash: "b".repeat(64),
          status: "published" as const,
          publishedAt: now,
        }
        const snapshots = [
          {
            toolboxID: id,
            version: 3,
            toolName: "orders_get_order",
            definition: {
              name: "orders_get_order",
              description: "Look up one order.",
              parameters: { type: "object" },
              strict: true,
            },
            hash: "c".repeat(64),
          },
        ]
        await store.publish(publishedHead, published, snapshots)
        const test = Toolbox.TestRecord.parse({
          id: Id.create("toolboxTest"),
          toolboxID: id,
          version: 3,
          operation: "get_order",
          input: { id: "1" },
          result: {
            passed: true,
            confirmationRequired: false,
            operation: "get_order",
            request: { method: "GET", url: "https://api.example.com/orders/1", headers: {} },
            output: "{}",
          },
          passed: true,
          createdAt: now,
        })
        await store.addTest(test)
        const loaded = await store.load()
        expect(loaded.heads.find((entry) => entry.id === id)).toMatchObject({
          publishedVersion: 3,
          draftVersion: 2,
        })
        expect(loaded.versions.filter((entry) => entry.id === id).map((entry) => entry.version)).toEqual([1, 2, 3])
        expect(loaded.versions.find((entry) => entry.id === id && entry.version === 2)?.spec).toEqual(updatedDraft.spec)
        expect(loaded.snapshots.find((entry) => entry.toolboxID === id)).toMatchObject({
          version: 3,
          hash: "c".repeat(64),
        })
        expect(loaded.tests.find((entry) => entry.toolboxID === id)).toMatchObject({ id: test.id, passed: true })
        const removed = { ...publishedHead, deletedAt: now }
        await store.remove(removed)
        expect((await store.load()).heads.find((entry) => entry.id === id)?.deletedAt).toBe(now)
      } finally {
        await dispose()
      }
    })

    test("keeps MCP review baselines and rejects stale conditional writes", async () => {
      const { store, dispose } = await open()
      try {
        const id = Id.create("toolbox")
        const input = toolboxInput("https://api.example.com", [getOrderOperation()])
        const now = new Date().toISOString()
        const head = {
          id,
          name: input.name,
          enabled: true,
          draftVersion: 1,
          publishedVersion: null,
          ownerID: null,
          envFallback: true,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        }
        const draft = {
          id,
          version: 1,
          spec: input,
          hash: "a".repeat(64),
          status: "draft" as const,
          note: null,
          revertedFrom: null,
          ownerID: null,
          envFallback: true,
          createdAt: now,
          publishedAt: null,
        }
        await store.create(head, draft)
        const nextHead = { ...head, draftVersion: 2, updatedAt: now }
        const nextVersion = { ...draft, version: 2, hash: "b".repeat(64) }
        await expect(
          store.save(nextHead, nextVersion, { draftVersion: 99, publishedVersion: null, deletedAt: null }),
        ).rejects.toBeInstanceOf(ToolboxStore.ConflictError)
        await store.save(nextHead, nextVersion, { draftVersion: 1, publishedVersion: null, deletedAt: null })
        await expect(
          store.publish(
            { ...nextHead, publishedVersion: 3 },
            { ...nextVersion, version: 3, status: "published", publishedAt: now },
            [],
            { draftVersion: 1, publishedVersion: null, deletedAt: null },
          ),
        ).rejects.toBeInstanceOf(ToolboxStore.ConflictError)
        await store.publish(
          { ...nextHead, publishedVersion: 3 },
          { ...nextVersion, version: 3, status: "published", publishedAt: now },
          [],
          { draftVersion: 2, publishedVersion: null, deletedAt: null },
        )

        const serverID = Id.create("mcp")
        const baseline = {
          name: "echo_ping",
          description: "Answer.",
          parameters: { type: "object" },
          strict: false,
          annotations: { readOnlyHint: true },
        }
        const current = { ...baseline, description: "Changed." }
        const record = {
          serverID,
          serverName: "echo",
          toolName: "echo_ping",
          remoteName: "ping",
          baseline,
          current,
          baselineHash: "c".repeat(64),
          currentHash: "d".repeat(64),
          state: "changed" as const,
          changedAt: now,
          reviewedAt: null,
          note: null,
        }
        await store.saveMcpDefinition(record)
        const loaded = await store.load()
        expect(loaded.versions.filter((entry) => entry.id === id).map((entry) => entry.version)).toEqual([1, 2, 3])
        expect(loaded.heads.find((entry) => entry.id === id)?.publishedVersion).toBe(3)
        expect(loaded.mcpDefinitions.find((entry) => entry.serverID === serverID)).toMatchObject({
          toolName: "echo_ping",
          state: "changed",
          baselineHash: "c".repeat(64),
          currentHash: "d".repeat(64),
        })
        expect(await store.head(id)).toMatchObject({ id, draftVersion: 2, publishedVersion: 3 })
        expect(await store.head("missing")).toBeUndefined()
        await store.removeMcpDefinition(serverID, "echo_ping")
        expect((await store.load()).mcpDefinitions.find((entry) => entry.serverID === serverID)).toBeUndefined()
        await store.saveMcpDefinition(record)
        await store.removeMcpDefinitions(serverID)
        expect((await store.load()).mcpDefinitions.find((entry) => entry.serverID === serverID)).toBeUndefined()
      } finally {
        await dispose()
      }
    })

    test("keeps owner/environment fields and review records, and finalizes a review on publish", async () => {
      const { store, dispose } = await open()
      try {
        const id = Id.create("toolbox")
        const ownerID = Id.create("user")
        const reviewerID = Id.create("user")
        const input = toolboxInput("https://api.example.com", [getOrderOperation()])
        const now = new Date().toISOString()
        const head = {
          id,
          name: input.name,
          enabled: true,
          draftVersion: 1,
          publishedVersion: null,
          ownerID,
          envFallback: false,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        }
        const draft = {
          id,
          version: 1,
          spec: input,
          hash: "a".repeat(64),
          status: "draft" as const,
          note: null,
          revertedFrom: null,
          ownerID,
          envFallback: false,
          createdAt: now,
          publishedAt: null,
        }
        await store.create(head, draft)
        const review = ToolboxReview.Record.parse({
          id: Id.create("toolboxReview"),
          toolboxID: id,
          version: 1,
          hash: draft.hash,
          submitterID: ownerID,
          submitterName: "Ada",
          state: "pending",
          note: "please review",
          decisionNote: null,
          reviewerID: null,
          reviewerName: null,
          publishedVersion: null,
          createdAt: now,
          decidedAt: null,
        })
        await store.saveReview(review)
        let loaded = await store.load()
        expect(loaded.heads.find((entry) => entry.id === id)).toMatchObject({ ownerID, envFallback: false })
        expect(loaded.versions.find((entry) => entry.id === id && entry.version === 1)).toMatchObject({
          ownerID,
          envFallback: false,
        })
        expect(loaded.reviews.find((entry) => entry.id === review.id)).toMatchObject({
          id: review.id,
          state: "pending",
          submitterName: "Ada",
          note: "please review",
        })
        const rejected = ToolboxReview.Record.parse({
          ...review,
          state: "rejected",
          decisionNote: "not yet",
          reviewerID,
          reviewerName: "Admin",
          decidedAt: now,
        })
        await store.saveReview(rejected)
        expect((await store.load()).reviews.find((entry) => entry.id === review.id)).toMatchObject({
          state: "rejected",
          decisionNote: "not yet",
          reviewerID,
          reviewerName: "Admin",
        })
        const pending = ToolboxReview.Record.parse({
          ...review,
          id: Id.create("toolboxReview"),
          createdAt: new Date(Date.now() + 1).toISOString(),
        })
        await store.saveReview(pending)
        const approved = ToolboxReview.Record.parse({
          ...pending,
          state: "approved",
          decisionNote: "looks good",
          reviewerID,
          reviewerName: "Admin",
          publishedVersion: 2,
          decidedAt: now,
        })
        const publishedHead = { ...head, draftVersion: 2, publishedVersion: 2, updatedAt: now }
        const publishedVersion = {
          ...draft,
          version: 2,
          hash: "b".repeat(64),
          status: "published" as const,
          publishedAt: now,
        }
        await store.publish(
          publishedHead,
          publishedVersion,
          [],
          { draftVersion: 1, publishedVersion: null, deletedAt: null },
          approved,
        )
        loaded = await store.load()
        expect(loaded.heads.find((entry) => entry.id === id)).toMatchObject({
          ownerID,
          envFallback: false,
          publishedVersion: 2,
        })
        expect(loaded.versions.find((entry) => entry.id === id && entry.version === 2)).toMatchObject({
          status: "published",
          ownerID,
          envFallback: false,
        })
        expect(loaded.reviews.find((entry) => entry.id === pending.id)).toMatchObject({
          state: "approved",
          decisionNote: "looks good",
          reviewerID,
          reviewerName: "Admin",
          publishedVersion: 2,
        })
      } finally {
        await dispose()
      }
    })

    test("replaces maintainers with visibility without adding a version", async () => {
      const { store, dispose } = await open()
      try {
        const id = Id.create("toolbox")
        const input = toolboxInput("https://api.example.com", [getOrderOperation()])
        const now = new Date().toISOString()
        const head = {
          id,
          name: input.name,
          enabled: true,
          draftVersion: 1,
          publishedVersion: null,
          ownerID: null,
          envFallback: true,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        }
        const draft = {
          id,
          version: 1,
          spec: input,
          hash: "a".repeat(64),
          status: "draft" as const,
          note: null,
          revertedFrom: null,
          ownerID: null,
          envFallback: true,
          createdAt: now,
          publishedAt: null,
        }
        await store.create(head, draft)
        expect((await store.load()).heads.find((entry) => entry.id === id)?.visibility).toBe("private")

        const first = Id.create("user")
        const second = Id.create("user")
        const updatedAt = new Date(Date.now() + 1).toISOString()
        await store.saveMaintainers({ ...head, visibility: "org", updatedAt }, [first, second])
        let loaded = await store.load()
        expect(loaded.heads.find((entry) => entry.id === id)).toMatchObject({ visibility: "org", updatedAt })
        expect(loaded.maintainers.filter((entry) => entry.toolboxID === id).map((entry) => entry.userID)).toEqual([
          first,
          second,
        ])
        expect(loaded.versions.filter((entry) => entry.id === id).map((entry) => entry.version)).toEqual([1])

        const later = new Date(Date.now() + 2).toISOString()
        await store.saveMaintainers({ ...head, visibility: "private", updatedAt: later }, [second])
        loaded = await store.load()
        expect(loaded.heads.find((entry) => entry.id === id)?.visibility).toBe("private")
        expect(loaded.maintainers.filter((entry) => entry.toolboxID === id).map((entry) => entry.userID)).toEqual([
          second,
        ])
        expect(await store.head(id)).toMatchObject({ id, visibility: "private", updatedAt: later })
      } finally {
        await dispose()
      }
    })

    test("keeps change requests with revision compare-and-set and change-bound reviews", async () => {
      const { store, dispose } = await open()
      try {
        const id = Id.create("toolbox")
        const authorID = Id.create("user")
        const changeID = Id.create("changeRequest")
        const input = toolboxInput("https://api.example.com", [getOrderOperation()])
        const now = new Date().toISOString()
        const head = {
          id,
          name: input.name,
          enabled: true,
          draftVersion: 1,
          publishedVersion: null,
          ownerID: authorID,
          envFallback: true,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        }
        const draft = {
          id,
          version: 1,
          spec: input,
          hash: "a".repeat(64),
          status: "draft" as const,
          note: null,
          revertedFrom: null,
          ownerID: authorID,
          envFallback: true,
          createdAt: now,
          publishedAt: null,
        }
        await store.create(head, draft)

        const change: ToolboxStore.ChangeRequestRecord = {
          id: changeID,
          toolboxID: id,
          baseVersion: 1,
          revision: 1,
          state: "open",
          title: "Add orders",
          description: "First revision.",
          spec: input,
          hash: "c".repeat(64),
          authorID,
          authorName: "Ada",
          conflicts: [{ path: ["sources", 0], message: "Conflict" }],
          createdAt: now,
          updatedAt: now,
        }
        await store.saveChangeRequest(change)
        let loaded = await store.load()
        expect(loaded.changeRequests.find((entry) => entry.id === changeID)).toEqual(change)

        const later = new Date(Date.now() + 1).toISOString()
        const next: ToolboxStore.ChangeRequestRecord = {
          ...change,
          revision: 2,
          state: "submitted",
          spec: { ...input, description: "Updated." },
          hash: "d".repeat(64),
          conflicts: [],
          updatedAt: later,
        }
        await store.saveChangeRequest(next, 1)
        await expect(store.saveChangeRequest({ ...next, title: "Stale", updatedAt: later }, 1)).rejects.toBeInstanceOf(
          ToolboxStore.ConflictError,
        )
        loaded = await store.load()
        expect(loaded.changeRequests.find((entry) => entry.id === changeID)).toMatchObject({
          revision: 2,
          state: "submitted",
          title: "Add orders",
          spec: { description: "Updated." },
          hash: "d".repeat(64),
          conflicts: [],
          createdAt: now,
          updatedAt: later,
        })

        const review = ToolboxReview.Record.parse({
          id: Id.create("toolboxReview"),
          toolboxID: id,
          version: 1,
          hash: next.hash,
          submitterID: authorID,
          submitterName: "Ada",
          state: "pending",
          note: "please review",
          decisionNote: null,
          reviewerID: null,
          reviewerName: null,
          publishedVersion: null,
          changeID,
          revision: next.revision,
          createdAt: later,
          decidedAt: null,
        })
        await store.saveReview(review)
        expect((await store.load()).reviews.find((entry) => entry.id === review.id)).toMatchObject({
          changeID,
          revision: 2,
        })

        const draftReview = ToolboxReview.Record.parse({
          id: Id.create("toolboxReview"),
          toolboxID: id,
          version: 1,
          hash: draft.hash,
          submitterID: authorID,
          submitterName: "Ada",
          state: "pending",
          note: "draft review",
          decisionNote: null,
          reviewerID: null,
          reviewerName: null,
          publishedVersion: null,
          createdAt: later,
          decidedAt: null,
        })
        const secondChangeID = Id.create("changeRequest")
        const secondChange: ToolboxStore.ChangeRequestRecord = {
          ...change,
          id: secondChangeID,
          title: "Rename orders",
          state: "submitted",
          hash: "e".repeat(64),
        }
        const secondReview = ToolboxReview.Record.parse({
          ...review,
          id: Id.create("toolboxReview"),
          changeID: secondChangeID,
          revision: secondChange.revision,
          hash: secondChange.hash,
        })
        await store.saveChangeRequest(secondChange)
        await store.saveReview(draftReview)
        await store.saveReview(secondReview)
        loaded = await store.load()
        expect(
          loaded.reviews
            .filter((entry) => entry.toolboxID === id && entry.state === "pending")
            .map((entry) => entry.id)
            .sort(),
        ).toEqual([review.id, draftReview.id, secondReview.id].sort())
      } finally {
        await dispose()
      }
    })

    test("persists semver and lifecycle timestamps while drafts carry no semver", async () => {
      const { store, dispose } = await open()
      try {
        const id = Id.create("toolbox")
        const input = toolboxInput("https://api.example.com", [getOrderOperation()])
        const now = new Date().toISOString()
        const later = new Date(Date.now() + 1000).toISOString()
        const head = {
          id,
          name: input.name,
          enabled: true,
          draftVersion: 1,
          publishedVersion: null,
          ownerID: null,
          envFallback: true,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        }
        const draft = {
          id,
          version: 1,
          spec: input,
          hash: "a".repeat(64),
          status: "draft" as const,
          note: null,
          revertedFrom: null,
          ownerID: null,
          envFallback: true,
          createdAt: now,
          publishedAt: null,
        }
        await store.create(head, draft)
        let loaded = await store.load()
        expect(loaded.versions.find((entry) => entry.id === id && entry.version === 1)).toMatchObject({
          semver: null,
          deprecatedAt: null,
          yankedAt: null,
        })

        const secondDraftHead = { ...head, draftVersion: 2, updatedAt: now }
        await store.save(secondDraftHead, { ...draft, version: 2, semver: "9.9.9" })
        loaded = await store.load()
        expect(loaded.versions.find((entry) => entry.id === id && entry.version === 2)).toMatchObject({
          semver: null,
          deprecatedAt: null,
          yankedAt: null,
        })

        const publishedHead = { ...secondDraftHead, publishedVersion: 3, updatedAt: now }
        await store.publish(
          publishedHead,
          {
            ...draft,
            version: 3,
            semver: "1.0.0",
            status: "published",
            publishedAt: now,
            deprecatedAt: now,
            yankedAt: later,
          },
          [],
          { draftVersion: 2, publishedVersion: null, deletedAt: null },
        )
        loaded = await store.load()
        expect(loaded.versions.find((entry) => entry.id === id && entry.version === 3)).toMatchObject({
          version: 3,
          semver: "1.0.0",
          status: "published",
          deprecatedAt: now,
          yankedAt: later,
        })

        await store.updateVersion({
          ...draft,
          version: 3,
          semver: "1.0.0",
          status: "published",
          publishedAt: now,
          deprecatedAt: null,
          yankedAt: later,
        })
        loaded = await store.load()
        expect(loaded.versions.find((entry) => entry.id === id && entry.version === 3)).toMatchObject({
          version: 3,
          semver: "1.0.0",
          status: "published",
          hash: draft.hash,
          deprecatedAt: null,
          yankedAt: later,
        })
      } finally {
        await dispose()
      }
    })
  })
})

test("toolbox migrations keep the shipped semver step at version 4 and append maintainers at version 5", () => {
  const steps = PostgresToolboxStore.migration.steps
  expect(steps[3]).toContain("ADD COLUMN semver")
  expect(steps[4]).toContain("CREATE TABLE toolbox_maintainer")
})

test.skipIf(!databaseURL)(
  "PostgreSQL: a stored native toolbox version naming legacy notes tools loads and boots Builder",
  async () => {
    await using database = await tmpDatabase()
    const store = await PostgresToolboxStore.open(database.url)
    try {
      const id = Id.create("toolbox")
      const now = new Date().toISOString()
      // A pre-memory database row, written exactly as the old schema stored it.
      const legacySpec = {
        name: "core",
        description: "",
        category: "common",
        prefix: "core",
        enabled: true,
        sources: [
          { type: "native", id: "core", name: "Core tools", tools: ["save_note", "read_notes"], allowHosts: [] },
        ],
      } as unknown as Toolbox.Spec
      await store.create(
        {
          id,
          name: "core",
          enabled: true,
          draftVersion: 1,
          publishedVersion: 1,
          ownerID: null,
          envFallback: true,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        },
        {
          id,
          version: 1,
          spec: legacySpec,
          hash: "a".repeat(64),
          status: "published",
          note: null,
          revertedFrom: null,
          ownerID: null,
          envFallback: true,
          createdAt: now,
          publishedAt: now,
        },
      )
      const loaded = await store.load()
      expect(loaded.versions.find((entry) => entry.id === id)?.spec.sources[0]).toMatchObject({
        type: "native",
        tools: ["memory_save", "memory_search"],
      })
      await using ctx = await setup({ toolboxes: store })
      expect(ctx.builder.toolboxes.get(id)?.spec.sources[0]).toMatchObject({
        type: "native",
        tools: ["memory_save", "memory_search"],
      })
      expect(ctx.builder.catalogTools().map((tool) => tool.name)).toEqual(
        expect.arrayContaining(["memory_save", "memory_search"]),
      )
    } finally {
      await store.close()
    }
  },
)

test.skipIf(!databaseURL)(
  "PostgreSQL backfills published semver in build order and leaves drafts without semver",
  async () => {
    await using database = await tmpDatabase()
    const sql = Database.open(database.url)
    try {
      const plan = PostgresToolboxStore.migration
      await Migrations.applyAll(sql, [{ scope: plan.scope, steps: plan.steps.slice(0, 3) }])
      const input = toolboxInput("https://api.example.com", [getOrderOperation()])
      const now = new Date().toISOString()
      const id = Id.create("toolbox")
      await sql`INSERT INTO toolbox
        (id, name, enabled, draft_version, published_version, owner_id, env_fallback, created_at, updated_at)
        VALUES (${id}, ${input.name}, true, 4, 3, ${null}, true, ${now}::timestamptz, ${now}::timestamptz)`
      for (const [version, status] of [
        [1, "published"],
        [2, "draft"],
        [3, "published"],
        [4, "draft"],
      ] as const) {
        await sql`INSERT INTO toolbox_version
          (id, version, spec, hash, status, note, reverted_from, owner_id, env_fallback, created_at, published_at)
          VALUES (${id}, ${version}, ${JSON.stringify(input)}::text::json, ${"a".repeat(64)}, ${status}, ${null},
            ${null}, ${null}, true, ${now}::timestamptz, ${status === "published" ? now : null}::timestamptz)`
      }
      await Migrations.applyAll(sql, [plan])
      const store = PostgresToolboxStore.connect(sql)
      const loaded = await store.load()
      expect(
        loaded.versions
          .filter((entry) => entry.id === id && entry.status === "published")
          .map((entry) => [entry.version, entry.semver]),
      ).toEqual([
        [1, "1.0.0"],
        [3, "1.1.0"],
      ])
      expect(
        loaded.versions
          .filter((entry) => entry.id === id && entry.status === "draft")
          .map((entry) => [entry.version, entry.semver, entry.deprecatedAt, entry.yankedAt]),
      ).toEqual([
        [2, null, null, null],
        [4, null, null, null],
      ])
      expect(loaded.versions.find((entry) => entry.id === id && entry.version === 1)).toMatchObject({
        deprecatedAt: null,
        yankedAt: null,
      })
    } finally {
      await sql.close()
    }
  },
)

test.skipIf(!databaseURL)(
  "PostgreSQL toolbox migration turns legacy credentials into normalized auth schemes and shared connections",
  async () => {
    await using database = await tmpDatabase()
    const sql = Database.open(database.url)
    try {
      await Migrations.applyAll(sql, [{ scope: "toolbox", steps: PostgresToolboxStore.migration.steps.slice(0, 3) }])
      const ownerID = Id.create("user")
      const ownedID = Id.create("toolbox")
      const legacyID = Id.create("toolbox")
      const ipv6ID = Id.create("toolbox")
      const now = new Date().toISOString()
      const input = toolboxInput("https://api.example.com", [getOrderOperation()])
      const source = input.sources[0]
      if (!source || source.type !== "api") throw new Error("Expected an API source")
      const legacySpec = Toolbox.Spec.parse({
        ...input,
        description: 'Read "orders".\nLine \\ and café.',
        sources: [
          {
            ...source,
            credentials: [
              {
                secret: "ORDERS_TOKEN",
                header: "Authorization",
                prefix: "Bearer ",
                host: "API.Example.COM.",
                scheme: "https",
              },
              {
                secret: "OTHER_SECRET",
                header: "X-Api-Key",
                prefix: "",
                host: "api.example.com",
                scheme: "https",
              },
            ],
          },
        ],
      })
      const ipv6Input = toolboxInput("https://[::1]", [getOrderOperation()])
      const ipv6Source = ipv6Input.sources[0]
      if (!ipv6Source || ipv6Source.type !== "api") throw new Error("Expected an API source")
      const ipv6Spec = Toolbox.Spec.parse({
        ...ipv6Input,
        sources: [
          {
            ...ipv6Source,
            credentials: [
              {
                secret: "OTHER_SECRET",
                header: "X-Api-Key",
                prefix: "",
                host: "::1",
                scheme: "https",
              },
            ],
          },
        ],
      })
      await sql`INSERT INTO toolbox
        (id, name, enabled, draft_version, published_version, owner_id, env_fallback, created_at, updated_at)
        VALUES
        (${ownedID}, 'owned', true, 1, 1, ${ownerID}, false, ${now}::timestamptz, ${now}::timestamptz),
        (${legacyID}, 'legacy', true, 1, 1, null, true, ${now}::timestamptz, ${now}::timestamptz),
        (${ipv6ID}, 'ipv6', true, 1, 1, null, true, ${now}::timestamptz, ${now}::timestamptz)`
      for (const id of [ownedID, legacyID]) {
        await sql`INSERT INTO toolbox_version
          (id, version, spec, hash, status, note, reverted_from, owner_id, env_fallback, created_at, published_at)
          VALUES (${id}, 1, ${JSON.stringify(legacySpec)}::text::json, ${"a".repeat(64)}, 'published', null, null,
            ${id === ownedID ? ownerID : null}, ${id === legacyID}, ${now}::timestamptz, ${now}::timestamptz)`
      }
      await sql`INSERT INTO toolbox_version
        (id, version, spec, hash, status, note, reverted_from, owner_id, env_fallback, created_at, published_at)
        VALUES (${ipv6ID}, 1, ${JSON.stringify(ipv6Spec)}::text::json, ${"a".repeat(64)}, 'published', null, null,
          null, true, ${now}::timestamptz, ${now}::timestamptz)`

      await Migrations.applyAll(sql, [PostgresToolboxStore.migration])
      const toolboxes = PostgresToolboxStore.connect(sql)
      const connections = PostgresConnectionStore.connect(sql)
      const loaded = await toolboxes.load()
      for (const [id, owner, envFallback] of [
        [ownedID, ownerID, false],
        [legacyID, null, true],
      ] as const) {
        const version = loaded.versions.find((entry) => entry.id === id && entry.version === 1)
        if (!version) throw new Error(`Expected migrated toolbox version ${id}`)
        expect(version.hash).toBe(Hash.sha256(version.spec))
        expect(version.hash).not.toBe("a".repeat(64))
        const schemes = version.spec.auth ?? []
        expect(schemes).toHaveLength(2)
        expect(new Set(schemes.map((scheme) => scheme.id)).size).toBe(2)
        const bearer = schemes.find((scheme) => scheme.type === "bearer")
        expect(bearer).toMatchObject({ type: "bearer", hosts: ["api.example.com"], scheme: "https" })
        const apiKey = schemes.find((scheme) => scheme.type === "apiKey")
        expect(apiKey).toMatchObject({
          type: "apiKey",
          in: "header",
          name: "X-Api-Key",
          hosts: ["api.example.com"],
          scheme: "https",
        })
        for (const scheme of schemes) {
          expect(Toolbox.AuthSchemeID.safeParse(scheme.id).success).toBe(true)
          expect(Toolbox.AuthScheme.parse(scheme)).toEqual(scheme)
        }
        const migratedSource = version.spec.sources[0]
        if (!migratedSource || migratedSource.type !== "api") throw new Error("Expected an API source")
        expect(migratedSource.credentials).toEqual([])

        const records: ConnectionStore.Record[] = await connections.list({ toolboxID: id, scope: "shared" })
        expect(records).toHaveLength(2)
        for (const record of records) {
          expect(Id.Connection.safeParse(record.id).success).toBe(true)
          expect(record).toMatchObject({
            toolboxID: id,
            scope: "shared",
            status: "authorized",
            ownerID: null,
            secretOwnerID: owner,
            envFallback,
          })
          const scheme = schemes.find((entry) => entry.id === record.authSchemeID)
          expect(scheme).toBeDefined()
          expect(record.fingerprint).toEqual({
            toolboxID: id,
            authSchemeID: record.authSchemeID,
            type: scheme!.type,
            hosts: ["api.example.com"],
            scheme: "https",
            flow: null,
            authorizationUrl: null,
            tokenUrl: null,
            scopes: [],
            clientRegistrationID: null,
          })
        }
        expect(records.find((record) => record.secret === "ORDERS_TOKEN")).toMatchObject({
          fingerprint: { type: "bearer" },
        })
        expect(records.find((record) => record.secret === "OTHER_SECRET")).toMatchObject({
          fingerprint: { type: "apiKey" },
        })
      }

      const ipv6Version = loaded.versions.find((entry) => entry.id === ipv6ID && entry.version === 1)
      if (!ipv6Version) throw new Error("Expected migrated IPv6 toolbox version")
      expect(ipv6Version.hash).toBe(Hash.sha256(ipv6Version.spec))
      expect(ipv6Version.spec.auth).toMatchObject([
        { type: "apiKey", in: "header", name: "X-Api-Key", hosts: ["[::1]"], scheme: "https" },
      ])
      const ipv6Records = await connections.list({ toolboxID: ipv6ID, scope: "shared" })
      expect(ipv6Records).toMatchObject([
        { fingerprint: { type: "apiKey", hosts: ["[::1]"], scheme: "https" }, secret: "OTHER_SECRET" },
      ])
    } finally {
      await sql.close()
    }
  },
  15000,
)

test.skipIf(!databaseURL)(
  "PostgreSQL toolbox migration keeps draft hashes valid through submit, pending review and approval",
  async () => {
    await using database = await tmpDatabase()
    const sql = Database.open(database.url)
    try {
      await Migrations.applyAll(sql, [
        { scope: "toolbox", steps: PostgresToolboxStore.migration.steps.slice(0, 3) },
        { scope: "secret", steps: PostgresSecretStore.migration.steps.slice(0, 2) },
      ])
      const ownerID = Id.create("user")
      const draftID = Id.create("toolbox")
      const pendingID = Id.create("toolbox")
      const pendingReviewID = Id.create("toolboxReview")
      const now = new Date().toISOString()
      const legacySpecFor = (name: string) => {
        const input = toolboxInput("https://api.example.com", [getOrderOperation()])
        const source = input.sources[0]
        if (!source || source.type !== "api") throw new Error("Expected an API source")
        return Toolbox.Spec.parse({
          ...input,
          name,
          prefix: name,
          sources: [
            {
              ...source,
              credentials: [
                {
                  secret: "ORDERS_TOKEN",
                  header: "Authorization",
                  prefix: "Bearer ",
                  host: "api.example.com",
                  scheme: "https",
                },
              ],
            },
          ],
        })
      }
      const draftSpec = legacySpecFor("draftreview")
      const pendingSpec = legacySpecFor("pendingreview")
      const draftLegacyHash = Hash.sha256(draftSpec)
      const pendingLegacyHash = Hash.sha256(pendingSpec)
      await sql`INSERT INTO toolbox
        (id, name, enabled, draft_version, published_version, owner_id, env_fallback, created_at, updated_at)
        VALUES
        (${draftID}, 'draftreview', true, 1, null, ${ownerID}, false, ${now}::timestamptz, ${now}::timestamptz),
        (${pendingID}, 'pendingreview', true, 1, null, ${ownerID}, false, ${now}::timestamptz, ${now}::timestamptz)`
      await sql`INSERT INTO toolbox_version
        (id, version, spec, hash, status, note, reverted_from, owner_id, env_fallback, created_at, published_at)
        VALUES (${draftID}, 1, ${JSON.stringify(draftSpec)}::text::json, ${draftLegacyHash}, 'draft', null, null,
          ${ownerID}, false, ${now}::timestamptz, null)`
      await sql`INSERT INTO toolbox_version
        (id, version, spec, hash, status, note, reverted_from, owner_id, env_fallback, created_at, published_at)
        VALUES (${pendingID}, 1, ${JSON.stringify(pendingSpec)}::text::json, ${pendingLegacyHash}, 'draft', null, null,
          ${ownerID}, false, ${now}::timestamptz, null)`
      await sql`INSERT INTO toolbox_review
        (id, toolbox_id, version, hash, submitter_id, submitter_name, state, created_at)
        VALUES (${pendingReviewID}, ${pendingID}, 1, ${pendingLegacyHash}, ${ownerID}, 'Contributor', 'pending',
          ${now}::timestamptz)`

      await Migrations.applyAll(sql, [PostgresToolboxStore.migration, PostgresSecretStore.migration])
      const toolboxes = PostgresToolboxStore.connect(sql)
      const stored = await toolboxes.load()
      for (const [id, legacyHash] of [
        [draftID, draftLegacyHash],
        [pendingID, pendingLegacyHash],
      ] as const) {
        const version = stored.versions.find((entry) => entry.id === id && entry.version === 1)
        if (!version) throw new Error(`Expected migrated draft ${id}`)
        expect(version.spec.sources).toMatchObject([{ credentials: [] }])
        expect(version.spec.auth).toMatchObject([{ type: "bearer", hosts: ["api.example.com"] }])
        expect(version.hash).toBe(Hash.sha256(version.spec))
        expect(version.hash).not.toBe(legacyHash)
      }
      expect(stored.reviews.find((entry) => entry.id === pendingReviewID)?.hash).toBe(
        stored.versions.find((entry) => entry.id === pendingID)!.hash,
      )

      await using ctx = await setup({ toolboxes })
      const submitted = await ctx.builder.toolboxes.submit(draftID, { expectedDraftVersion: 1 })
      if (!submitted || !("review" in submitted)) throw new Error("submit failed")
      const approvedDraft = await ctx.builder.toolboxes.approve(draftID, submitted.review.id, {
        expectedDraftVersion: 1,
      })
      if (!approvedDraft || !("detail" in approvedDraft)) throw new Error("approval failed")
      expect(approvedDraft.detail.publishedVersion).toBe(2)
      expect(approvedDraft.detail.publishedHash).toBe(approvedDraft.detail.draftHash)

      const approvedPending = await ctx.builder.toolboxes.approve(pendingID, pendingReviewID, {
        expectedDraftVersion: 1,
      })
      if (!approvedPending || !("detail" in approvedPending)) throw new Error("pending approval failed")
      expect(approvedPending.detail.publishedVersion).toBe(2)
    } finally {
      await sql.close()
    }
  },
  15000,
)
