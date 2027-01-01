import { describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { Model } from "@xone/agent/model"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentSpec } from "@xone/contracts/agent-spec"
import type { Auth } from "@xone/contracts/auth"
import type { Permission } from "@xone/contracts/permission"
import { Settings } from "@xone/contracts/settings"
import { Toolbox } from "@xone/contracts/toolbox"

import { AgentStore } from "../src/agent-store"
import { Builder } from "../src/builder"
import { FileStore } from "../src/file-store"
import { RegistryStore } from "../src/registry-store"
import { ToolboxOpenApi } from "../src/toolbox-openapi"
import { ToolboxStore } from "../src/toolbox-store"
import { adminActor, publishNative } from "./lib/native"

async function setup(
  options: {
    script?: ScriptedModel.Reply[]
    approvedInternalHosts?: string[]
    permission?: Permission.Ruleset
  } = {},
) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-openapi-"))
  const config = await Config.load({ directory })
  const registry = RegistryStore.memory()
  await registry.setSettings(
    Settings.Info.parse({
      permission: options.permission ?? { "*": "allow" },
      egress: { approvedInternalHosts: options.approvedInternalHosts ?? [] },
    }),
    (await registry.state()).settings.revision,
  )
  const scripted = ScriptedModel.create(options.script ?? [])
  const builder = await Builder.create(config, {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry,
    files: FileStore.memory(),
    toolboxes: ToolboxStore.memory(),
    env: {},
    native: { workspaceDir: path.join(directory, "workspace") },
    runs: Store.memory(),
    model: scripted.model,
  })
  const admin: Auth.Actor = {
    id: "usr_00000000-0000-7000-8000-000000000002",
    email: "admin@test.local",
    name: "Admin",
    role: "admin",
  }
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
    },
  }
  return {
    builder: wrapped,
    scripted,
    async [Symbol.asyncDispose]() {
      await builder.close()
      await rm(directory, { recursive: true, force: true })
    },
  }
}

function serve() {
  const seen: { method: string; url: string; body: string }[] = []
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const url = new URL(request.url)
      const body = request.method === "GET" ? "" : await request.text()
      seen.push({ method: request.method, url: request.url, body })
      if (url.pathname === "/orders" && request.method === "POST") {
        const parsed = JSON.parse(body) as { title: string }
        return Response.json({ id: "new", title: parsed.title })
      }
      return Response.json({ id: "read", extra: "hidden" })
    },
  })
  return { server, seen, url: `http://127.0.0.1:${server.port}` }
}

function documentFixture() {
  return {
    openapi: "3.0.3",
    info: { title: "Orders API", version: "1.2" },
    servers: [
      { url: "https://{host}/api", variables: { host: { default: "orders.example" } } },
      { url: "https://other.example" },
    ],
    paths: {
      "/orders": {
        get: {
          operationId: "listOrders",
          summary: "List orders.",
          tags: ["Orders API"],
          parameters: [
            {
              name: "status",
              in: "query",
              schema: { type: "string", enum: ["open", "paid", 1], pattern: "^[a-z]+$", nullable: true },
            },
            { name: "kind", in: "query", schema: { oneOf: [{ type: "string" }, { type: "integer" }] } },
            { name: "X-Trace", in: "header", schema: { type: "string" } },
          ],
        },
        post: {
          operationId: "createOrder",
          description: "Create an order.",
          tags: ["orders"],
          requestBody: {
            required: true,
            content: {
              "application/json": { schema: { $ref: "#/components/schemas/Order" } },
            },
          },
        },
      },
      "/orders/{id}": {
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        get: {
          operationId: "getOrder",
          summary: "Get order.",
          parameters: [{ name: "id", in: "path", required: true, schema: { $ref: "#/components/schemas/Id" } }],
        },
        delete: { operationId: "deleteOrder", summary: "Delete order." },
      },
      "/orders/search": {
        post: {
          operationId: "searchOrders",
          parameters: [{ name: "q", in: "query", schema: { type: "string" } }],
        },
      },
      "/orders/form": {
        post: {
          operationId: "postForm",
          requestBody: { content: { "text/plain": { schema: { type: "string" } } } },
        },
      },
      "/orders/upload": {
        post: {
          operationId: "uploadFile",
          requestBody: { content: { "application/json": { schema: { type: "string" } } } },
        },
      },
      "/orders/head": { head: { operationId: "headOrders", summary: "Head orders." } },
      "/cycle": {
        get: {
          operationId: "getCycle",
          parameters: [{ name: "id", in: "query", schema: { $ref: "#/components/schemas/Cycle" } }],
        },
      },
      "/bad-path": {
        get: {
          operationId: "getBadPath",
          parameters: [{ name: "X-Key", in: "header", required: true, schema: { type: "string" } }],
        },
      },
    },
    components: {
      schemas: {
        Id: { type: "string", format: "uuid" },
        Order: {
          type: "object",
          required: ["title", "missing"],
          additionalProperties: true,
          properties: {
            title: { type: "string", example: "Book" },
            tags: { type: "array", items: { type: "string" } },
          },
        },
        Cycle: { $ref: "#/components/schemas/Cycle" },
      },
    },
  }
}

