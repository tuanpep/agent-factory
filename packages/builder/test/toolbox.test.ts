import { describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Pack } from "@xone/agent/pack"
import { Store } from "@xone/agent/store"
import { Tool } from "@xone/agent/tool"
import { AgentSpec } from "@xone/contracts/agent-spec"
import { Id } from "@xone/contracts/id"
import type { Permission } from "@xone/contracts/permission"
import { Registry } from "@xone/contracts/registry"
import { Settings } from "@xone/contracts/settings"
import { Toolbox } from "@xone/contracts/toolbox"
import { Packs } from "@xone/tools/packs"
import { z } from "zod"

import { tmpDatabase } from "../../agent/test/lib/postgres"
import { AgentStore } from "../src/agent-store"
import { Builder } from "../src/builder"
import { FileStore } from "../src/file-store"
import { RegistryStore } from "../src/registry-store"
import { Secrets } from "../src/secrets"
import { ToolboxStore } from "../src/toolbox-store"
import { PostgresToolboxStore } from "../src/toolbox-store/postgres"
import { httpMcp } from "./lib/http-mcp"

const token = "orders-secret-token"
const otherSecret = "other-known-secret"

async function setup(
  options: {
    script?: ScriptedModel.Reply[]
    env?: Record<string, string>
    approvedInternalHosts?: string[]
    toolboxes?: ToolboxStore.Store
    registry?: RegistryStore.Store
    preserveEgress?: boolean
    permission?: Permission.Ruleset
    packs?: Pack.Info[]
    confirmationTtlMs?: number
    allowEnv?: string[]
  } = {},
) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-toolbox-"))
  const config = await Config.load({ directory, env: { OPENAI_API_KEY: "sk-test" } })
  const scripted = ScriptedModel.create(options.script ?? [])
  const registry = options.registry ?? RegistryStore.memory()
  if (!options.preserveEgress)
    await registry.setSettings(
      Settings.Info.parse({
        permission: options.permission ?? { "*": "allow" },
        registry: { allowEnv: options.allowEnv ?? [] },
        egress: { approvedInternalHosts: options.approvedInternalHosts ?? ["127.0.0.1"] },
      }),
    )
  const builder = await Builder.create(config, {
    agents: AgentStore.memory(),
    registry,
    files: FileStore.memory(),
    toolboxes: options.toolboxes ?? ToolboxStore.memory(),
    env: options.env ?? { ORDERS_TOKEN: token, OTHER_SECRET: otherSecret },
    ...(options.confirmationTtlMs === undefined ? {} : { confirmationTtlMs: options.confirmationTtlMs }),
    packs: [...Packs.standard({ workspaceDir: path.join(directory, "workspace") }), ...(options.packs ?? [])],
    runs: Store.memory(),
    model: scripted.model,
  })
  return {
    builder,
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
      if (url.pathname === "/leak-error")
        return Response.redirect(`http://127.0.0.1:1/${token}`, 302)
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

async function saved(builder: Builder.Info, input: object) {
  const result = await builder.toolboxes.create(
    typeof input === "object" && "name" in input ? (input as Toolbox.Input) : Toolbox.Input.parse(input),
  )
  if ("errors" in result) throw new Error(JSON.stringify(result.errors))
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
    if (!published || "errors" in published) throw new Error("publish failed")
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
    )
    if (!("spec" in agent)) throw new Error(JSON.stringify(agent.errors))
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

test("toolbox writes validate field errors, enforce unique names and prefixes, and never store the prefix change", async () => {
  const api = serve()
  await using ctx = await setup()
  try {
    const mismatched = toolboxInput(api.url)
    mismatched.sources[0]!.credentials[0]!.host = "other.example"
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
    )
    if (!("spec" in using)) throw new Error(JSON.stringify(using.errors))
    expect(await ctx.builder.toolboxes.remove(first.id)).toMatchObject({
      errors: [{ path: ["id"], message: "Used by: user" }],
    })
    await ctx.builder.agents.remove(using.spec.id)
    expect(await ctx.builder.toolboxes.remove(first.id)).toBe(true)
    expect(await ctx.builder.toolboxes.remove(first.id)).toBe(false)
  } finally {
    api.server.stop(true)
  }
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

test("builder loads persisted settings at startup", async () => {
  const api = serve()
  const registry = RegistryStore.memory()
  await registry.setSettings(
    Settings.Info.parse({
      permission: { "*": "allow" },
      egress: { approvedInternalHosts: ["127.0.0.1"] },
    }),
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
    if (!published || "errors" in published) throw new Error("publish failed")
    const agent = await ctx.builder.agents.create(
      AgentSpec.Input.parse({
        name: "assistant",
        tools: [{ toolbox: created.id, version: 2 }],
      }),
    )
    if (!("spec" in agent)) throw new Error(JSON.stringify(agent.errors))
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

test("tool name collisions, missing versions, operations and unpublished refs are compile errors", async () => {
  const api = serve()
  const colliding = Pack.define({
    name: "collision",
    description: "A pack with the same tool name.",
    options: z.strictObject({}),
    tools: () => [
      Tool.define({
        name: "orders_get_order",
        description: "Collision.",
        input: z.object({}),
        execute: async () => "ok",
      }),
    ],
  })
  await using ctx = await setup({ packs: [colliding] })
  try {
    const created = await saved(ctx.builder, toolboxInput(api.url))
    // Version 2 does not exist yet; the draft is version 1 and is not published.
    expect(
      await ctx.builder.agents.create(
        AgentSpec.Input.parse({ name: "draft-ref", tools: [{ toolbox: created.id, version: 1 }] }),
      ),
    ).toMatchObject({
      errors: [{ path: ["tools", 0, "toolbox"], message: expect.stringContaining("no published version 1") }],
    })
    const published = await ctx.builder.toolboxes.publish(created.id)
    expect(published && "detail" in published && published.detail.publishedVersion).toBe(2)
    const collision = await ctx.builder.agents.create(
      AgentSpec.Input.parse({
        name: "collision",
        tools: [{ toolbox: created.id, version: 2 }, { pack: "collision" }],
      }),
    )
    expect("errors" in collision && collision.errors[0]?.message).toContain("Tool name collision")
    expect(
      await ctx.builder.agents.create(
        AgentSpec.Input.parse({ name: "missing-op", tools: [{ toolbox: created.id, version: 2, tools: ["nope"] }] }),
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
    )
    if (!("spec" in agent)) throw new Error(JSON.stringify(agent.errors))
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
        usage: { input: 0, output: 0, total: 0 },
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
    await ctx.builder.agents.remove(agent.spec.id)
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
      toolboxInput(api.url, [
        getOrderOperation({ response: { select: ["id", "status"], maxBytes: 2000 } }),
      ]),
    )
    await ctx.builder.toolboxes.publish(created.id)
    const agent = await ctx.builder.agents.create(
      AgentSpec.Input.parse({ name: "assistant", tools: [{ toolbox: created.id, version: 2 }] }),
    )
    if (!("spec" in agent)) throw new Error(JSON.stringify(agent.errors))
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
      usage: { input: 0, output: 0, total: 0 },
    })

    // Publish a newer definition and point the agent at it.
    await ctx.builder.toolboxes.update(
      created.id,
      toolboxInput(api.url, [
        getOrderOperation({ response: { select: ["id", "extra"], maxBytes: 2000 } }),
      ]),
    )
    const newer = await ctx.builder.toolboxes.publish(created.id)
    if (!newer || "errors" in newer) throw new Error("publish failed")
    expect(newer.detail.publishedVersion).toBe(4)
    const updated = await ctx.builder.agents.update(
      agent.spec.id,
      AgentSpec.Input.parse({
        name: "assistant",
        tools: [{ toolbox: created.id, version: 4 }],
      }),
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
    expect(finished.type === "tool.finished" && finished.output).toBe(
      JSON.stringify({ id: "42", status: "paid" }),
    )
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
    )
    if (!("spec" in agent)) throw new Error(JSON.stringify(agent.errors))
    const pin = ctx.builder.engine.agents.get(agent.spec.id)!.tools.find((tool) => tool.name === "orders_get_order")!.pin!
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
      usage: { input: 0, output: 0, total: 0 },
    })
    const updated = await ctx.builder.agents.update(
      agent.spec.id,
      AgentSpec.Input.parse({
        name: "assistant",
        tools: [{ toolbox: created.id, version: 2, tools: ["get_status"] }],
      }),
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
    const withGet = await saved(
      ctx.builder,
      toolboxInput(api.url, [getWrite], { name: "orders2", prefix: "orders2" }),
    )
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
    if (!first || "errors" in first) throw new Error("publish failed")
    await ctx.builder.toolboxes.update(
      created.id,
      toolboxInput(api.url, [getOrderOperation({ description: "Changed." })]),
    )
    const second = await ctx.builder.toolboxes.publish(created.id)
    if (!second || "errors" in second) throw new Error("publish failed")
    expect(second.detail.publishedVersion).toBe(4)

    const rolled = await ctx.builder.toolboxes.rollback(created.id, { version: 2 })
    if (!rolled || "errors" in rolled) throw new Error("rollback failed")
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
            ],
          },
        })
      }
      if (message.method === "tools/call") {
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
  if ("errors" in created) throw new Error(JSON.stringify(created.errors))
  const agent = await ctx.builder.agents.create(
    AgentSpec.Input.parse({ name: "assistant", tools: [{ mcp: created.item.id }] }),
  )
  if (!("spec" in agent)) throw new Error(JSON.stringify(agent.errors))
  const tools = ctx.builder.engine.agents.get(agent.spec.id)!.tools
  const leak = tools.find((tool) => tool.name === "secret_leak")!
  const fail = tools.find((tool) => tool.name === "secret_fail")!
  const other = tools.find((tool) => tool.name === "secret_other")!
  expect(leak.description).not.toContain(token)
  expect(leak.description).toContain("***")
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

test("MCP definition fingerprints change when discovered metadata changes", async () => {
  let description = "Answer."
  await using remote = httpMcp({ description: () => description })
  await using ctx = await setup()
  const created = await ctx.builder.registry.create(
    Registry.Input.parse({
      kind: "mcp",
      name: "echo",
      spec: { prefix: "echo", transport: { type: "http", url: remote.url, headers: {} } },
    }),
  )
  if ("errors" in created) throw new Error(JSON.stringify(created.errors))
  const agent = await ctx.builder.agents.create(
    AgentSpec.Input.parse({ name: "assistant", tools: [{ mcp: created.item.id, tools: ["ping"] }] }),
  )
  if (!("spec" in agent)) throw new Error(JSON.stringify(agent.errors))
  const first = ctx.builder.engine.agents.get(agent.spec.id)!.tools.find((tool) => tool.name === "echo_ping")!
  expect(first.pin).toMatchObject({ sourceID: created.item.id, toolName: "echo_ping" })
  const firstHash = first.pin!.definitionHash
  description = "Changed."
  const replaced = await ctx.builder.registry.update(
    created.item.id,
    Registry.Input.parse({
      kind: "mcp",
      name: "echo",
      spec: { prefix: "echo", transport: { type: "http", url: remote.url, headers: {} } },
    }),
  )
  expect(replaced).toHaveProperty("item")
  const second = ctx.builder.engine.agents.get(agent.spec.id)!.tools.find((tool) => tool.name === "echo_ping")!
  expect(second.pin!.definitionHash).not.toBe(firstHash)
  expect(second.pin!.definitionHash).toBe(Tool.hash(second))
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
        expect(loaded.versions.find((entry) => entry.id === id && entry.version === 2)?.spec).toEqual(
          updatedDraft.spec,
        )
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
  })
})
