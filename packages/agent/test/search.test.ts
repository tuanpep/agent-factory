import { describe, expect, test } from "bun:test"
import { z } from "zod"

import { AgentSpec as AgentSpecContract } from "@xone/contracts/agent-spec"

import { AgentSpec } from "../src/agent-spec"
import { Engine } from "../src/engine"
import { ScriptedModel } from "../src/model/scripted"
import { Store } from "../src/store"
import { Tool } from "../src/tool"
import { ToolSearch } from "../src/tool/search"

function tool(name: string, description = `${name} description`, extra: Partial<Tool.Info> = {}) {
  const base = Tool.define({
    name,
    description,
    input: z.object({}),
    execute: async () => "ok",
  })
  return { ...base, ...extra }
}

describe("Tool.registry additions", () => {
  test("adds only tools whose names are not present and shows them on the next definitions", () => {
    const registry = Tool.registry([tool("a")])
    expect(registry.names()).toEqual(["a"])
    registry.add([tool("a", "duplicate"), tool("b")])
    expect(registry.names()).toEqual(["a", "b"])
    expect(registry.definitions().map((definition) => definition.name)).toEqual(["a", "b"])
    expect(registry.lookup("b")?.name).toBe("b")
    expect(registry.prepare("b", "{}")).toMatchObject({ tool: { name: "b" } })
  })
})

describe("ToolSearch", () => {
  test("requires a query or category and reports available categories", async () => {
    const activate = { count: 0 }
    const search = ToolSearch.create(
      [tool("orders_list", "List orders.", { category: "orders", risk: "read" })],
      () => void (activate.count += 1),
    )
    const registry = Tool.registry([search])
    const prepared = registry.prepare(ToolSearch.NAME, "{}")
    if ("error" in prepared) throw new Error(prepared.error)
    const outcome = await registry.execute(prepared, { runID: "run", callID: "call", step: 1 })
    expect(outcome.isError).toBe(true)
    expect(outcome.output).toContain("Provide a query or category. Categories: orders.")
    expect(activate.count).toBe(0)
  })

  test("matches tokens across fields, filters categories, prefers name matches and activates the selection", async () => {
    const deferred = [
      tool("orders_list", "List orders.", { category: "orders", risk: "read" }),
      tool("orders_cancel", "Cancel an order.", { category: "orders", risk: "write" }),
      tool("invoices_list", "List invoices.", { category: "finance", risk: "read" }),
      tool("other", "Something order-related.", { category: "finance", risk: "read" }),
    ]
    const activated: Tool.Info[][] = []
    const search = ToolSearch.create(deferred, (tools) => activated.push(tools))
    const registry = Tool.registry([search])
    const call = async (args: object) => {
      const prepared = registry.prepare(ToolSearch.NAME, JSON.stringify(args))
      if ("error" in prepared) throw new Error(prepared.error)
      return registry.execute(prepared, { runID: "run", callID: "call", step: 1 })
    }
    const matched = await call({ query: "LIST ORDERS", category: "orders" })
    expect(matched.isError).toBe(false)
    expect(matched.output).toContain("Matched 2 tools, now callable:")
    expect(matched.output).toContain("- orders_list (orders, read): List orders.")
    expect(activated.at(-1)?.map((entry) => entry.name)).toEqual(["orders_list", "orders_cancel"])

    const know = await call({ category: "finance", limit: 1 })
    expect(know.isError).toBe(false)
    expect(activated.at(-1)?.map((entry) => entry.name)).toEqual(["invoices_list"])

    const ordered = await call({ query: "order" })
    expect(ordered.isError).toBe(false)
    expect(
      activated
        .at(-1)
        ?.map((entry) => entry.name)
        .slice(0, 2),
    ).toEqual(["orders_cancel", "orders_list"])

    const none = await call({ query: "nothing" })
    expect(none.isError).toBe(false)
    expect(none.output).toContain("No tools matched")
    expect(none.output).toContain("Available categories: finance, orders.")
  })
})

