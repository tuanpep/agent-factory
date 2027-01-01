import { describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentSpec } from "@xone/contracts/agent-spec"
import { Registry } from "@xone/contracts/registry"
import { Settings } from "@xone/contracts/settings"

import { AgentStore } from "../src/agent-store"
import { Builder } from "../src/builder"
import { FileStore } from "../src/file-store"
import { RegistryStore } from "../src/registry-store"
import { adminActor } from "./lib/native"

const spec = (input: object) => AgentSpec.Input.parse(input)

async function setup(options: { script?: ScriptedModel.Reply[]; rolls?: number[] } = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-label-routing-"))
  const config = await Config.load({ directory })
  const registry = RegistryStore.memory()
  const current = await registry.state()
  await registry.setSettings(
    Settings.Info.parse({ ...current.settings.value, permission: { "*": "allow" } }),
    current.settings.revision,
  )
  const scripted = ScriptedModel.create(options.script ?? [])
  const rolls = [...(options.rolls ?? [])]
  const builder = await Builder.create(config, {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry,
    files: FileStore.memory(),
    runs: Store.memory(),
    env: {},
    native: { workspaceDir: path.join(directory, "workspace") },
    model: scripted.model,
    random: () => rolls.shift() ?? 0,
  })
  return {
    builder,
    scripted,
    async [Symbol.asyncDispose]() {
      await builder.close()
      await rm(directory, { recursive: true, force: true })
    },
  }
}

async function createdItem(builder: Builder.Info, input: object) {
  const saved = await builder.registry.create(Registry.Input.parse(input))
  if (!("item" in saved)) throw new Error(JSON.stringify(saved))
  return saved.item
}

async function createdAgent(builder: Builder.Info, input: object) {
  const saved = await builder.agents.create(spec(input), adminActor)
  if (!("spec" in saved)) throw new Error(JSON.stringify(saved))
  return saved.spec
}