function baseInput() {
  return Toolbox.Input.parse({
    name: "orders",
    description: "Orders.",
    category: "travel",
    prefix: "orders",
    enabled: true,
    sources: [
      {
        type: "api",
        id: "api",
        name: "Orders API",
        baseUrl: "https://orders.example",
        credentials: [],
        allowHosts: [],
        limits: {},
        operations: [
          {
            name: "ping",
            description: "Ping the API.",
            method: "GET",
            path: "/ping",
            risk: "read",
          },
        ],
      },
    ],
  })
}

function catalogInput(name: string, prefix: string, category: string, operations: object[]) {
  return Toolbox.Input.parse({
    name,
    description: `${name} tools.`,
    category,
    prefix,
    enabled: true,
    sources: [
      {
        type: "api",
        id: "api",
        name: `${name} API`,
        baseUrl: `https://${name}.example`,
        operations,
      },
    ],
  })
}

function operation(name: string, description: string, category?: string) {
  return {
    name,
    description,
    method: "GET",
    path: `/${name}`,
    risk: "read",
    ...(category ? { category } : {}),
  }
}

describe("OpenAPI document import", () => {
  test("reports document errors and server warnings", () => {
    expect(ToolboxOpenApi.importDocument("nope")).toEqual({
      errors: [{ path: ["document"], message: expect.stringContaining("OpenAPI 3.x") }],
    })
    expect(ToolboxOpenApi.importDocument({ openapi: "2.0", paths: {} })).toEqual({
      errors: [{ path: ["document"], message: expect.stringContaining("OpenAPI 3.x") }],
    })
    expect(ToolboxOpenApi.importDocument({ openapi: "3.1.0", paths: [] })).toEqual({
      errors: [{ path: ["document"], message: expect.stringContaining("paths") }],
    })
    const relative = ToolboxOpenApi.importDocument({
      openapi: "3.0.0",
      servers: [{ url: "/relative" }],
      paths: {},
    })
    if ("errors" in relative) throw new Error("unexpected errors")
    expect(relative.info).toEqual({ title: "OpenAPI", version: "", baseUrl: null })
    expect(relative.warnings[0]?.message).toContain("absolute URL")
    const credentials = ToolboxOpenApi.importDocument({
      openapi: "3.0.0",
      servers: [{ url: "https://user:pass@orders.example/api" }],
      paths: {},
    })
    if ("errors" in credentials) throw new Error("unexpected errors")
    expect(credentials.info.baseUrl).toBeNull()
    expect(credentials.warnings[0]?.message).toContain("credentials")
    const missing = ToolboxOpenApi.importDocument({ openapi: "3.0.0", paths: {} })
    if ("errors" in missing) throw new Error("unexpected errors")
    expect(missing.info.baseUrl).toBeNull()
    expect(missing.warnings[0]?.message).toContain("no servers")
  })

  test("shapes compatible operations, selects and publishes through the existing flow without auto-publishing", async () => {
    const document = documentFixture()
    const parsed = ToolboxOpenApi.importDocument(document)
    if ("errors" in parsed) throw new Error("unexpected errors")
    expect(parsed.info).toEqual({ title: "Orders API", version: "1.2", baseUrl: "https://orders.example/api" })
    expect(parsed.warnings.some((warning) => warning.message.includes("first server"))).toBe(true)
    const byKey = new Map(parsed.operations.map((candidate) => [candidate.key, candidate]))
    expect([...byKey.keys()]).toEqual([
      "GET /orders",
      "POST /orders",
      "GET /orders/{id}",
      "DELETE /orders/{id}",
      "POST /orders/search",
      "POST /orders/form",
      "POST /orders/upload",
      "HEAD /orders/head",
      "GET /cycle",
      "GET /bad-path",
    ])

    const list = byKey.get("GET /orders")!
    expect(list).toMatchObject({
      name: "list_orders",
      method: "GET",
      path: "/orders",
      risk: "read",
      category: "orders-api",
      compatible: true,
    })
    expect(list.warnings.map((warning) => warning.message)).toEqual(
      expect.arrayContaining([
        "Unsupported schema keyword 'pattern' was removed.",
        "Unsupported schema keyword 'nullable' was removed.",
        "oneOf was converted to anyOf.",
        "Non-string enum values were removed.",
        "Header parameters are not supported; use a credential binding.",
      ]),
    )
    expect(list.operation).toMatchObject({
      name: "list_orders",
      method: "GET",
      path: "/orders",
      category: "orders-api",
      fixed: { query: {} },
      response: {},
      risk: "read",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: [],
        properties: {
          status: { type: ["string", "null"], enum: ["open", "paid"] },
          kind: { anyOf: [{ type: "string" }, { type: "integer" }] },
        },
      },
    })

    const create = byKey.get("POST /orders")!
    expect(create).toMatchObject({ name: "create_order", risk: "write", category: "orders", compatible: true })
    expect(create.operation).toMatchObject({
      description: "Create an order.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["title"],
        properties: {
          title: { type: "string" },
          tags: { type: "array", items: { type: "string" } },
        },
      },
    })
    expect(create.warnings.map((warning) => warning.message)).toEqual(
      expect.arrayContaining([
        "Unsupported schema keyword 'example' was removed.",
        "Required property 'missing' is not defined in properties.",
        "Object schema additionalProperties was set to false.",
      ]),
    )

    const get = byKey.get("GET /orders/{id}")!
    expect(get).toMatchObject({ name: "get_order", category: null, compatible: true })
    expect(get.operation?.parameters).toMatchObject({
      required: ["id"],
      properties: { id: { type: "string" } },
    })
    expect(get.warnings.map((warning) => warning.message)).toContain("Unsupported schema keyword 'format' was removed.")

    const remove = byKey.get("DELETE /orders/{id}")!
    expect(remove).toMatchObject({ name: "delete_order", risk: "destructive", compatible: true })

    const queryOnBody = byKey.get("POST /orders/search")!
    expect(queryOnBody).toMatchObject({ compatible: false, operation: null })
    expect(queryOnBody.warnings[0]?.message).toBe(
      "Query parameters on POST/PUT/PATCH requests are sent in the JSON body by this executor.",
    )
    for (const key of ["POST /orders/form", "POST /orders/upload", "HEAD /orders/head", "GET /cycle"]) {
      expect(byKey.get(key)).toMatchObject({ compatible: false, operation: null })
    }
    expect(byKey.get("POST /orders/form")!.warnings.map((warning) => warning.message)).toContain(
      "Only application/json request bodies are supported.",
    )
    expect(byKey.get("POST /orders/upload")!.warnings.map((warning) => warning.message)).toContain(
      "Request body schema must be an object for this executor.",
    )
    expect(byKey.get("HEAD /orders/head")!.method).toBe("HEAD")
    expect(byKey.get("HEAD /orders/head")!.warnings.map((warning) => warning.message)[0]).toContain(
      "HTTP method HEAD is not supported",
    )
    expect(byKey.get("GET /cycle")!.warnings.map((warning) => warning.message)).toContain(
      "Circular $ref '#/components/schemas/Cycle'.",
    )
    expect(byKey.get("GET /bad-path")).toMatchObject({ compatible: false, operation: null })

    await using ctx = await setup()
    const created = await ctx.builder.toolboxes.create(baseInput())
    if (!("detail" in created)) throw new Error(JSON.stringify(created))
    const id = created.detail.id
    const initialPublish = await ctx.builder.toolboxes.publish(id)
    if (!initialPublish || !("detail" in initialPublish)) throw new Error(JSON.stringify(initialPublish))
    expect(initialPublish.detail.publishedVersion).toBe(2)
    const publishedBefore = ctx.builder.toolboxes.version(id, 2)!
    const beforeSource = publishedBefore.spec.sources[0]!
    if (beforeSource.type !== "api") throw new Error("Expected an API source")
    expect(beforeSource.operations.map((entry) => entry.name)).toEqual(["ping"])

    const preview = await ctx.builder.toolboxes.import(id, { document })
    if (!preview || !("result" in preview)) throw new Error(JSON.stringify(preview))
    expect(preview.result.imported).toEqual([])
    expect(preview.result.detail).toMatchObject({ draftVersion: 1, publishedVersion: 2 })
    expect(preview.result.operations.map((candidate) => candidate.key)).toContain("GET /orders")
    expect(ctx.builder.toolboxes.get(id)?.draftVersion).toBe(1)

    const emptyDocument = await ctx.builder.toolboxes.import(id, { document: { openapi: "2.0" } })
    expect(emptyDocument).toEqual({
      errors: [{ path: ["document"], message: expect.stringContaining("OpenAPI 3.x") }],
    })

    const applied = await ctx.builder.toolboxes.import(id, {
      document,
      operations: ["GET /orders", "POST /orders", "GET /orders/{id}"],
    })
    if (!applied || !("result" in applied)) throw new Error(JSON.stringify(applied))
    expect(applied.result.imported).toEqual(["GET /orders", "POST /orders", "GET /orders/{id}"])
    expect(applied.result.detail).toMatchObject({ draftVersion: 3, publishedVersion: 2 })
    const appliedSource = applied.result.detail.spec.sources[0]!
    if (appliedSource.type !== "api") throw new Error("Expected an API source")
    expect(appliedSource.operations.map((entry) => entry.name)).toEqual([
      "ping",
      "list_orders",
      "create_order",
      "get_order",
    ])
    // The published version and its snapshots are untouched.
    const publishedAfter = ctx.builder.toolboxes.version(id, 2)!
    expect(publishedAfter.spec).toEqual(publishedBefore.spec)
    expect(publishedAfter.tools).toEqual(publishedBefore.tools)
    expect(ctx.builder.toolboxes.versions(id)!.map((entry) => [entry.version, entry.status])).toEqual([
      [1, "draft"],
      [2, "published"],
      [3, "draft"],
    ])

    expect(ctx.builder.toolboxes.validate(id)?.ok).toBe(true)
    const published = await ctx.builder.toolboxes.publish(id)
    if (!published || !("detail" in published)) throw new Error(JSON.stringify(published))
    expect(published.detail.publishedVersion).toBe(4)
    expect(ctx.builder.toolboxes.version(id, 4)?.tools.map((tool) => tool.toolName)).toEqual([
      "orders_ping",
      "orders_list_orders",
      "orders_create_order",
      "orders_get_order",
    ])
  })

  test("rejects bad selections and reports expected-version conflicts", async () => {
    const document = documentFixture()
    await using ctx = await setup()
    const created = await ctx.builder.toolboxes.create(baseInput())
    if (!("detail" in created)) throw new Error(JSON.stringify(created))
    const id = created.detail.id

    expect(await ctx.builder.toolboxes.import("tbx_00000000-0000-7000-8000-000000000099", { document })).toBeUndefined()
    const incompatible = await ctx.builder.toolboxes.import(id, {
      document,
      operations: ["POST /orders/search"],
    })
    expect(incompatible).toMatchObject({
      errors: [{ path: ["operations", 0], message: expect.stringContaining("incompatible") }],
    })
    const unknown = await ctx.builder.toolboxes.import(id, { document, operations: ["GET /nope"] })
    expect(unknown).toMatchObject({
      errors: [{ path: ["operations", 0], message: expect.stringContaining("Unknown operation") }],
    })
    const duplicate = await ctx.builder.toolboxes.import(id, {
      document,
      operations: ["GET /orders", "GET /orders"],
    })
    expect(duplicate).toMatchObject({
      errors: [{ path: ["operations", 1], message: expect.stringContaining("more than once") }],
    })
    expect(
      await ctx.builder.toolboxes.import(id, {
        document,
        operations: ["GET /orders"],
        expectedDraftVersion: 5,
      }),
    ).toMatchObject({
      conflict: {
        fields: [{ path: ["expectedDraftVersion"], message: expect.stringContaining("version 1") }],
        current: { draftVersion: 1 },
      },
    })
    expect(ctx.builder.toolboxes.get(id)?.draftVersion).toBe(1)

    const imported = await ctx.builder.toolboxes.import(id, { document, operations: ["GET /orders"] })
    expect(imported).toHaveProperty("result")
    expect(await ctx.builder.toolboxes.import(id, { document, operations: ["GET /orders"] })).toMatchObject({
      errors: [{ path: ["operations", 0], message: expect.stringContaining("already exists") }],
    })
  })
})