describe("ToolSearch recall", () => {
  const catalog = [
    tool("orders_list", "List customer orders.", { category: "orders" }),
    tool("orders_cancel", "Cancel an order before it ships.", { category: "orders" }),
    tool("orders_create", "Create a new order.", { category: "orders" }),
    tool("billing_refundPayment", "Refund a payment to the customer.", { category: "finance" }),
    tool("billing_list_invoices", "List invoices and their payment status.", { category: "finance" }),
    tool("calendar_book_meeting", "Schedule a meeting with attendees.", { category: "calendar" }),
    tool("mail_send", "Send an email message.", { category: "mail" }),
    tool("kho_kiem_tra_ton", "Kiểm tra số lượng hàng tồn kho.", { category: "kho" }),
    tool("nhan_su_nghi_phep", "Gửi đơn xin nghỉ phép cho quản lý.", { category: "nhân sự" }),
    tool("van_chuyen_tra_cuu", "Tra cứu trạng thái giao hàng theo mã vận đơn.", { category: "vận chuyển" }),
  ]
  const search = async (query: string) => {
    const activated: string[] = []
    const registry = Tool.registry([
      ToolSearch.create(catalog, (tools) => activated.push(...tools.map((entry) => entry.name))),
    ])
    const prepared = registry.prepare(ToolSearch.NAME, JSON.stringify({ query }))
    if ("error" in prepared) throw new Error(prepared.error)
    await registry.execute(prepared, { runID: "run", callID: "call", step: 1 })
    return activated
  }

  test.each([
    ["how do I cancel my order?", "orders_cancel"],
    ["I want to give the customer their money back with a refund", "billing_refundPayment"],
    ["please schedule a meeting tomorrow", "calendar_book_meeting"],
    ["send an email to the team", "mail_send"],
    ["show unpaid invoices", "billing_list_invoices"],
    ["refundPayment", "billing_refundPayment"],
    ["Tôi muốn kiểm tra hàng tồn kho", "kho_kiem_tra_ton"],
    ["kiem tra ton kho", "kho_kiem_tra_ton"],
    ["giúp tôi xin nghỉ phép ngày mai", "nhan_su_nghi_phep"],
    ["đơn hàng của tôi đang giao đến đâu, tra cứu giúp", "van_chuyen_tra_cuu"],
    ["TRA CỨU VẬN ĐƠN".normalize("NFD"), "van_chuyen_tra_cuu"],
  ])("ranks the intended tool first for '%s'", async (query, expected) => {
    expect((await search(query))[0]).toBe(expected)
  })

  test("returns partial matches in ranked order and leaves weak ones out", async () => {
    expect(await search("cancel order yesterday")).toEqual(["orders_cancel", "orders_create", "orders_list"])
    expect(await search("create a new order")).toEqual(["orders_create"])
    expect(await search("weather forecast")).toEqual([])
  })
})

function compileSetup(extra: { collide?: boolean } = {}) {
  const tools = [
    tool("orders_list_orders", "List orders.", { category: "orders", risk: "read" }),
    tool("orders_create_order", "Create an order.", { category: "orders", risk: "write" }),
    tool("invoices_list_invoices", "List invoices.", { category: "finance", risk: "read" }),
  ]
  const colliding = [tool("tool_search")]
  const offered = extra.collide ? colliding : tools
  const catalog = {
    agent: () => undefined,
    item: () => undefined,
    toolbox: (id: string, version: number) =>
      (id === "tbx_00000000-0000-7000-8000-000000000001" || id === "tbx_00000000-0000-7000-8000-000000000002") &&
      version === 1
        ? {
            name: id.endsWith("1") ? "Orders" : "Collide",
            tools: offered,
            operations: Object.fromEntries(
              offered.map((entry) => [entry.name, entry.name.split("_").slice(1).join("_")]),
            ),
          }
        : { error: `Unknown toolbox '${id}'` },
    readFile: async () => "",
  }
  const spec: AgentSpecContract.Info = {
    id: "agt_00000000-0000-7000-8000-000000000001",
    name: "assistant",
    description: "",
    category: "common",
    prompts: [],
    prompt: "Help with orders.",
    tools: [
      { toolbox: "tbx_00000000-0000-7000-8000-000000000001", version: 1, discover: true },
      ...(extra.collide ? [{ toolbox: "tbx_00000000-0000-7000-8000-000000000002" as const, version: 1 }] : []),
    ],
    skills: [],
    subagents: [],
    policies: [],
    guardrails: [],
    permission: {},
    memory: { scope: "user_agent", shared: { access: "none" } },
    limits: {},
    mode: "primary",
    fallbacks: [],
    scoring: { scorers: [] },
  }
  return {
    spec,
    catalog,
    defaults: { maxSteps: 5, policy: {}, noRemember: [] },
  }
}

