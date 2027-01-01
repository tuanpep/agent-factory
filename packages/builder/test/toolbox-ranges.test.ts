import { describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentSpec } from "@xone/contracts/agent-spec"
import type { Toolbox } from "@xone/contracts/toolbox"

import { AgentStore } from "../src/agent-store"
import { Builder } from "../src/builder"
import { FileStore } from "../src/file-store"
import { RegistryStore } from "../src/registry-store"
import { ToolboxStore } from "../src/toolbox-store"
import { adminActor, nativeInput, publishNative } from "./lib/native"

async function setup(script: ScriptedModel.Reply[] = [], toolboxes?: ToolboxStore.Store) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-toolbox-ranges-"))
  const config = await Config.load({ directory })
  const builder = await Builder.create(config, {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    files: FileStore.memory(),
    toolboxes: toolboxes ?? ToolboxStore.memory(),
    env: {},
    native: { workspaceDir: path.join(directory, "workspace") },
    runs: Store.memory(),
    model: ScriptedModel.create(script).model,
  })
  return {
    builder,
    async [Symbol.asyncDispose]() {
      await builder.close()
      await rm(directory, { recursive: true, force: true })
    },
  }
}

function detailOf(result: Awaited<ReturnType<Builder.Info["toolboxes"]["publish"]>>) {
  if (!result || !("detail" in result)) throw new Error(JSON.stringify(result))
  return result.detail
}

async function publishNext(
  builder: Builder.Info,
  id: string,
  tools: Toolbox.NativeTool[],
  description: string,
  bump?: Toolbox.Bump,
) {
  const updated = await builder.toolboxes.update(
    id,
    nativeInput({ name: "core", prefix: "core", tools, description }),
    adminActor,
  )
  if (!updated || !("detail" in updated)) throw new Error(JSON.stringify(updated))
  return detailOf(await builder.toolboxes.publish(id, bump ? { bump } : {}, adminActor))
}

/** Publishes builds 2 (0.1.0), 4 (1.0.0), 6 (1.0.1), 8 (1.1.0), 10 (1.1.1) and 12 (2.0.0). */
async function rangedToolbox(builder: Builder.Info) {
  const first = await publishNative(builder, {
    name: "core",
    prefix: "core",
    tools: ["get_current_time"],
    description: "Base.",
  })
  await publishNext(builder, first.id, ["get_current_time"], "One zero zero.", "major")
  await publishNext(builder, first.id, ["get_current_time"], "One zero one.")
  await publishNext(builder, first.id, ["get_current_time", "memory_save"], "One one zero.", "minor")
  await publishNext(builder, first.id, ["get_current_time", "memory_save"], "One one one.")
  await publishNext(builder, first.id, ["get_current_time", "memory_save", "memory_search"], "Two zero zero.", "major")
  return first.id
}

async function agent(builder: Builder.Info, input: object) {
  const saved = await builder.agents.create(AgentSpec.Input.parse(input), adminActor)
  if (!("spec" in saved)) throw new Error(JSON.stringify(saved))
  return saved.spec
}

function pinOf(builder: Builder.Info, agentID: string) {
  return builder.engine.agents.get(agentID)!.tools.find((tool) => tool.name === "get_current_time")!.pin!
}

