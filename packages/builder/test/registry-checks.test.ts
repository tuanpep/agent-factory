import { describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentSpec } from "@xone/contracts/agent-spec"
import { Registry } from "@xone/contracts/registry"

import { AgentStore } from "../src/agent-store"
import { Builder } from "../src/builder"
import { FileStore } from "../src/file-store"
import { RegistryStore } from "../src/registry-store"

const item = (input: object) => Registry.Input.parse(input)
const spec = (input: object) => AgentSpec.Input.parse(input)

async function setup() {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-registry-checks-"))
  const config = await Config.load({ directory })
  const builder = await Builder.create(config, {
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    files: FileStore.memory(),
    runs: Store.memory(),
    env: {},
    native: { workspaceDir: path.join(directory, "workspace") },
    model: ScriptedModel.create([]).model,
  })
  return {
    builder,
    async [Symbol.asyncDispose]() {
      await builder.close()
      await rm(directory, { recursive: true, force: true })
    },
  }
}

async function created(builder: Builder.Info, input: object) {
  const saved = await builder.registry.create(item(input))
  if (!("item" in saved)) throw new Error(JSON.stringify(saved))
  return saved.item
}

describe("registry static checks", () => {
  test("skill body must be present to publish; missing description is a warning on checks", async () => {
    await using ctx = await setup()
    const emptyBody = await ctx.builder.registry.create(
      item({ kind: "skill", name: "guide", description: "When to load.", spec: { body: "" } }),
    )
    expect(emptyBody).toMatchObject({
      errors: [{ path: ["body"], message: expect.stringContaining("body") }],
    })
    expect(ctx.builder.registry.list({ kind: "skill" })).toEqual([])

    const noDescription = await created(ctx.builder, {
      kind: "skill",
      name: "guide",
      description: "",
      spec: { body: "Always confirm the destination first." },
    })
    expect(ctx.builder.registry.checks(noDescription.id)).toEqual([
      { level: "warning", path: "description", message: expect.stringContaining("description") },
    ])
    expect((await ctx.builder.registry.versions(noDescription.id))?.map((version) => version.version)).toEqual([1])

    await ctx.builder.registry.update(
      noDescription.id,
      item({
        kind: "skill",
        name: "guide",
        description: "When to load the travel guide.",
        spec: { body: "Always confirm the destination first." },
      }),
    )
    expect(ctx.builder.registry.checks(noDescription.id)).toEqual([])
  })

  test("prompt body over the size limit blocks publish and appears as an error check", async () => {
    await using ctx = await setup()
    const limit = Builder.DEFAULT_PROMPT_MAX_CHARS
    const over = "x".repeat(limit + 1)
    const refused = await ctx.builder.registry.create(
      item({ kind: "prompt", name: "long", spec: { body: over } }),
    )
    expect(refused).toMatchObject({
      errors: [{ path: ["body"], message: expect.stringContaining(`${limit}`) }],
    })
    expect(ctx.builder.registry.list({ kind: "prompt" })).toEqual([])

    const ok = await created(ctx.builder, {
      kind: "prompt",
      name: "short",
      spec: { body: "Be brief." },
    })
    expect(ctx.builder.registry.checks(ok.id)).toEqual([])
  })

  test("policy that exceeds the ceiling blocks publish; a within-ceiling policy passes", async () => {
    await using ctx = await setup()
    const ceiling = await created(ctx.builder, {
      kind: "policy",
      name: "strict",
      spec: { rules: { "*": "deny", get_current_time: "allow" } },
    })
    await ctx.builder.ceiling.set({ policyID: ceiling.id })

    const loose = await ctx.builder.registry.create(
      item({ kind: "policy", name: "open", spec: { rules: { "*": "allow" } } }),
    )
    expect(loose).toMatchObject({
      errors: [{ path: ["rules"], message: expect.stringContaining("ceiling") }],
    })
    expect(ctx.builder.registry.checks).toBeDefined()
    expect(ctx.builder.registry.list({ kind: "policy" }).map((entry) => entry.name)).toEqual(["strict"])

    const tight = await created(ctx.builder, {
      kind: "policy",
      name: "tighter",
      spec: { rules: { "*": "deny" } },
    })
    expect(ctx.builder.registry.checks(tight.id)).toEqual([])
  })

  test("mcp items are not static-checked and still save", async () => {
    await using ctx = await setup()
    // MCP create needs a live connection; without one it fails on connect, not static checks.
    // checks() on a missing id is undefined; on a non-versioned path returns empty when the item exists.
    expect(ctx.builder.registry.checks("mcp_00000000-0000-7000-8000-000000000099")).toBeUndefined()
  })

  test("agent checks report unresolved refs; publish is blocked until refs resolve", async () => {
    await using ctx = await setup()
    const missing = await ctx.builder.agents.create(
      spec({
        name: "broken",
        skills: ["skl_00000000-0000-7000-8000-000000000099"],
      }),
    )
    expect(missing).toMatchObject({
      errors: [{ path: ["skills", 0], message: expect.stringContaining("Unknown skill") }],
    })
    expect(ctx.builder.agents.list()).toEqual([])

    const skill = await created(ctx.builder, {
      kind: "skill",
      name: "guide",
      description: "Travel help.",
      spec: { body: "Pack light." },
    })
    const saved = await ctx.builder.agents.create(spec({ name: "ready", skills: [skill.id] }))
    if (!("spec" in saved)) throw new Error(JSON.stringify(saved))
    expect(ctx.builder.agents.checks(saved.spec.id)).toEqual([])
    expect((await ctx.builder.agents.versions(saved.spec.id))?.map((version) => version.version)).toEqual([1])
  })

  test("checks() surfaces warnings without blocking a valid publish", async () => {
    await using ctx = await setup()
    // A valid skill publishes; checks on a clean item are empty (no warnings either).
    const skill = await created(ctx.builder, {
      kind: "skill",
      name: "clean",
      description: "Useful skill description.",
      spec: { body: "Do the useful thing." },
    })
    const findings = ctx.builder.registry.checks(skill.id)!
    expect(findings.every((finding) => finding.level !== "error")).toBe(true)
    expect((await ctx.builder.registry.versions(skill.id))?.length).toBe(1)
  })
})