describe("Deferred toolbox discovery end to end", () => {
  test("large toolboxes hide definitions until tool_search, gate writes, record pins and recover", async () => {
    const api = serve()
    const categories = ["orders", "billing", "shipping"]
    const operations = Array.from({ length: 22 }, (_, index) => {
      if (index === 21)
        return {
          name: "create_order",
          description: "Create a new order.",
          method: "POST",
          path: "/orders",
          risk: "write",
          category: "orders",
          parameters: {
            type: "object",
            additionalProperties: false,
            required: ["title"],
            properties: { title: { type: "string" } },
          },
          fixed: { query: {} },
          response: { select: ["id"], maxBytes: 2000 },
        }
      const category = categories[index % categories.length]!
      return {
        name: `read_${index}_${category}`,
        description: `Read ${category} item ${index}.`,
        method: "GET",
        path: `/${category}/${index}`,
        risk: "read",
        category,
        parameters: { type: "object", additionalProperties: false, properties: {}, required: [] },
        fixed: { query: {} },
        response: { select: ["id"], maxBytes: 2000 },
      }
    })
    const input = Toolbox.Input.parse({
      name: "big",
      description: "Big toolbox.",
      category: "big",
      prefix: "box",
      enabled: true,
      sources: [
        {
          type: "api",
          id: "api",
          name: "Big API",
          baseUrl: api.url,
          allowHosts: ["127.0.0.1"],
          limits: { rateLimitPerMinute: 0, timeoutMs: 5000 },
          operations,
        },
      ],
    })
    await using ctx = await setup({
      approvedInternalHosts: ["127.0.0.1"],
      script: [
        { calls: [{ name: "box_read_0_orders", arguments: {} }] },
        { calls: [{ name: "tool_search", arguments: { query: "0 orders", category: "orders" } }] },
        { calls: [{ name: "box_read_0_orders", arguments: {} }] },
        { calls: [{ name: "tool_search", arguments: { query: "create order" } }] },
        { calls: [{ name: "box_create_order", arguments: { title: "Book" } }] },
        { calls: [{ name: "box_create_order", arguments: { title: "Book again" } }] },
        { text: "Done." },
        { text: "Recovered." },
      ],
    })
    try {
      const created = await ctx.builder.toolboxes.create(input)
      if (!("detail" in created)) throw new Error(JSON.stringify(created))
      const published = await ctx.builder.toolboxes.publish(created.detail.id)
      if (!published || !("detail" in published)) throw new Error(JSON.stringify(published))
      const agent = await ctx.builder.agents.create(
        AgentSpec.Input.parse({
          name: "discoverer",
          prompt: "Use tools.",
          tools: [{ toolbox: created.detail.id, version: 2, discover: true }],
        }),
        adminActor,
      )
      if (!("spec" in agent)) throw new Error(JSON.stringify(agent))
      const compiled = ctx.builder.engine.agents.get(agent.spec.id)!
      expect(compiled.tools).toEqual([])
      expect(compiled.deferred).toHaveLength(22)
      expect(ctx.builder.engine.toolNames(compiled)).toEqual(["tool_search"])

      let asked = 0
      ctx.builder.engine.subscribeAll((event) => {
        if (event.type !== "permission.asked" || event.request.tool !== "box_create_order") return
        asked += 1
        void ctx.builder.engine.permission.reply(event.request.id, asked === 1 ? "reject" : "once")
      })
      const run = await ctx.builder.engine.run({ task: "Find and create an order", agentID: agent.spec.id })
      expect(run.status).toBe("completed")
      expect(run.answer).toBe("Done.")
      const definitions = (index: number) => {
        const request = ctx.scripted.requests[index]!
        return Model.visibleTools(request.tools ?? [], request.messages).map((definition) => definition.name)
      }
      expect(definitions(0)).toEqual(["tool_search", "ask_user"])
      expect(definitions(1)).toEqual(["tool_search", "ask_user"])
      expect(definitions(2)).toEqual(["tool_search", "ask_user", "box_read_0_orders"])
      expect(definitions(2)).not.toContain("box_create_order")
      expect(definitions(3)).toEqual(["tool_search", "ask_user", "box_read_0_orders"])
      expect(definitions(4)).toEqual(["tool_search", "ask_user", "box_read_0_orders", "box_create_order"])
      // The whole list is offered the same on every step, so loading changes nothing ahead of the conversation.
      expect(ctx.scripted.requests[4]!.tools).toEqual(ctx.scripted.requests[0]!.tools)

      expect(ctx.scripted.requests[1]?.messages.at(-1)).toMatchObject({
        role: "tool",
        content: expect.stringContaining("Unknown tool 'box_read_0_orders'"),
      })
      expect(ctx.scripted.requests[2]?.messages.at(-1)).toMatchObject({
        role: "tool",
        content: expect.stringContaining("- box_read_0_orders (orders, read): Read orders item 0."),
      })
      expect(api.seen.some((entry) => entry.method === "GET" && entry.url.endsWith("/orders/0"))).toBe(true)
      expect(api.seen.filter((entry) => entry.method === "POST")).toHaveLength(1)
      expect(api.seen.find((entry) => entry.method === "POST")?.body).toContain("Book again")
      expect(asked).toBe(2)
      const events = await ctx.builder.engine.store.events(run.runID)
      expect(events.filter((event) => event.type === "permission.asked")).toHaveLength(2)
      const readFinished = events.find(
        (event) => event.type === "tool.finished" && event.tool === "box_read_0_orders" && !event.isError,
      )
      expect(readFinished).toMatchObject({ type: "tool.finished", isError: false, output: '{"id":"read"}' })
      const stored = (await ctx.builder.engine.store.get(run.runID))!
      expect(stored.pins).toHaveLength(22)
      expect(stored.pins?.map((pin) => pin.toolName)).toEqual(
        expect.arrayContaining(["box_read_0_orders", "box_create_order"]),
      )

      const readPin = compiled.deferred!.find((tool) => tool.name === "box_read_0_orders")!.pin!
      await ctx.builder.engine.store.create({
        id: "run_deferred_recover",
        task: "Resume with deferred tools",
        agentID: agent.spec.id,
        agent: agent.spec.name,
        model: "scripted",
        owner: "proc_dead",
        pins: [readPin],
      })
      await ctx.builder.engine.store.checkpoint("run_deferred_recover", {
        messages: [{ role: "user", content: "Resume with deferred tools" }],
        steps: 0,
        toolCalls: 0,
        toolErrors: 0,
        usage: { input: 0, output: 0, total: 0, cached: 0, cost: 0 },
      })
      const recovered = await ctx.builder.engine.recover({ resume: true })
      expect(recovered.resumed).toContain("run_deferred_recover")
      await new Promise<void>((resolve) => {
        void ctx.builder.engine.subscribe("run_deferred_recover", 0, (event) => {
          if (event.type === "run.finished") resolve()
        })
      })
      expect(await ctx.builder.engine.store.get("run_deferred_recover")).toMatchObject({
        status: "completed",
        answer: "Recovered.",
      })
    } finally {
      api.server.stop(true)
    }
  })
})

