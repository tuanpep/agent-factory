import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { Tool } from "@xone/agent/tool"
import type { Auth } from "@xone/contracts/auth"
import { Toolbox } from "@xone/contracts/toolbox"

import { AgentStore } from "../src/agent-store"
import { Builder } from "../src/builder"
import { FileStore } from "../src/file-store"
import { RegistryStore } from "../src/registry-store"
import { ToolboxStore } from "../src/toolbox-store"

const admin: Auth.Actor = {
  id: "usr_00000000-0000-7000-8000-000000000001",
  email: "admin@test.local",
  name: "Admin",
  role: "admin",
}

let builder: Builder.Info
let directory: string

beforeAll(async () => {
  directory = await mkdtemp(path.join(tmpdir(), "xone-annotations-"))
  const config = await Config.load({ directory })
  builder = await Builder.create(config, {
    newInstallMode: "observe",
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

function operation(overrides: object = {}) {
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
    fixed: { query: {} },
    response: { select: ["id"] },
    risk: "read",
    ...overrides,
  }
}

function spec(prefix: string, operations: object[]) {
  return Toolbox.Spec.parse({
    name: prefix,
    prefix,
    sources: [{ type: "api", baseUrl: "https://orders.example", operations }],
  })
}

describe("MCP-aligned compiled definitions", () => {
  test("defines annotations from risk, idempotent and title, and outputSchema from output.schema", async () => {
    const outputSchema = {
      type: "object",
      additionalProperties: false,
      properties: { id: { type: "string" }, status: { type: "string" } },
    }
    const created = await builder.toolboxes.create(
      spec("orders", [
        operation({ title: "Get order", output: { schema: outputSchema } }),
        operation({
          name: "create_order",
          title: "Create order",
          method: "POST",
          path: "/orders",
          risk: "write",
          idempotent: true,
        }),
        operation({
          name: "delete_order",
          method: "DELETE",
          risk: "destructive",
          idempotent: false,
        }),
      ]),
      admin,
    )
    if (!("detail" in created)) throw new Error(JSON.stringify(created))

    const validation = builder.toolboxes.validate(created.detail.id)!
    expect(validation.ok).toBe(true)
    const byName = new Map(validation.tools.map((tool) => [tool.toolName, tool]))

    const read = byName.get("orders_get_order")!
    expect(read.definition.annotations).toEqual({
      title: "Get order",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    })
    expect(read.definition.outputSchema).toEqual(outputSchema)
    expect(read.hash).toBe(Tool.hash(read.definition))

    const write = byName.get("orders_create_order")!
    expect(write.definition.annotations).toEqual({
      title: "Create order",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    })
    expect(write.definition).not.toHaveProperty("outputSchema")
    expect(write.hash).toBe(Tool.hash(write.definition))

    const destructive = byName.get("orders_delete_order")!
    expect(destructive.definition.annotations).toEqual({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: true,
    })
    expect(destructive.hash).toBe(Tool.hash(destructive.definition))

    // Published catalog pins carry the same definition hash over the annotations and output schema.
    const published = await builder.toolboxes.publish(created.detail.id, {}, admin)
    if (!published || !("detail" in published)) throw new Error(JSON.stringify(published))
    const catalog = builder.catalogTools()
    const entry = catalog.find((tool) => tool.name === "orders_get_order")!
    const catalogAnnotations = (entry as typeof entry & { annotations?: Record<string, unknown> }).annotations
    expect(catalogAnnotations).toEqual(read.definition.annotations)
    expect(Tool.hash(entry)).toBe(entry.pin.definitionHash)
    expect(entry.pin.definitionHash).toBe(read.hash)
  })
})