describe("label routing for new sessions", () => {
  test("routes new sessions by weight, pins the version and policy pins, and records the split", async () => {
    await using ctx = await setup({
      script: [{ text: "Still version two." }],
      rolls: [0.01, 0.5, 0.01],
    })
    const policyA = await createdItem(ctx.builder, {
      kind: "policy",
      name: "rules-a",
      spec: { rules: { "*": "allow" } },
    })
    const policyB = await createdItem(ctx.builder, {
      kind: "policy",
      name: "rules-b",
      spec: { rules: { "*": "allow" } },
    })
    const writer = await createdAgent(ctx.builder, {
      name: "writer",
      prompt: "Version one.",
      policies: [policyA.id],
    })
    expect(
      await ctx.builder.agents.update(
        writer.id,
        spec({ name: "writer", prompt: "Version two.", policies: [policyB.id] }),
        adminActor,
      ),
    ).toHaveProperty("spec")

    expect(await ctx.builder.agents.promote(writer.id, "production", { version: 1, weight: 90 }, adminActor)).toEqual({
      label: "production",
      version: 1,
    })
    expect(await ctx.builder.agents.promote(writer.id, "canary", { version: 2, weight: 10 }, adminActor)).toEqual({
      label: "canary",
      version: 2,
    })
    expect(await ctx.builder.agents.draft(writer.id)).toMatchObject({
      labels: { latest: 2, production: 1, canary: 2 },
      routing: { production: 90, canary: 10 },
    })
    expect(ctx.builder.agents.get(writer.id)?.routing).toEqual({ production: 90, canary: 10 })

    const canary = await ctx.builder.engine.createSession({ agentID: writer.id })
    expect(canary).toMatchObject({
      agentID: writer.id,
      agentVersion: 2,
      label: "canary",
      policyPins: [expect.objectContaining({ kind: "policy", id: policyB.id, version: 1 })],
    })
    const production = await ctx.builder.engine.createSession({ agentID: writer.id })
    expect(production).toMatchObject({
      agentID: writer.id,
      agentVersion: 1,
      label: "production",
      policyPins: [expect.objectContaining({ kind: "policy", id: policyA.id, version: 1 })],
    })
    expect(production.policyPins).toHaveLength(1)

    expect(await ctx.builder.engine.getSession(canary.id)).toMatchObject({ label: "canary", agentVersion: 2 })
    expect(await ctx.builder.engine.getSession(production.id)).toMatchObject({
      label: "production",
      agentVersion: 1,
    })
    const page = await ctx.builder.engine.listSessions()
    expect(Object.fromEntries(page.items.map((session) => [session.id, session.label]))).toEqual({
      [canary.id]: "canary",
      [production.id]: "production",
    })
    expect(await ctx.builder.engine.updateSession(canary.id, { title: "Canary chat" })).toMatchObject({
      label: "canary",
      title: "Canary chat",
    })

    // Explicit version pins and labels are not rerouted, including ones resolving to production's version.
    const explicit = await ctx.builder.engine.createSession({ agentID: writer.id, version: 2 })
    expect(explicit).toMatchObject({ agentVersion: 2 })
    expect(explicit).not.toHaveProperty("label")

    const explicitProduction = await ctx.builder.engine.createSession({ agentID: writer.id, version: 1 })
    expect(explicitProduction).toMatchObject({ agentVersion: 1 })
    expect(explicitProduction).not.toHaveProperty("label")

    const explicitLabel = await ctx.builder.engine.createSession({ agentID: writer.id, label: "production" })
    expect(explicitLabel).toMatchObject({ agentVersion: 1 })
    expect(explicitLabel).not.toHaveProperty("label")

    // Promoting a new version later does not move the session off its pinned split.
    await ctx.builder.agents.update(
      writer.id,
      spec({ name: "writer", prompt: "Version three.", policies: [policyB.id] }),
      adminActor,
    )
    await ctx.builder.agents.promote(writer.id, "canary", { version: 3 }, adminActor)
    const run = await ctx.builder.engine.run({ task: "Continue", sessionID: canary.id })
    expect(run.status).toBe("completed")
    expect(ctx.scripted.requests[0]!.messages[0]!.content).toContain("Version two.")
    expect(ctx.scripted.requests[0]!.messages[0]!.content).not.toContain("Version three.")
    expect(
      (await ctx.builder.engine.store.get(run.runID))?.parts?.map((pin) => [pin.kind, pin.id, pin.version]),
    ).toEqual(
      expect.arrayContaining([
        ["agent", writer.id, 2],
        ["policy", policyB.id, 1],
      ]),
    )
    expect(await ctx.builder.engine.getSession(canary.id)).toMatchObject({ label: "canary", agentVersion: 2 })

    await ctx.builder.engine.deleteSession(canary.id)
    expect(await ctx.builder.engine.getSession(canary.id)).toBeUndefined()
  })

  test("clearing every weight turns routing off and new sessions keep the production default", async () => {
    await using ctx = await setup({ rolls: [0] })
    const writer = await createdAgent(ctx.builder, { name: "writer", prompt: "One." })
    await ctx.builder.agents.update(writer.id, spec({ name: "writer", prompt: "Two." }), adminActor)
    await ctx.builder.agents.promote(writer.id, "production", { version: 1, weight: 50 }, adminActor)
    await ctx.builder.agents.promote(writer.id, "canary", { version: 2, weight: 50 }, adminActor)
    expect(await ctx.builder.agents.draft(writer.id)).toMatchObject({ routing: { production: 50, canary: 50 } })

    await ctx.builder.agents.promote(writer.id, "production", { version: 1, weight: 0 }, adminActor)
    await ctx.builder.agents.promote(writer.id, "canary", { version: 2, weight: 0 }, adminActor)
    expect(await ctx.builder.agents.draft(writer.id)).not.toHaveProperty("routing")

    const session = await ctx.builder.engine.createSession({ agentID: writer.id })
    expect(session).toMatchObject({ agentVersion: 1 })
    expect(session).not.toHaveProperty("label")
  })

  test("rejects a negative routing weight", async () => {
    await using ctx = await setup()
    const writer = await createdAgent(ctx.builder, { name: "writer", prompt: "One." })
    expect(await ctx.builder.agents.promote(writer.id, "production", { version: 1, weight: -5 }, adminActor)).toEqual({
      errors: [{ path: ["weight"], message: "Use a whole-number routing weight of 0 or more" }],
    })
  })
})