describe("Catalog search, categories and categories endpoint", () => {
  test("filters tools by query tokens and category and counts categories", async () => {
    await using ctx = await setup()
    const travel = await ctx.builder.toolboxes.create(
      catalogInput("travel", "travel", "travel", [
        operation("book_trip", "Book a reservation."),
        operation("find_trip", "Find a reservation.", "booking"),
      ]),
    )
    if (!("detail" in travel)) throw new Error(JSON.stringify(travel))
    const finance = await ctx.builder.toolboxes.create(
      catalogInput("finance", "finance", "finance", [operation("list_invoices", "List invoices.")]),
    )
    if (!("detail" in finance)) throw new Error(JSON.stringify(finance))
    await ctx.builder.toolboxes.publish(travel.detail.id)
    await ctx.builder.toolboxes.publish(finance.detail.id)
    await publishNative(ctx.builder, { name: "clock", tools: ["get_current_time"], category: "core" })

    const all = ctx.builder.catalogTools()
    expect(all.map((tool) => [tool.name, tool.category])).toEqual([
      ["finance_list_invoices", "finance"],
      ["get_current_time", "core"],
      ["travel_book_trip", "travel"],
      ["travel_find_trip", "booking"],
    ])
    expect(ctx.builder.catalogTools({ category: "booking" }).map((tool) => tool.name)).toEqual(["travel_find_trip"])
    expect(ctx.builder.catalogTools({ q: "reservation" }).map((tool) => tool.name)).toEqual([
      "travel_book_trip",
      "travel_find_trip",
    ])
    expect(ctx.builder.catalogTools({ q: "RESERVATION booking" }).map((tool) => tool.name)).toEqual([
      "travel_find_trip",
    ])
    expect(ctx.builder.catalogTools({ q: "travel API", category: "travel" }).map((tool) => tool.name)).toEqual([
      "travel_book_trip",
    ])
    expect(ctx.builder.catalogTools({ q: "current time" }).map((tool) => tool.name)).toEqual(["get_current_time"])
    expect(ctx.builder.catalogTools({ q: "nothing-matches" })).toEqual([])
    expect(ctx.builder.catalogCategories()).toEqual([
      { name: "booking", count: 1 },
      { name: "core", count: 1 },
      { name: "finance", count: 1 },
      { name: "travel", count: 1 },
    ])
  })
})

