import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import type { Auth } from "@xone/contracts/auth"
import { Toolbox } from "@xone/contracts/toolbox"

import { AgentStore } from "../src/agent-store"
import { Builder } from "../src/builder"
import { FileStore } from "../src/file-store"
import { RegistryStore } from "../src/registry-store"
import { ToolboxSemver } from "../src/toolbox-semver"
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
  directory = await mkdtemp(path.join(tmpdir(), "xone-v2-semver-"))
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

function getOrder(overrides: Record<string, unknown> = {}) {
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

function apiSpec(prefix: string, operations: object[]) {
  return Toolbox.Spec.parse({
    name: prefix,
    prefix,
    sources: [{ type: "api", baseUrl: "https://orders.example", operations }],
  })
}

async function compiledPair(before: Toolbox.Spec, after: Toolbox.Spec) {
  const created = await builder.toolboxes.create(before, admin)
  if (!("detail" in created)) throw new Error(JSON.stringify(created))
  const beforeValidation = builder.toolboxes.validate(created.detail.id)
  if (!beforeValidation?.ok) throw new Error(JSON.stringify(beforeValidation?.errors))
  const updated = await builder.toolboxes.update(created.detail.id, after, admin)
  if (!updated || !("detail" in updated)) throw new Error(JSON.stringify(updated))
  const afterValidation = builder.toolboxes.validate(created.detail.id)
  if (!afterValidation?.ok) throw new Error(JSON.stringify(afterValidation?.errors))
  return {
    before: { spec: created.detail.spec, tools: beforeValidation.tools },
    after: { spec: updated.detail.spec, tools: afterValidation.tools },
  }
}

describe("v2 operation semver bump rules", () => {
  test("a binding change is a major bump", async () => {
    const prefix = "bind"
    const pair = await compiledPair(
      apiSpec(prefix, [getOrder()]),
      apiSpec(prefix, [getOrder({ bind: { id: "path" } })]),
    )
    const diff = ToolboxSemver.diff(pair.before, pair.after)
    expect(diff.bump).toBe("major")
    expect(diff.tools[0]).toMatchObject({ toolName: "bind_get_order", change: "changed", bump: "major" })
    expect(diff.tools[0]!.reasons.some((reason) => /binding/i.test(reason))).toBe(true)
  })

  test("output schema narrowing is a major bump", async () => {
    const prefix = "narrow"
    const outputBefore = {
      type: "object",
      additionalProperties: false,
      properties: { id: { type: "string" }, status: { type: "string" } },
    }
    const outputAfter = {
      type: "object",
      additionalProperties: false,
      properties: { id: { type: "string" } },
    }
    const pair = await compiledPair(
      apiSpec(prefix, [getOrder({ output: { schema: outputBefore } })]),
      apiSpec(prefix, [getOrder({ output: { schema: outputAfter } })]),
    )
    const diff = ToolboxSemver.diff(pair.before, pair.after)
    expect(diff.bump).toBe("major")
    expect(diff.tools[0]).toMatchObject({ toolName: "narrow_get_order", change: "changed", bump: "major" })
    expect(diff.tools[0]!.reasons).toContain("Output field 'status' removed")
  })

  test("narrowing selected output paths is a major bump while widening is a patch", async () => {
    const prefix = "select"
    const narrowed = await compiledPair(
      apiSpec(prefix, [getOrder({ output: { select: ["id", "status"] } })]),
      apiSpec(prefix, [getOrder({ output: { select: ["id"] } })]),
    )
    const narrowDiff = ToolboxSemver.diff(narrowed.before, narrowed.after)
    expect(narrowDiff.bump).toBe("major")
    expect(narrowDiff.tools[0]!.reasons.some((reason) => /output selection/i.test(reason))).toBe(true)

    const widened = await compiledPair(
      apiSpec(`${prefix}2`, [getOrder({ output: { select: ["id"] } })]),
      apiSpec(`${prefix}2`, [getOrder({ output: { select: ["id", "status"] } })]),
    )
    const wideDiff = ToolboxSemver.diff(widened.before, widened.after)
    expect(wideDiff.bump).toBe("patch")
  })

  test("examples and title changes are patch bumps", async () => {
    const examples = await compiledPair(
      apiSpec("examples", [getOrder()]),
      apiSpec("examples", [getOrder({ examples: [{ arguments: { id: "ord_1" } }] })]),
    )
    const examplesDiff = ToolboxSemver.diff(examples.before, examples.after)
    expect(examplesDiff.bump).toBe("patch")
    expect(examplesDiff.tools[0]!.reasons).toContain("Examples changed")

    const title = await compiledPair(
      apiSpec("title", [getOrder({ title: "Get order" })]),
      apiSpec("title", [getOrder({ title: "Fetch order" })]),
    )
    const titleDiff = ToolboxSemver.diff(title.before, title.after)
    expect(titleDiff.bump).toBe("patch")
    expect(titleDiff.tools[0]!.reasons).toContain("Title changed")
  })
})
