import { afterAll, beforeAll, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { Tool } from "@xone/agent/tool"
import { McpTools } from "@xone/agent/tool/mcp"
import type { Auth } from "@xone/contracts/auth"
import { Toolbox } from "@xone/contracts/toolbox"

import { AgentStore } from "../src/agent-store"
import { Builder } from "../src/builder"
import { FileStore } from "../src/file-store"
import { RegistryStore } from "../src/registry-store"
import { ToolboxSemver } from "../src/toolbox-semver"
import { ToolboxStore } from "../src/toolbox-store"
import { httpMcp } from "./lib/http-mcp"

const admin: Auth.Actor = {
  id: "usr_00000000-0000-7000-8000-000000000001",
  email: "admin@test.local",
  name: "Admin",
  role: "admin",
}

let builder: Builder.Info
let directory: string

beforeAll(async () => {
  directory = await mkdtemp(path.join(tmpdir(), "xone-semver-"))
  const config = await Config.load({ directory })
  builder = await Builder.create(config, {
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    files: FileStore.memory(),
    toolboxes: ToolboxStore.memory(),
    env: {},
    native: { workspaceDir: path.join(directory, "workspace") },
    runs: Store.memory(),
    model: ScriptedModel.create([]).model,
  })
})

afterAll(async () => {
  await builder.close()
  await rm(directory, { recursive: true, force: true })
})

function parameters(properties: Record<string, unknown>, required = Object.keys(properties)) {
  return { type: "object", additionalProperties: false, required, properties }
}

function getOrder(overrides: Record<string, unknown> = {}) {
  return {
    name: "get_order",
    description: "Look up one order.",
    method: "GET",
    path: "/orders/{id}",
    parameters: parameters({ id: { type: "string", description: "Order ID" } }),
    fixed: { query: {} },
    response: { select: ["id"] },
    risk: "read",
    ...overrides,
  }
}

function listOrders(overrides: Record<string, unknown> = {}) {
  return {
    name: "list_orders",
    description: "List orders.",
    method: "GET",
    path: "/orders",
    parameters: parameters({}),
    fixed: { query: {} },
    response: { select: ["id"] },
    risk: "read",
    ...overrides,
  }
}

function credential(overrides: Record<string, unknown> = {}) {
  return {
    secret: "ORDERS_TOKEN",
    header: "Authorization",
    prefix: "Bearer ",
    host: "orders.example",
    scheme: "https" as const,
    ...overrides,
  }
}

function apiSpec(
  prefix: string,
  operations: object[],
  options: { baseUrl?: string; credentials?: object[] } = {},
): Toolbox.Spec {
  const baseUrl = options.baseUrl ?? "https://orders.example"
  const url = new URL(baseUrl)
  return Toolbox.Spec.parse({
    name: prefix,
    description: "Read orders.",
    prefix,
    sources: [
      {
        type: "api",
        baseUrl,
        credentials: options.credentials ?? [credential({ host: url.hostname, scheme: url.protocol.slice(0, -1) })],
        allowHosts: [url.hostname],
        operations,
      },
    ],
  })
}

function nativeSpec(prefix: string, tools: Toolbox.NativeTool[]): Toolbox.Spec {
  return Toolbox.Spec.parse({
    name: prefix,
    prefix,
    sources: [{ type: "native", tools }],
  })
}

async function compiledPair(beforeInput: Toolbox.Spec, afterInput: Toolbox.Spec) {
  const created = await builder.toolboxes.create(beforeInput, admin)
  if (!("detail" in created)) throw new Error(JSON.stringify(created))
  const beforeValidation = builder.toolboxes.validate(created.detail.id)
  if (!beforeValidation?.ok) throw new Error(JSON.stringify(beforeValidation?.errors))
  const updated = await builder.toolboxes.update(created.detail.id, afterInput, admin)
  if (!updated || !("detail" in updated)) throw new Error(JSON.stringify(updated))
  const afterValidation = builder.toolboxes.validate(created.detail.id)
  if (!afterValidation?.ok) throw new Error(JSON.stringify(afterValidation?.errors))
  return {
    before: { spec: created.detail.spec, tools: beforeValidation.tools },
    after: { spec: updated.detail.spec, tools: afterValidation.tools },
  }
}

type Scenario = {
  name: string
  before: (prefix: string) => Toolbox.Spec
  after: (prefix: string) => Toolbox.Spec
  check: (diff: Toolbox.Diff, prefix: string) => void
}

const scenarios: Scenario[] = [
  {
    name: "no change is a patch with no tool differences",
    before: (prefix) => apiSpec(prefix, [getOrder()]),
    after: (prefix) => apiSpec(prefix, [getOrder()]),
    check: (diff) => expect(diff).toEqual({ bump: "patch", tools: [] }),
  },
  {
    name: "description change is a patch",
    before: (prefix) => apiSpec(prefix, [getOrder()]),
    after: (prefix) => apiSpec(prefix, [getOrder({ description: "Look up a single order." })]),
    check: (diff, prefix) =>
      expect(diff).toEqual({
        bump: "patch",
        tools: [
          {
            toolName: `${prefix}_get_order`,
            change: "changed",
            reasons: ["Description changed"],
            bump: "patch",
          },
        ],
      }),
  },
  {
    name: "new tool is a minor bump",
    before: (prefix) => apiSpec(prefix, [getOrder()]),
    after: (prefix) => apiSpec(prefix, [getOrder(), listOrders()]),
    check: (diff, prefix) =>
      expect(diff).toEqual({
        bump: "minor",
        tools: [{ toolName: `${prefix}_list_orders`, change: "added", reasons: ["New tool"], bump: "minor" }],
      }),
  },
  {
    name: "removed tool is a major bump",
    before: (prefix) => apiSpec(prefix, [getOrder(), listOrders()]),
    after: (prefix) => apiSpec(prefix, [getOrder()]),
    check: (diff, prefix) =>
      expect(diff).toEqual({
        bump: "major",
        tools: [{ toolName: `${prefix}_list_orders`, change: "removed", reasons: ["Tool removed"], bump: "major" }],
      }),
  },
  {
    name: "renamed tool is a major removal plus a minor addition",
    before: (prefix) => apiSpec(prefix, [getOrder()]),
    after: (prefix) => apiSpec(prefix, [getOrder({ name: "lookup_order" })]),
    check: (diff, prefix) => {
      expect(diff.bump).toBe("major")
      expect(diff.tools).toEqual([
        { toolName: `${prefix}_get_order`, change: "removed", reasons: ["Tool removed"], bump: "major" },
        { toolName: `${prefix}_lookup_order`, change: "added", reasons: ["New tool"], bump: "minor" },
      ])
    },
  },
  {
    name: "new required parameter is a major bump",
    before: (prefix) => apiSpec(prefix, [getOrder()]),
    after: (prefix) =>
      apiSpec(prefix, [
        getOrder({
          parameters: parameters({
            id: { type: "string", description: "Order ID" },
            include: { type: "string", description: "Related records to include" },
          }),
        }),
      ]),
    check: (diff, prefix) => {
      expect(diff.bump).toBe("major")
      expect(diff.tools[0]).toMatchObject({ toolName: `${prefix}_get_order`, change: "changed", bump: "major" })
      expect(diff.tools[0]!.reasons).toContain("New required parameter 'include'")
    },
  },
  {
    name: "new optional parameter is a minor bump",
    before: (prefix) => apiSpec(prefix, [getOrder()]),
    after: (prefix) =>
      apiSpec(prefix, [
        getOrder({
          parameters: parameters(
            {
              id: { type: "string", description: "Order ID" },
              expand: { type: "string", description: "Related records to expand" },
            },
            ["id"],
          ),
        }),
      ]),
    check: (diff, prefix) => {
      expect(diff.bump).toBe("minor")
      expect(diff.tools[0]).toMatchObject({ toolName: `${prefix}_get_order`, change: "changed", bump: "minor" })
      expect(diff.tools[0]!.reasons).toContain("New optional parameter 'expand'")
    },
  },
  {
    name: "narrowed parameter type is a major bump",
    before: (prefix) =>
      apiSpec(prefix, [
        getOrder({
          parameters: parameters({ id: { type: "number" } }),
        }),
      ]),
    after: (prefix) =>
      apiSpec(prefix, [
        getOrder({
          parameters: parameters({ id: { type: "integer" } }),
        }),
      ]),
    check: (diff, prefix) => {
      expect(diff.bump).toBe("major")
      expect(diff.tools[0]).toMatchObject({ toolName: `${prefix}_get_order`, change: "changed", bump: "major" })
      expect(diff.tools[0]!.reasons).toContain("Parameter 'id' type narrowed from number to integer")
    },
  },
  {
    name: "added enum value is a minor bump",
    before: (prefix) =>
      apiSpec(prefix, [
        getOrder({
          parameters: parameters({
            id: { type: "string" },
            status: { type: "string", enum: ["open", "closed"] },
          }),
        }),
      ]),
    after: (prefix) =>
      apiSpec(prefix, [
        getOrder({
          parameters: parameters({
            id: { type: "string" },
            status: { type: "string", enum: ["open", "closed", "pending"] },
          }),
        }),
      ]),
    check: (diff, prefix) => {
      expect(diff.bump).toBe("minor")
      expect(diff.tools[0]).toMatchObject({ toolName: `${prefix}_get_order`, change: "changed", bump: "minor" })
      expect(diff.tools[0]!.reasons).toContain("Parameter 'status' gained enum value 'pending'")
    },
  },
  {
    name: "removed enum value is a major bump",
    before: (prefix) =>
      apiSpec(prefix, [
        getOrder({
          parameters: parameters({
            id: { type: "string" },
            status: { type: "string", enum: ["open", "closed"] },
          }),
        }),
      ]),
    after: (prefix) =>
      apiSpec(prefix, [
        getOrder({
          parameters: parameters({
            id: { type: "string" },
            status: { type: "string", enum: ["open"] },
          }),
        }),
      ]),
    check: (diff, prefix) => {
      expect(diff.bump).toBe("major")
      expect(diff.tools[0]).toMatchObject({ toolName: `${prefix}_get_order`, change: "changed", bump: "major" })
      expect(diff.tools[0]!.reasons).toContain("Parameter 'status' lost enum value 'closed'")
    },
  },
  {
    name: "added enum value to an optional enum parameter is a minor bump",
    before: (prefix) =>
      apiSpec(prefix, [
        getOrder({
          parameters: parameters(
            {
              id: { type: "string" },
              status: { type: "string", enum: ["open", "closed"] },
            },
            ["id"],
          ),
        }),
      ]),
    after: (prefix) =>
      apiSpec(prefix, [
        getOrder({
          parameters: parameters(
            {
              id: { type: "string" },
              status: { type: "string", enum: ["open", "closed", "pending"] },
            },
            ["id"],
          ),
        }),
      ]),
    check: (diff, prefix) => {
      expect(diff.bump).toBe("minor")
      expect(diff.tools[0]).toMatchObject({ toolName: `${prefix}_get_order`, change: "changed", bump: "minor" })
      expect(diff.tools[0]!.reasons).toContain("Parameter 'status' gained enum value 'pending'")
    },
  },
  {
    name: "removed enum value from an optional enum parameter is a major bump",
    before: (prefix) =>
      apiSpec(prefix, [
        getOrder({
          parameters: parameters(
            {
              id: { type: "string" },
              status: { type: "string", enum: ["open", "closed"] },
            },
            ["id"],
          ),
        }),
      ]),
    after: (prefix) =>
      apiSpec(prefix, [
        getOrder({
          parameters: parameters(
            {
              id: { type: "string" },
              status: { type: "string", enum: ["open"] },
            },
            ["id"],
          ),
        }),
      ]),
    check: (diff, prefix) => {
      expect(diff.bump).toBe("major")
      expect(diff.tools[0]).toMatchObject({ toolName: `${prefix}_get_order`, change: "changed", bump: "major" })
      expect(diff.tools[0]!.reasons).toContain("Parameter 'status' lost enum value 'closed'")
    },
  },
  {
    name: "new required field in an optional object parameter is a major bump",
    before: (prefix) =>
      apiSpec(prefix, [
        getOrder({
          parameters: parameters(
            {
              id: { type: "string" },
              filter: {
                type: "object",
                additionalProperties: false,
                required: ["status"],
                properties: { status: { type: "string" } },
              },
            },
            ["id"],
          ),
        }),
      ]),
    after: (prefix) =>
      apiSpec(prefix, [
        getOrder({
          parameters: parameters(
            {
              id: { type: "string" },
              filter: {
                type: "object",
                additionalProperties: false,
                required: ["status", "owner"],
                properties: { status: { type: "string" }, owner: { type: "string" } },
              },
            },
            ["id"],
          ),
        }),
      ]),
    check: (diff, prefix) => {
      expect(diff.bump).toBe("major")
      expect(diff.tools[0]).toMatchObject({ toolName: `${prefix}_get_order`, change: "changed", bump: "major" })
      expect(diff.tools[0]!.reasons).toContain("New required parameter 'filter.owner'")
    },
  },
  {
    name: "removed enum value in an optional array parameter is a major bump",
    before: (prefix) =>
      apiSpec(prefix, [
        getOrder({
          parameters: parameters(
            {
              id: { type: "string" },
              tags: { type: "array", items: { type: "string", enum: ["a", "b"] } },
            },
            ["id"],
          ),
        }),
      ]),
    after: (prefix) =>
      apiSpec(prefix, [
        getOrder({
          parameters: parameters(
            {
              id: { type: "string" },
              tags: { type: "array", items: { type: "string", enum: ["a"] } },
            },
            ["id"],
          ),
        }),
      ]),
    check: (diff, prefix) => {
      expect(diff.bump).toBe("major")
      expect(diff.tools[0]).toMatchObject({ toolName: `${prefix}_get_order`, change: "changed", bump: "major" })
      expect(diff.tools[0]!.reasons).toContain("Parameter 'tags[]' lost enum value 'b'")
    },
  },
  {
    name: "raised risk is a major bump even when the definition hash is unchanged",
    before: (prefix) => apiSpec(prefix, [getOrder({ risk: "read" })]),
    after: (prefix) => apiSpec(prefix, [getOrder({ risk: "write" })]),
    check: (diff, prefix) =>
      expect(diff).toEqual({
        bump: "major",
        tools: [
          {
            toolName: `${prefix}_get_order`,
            change: "changed",
            reasons: ["Risk raised from read to write"],
            bump: "major",
          },
        ],
      }),
  },
  {
    name: "lowered risk is a minor bump even when the definition hash is unchanged",
    before: (prefix) => apiSpec(prefix, [getOrder({ risk: "write" })]),
    after: (prefix) => apiSpec(prefix, [getOrder({ risk: "read" })]),
    check: (diff, prefix) =>
      expect(diff).toEqual({
        bump: "minor",
        tools: [
          {
            toolName: `${prefix}_get_order`,
            change: "changed",
            reasons: ["Risk lowered from write to read"],
            bump: "minor",
          },
        ],
      }),
  },
  {
    name: "auth change is a major bump",
    before: (prefix) => apiSpec(prefix, [getOrder()], { credentials: [credential({ prefix: "Bearer " })] }),
    after: (prefix) => apiSpec(prefix, [getOrder()], { credentials: [credential({ prefix: "Token " })] }),
    check: (diff, prefix) =>
      expect(diff).toEqual({
        bump: "major",
        tools: [
          {
            toolName: `${prefix}_get_order`,
            change: "changed",
            reasons: ["Authentication changed"],
            bump: "major",
          },
        ],
      }),
  },
  {
    name: "base host change is a major bump",
    before: (prefix) => apiSpec(prefix, [getOrder()], { baseUrl: "https://orders.example", credentials: [] }),
    after: (prefix) => apiSpec(prefix, [getOrder()], { baseUrl: "https://payments.example", credentials: [] }),
    check: (diff, prefix) =>
      expect(diff).toEqual({
        bump: "major",
        tools: [
          {
            toolName: `${prefix}_get_order`,
            change: "changed",
            reasons: ["Base host changed from https://orders.example to https://payments.example"],
            bump: "major",
          },
        ],
      }),
  },
  {
    name: "new native tool is a minor bump",
    before: (prefix) => nativeSpec(prefix, ["get_current_time"]),
    after: (prefix) => nativeSpec(prefix, ["get_current_time", "save_note"]),
    check: (diff) =>
      expect(diff).toEqual({
        bump: "minor",
        tools: [{ toolName: "save_note", change: "added", reasons: ["New tool"], bump: "minor" }],
      }),
  },
  {
    name: "major wins over minor and patch in a combined change",
    before: (prefix) => apiSpec(prefix, [getOrder(), listOrders()]),
    after: (prefix) =>
      apiSpec(prefix, [
        getOrder({ description: "Look up a single order." }),
        listOrders({ name: "new_orders", path: "/new-orders" }),
      ]),
    check: (diff, prefix) => {
      expect(diff.bump).toBe("major")
      expect(diff.tools).toEqual([
        { toolName: `${prefix}_get_order`, change: "changed", reasons: ["Description changed"], bump: "patch" },
        { toolName: `${prefix}_list_orders`, change: "removed", reasons: ["Tool removed"], bump: "major" },
        { toolName: `${prefix}_new_orders`, change: "added", reasons: ["New tool"], bump: "minor" },
      ])
    },
  },
]

scenarios.forEach((scenario, index) => {
  test(`semver: ${scenario.name}`, async () => {
    const prefix = `c${index}`
    const { before, after } = await compiledPair(scenario.before(prefix), scenario.after(prefix))
    scenario.check(ToolboxSemver.diff(before, after), prefix)
  })
})

test("semver: added output field over real compiled MCP tool definitions is a minor bump", async () => {
  let outputSchema: Record<string, unknown> | undefined = {
    type: "object",
    properties: { ok: { type: "boolean" } },
  }
  await using remote = httpMcp({ outputSchema: () => outputSchema })
  const beforeConnection = await McpTools.connect("echo", { url: remote.url })
  const beforeTool = beforeConnection.tools.find((tool) => tool.name === "echo_ping")!
  await beforeConnection.close()

  outputSchema = {
    type: "object",
    properties: { ok: { type: "boolean" }, detail: { type: "string" } },
  }
  const afterConnection = await McpTools.connect("echo", { url: remote.url })
  const afterTool = afterConnection.tools.find((tool) => tool.name === "echo_ping")!
  await afterConnection.close()

  const spec = Toolbox.Spec.parse({ name: "echo", prefix: "echo", sources: [] })
  const snapshot = (tool: Tool.Info): Toolbox.Snapshot => ({
    toolName: tool.name,
    definition: Tool.definition(tool),
    hash: Tool.hash(tool),
  })
  const diff = ToolboxSemver.diff({ spec, tools: [snapshot(beforeTool)] }, { spec, tools: [snapshot(afterTool)] })
  expect(diff).toEqual({
    bump: "minor",
    tools: [
      {
        toolName: "echo_ping",
        change: "changed",
        reasons: ["Output field 'detail' added"],
        bump: "minor",
      },
    ],
  })
})