describe("OpenAPI sources with stored documents and Overlay 1.0 curation", () => {
  const fileID = "fil_00000000-0000-7000-8000-000000000001"

  test("stores a document with its hash and refuses missing, tampered or invalid files", async () => {
    const files = FileStore.memory()
    const document = documentFixture()
    const ref = await FileStore.putOpenApiDocument(files, document)
    expect(ref.fileID).toMatch(/^fil_/)
    expect(ref.hash).toMatch(/^[0-9a-f]{64}$/)
    const loaded = await FileStore.getOpenApiDocument(files, ref)
    expect(loaded).toMatchObject({ document: documentFixture() })
    expect(await FileStore.getOpenApiDocument(files, { ...ref, fileID: fileID as typeof ref.fileID })).toEqual({
      error: "missing",
    })
    expect(await FileStore.getOpenApiDocument(files, { ...ref, hash: "0".repeat(64) })).toEqual({
      error: "hash_mismatch",
    })
    const invalidRef = await FileStore.putOpenApiDocument(files, "{not json")
    expect(await FileStore.getOpenApiDocument(files, invalidRef)).toEqual({ error: "invalid_json" })
  })

  test("compiles included operations through the importer after applying x-xone-* overlay curation", async () => {
    const files = FileStore.memory()
    const ref = await FileStore.putOpenApiDocument(files, documentFixture())
    const source = Toolbox.OpenApiSource.parse({
      type: "openapi",
      id: "orders",
      name: "Orders API",
      baseUrl: "https://orders.example/api",
      document: ref,
      overlay: {
        overlay: "1.0.0",
        actions: [
          {
            target: "$.paths['/orders'].get",
            update: {
              "x-xone-name": "fetch_orders",
              "x-xone-risk": "write",
              "x-xone-trust": "trusted",
              "x-xone-select": ["id", "status"],
            },
          },
          {
            target: "$.paths['/orders'].post",
            update: { "x-xone-include": false },
          },
          {
            target: "$.paths['/orders/{id}'].delete",
            update: { "x-xone-include": false },
          },
          {
            target: "$.paths['/orders/{id}'].parameters[0]",
            update: { description: "Order identifier." },
          },
        ],
      },
    })
    const compiled = await ToolboxOpenApi.compileSource(files, source)
    if ("errors" in compiled) throw new Error(JSON.stringify(compiled.errors))
    expect(compiled.source).toMatchObject({
      type: "api",
      id: "orders",
      name: "Orders API",
      baseUrl: "https://orders.example/api",
    })
    expect(compiled.operations.map((operation) => operation.name)).toEqual(["fetch_orders", "get_order"])
    const list = compiled.operations[0]!
    expect(list).toMatchObject({
      method: "GET",
      path: "/orders",
      risk: "write",
      trust: "trusted",
      response: { select: ["id", "status"] },
      parameters: {
        properties: { status: { enum: ["open", "paid"] } },
      },
    })
    expect(compiled.warnings.some((warning) => warning.message.includes("skipped"))).toBe(true)
    expect(compiled.source.operations).toEqual(compiled.operations)
  })

  test("curates with x-xone-include and reports bad documents, overlays and selections", async () => {
    const files = FileStore.memory()
    const ref = await FileStore.putOpenApiDocument(files, documentFixture())
    const base = {
      type: "openapi",
      baseUrl: "https://orders.example/api",
      document: ref,
    } as const
    const included = await ToolboxOpenApi.compileSource(
      files,
      Toolbox.OpenApiSource.parse({
        ...base,
        overlay: {
          actions: [
            { target: "$.paths['/orders'].get", update: { "x-xone-include": true } },
            { target: "$.paths['/orders'].post", update: { "x-xone-include": false } },
          ],
        },
      }),
    )
    if ("errors" in included) throw new Error(JSON.stringify(included.errors))
    expect(included.operations.map((operation) => operation.name)).toEqual(["list_orders", "get_order", "delete_order"])

    const incompatible = await ToolboxOpenApi.compileSource(
      files,
      Toolbox.OpenApiSource.parse({
        ...base,
        overlay: {
          actions: [{ target: "$.paths['/orders/search'].post", update: { "x-xone-include": true } }],
        },
      }),
    )
    expect(incompatible).toMatchObject({
      errors: [{ path: ["operations", "POST /orders/search"], message: expect.stringContaining("incompatible") }],
    })

    const missingTarget = await ToolboxOpenApi.compileSource(
      files,
      Toolbox.OpenApiSource.parse({
        ...base,
        overlay: { actions: [{ target: "$.paths['/nope'].get", update: { "x-xone-include": true } }] },
      }),
    )
    expect(missingTarget).toMatchObject({
      errors: [{ path: ["overlay", "actions", 0, "target"], message: expect.stringContaining("matches nothing") }],
    })

    const badTarget = await ToolboxOpenApi.compileSource(
      files,
      Toolbox.OpenApiSource.parse({
        ...base,
        overlay: { actions: [{ target: "paths./orders", update: { "x-xone-include": true } }] },
      }),
    )
    expect(badTarget).toMatchObject({
      errors: [{ path: ["overlay", "actions", 0, "target"], message: expect.stringContaining("JSONPath") }],
    })

    const unknownKey = await ToolboxOpenApi.compileSource(
      files,
      Toolbox.OpenApiSource.parse({
        ...base,
        overlay: { actions: [{ target: "$.paths['/orders'].get", update: { "x-xone-bogus": true } }] },
      }),
    )
    expect(unknownKey).toMatchObject({
      errors: [
        { path: ["overlay", "actions", 0, "update", "x-xone-bogus"], message: expect.stringContaining("Unknown") },
      ],
    })

    const duplicateName = await ToolboxOpenApi.compileSource(
      files,
      Toolbox.OpenApiSource.parse({
        ...base,
        overlay: {
          actions: [
            { target: "$.paths['/orders'].get", update: { "x-xone-name": "same_name" } },
            { target: "$.paths['/orders/{id}'].get", update: { "x-xone-name": "same_name" } },
          ],
        },
      }),
    )
    expect(duplicateName).toMatchObject({
      errors: [{ message: expect.stringContaining("listed twice") }],
    })

    const tampered = await ToolboxOpenApi.compileSource(
      files,
      Toolbox.OpenApiSource.parse({ ...base, document: { ...ref, hash: "0".repeat(64) } }),
    )
    expect(tampered).toMatchObject({ errors: [{ path: ["document"], message: expect.stringContaining("hash") }] })

    const missing = await ToolboxOpenApi.compileSource(
      files,
      Toolbox.OpenApiSource.parse({ ...base, document: { ...ref, fileID } }),
    )
    expect(missing).toMatchObject({ errors: [{ path: ["document"], message: expect.stringContaining("missing") }] })
  })
})
