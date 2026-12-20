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

const spec = (input: object) => AgentSpec.Input.parse(input)
const item = (input: object) => Registry.Input.parse(input)

async function setup(script: ScriptedModel.Reply[] = []) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-guardrail-"))
  const registry = RegistryStore.memory()
  const model = ScriptedModel.create(script)
  const builder = await Builder.create(await Config.load({ directory }), {
    agents: AgentStore.memory(),
    registry,
    files: FileStore.memory(),
    env: {},
    native: { workspaceDir: path.join(directory, "workspace") },
    runs: Store.memory(),
    model: model.model,
  })
  return {
    builder,
    registry,
    model,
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

async function agent(builder: Builder.Info, input: object) {
  const saved = await builder.agents.create(spec(input))
  if (!("spec" in saved)) throw new Error(JSON.stringify(saved))
  return saved.spec
}

describe("registry guardrails", () => {
  test("an agent guardrail blocks output and records its version on the event", async () => {
    await using ctx = await setup([{ text: "The code is secret-42" }])
    const guard = await created(ctx.builder, {
      kind: "guardrail",
      name: "no-secrets",
      spec: { type: "pattern", action: "block", regex: ["secret-\\d+"] },
    })
    const saved = await agent(ctx.builder, { name: "worker", guardrails: [guard.id] })
    const events: { type: string; [key: string]: unknown }[] = []
    ctx.builder.engine.subscribeAll((event) => {
      if ("seq" in event) events.push(event as { type: string; [key: string]: unknown })
    })
    const run = await ctx.builder.engine.run({ task: "go", agentID: saved.id })
    expect(run.status).toBe("blocked")
    expect(run.answer).toBe("Blocked by guardrail: Content matches a forbidden pattern.")
    expect(events.find((event) => event.type === "guardrail.tripped")).toMatchObject({
      stage: "output",
      guardrailID: guard.id,
      version: 1,
      action: "block",
    })
    const stored = await ctx.builder.engine.store.get(run.runID)
    expect(stored?.parts?.some((pin) => pin.kind === "guardrail" && pin.id === guard.id)).toBe(true)
  })

  test("input guardrails redact the task before the model sees it", async () => {
    await using ctx = await setup([{ text: "Done." }])
    const guard = await created(ctx.builder, {
      kind: "guardrail",
      name: "redact-passwords",
      spec: { type: "pattern", action: "redact", words: ["password"], stages: ["input"] },
    })
    const saved = await agent(ctx.builder, { name: "worker", guardrails: [guard.id] })
    const run = await ctx.builder.engine.run({ task: "my password is x", agentID: saved.id })
    expect(run.status).toBe("completed")
    expect(ctx.model.requests[0]!.messages.at(-1)).toMatchObject({ role: "user", content: "my *** is x" })
  })

  test("the platform set applies to every run and cannot be removed by an agent", async () => {
    await using ctx = await setup([{ text: "this is forbidden" }])
    const platform = await created(ctx.builder, {
      kind: "guardrail",
      name: "platform-block",
      spec: { type: "pattern", action: "block", words: ["forbidden"], stages: ["output"] },
    })
    const redactor = await created(ctx.builder, {
      kind: "guardrail",
      name: "agent-redact",
      spec: { type: "pattern", action: "redact", words: ["forbidden"], stages: ["output"] },
    })
    const initial = ctx.builder.settings.get()
    const saved = await ctx.builder.settings.update({ ...initial, guardrails: [platform.id] })
    if ("errors" in saved || "conflict" in saved) throw new Error(JSON.stringify(saved))
    expect(saved.guardrails).toEqual([platform.id])
    // The platform guardrail runs before the agent's own, so the block still wins.
    const worker = await agent(ctx.builder, { name: "worker", guardrails: [redactor.id] })
    const run = await ctx.builder.engine.run({ task: "go", agentID: worker.id })
    expect(run.status).toBe("blocked")
    expect(ctx.builder.registry.usage(platform.id)).toEqual({ agents: [], ceiling: false, platform: true })
    expect(await ctx.builder.registry.remove(platform.id)).toEqual({
      errors: [{ path: ["id"], message: "Used by the platform guardrails" }],
    })

    const bad = await ctx.builder.settings.update({
      ...ctx.builder.settings.get(),
      guardrails: ["grd_00000000-0000-7000-8000-000000000099"],
    })
    expect("errors" in bad && bad.errors).toEqual([
      { path: ["guardrails", 0], message: "Unknown guardrail 'grd_00000000-0000-7000-8000-000000000099'" },
    ])
    const wrongKind = await ctx.builder.settings.update({
      ...ctx.builder.settings.get(),
      guardrails: [redactor.id],
    })
    expect("errors" in wrongKind).toBe(false)
  })

  test("a resumed run replays pinned platform and agent guardrails in their original order", async () => {
    await using ctx = await setup([{ text: "foo" }, { text: "foo" }])
    const platformRedact = await created(ctx.builder, {
      kind: "guardrail",
      name: "platform-redact",
      spec: { type: "pattern", action: "redact", words: ["foo"], stages: ["output"] },
    })
    const platformBlock = await created(ctx.builder, {
      kind: "guardrail",
      name: "platform-block",
      spec: { type: "pattern", action: "block", words: ["foo"], stages: ["output"] },
    })
    const initial = ctx.builder.settings.get()
    const saved = await ctx.builder.settings.update({
      ...initial,
      guardrails: [platformRedact.id, platformBlock.id],
    })
    if ("errors" in saved || "conflict" in saved) throw new Error(JSON.stringify(saved))
    // The agent repeats the first platform guardrail; the platform set still runs first.
    const worker = await agent(ctx.builder, {
      name: "worker",
      guardrails: [platformRedact.id],
    })
    const parts = ctx.builder.engine.agents.get(worker.id)!.parts!
    expect(parts.filter((pin) => pin.kind === "guardrail").map((pin) => pin.id)).toEqual([
      platformRedact.id,
      platformBlock.id,
    ])

    const fresh = await ctx.builder.engine.run({ task: "go", agentID: worker.id })
    expect(fresh.status).toBe("completed")
    expect(fresh.answer).toBe("***")

    const store = ctx.builder.engine.store
    await store.create({
      id: "run_guardrail_order",
      task: "go",
      agentID: worker.id,
      agent: "worker",
      model: "scripted",
      owner: "proc_dead",
      parts,
    })
    await store.checkpoint("run_guardrail_order", {
      messages: [{ role: "user", content: "go" }],
      steps: 0,
      toolCalls: 0,
      toolErrors: 0,
      usage: { input: 0, output: 0, total: 0, cached: 0, cost: 0 },
    })
    expect((await ctx.builder.engine.recover({ resume: true })).resumed).toContain("run_guardrail_order")
    await new Promise<void>((resolve) => {
      void ctx.builder.engine.subscribe("run_guardrail_order", 0, (event) => {
        if (event.type === "run.finished") resolve()
      })
    })
    const resumed = await store.get("run_guardrail_order")
    expect(resumed?.status).toBe("completed")
    expect(resumed?.answer).toBe("***")
  })

  test("the test bench evaluates a saved guardrail without running an agent", async () => {
    await using ctx = await setup()
    const guard = await created(ctx.builder, {
      kind: "guardrail",
      name: "pii",
      spec: { type: "pii", action: "mask", types: ["email"], stages: ["output"] },
    })
    expect(await ctx.builder.registry.testGuardrail(guard.id, { content: "mail alice@example.com" })).toMatchObject({
      action: "redact",
      content: "mail a***@example.com",
    })
    expect(await ctx.builder.registry.testGuardrail(guard.id, { content: "clean" })).toMatchObject({
      action: "allow",
      content: "clean",
    })
    expect(await ctx.builder.registry.testGuardrail("mcp_00000000-0000-7000-8000-000000000001", { content: "x" })).toBe(
      undefined,
    )
  })

  test("settings guardrails must be guardrail IDs", async () => {
    await using ctx = await setup()
    const policy = await created(ctx.builder, { kind: "policy", name: "base", spec: { rules: {} } })
    expect(Settings.Info.safeParse({ guardrails: [policy.id] }).success).toBe(false)
    expect(Settings.Info.parse({}).guardrails).toEqual([])
  })
})