describe("toolbox version ranges", () => {
  test("compile resolves integer, semver, tilde and caret refs and pins the exact build and hash", async () => {
    await using ctx = await setup()
    const id = await rangedToolbox(ctx.builder)
    const cases: {
      name: string
      version: number | Toolbox.VersionRange
      build: number
      tools: string[]
    }[] = [
      { name: "by-build", version: 4, build: 4, tools: ["get_current_time"] },
      { name: "by-semver", version: "1.0.1", build: 6, tools: ["get_current_time"] },
      { name: "by-tilde", version: "~1.1", build: 10, tools: ["get_current_time", "memory_save"] },
      { name: "by-caret", version: "^1.0", build: 10, tools: ["get_current_time", "memory_save"] },
      { name: "by-zero-caret", version: "^0.1", build: 2, tools: ["get_current_time"] },
      {
        name: "by-major",
        version: "2.0.0",
        build: 12,
        tools: ["get_current_time", "memory_save", "memory_search"],
      },
    ]
    for (const entry of cases) {
      const saved = await agent(ctx.builder, {
        name: entry.name,
        tools: [{ toolbox: id, version: entry.version }],
      })
      const compiled = ctx.builder.engine.agents.get(saved.id)!
      expect(compiled.tools.map((tool) => tool.name).toSorted()).toEqual(entry.tools.toSorted())
      const snapshot = ctx.builder.toolboxes
        .version(id, entry.build)!
        .tools.find((tool) => tool.toolName === "get_current_time")!
      expect(pinOf(ctx.builder, saved.id)).toEqual({
        toolboxID: id,
        toolboxVersion: entry.build,
        sourceID: "core",
        toolName: "get_current_time",
        definitionHash: snapshot.hash,
      })
    }
  })

  test("deprecated matches warn, ranges skip yanked builds, exact refs warn on yanked builds, and no match is an error", async () => {
    await using ctx = await setup()
    const id = await rangedToolbox(ctx.builder)
    const ranged = await agent(ctx.builder, {
      name: "ranged",
      tools: [{ toolbox: id, version: "^1.0" }],
    })
    expect(pinOf(ctx.builder, ranged.id).toolboxVersion).toBe(10)

    await ctx.builder.toolboxes.deprecate(id, 10, adminActor)
    expect(ctx.builder.agents.get(ranged.id)?.errors).toEqual([])
    expect(ctx.builder.agents.get(ranged.id)?.warnings).toEqual([
      { path: ["tools", 0, "version"], message: expect.stringContaining("deprecated") },
    ])
    expect(pinOf(ctx.builder, ranged.id).toolboxVersion).toBe(10)

    const republish = () => ctx.builder.agents.publish(ranged.id, {}, adminActor)
    await ctx.builder.toolboxes.yank(id, 10, adminActor)
    // The published version keeps its exact build; the range moves off it at the next publish.
    expect(pinOf(ctx.builder, ranged.id).toolboxVersion).toBe(10)
    await republish()
    expect(pinOf(ctx.builder, ranged.id).toolboxVersion).toBe(8)
    expect(ctx.builder.agents.get(ranged.id)?.warnings).toBeUndefined()
    await ctx.builder.toolboxes.yank(id, 8, adminActor)
    await republish()
    expect(pinOf(ctx.builder, ranged.id).toolboxVersion).toBe(6)

    const exact = await agent(ctx.builder, {
      name: "exact-build",
      tools: [{ toolbox: id, version: 10 }],
    })
    expect(pinOf(ctx.builder, exact.id).toolboxVersion).toBe(10)
    expect(ctx.builder.agents.get(exact.id)?.errors).toEqual([])
    expect(ctx.builder.agents.get(exact.id)?.warnings?.map((warning) => warning.message)).toEqual(
      expect.arrayContaining([expect.stringContaining("deprecated"), expect.stringContaining("yanked")]),
    )

    const exactSemver = await agent(ctx.builder, {
      name: "exact-semver",
      tools: [{ toolbox: id, version: "1.1.1" }],
    })
    expect(pinOf(ctx.builder, exactSemver.id).toolboxVersion).toBe(10)
    expect(ctx.builder.agents.get(exactSemver.id)?.warnings?.map((warning) => warning.message)).toEqual(
      expect.arrayContaining([expect.stringContaining("yanked")]),
    )

    const rangeMiss = await ctx.builder.agents.create(
      AgentSpec.Input.parse({ name: "range-miss", tools: [{ toolbox: id, version: "~1.1" }] }),
      adminActor,
    )
    expect(rangeMiss).toEqual({
      errors: [{ path: ["tools", 0, "version"], message: expect.stringContaining("no published version matching") }],
    })
    const exactMiss = await ctx.builder.agents.create(
      AgentSpec.Input.parse({ name: "exact-miss", tools: [{ toolbox: id, version: "9.9.9" }] }),
      adminActor,
    )
    expect(exactMiss).toEqual({
      errors: [{ path: ["tools", 0, "version"], message: expect.stringContaining("has no published version 9.9.9") }],
    })
  })

  test("references count range refs by what they resolve to, and the delete guard blocks them", async () => {
    await using ctx = await setup()
    const id = await rangedToolbox(ctx.builder)
    const alpha = await agent(ctx.builder, { name: "alpha", tools: [{ toolbox: id, version: "^1.0" }] })
    const beta = await agent(ctx.builder, { name: "beta", tools: [{ toolbox: id, version: "~1.0" }] })
    const gamma = await agent(ctx.builder, { name: "gamma", tools: [{ toolbox: id, version: 8 }] })

    expect(ctx.builder.toolboxes.version(id, 2)?.references).toEqual([
      { agentID: alpha.id, agentName: "alpha", version: 10, tools: [] },
      { agentID: beta.id, agentName: "beta", version: 6, tools: [] },
      { agentID: gamma.id, agentName: "gamma", version: 8, tools: [] },
    ])

    await ctx.builder.toolboxes.yank(id, 10, adminActor)
    expect(ctx.builder.toolboxes.version(id, 2)?.references).toEqual([
      { agentID: alpha.id, agentName: "alpha", version: 8, tools: [] },
      { agentID: beta.id, agentName: "beta", version: 6, tools: [] },
      { agentID: gamma.id, agentName: "gamma", version: 8, tools: [] },
    ])
    expect(await ctx.builder.toolboxes.remove(id, adminActor)).toMatchObject({
      errors: [{ path: ["id"], message: "Used by: alpha, beta, gamma" }],
    })
  })

  test("channel refs with no configured mapping are errors instead of resolving to the latest build", async () => {
    await using ctx = await setup()
    const id = await rangedToolbox(ctx.builder)
    const result = await ctx.builder.agents.create(
      AgentSpec.Input.parse({ name: "beta-channel", tools: [{ toolbox: id, version: "beta" }] }),
      adminActor,
    )
    expect(result).toEqual({
      errors: [{ path: ["tools", 0, "version"], message: "Toolbox 'core' has no channel 'beta'" }],
    })
  })

  test("a compatible patch moves range pins at the next publish, without editing the agent spec", async () => {
    await using ctx = await setup([{ text: "Done." }])
    const first = await publishNative(ctx.builder, {
      name: "core",
      prefix: "core",
      tools: ["get_current_time"],
      description: "Base.",
    })
    await publishNext(ctx.builder, first.id, ["get_current_time"], "One zero zero.", "major")
    const saved = await agent(ctx.builder, {
      name: "moving",
      tools: [{ toolbox: first.id, version: "^1.0" }],
    })
    expect(pinOf(ctx.builder, saved.id).toolboxVersion).toBe(4)

    await publishNext(ctx.builder, first.id, ["get_current_time"], "One zero one.")
    expect(pinOf(ctx.builder, saved.id).toolboxVersion).toBe(4)
    await ctx.builder.agents.publish(saved.id, {}, adminActor)
    expect(pinOf(ctx.builder, saved.id).toolboxVersion).toBe(6)
    expect(ctx.builder.agents.get(saved.id)?.spec.tools[0]).toEqual({ toolbox: first.id, version: "^1.0" })
    const run = await ctx.builder.engine.run({ task: "hello", agentID: saved.id })
    expect(run.status).toBe("completed")
    expect((await ctx.builder.engine.store.get(run.runID))?.pins).toMatchObject([
      { toolboxID: first.id, toolboxVersion: 6 },
    ])
  })
})