describe("AgentSpec discovery compile", () => {
  test("moves selected toolbox tools to deferred, adds prompt guidance and exposes tool_search at runtime", () => {
    const { spec, catalog, defaults } = compileSetup()
    const compiled = AgentSpec.compile(spec, catalog, defaults)
    if ("errors" in compiled) throw new Error(JSON.stringify(compiled.errors))
    expect(compiled.agent.tools).toEqual([])
    expect(compiled.agent.deferred?.map((entry) => entry.name)).toEqual([
      "orders_list_orders",
      "orders_create_order",
      "invoices_list_invoices",
    ])
    expect(compiled.agent.deferred?.every((entry) => entry.pin?.definitionHash)).toBe(true)
    expect(compiled.agent.prompt).toContain("Toolbox 'Orders' exposes 3 tools")
    expect(compiled.agent.prompt).toContain("Categories: finance, orders.")
    expect(compiled.agent.prompt).not.toContain("List orders.")
    expect(compiled.agent.prompt).not.toContain("orders_list_orders")
    expect(compiled.sources.promptComponents.at(-1)).toEqual({ kind: "tools" })
    expect(compiled.agent.permission).toMatchObject({ orders_create_order: "ask" })

    const engine = Engine.create({
      model: ScriptedModel.create([]).model,
      agents: {
        get: (id) => (id === compiled.agent.id ? compiled.agent : undefined),
        list: () => [compiled.agent],
        default: () => compiled.agent,
      },
      store: Store.memory(),
      ruleset: { "*": "allow" },
      permissionTimeoutMs: 1000,
    })
    expect(engine.toolNames(compiled.agent)).toEqual(["tool_search"])
  })

  test("rejects a tool named tool_search when deferred tools are present", () => {
    const { spec, catalog, defaults } = compileSetup({ collide: true })
    const compiled = AgentSpec.compile(spec, catalog, defaults)
    expect(compiled).toMatchObject({
      errors: [{ path: ["tools"], message: expect.stringContaining("Tool name collision: tool_search") }],
    })
  })

  test("clamps limits to platform ceilings and warns about oversized stored fields", () => {
    const { spec, catalog, defaults } = compileSetup()
    const compiled = AgentSpec.compile(
      {
        ...spec,
        prompt: "x".repeat(AgentSpecContract.Bounds.prompt + 1),
        limits: { maxSteps: 500, budget: { maxTokens: 50_000, maxCost: 2 } },
      },
      catalog,
      { ...defaults, maxStepsCeiling: 20, maxTokensCeiling: 5000 },
    )
    if ("errors" in compiled) throw new Error(JSON.stringify(compiled.errors))
    expect(compiled.agent.maxSteps).toBe(20)
    expect(compiled.agent.budget).toEqual({ maxTokens: 5000, maxCost: 2 })
    expect(compiled.sources.maxSteps).toEqual({ value: 20, source: "agent" })
    expect(compiled.warnings).toEqual([
      expect.objectContaining({ path: ["prompt"], message: expect.stringContaining("at most") }),
      expect.objectContaining({ path: ["limits", "maxSteps"], message: expect.stringContaining("ceiling 20") }),
      expect.objectContaining({
        path: ["limits", "budget", "maxTokens"],
        message: expect.stringContaining("ceiling 5000"),
      }),
    ])
  })
})
