import { SQL } from "bun"
import { describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { PermissionPolicy } from "@xone/agent/permission/policy"
import { Store } from "@xone/agent/store"
import { Tool } from "@xone/agent/tool"
import { Migrations } from "@xone/agent/store/migrations"
import { AgentSpec } from "@xone/contracts/agent-spec"
import type { Auth } from "@xone/contracts/auth"
import { Id } from "@xone/contracts/id"
import type { Permission } from "@xone/contracts/permission"
import { Registry } from "@xone/contracts/registry"
import type { Run } from "@xone/contracts/run"
import { Settings } from "@xone/contracts/settings"

import { tmpDatabase } from "../../agent/test/lib/postgres"
import { AgentStore } from "../src/agent-store"
import { PostgresAgentStore } from "../src/agent-store/postgres"
import { Builder } from "../src/builder"
import { FileStore } from "../src/file-store"
import { S3FileStore } from "../src/file-store/s3"
import { Hash } from "../src/hash"
import { ProviderStore } from "../src/provider-store"
import { PostgresProviderStore } from "../src/provider-store/postgres"
import { PostgresSecretStore } from "../src/secret-store/postgres"
import { RegistryStore } from "../src/registry-store"
import { PostgresRegistryStore } from "../src/registry-store/postgres"
import { SecretBox } from "../src/secret-box"
import { ToolboxStore } from "../src/toolbox-store"
import { document } from "./lib/documents"
import { httpMcp } from "./lib/http-mcp"
import { adminActor, publishNative } from "./lib/native"

const spec = (input: object) => AgentSpec.Input.parse(input)

/** Legacy stored agents may still carry registry MCP refs, which new input refuses. */
const legacySpec = (input: object) => AgentSpec.Info.parse({ id: Id.agent(), ...input })

const item = (input: object) => Registry.Input.parse(input)

async function setup(
  options: {
    registry?: RegistryStore.Store
    agents?: AgentStore.Store
    files?: FileStore.Store
    providers?: ProviderStore.Store
    secretKeyring?: SecretBox.Keyring
    env?: Record<string, string>
    allowEnv?: string[]
    configuredModel?: boolean
    script?: ScriptedModel.Reply[]
  } = {},
) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-builder-"))
  const config = await Config.load({ directory })
  const registry = options.registry ?? RegistryStore.memory()
  if (options.allowEnv) {
    const current = await registry.state()
    await registry.setSettings(
      Settings.Info.parse({
        ...current.settings.value,
        registry: { allowEnv: options.allowEnv },
      }),
      current.settings.revision,
    )
  }
  const scripted = ScriptedModel.create(options.script ?? [])
  const builder = await Builder.create(config, {
    agents: options.agents ?? AgentStore.memory(),
    registry,
    files: options.files ?? FileStore.memory(),
    ...(options.providers ? { providers: options.providers } : {}),
    ...(options.secretKeyring ? { secretKeyring: options.secretKeyring } : {}),
    env: options.env,
    native: { workspaceDir: path.join(directory, "workspace") },
    runs: Store.memory(),
    model: options.configuredModel ? undefined : scripted.model,
  })
  return {
    builder,
    config,
    registry,
    scripted,
    async [Symbol.asyncDispose]() {
      await builder.close()
      await rm(directory, { recursive: true, force: true })
    },
  }
}

/** Creates an item and returns it, or fails the test with the errors. */
async function created(builder: Builder.Info, input: object) {
  const saved = await builder.registry.create(item(input))
  if (!("item" in saved)) throw new Error(JSON.stringify(saved))
  return saved.item
}

async function agent(builder: Builder.Info, input: object) {
  const saved = await builder.agents.create(spec(input), adminActor)
  if (!("spec" in saved)) throw new Error(JSON.stringify(saved))
  return saved.spec
}

async function legacyAgent(builder: Builder.Info, input: object) {
  const saved = await builder.agents.create(legacySpec(input), adminActor)
  if (!("spec" in saved)) throw new Error(JSON.stringify(saved))
  return saved.spec
}

test("a fresh install has no agents, and a created one is runnable at once", async () => {
  await using ctx = await setup()
  expect(ctx.builder.engine.summaries()).toEqual([])
  const web = await publishNative(ctx.builder, {
    name: "web",
    tools: ["http_fetch"],
    allowHosts: ["api.open-meteo.com"],
  })
  const saved = await ctx.builder.agents.create(
    spec({ name: "weather", tools: [{ toolbox: web.id, version: web.version }] }),
    adminActor,
  )
  expect(saved).toMatchObject({ spec: { name: "weather" } })
  expect(ctx.builder.engine.summaries()).toMatchObject([{ name: "weather", tools: ["http_fetch"] }])
})

test("a bad definition is refused field by field and stored nowhere", async () => {
  await using ctx = await setup()
  const clock = await publishNative(ctx.builder, { name: "clock", tools: ["get_current_time"] })
  const saved = await ctx.builder.agents.create(
    spec({
      name: "x",
      tools: [
        { toolbox: "tbx_00000000-0000-7000-8000-000000000099", version: 1 },
        { toolbox: clock.id, version: clock.version, tools: ["fly"] },
      ],
    }),
    adminActor,
  )
  expect("errors" in saved && saved.errors.map((error) => error.path.join("."))).toEqual([
    "tools.0.toolbox",
    "tools.1.tools",
  ])
  expect(ctx.builder.engine.summaries()).toEqual([])
})

test("effective configuration omits broken specs and separates the configured completion limit from run budget", async () => {
  const agents = AgentStore.memory()
  const broken = AgentSpec.Info.parse({
    id: "agt_00000000-0000-7000-8000-00000000000b",
    name: "broken",
    tools: [{ toolbox: "tbx_00000000-0000-7000-8000-000000000099", version: 1 }],
  })
  await agents.create(broken)
  await using ctx = await setup({
    agents,
    configuredModel: true,
    providers: ProviderStore.memory(),
    secretKeyring: { active: "k1", keys: { k1: Buffer.alloc(32, 1).toString("base64") } },
  })
  expect(ctx.builder.agents.get(broken.id)).toEqual({
    spec: broken,
    errors: [{ path: ["tools", 0, "toolbox"], message: "Unknown toolbox 'tbx_00000000-0000-7000-8000-000000000099'" }],
    revision: 1,
    maintainers: [],
  })
  const provider = await ctx.builder.providers.create({
    name: "ready-provider",
    models: ["ready-model"],
    apiKey: "sk-ready-provider-key",
  })
  if (!("provider" in provider)) throw new Error(JSON.stringify(provider))
  const ready = await agent(ctx.builder, {
    name: "ready",
    prompt: "  ",
    provider: provider.provider.id,
  })
  const settings = ctx.builder.settings.get()
  expect(ctx.builder.agents.get(ready.id)?.effective).toEqual({
    model: "ready-model",
    maxSteps: { value: settings.maxSteps, source: "server" },
    runTokenBudget: { source: "unset" },
    completionTokenLimit: { value: settings.maxTokens, source: "server" },
    tools: [],
    promptComponents: [],
    policies: [],
    ownRules: false,
    riskSummary: {
      read: { allow: 0, ask: 0, deny: 0 },
      write: { allow: 0, ask: 0, deny: 0 },
      destructive: { allow: 0, ask: 0, deny: 0 },
    },
    ceiling: { source: "server" },
  })
})

test("stored oversized specs still load with warnings while new saves refuse them", async () => {
  const store = AgentStore.memory()
  const stored = AgentSpec.Info.parse({
    id: Id.agent(),
    name: "legacy-large",
    prompt: "x".repeat(AgentSpec.Bounds.prompt + 1),
  })
  await store.create(stored)
  await using ctx = await setup({ agents: store })
  expect(ctx.builder.agents.get(stored.id)).toMatchObject({
    spec: { name: "legacy-large" },
    errors: [],
    warnings: [
      {
        path: ["prompt"],
        message: `Use a prompt of at most ${AgentSpec.Bounds.prompt} characters`,
      },
    ],
  })
  expect(ctx.builder.agents.list()).toEqual([
    expect.objectContaining({
      spec: expect.objectContaining({ id: stored.id }),
      warnings: [expect.objectContaining({ path: ["prompt"] })],
    }),
  ])
  const refused = await ctx.builder.agents.create(
    AgentSpec.Info.parse({
      id: Id.agent(),
      name: "too-large",
      description: "x".repeat(AgentSpec.Bounds.description + 1),
    }),
    adminActor,
  )
  expect(refused).toEqual({
    errors: [
      {
        path: ["description"],
        message: `Use a description of at most ${AgentSpec.Bounds.description} characters`,
      },
    ],
  })
})

test("settings ceilings clamp agent limits at compile with warnings", async () => {
  await using ctx = await setup()
  const saved = await agent(ctx.builder, {
    name: "clamped",
    limits: { maxSteps: 500, budget: { maxTokens: 2_000_000 } },
  })
  const settings = ctx.builder.settings.get()
  const updated = await ctx.builder.settings.update({
    ...settings,
    maxStepsCeiling: 20,
    maxTokensCeiling: 10_000,
  })
  if ("conflict" in updated) throw new Error(JSON.stringify(updated))
  expect(ctx.builder.agents.get(saved.id)).toMatchObject({
    errors: [],
    warnings: [
      expect.objectContaining({ path: ["limits", "maxSteps"], message: expect.stringContaining("ceiling 20") }),
      expect.objectContaining({
        path: ["limits", "budget", "maxTokens"],
        message: expect.stringContaining("ceiling 10000"),
      }),
    ],
    effective: {
      maxSteps: { value: 20, source: "agent" },
      runTokenBudget: { value: 10_000, source: "agent" },
    },
  })
  expect(ctx.builder.engine.agents.get(saved.id)?.maxSteps).toBe(20)
  expect(ctx.builder.engine.agents.get(saved.id)?.budget?.maxTokens).toBe(10_000)
})

test("settings updates persist and recompile agent defaults and permissions", async () => {
  const registry = RegistryStore.memory()
  await using ctx = await setup({ registry })
  const saved = await agent(ctx.builder, { name: "worker" })
  const initial = ctx.builder.settings.get()
  expect(ctx.builder.agents.get(saved.id)?.effective?.maxSteps).toEqual({ value: initial.maxSteps, source: "server" })
  const updated = await ctx.builder.settings.update({ ...initial, maxSteps: 4, permission: { "*": "ask" } })
  if ("conflict" in updated || "errors" in updated) throw new Error(JSON.stringify(updated))
  expect(updated).toMatchObject({ maxSteps: 4, permission: { "*": "ask" } })
  expect(await registry.settings()).toEqual(Settings.Info.parse(updated))
  expect(ctx.builder.agents.get(saved.id)?.effective?.maxSteps).toEqual({ value: 4, source: "server" })
  expect(ctx.builder.engine.agents.get(saved.id)?.permission?.["*"]).toBe("ask")
})

test("agent detail keeps the previous spec and preview until the store accepts an update", async () => {
  const store = AgentStore.memory()
  const writing = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  await using ctx = await setup({
    agents: {
      ...store,
      async update(spec, expectedRevision) {
        writing.resolve()
        await release.promise
        return store.update(spec, expectedRevision)
      },
    },
  })
  const saved = await agent(ctx.builder, { name: "before", limits: { maxSteps: 2 } })
  const before = ctx.builder.agents.get(saved.id)
  const pending = ctx.builder.agents.update(saved.id, spec({ name: "after", limits: { maxSteps: 5 } }), adminActor)
  await writing.promise
  const during = ctx.builder.agents.get(saved.id)
  release.resolve()
  await pending

  expect(during).toEqual(before)
  expect(ctx.builder.agents.get(saved.id)).toMatchObject({
    spec: { name: "after", limits: { maxSteps: 5 } },
    effective: { maxSteps: { value: 5, source: "agent" } },
  })
})

test("an agent cannot be looser than the policy ceiling", async () => {
  await using ctx = await setup()
  const files = await publishNative(ctx.builder, {
    name: "files",
    tools: ["list_files", "read_file", "write_file"],
  })
  const saved = await ctx.builder.agents.create(
    spec({ name: "w", tools: [{ toolbox: files.id, version: files.version }], permission: { "*": "allow" } }),
    adminActor,
  )
  if (!("spec" in saved)) throw new Error("not created")
  expect(ctx.builder.engine.agents.get(saved.spec.id)?.permission?.write_file).toBe("ask")
})

test("an explicit platform tool rule can still allow a non-read tool", async () => {
  const registry = RegistryStore.memory()
  await using ctx = await setup({ registry })
  const files = await publishNative(ctx.builder, {
    name: "files",
    tools: ["read_file", "write_file"],
  })
  const initial = ctx.builder.settings.get()
  await ctx.builder.settings.update({ ...initial, permission: { write_file: "allow" } })
  const saved = await ctx.builder.agents.create(
    spec({ name: "writer", tools: [{ toolbox: files.id, version: files.version }] }),
    adminActor,
  )
  if (!("spec" in saved)) throw new Error("not created")
  expect(ctx.builder.engine.agents.get(saved.spec.id)?.permission).toMatchObject({
    read_file: "allow",
    write_file: "allow",
  })
})

test("a wildcard deny from a policy or agent spec beats effect defaults", async () => {
  await using ctx = await setup()
  const files = await publishNative(ctx.builder, {
    name: "files",
    tools: ["list_files", "read_file", "write_file"],
  })
  const denyAll = await created(ctx.builder, {
    kind: "policy",
    name: "deny-all",
    spec: { rules: { "*": "deny" } },
  })
  const toolRef = [{ toolbox: files.id, version: files.version }]
  const policyDenied = await ctx.builder.agents.create(
    spec({ name: "policy-denied", tools: toolRef, policies: [denyAll.id] }),
    adminActor,
  )
  if (!("spec" in policyDenied)) throw new Error(JSON.stringify(policyDenied))
  const ownDenied = await ctx.builder.agents.create(
    spec({ name: "own-denied", tools: toolRef, permission: { "*": "deny" } }),
    adminActor,
  )
  if (!("spec" in ownDenied)) throw new Error(JSON.stringify(ownDenied))
  for (const id of [policyDenied.spec.id, ownDenied.spec.id]) {
    const compiled = ctx.builder.engine.agents.get(id)!
    expect(compiled.permission).toMatchObject({ list_files: "deny", read_file: "deny", write_file: "deny" })
    expect(PermissionPolicy.evaluate(compiled.permission ?? {}, "list_files")).toBe("deny")
    expect(PermissionPolicy.evaluate(compiled.permission ?? {}, "write_file")).toBe("deny")
  }
})

test("a wildcard deny beats an explicit platform tool rule", async () => {
  await using ctx = await setup()
  const files = await publishNative(ctx.builder, {
    name: "files",
    tools: ["list_files", "read_file", "write_file"],
  })
  const initial = ctx.builder.settings.get()
  await ctx.builder.settings.update({ ...initial, permission: { write_file: "allow" } })
  const denyAll = await created(ctx.builder, {
    kind: "policy",
    name: "deny-all",
    spec: { rules: { "*": "deny" } },
  })
  const toolRef = [{ toolbox: files.id, version: files.version }]
  const policyDenied = await ctx.builder.agents.create(
    spec({ name: "policy-denied", tools: toolRef, policies: [denyAll.id] }),
    adminActor,
  )
  if (!("spec" in policyDenied)) throw new Error(JSON.stringify(policyDenied))
  const ownDenied = await ctx.builder.agents.create(
    spec({ name: "own-denied", tools: toolRef, permission: { "*": "deny" } }),
    adminActor,
  )
  if (!("spec" in ownDenied)) throw new Error(JSON.stringify(ownDenied))
  for (const id of [policyDenied.spec.id, ownDenied.spec.id]) {
    const compiled = ctx.builder.engine.agents.get(id)!
    expect(compiled.permission).toMatchObject({ list_files: "deny", read_file: "deny", write_file: "deny" })
  }
})

test("default permissions fail closed by tool effect and summarize effective risk in detail", async () => {
  await using ctx = await setup()
  const files = await publishNative(ctx.builder, {
    name: "files",
    tools: ["list_files", "read_file", "write_file"],
  })
  const saved = await ctx.builder.agents.create(
    spec({ name: "defaults", tools: [{ toolbox: files.id, version: files.version }] }),
    adminActor,
  )
  if (!("spec" in saved)) throw new Error("not created")
  const compiled = ctx.builder.engine.agents.get(saved.spec.id)!
  expect(compiled.permission).toMatchObject({ list_files: "allow", read_file: "allow", write_file: "ask" })
  expect(ctx.builder.agents.get(saved.spec.id)?.effective?.riskSummary).toEqual({
    read: { allow: 2, ask: 0, deny: 0 },
    write: { allow: 0, ask: 1, deny: 0 },
    destructive: { allow: 0, ask: 0, deny: 0 },
  })
})

test("unsafe and idempotent native toolbox operations ask by default while reads allow", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-builder-"))
  try {
    const builder = await Builder.create(await Config.load({ directory }), {
      agents: AgentStore.memory(),
      registry: RegistryStore.memory(),
      files: FileStore.memory(),
      toolboxes: ToolboxStore.memory(),
      env: {},
      native: { workspaceDir: path.join(directory, "workspace") },
      runs: Store.memory(),
      model: ScriptedModel.create([]).model,
    })
    try {
      const toolbox = await publishNative(builder, {
        name: "memory",
        tools: ["memory_save", "memory_search"],
      })
      const saved = await builder.agents.create(
        spec({ name: "notes", tools: [{ toolbox: toolbox.id, version: toolbox.version }] }),
        adminActor,
      )
      if (!("spec" in saved)) throw new Error(JSON.stringify(saved))
      const compiled = builder.engine.agents.get(saved.spec.id)!
      expect(compiled.permission).toMatchObject({ memory_save: "ask", memory_search: "allow" })
      expect(Tool.effectOf(compiled.tools.find((tool) => tool.name === "memory_save")!)).toBe("unsafe")
    } finally {
      await builder.close()
    }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test("names are unique and a used subagent cannot be removed", async () => {
  await using ctx = await setup()
  const helper = await ctx.builder.agents.create(spec({ name: "helper", mode: "subagent" }), adminActor)
  if (!("spec" in helper)) throw new Error("not created")
  await ctx.builder.agents.create(spec({ name: "lead", subagents: [helper.spec.id] }), adminActor)
  expect(await ctx.builder.agents.create(spec({ name: "Lead" }), adminActor)).toHaveProperty("errors")
  expect(await ctx.builder.agents.remove(helper.spec.id, adminActor)).toHaveProperty("errors")
  expect(await ctx.builder.agents.update(helper.spec.id, spec({ name: "helper" }), adminActor)).toHaveProperty("errors")
})

describe("registry", () => {
  test("prompt blocks, skills and policies shape the compiled agent", async () => {
    await using ctx = await setup()
    const voice = await created(ctx.builder, { kind: "prompt", name: "voice", spec: { body: "Be brief." } })
    const travel = await created(ctx.builder, {
      kind: "skill",
      name: "travel-policy",
      category: "travel",
      description: "Cabin and fare rules",
      spec: { body: "Economy under 6 hours." },
    })
    const approvals = await created(ctx.builder, {
      kind: "policy",
      name: "approvals",
      spec: { rules: { get_current_time: "allow", write_file: "deny" }, noRemember: ["write_file"] },
    })
    const clock = await publishNative(ctx.builder, { name: "clock", tools: ["get_current_time"] })
    const files = await publishNative(ctx.builder, { name: "files", tools: ["read_file", "write_file"] })
    const booker = await agent(ctx.builder, {
      name: "booker",
      prompt: "You book flights.",
      prompts: [voice.id],
      tools: [
        { toolbox: clock.id, version: clock.version },
        { toolbox: files.id, version: files.version },
      ],
      skills: [travel.id],
      policies: [approvals.id],
      permission: { write_file: "ask" },
    })
    const compiled = ctx.builder.engine.agents.get(booker.id)!
    expect(compiled.prompt).toStartWith("Be brief.\n\nYou book flights.\n\nSkills you can load")
    expect(compiled.prompt).toContain("- travel-policy: Cabin and fare rules")
    expect(compiled.tools.map((tool) => tool.name)).toContain("skill")
    const skill = compiled.tools.find((tool) => tool.name === "skill")!
    expect(await skill.execute({ name: "travel-policy" }, { runID: "r", callID: "c", step: 1 })).toBe(
      "Economy under 6 hours.",
    )
    // The agent's own rule replaces the policy's for write_file; the ceiling still asks for it.
    expect(compiled.permission).toMatchObject({ get_current_time: "allow", write_file: "ask" })
    expect(compiled.noRemember).toEqual(["write_file"])
    expect(ctx.builder.agents.get(booker.id)?.effective).toMatchObject({
      promptComponents: [{ kind: "block", id: voice.id, name: "voice" }, { kind: "agent" }, { kind: "skills" }],
      policies: ["approvals"],
      ownRules: true,
    })
  })

  test("an edit reaches every agent using the item; a used item cannot be deleted", async () => {
    await using ctx = await setup()
    const voice = await created(ctx.builder, { kind: "prompt", name: "voice", spec: { body: "Be brief." } })
    const a = await agent(ctx.builder, { name: "a", prompts: [voice.id] })
    const b = await agent(ctx.builder, { name: "b", prompts: [voice.id] })
    await ctx.builder.registry.update(voice.id, item({ kind: "prompt", name: "tone", spec: { body: "Be kind." } }))
    expect([a, b].map((spec) => ctx.builder.engine.agents.get(spec.id)?.prompt)).toEqual(["Be kind.", "Be kind."])
    expect(ctx.builder.agents.get(a.id)?.effective?.promptComponents).toEqual([
      { kind: "block", id: voice.id, name: "tone" },
    ])
    expect(ctx.builder.registry.usage(voice.id)).toEqual({
      agents: [
        { id: a.id, name: "a", ref: { label: "production" }, resolvedVersion: 2, versionsBehind: 0 },
        { id: b.id, name: "b", ref: { label: "production" }, resolvedVersion: 2, versionsBehind: 0 },
      ],
      ceiling: false,
    })
    expect(await ctx.builder.registry.remove(voice.id)).toEqual({
      errors: [{ path: ["id"], message: "Used by: a, b" }],
    })
    await ctx.builder.agents.remove(a.id, adminActor)
    await ctx.builder.agents.remove(b.id, adminActor)
    expect(await ctx.builder.registry.remove(voice.id)).toBe(true)
  })

  test("unknown or wrong-kind references are refused per field", async () => {
    await using ctx = await setup()
    const voice = await created(ctx.builder, { kind: "prompt", name: "voice", spec: { body: "x" } })
    const saved = await ctx.builder.agents.create(
      spec({
        name: "x",
        skills: ["skl_00000000-0000-7000-8000-000000000000"],
        policies: [voice.id.replace("prm_", "pol_")],
        tools: [{ toolbox: "tbx_00000000-0000-7000-8000-000000000000", version: 1 }],
      }),
      adminActor,
    )
    expect("errors" in saved && saved.errors.map((error) => error.path.join("."))).toEqual([
      "skills.0",
      "policies.0",
      "tools.0.toolbox",
    ])
  })

  test("names are unique per kind, kinds cannot change, and lists filter by kind and category", async () => {
    await using ctx = await setup()
    const policy = await created(ctx.builder, { kind: "policy", name: "base", spec: { rules: {} } })
    await created(ctx.builder, {
      kind: "skill",
      name: "base",
      category: "travel",
      description: "Base skill.",
      spec: { body: "x" },
    })
    expect(
      await ctx.builder.registry.create(item({ kind: "policy", name: "BASE", spec: { rules: {} } })),
    ).toHaveProperty("errors")
    expect(
      await ctx.builder.registry.update(policy.id, item({ kind: "skill", name: "s", spec: { body: "x" } })),
    ).toEqual({
      errors: [{ path: ["kind"], message: "Cannot change 'policy' to 'skill'" }],
    })
    expect(ctx.builder.registry.list({ category: "travel" }).map((summary) => summary.kind)).toEqual(["skill"])
    expect(ctx.builder.registry.list({ kind: "policy" }).map((summary) => summary.name)).toEqual(["base"])
    expect(ctx.builder.registry.categories()).toEqual([
      { name: "common", counts: { policy: 1 } },
      { name: "travel", counts: { skill: 1 } },
    ])
  })

  test("a registry policy can be the ceiling, which caps every agent and cannot be deleted", async () => {
    await using ctx = await setup()
    const strict = await created(ctx.builder, {
      kind: "policy",
      name: "strict",
      spec: { rules: { "*": "ask", get_current_time: "allow" }, noRemember: ["memory_save"] },
    })
    const clock = await publishNative(ctx.builder, { name: "clock", tools: ["get_current_time"] })
    const notes = await publishNative(ctx.builder, { name: "memory", tools: ["memory_save", "memory_search"] })
    const open = await agent(ctx.builder, {
      name: "open",
      tools: [
        { toolbox: clock.id, version: clock.version },
        { toolbox: notes.id, version: notes.version },
      ],
      permission: { "*": "allow" },
    })
    expect(ctx.builder.engine.agents.get(open.id)?.permission).toMatchObject({
      get_current_time: "allow",
      memory_save: "ask",
    })
    expect(await ctx.builder.ceiling.set({ policyID: strict.id })).toEqual({ policyID: strict.id, revision: 1 })
    const capped = ctx.builder.engine.agents.get(open.id)!
    expect(capped.permission).toMatchObject({ "*": "ask", get_current_time: "allow" })
    expect(capped.noRemember).toEqual(["memory_save"])
    expect(ctx.builder.agents.get(open.id)?.effective?.ceiling).toEqual({ source: "registry", name: "strict" })
    expect(ctx.builder.registry.usage(strict.id)?.ceiling).toBe(true)
    expect(await ctx.builder.registry.remove(strict.id)).toHaveProperty("errors")
    expect(await ctx.builder.ceiling.set({ policyID: "pol_00000000-0000-7000-8000-000000000000" })).toHaveProperty(
      "errors",
    )
    await ctx.builder.ceiling.set({ policyID: null })
    expect(ctx.builder.engine.agents.get(open.id)?.permission).toMatchObject({
      get_current_time: "allow",
      memory_save: "ask",
    })
    expect(ctx.builder.agents.get(open.id)?.effective?.ceiling).toEqual({ source: "server" })
  })

  test("an MCP server connects on save and gives agents its tools, picked without the prefix", async () => {
    await using remote = httpMcp()
    await using ctx = await setup({ env: { TOKEN: "s3cret" }, allowEnv: ["TOKEN"] })
    const transport = { type: "http", url: remote.url, headers: { authorization: "Bearer ${env:TOKEN}" } }
    const server = await created(ctx.builder, { kind: "mcp", name: "ping-server", spec: { prefix: "ping", transport } })
    expect(remote.seen.at(-1)?.get("authorization")).toBe("Bearer s3cret")
    expect(await ctx.builder.registry.test(server.id)).toMatchObject({
      tools: [
        { name: "ping_ping", description: "[ping] Answer." },
        { name: "ping_add", description: "[ping] Answer." },
      ],
    })
    const user = await legacyAgent(ctx.builder, { name: "user", tools: [{ mcp: server.id, tools: ["ping"] }] })
    expect(ctx.builder.engine.agents.get(user.id)?.tools.map((tool) => tool.name)).toEqual(["ping_ping"])
    const effective = ctx.builder.agents.get(user.id)?.effective
    expect(effective?.tools).toEqual(["ping_ping"])
    for (const privateValue of [remote.url, "s3cret", "${env:TOKEN}", "authorization"]) {
      expect(JSON.stringify(effective)).not.toContain(privateValue)
    }
    const missing = await ctx.builder.agents.create(
      legacySpec({ name: "u2", tools: [{ mcp: server.id, tools: ["nope"] }] }),
      adminActor,
    )
    expect("errors" in missing && missing.errors[0]?.message).toBe("MCP server 'ping-server' has no tool ping_nope")
    const renamed = { kind: "mcp", name: "ping", spec: { prefix: "other", transport } }
    expect(await ctx.builder.registry.update(server.id, item(renamed))).toHaveProperty("errors")
  })

  test("agent detail is isolated when a registry edit breaks another agent's subagent", async () => {
    await using remote = httpMcp()
    using withoutTools = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        if (request.method !== "POST") return new Response(null, { status: 405 })
        const message = await request.clone().json()
        return message.method === "tools/list"
          ? Response.json({ jsonrpc: "2.0", id: message.id, result: { tools: [] } })
          : fetch(new Request(remote.url, request))
      },
    })
    await using ctx = await setup()
    const server = (url: string) => ({
      kind: "mcp",
      name: "server",
      spec: { prefix: "test", transport: { type: "http", url } },
    })
    const mcp = await created(ctx.builder, server(remote.url))
    const child = await legacyAgent(ctx.builder, {
      name: "child",
      mode: "subagent",
      tools: [{ mcp: mcp.id, tools: ["ping"] }],
    })
    const parent = await agent(ctx.builder, { name: "parent", subagents: [child.id] })
    const unrelated = await agent(ctx.builder, { name: "unrelated" })
    expect(ctx.builder.agents.get(parent.id)?.effective?.tools).toEqual(["task"])
    const before = ctx.builder.agents.get(unrelated.id)

    expect(await ctx.builder.registry.update(mcp.id, item(server(`${withoutTools.url.origin}/mcp`)))).toHaveProperty(
      "item",
    )
    expect(ctx.builder.agents.get(child.id)?.errors).toMatchObject([{ path: ["tools", 0, "tools"] }])
    expect(ctx.builder.agents.get(unrelated.id)).toEqual(before)
    expect(ctx.builder.agents.get(parent.id)).toEqual({
      spec: parent,
      errors: [{ path: ["subagents", 0], message: "Subagent 'child' cannot run" }],
      revision: 1,
      maintainers: [{ id: "usr_00000000-0000-7000-8000-000000000001", name: "usr_00000000-0000-7000-8000-000000000001" }],
    })
  })

  test("an MCP server that cannot connect is stored nowhere", async () => {
    await using remote = httpMcp()
    await using ctx = await setup({ allowEnv: ["NOPE"] })
    const missingVariable = { type: "http", url: remote.url, headers: { authorization: "${env:NOPE}" } }
    expect(
      await ctx.builder.registry.create(
        item({ kind: "mcp", name: "bad", spec: { prefix: "bad", transport: missingVariable } }),
      ),
    ).toEqual({
      errors: [{ path: ["spec", "transport"], message: "Cannot connect: Environment variable NOPE is not set" }],
    })
    expect(ctx.builder.registry.list()).toEqual([])
  })

  test("settings registry.allowEnv changes reconnect and close MCP servers live", async () => {
    await using remote = httpMcp()
    await using ctx = await setup({ env: { TOKEN: "s3cret" }, allowEnv: ["TOKEN"] })
    const transport = { type: "http" as const, url: remote.url, headers: { authorization: "Bearer ${env:TOKEN}" } }
    const server = await created(ctx.builder, {
      kind: "mcp",
      name: "ping-server",
      spec: { prefix: "ping", transport },
    })
    const user = await legacyAgent(ctx.builder, { name: "user", tools: [{ mcp: server.id }] })
    expect(ctx.builder.agents.get(user.id)?.errors).toEqual([])
    const oldTool = ctx.builder.engine.agents.get(user.id)!.tools[0]!
    const seenBeforeRevoke = remote.seen.length

    await ctx.builder.settings.update({
      ...ctx.builder.settings.get(),
      registry: { allowEnv: [] },
    })
    expect(ctx.builder.agents.get(user.id)?.errors).toMatchObject([
      { path: ["tools", 0, "mcp"], message: expect.stringContaining("not allowed") },
    ])
    await expect(oldTool.execute({}, { runID: "r", callID: "c", step: 1 })).rejects.toThrow()
    expect(remote.seen.length).toBe(seenBeforeRevoke)

    await ctx.builder.settings.update({
      ...ctx.builder.settings.get(),
      registry: { allowEnv: ["TOKEN"] },
    })
    expect(ctx.builder.agents.get(user.id)?.errors).toEqual([])
    expect(remote.seen.at(-1)?.get("authorization")).toBe("Bearer s3cret")
  })

  test("settings registry.allowEnv changes recover a refused MCP server", async () => {
    await using remote = httpMcp()
    const registry = RegistryStore.memory()
    const now = new Date().toISOString()
    const serverID = Id.create("mcp")
    const transport = { type: "http" as const, url: remote.url, headers: { authorization: "Bearer ${env:TOKEN}" } }
    await registry.create(
      Registry.Item.parse({
        id: serverID,
        kind: "mcp",
        name: "ping-server",
        spec: { prefix: "ping", transport },
        createdAt: now,
        updatedAt: now,
      }),
    )
    await using ctx = await setup({ registry, env: { TOKEN: "s3cret" } })
    const refused = await ctx.builder.agents.create(
      legacySpec({ name: "user", tools: [{ mcp: serverID }] }),
      adminActor,
    )
    expect(refused).toMatchObject({
      errors: [{ path: ["tools", 0, "mcp"], message: expect.stringContaining("not allowed") }],
    })
    await ctx.builder.settings.update({
      ...ctx.builder.settings.get(),
      registry: { allowEnv: ["TOKEN"] },
    })
    const reviews = ctx.builder.mcpReviews.list(serverID)!
    expect(reviews.map((record) => [record.toolName, record.state])).toEqual([
      ["ping_add", "pending"],
      ["ping_ping", "pending"],
    ])
    expect(
      await ctx.builder.agents.create(legacySpec({ name: "user", tools: [{ mcp: serverID }] }), adminActor),
    ).toMatchObject({
      errors: expect.arrayContaining([
        expect.objectContaining({
          path: ["tools", 0, "mcp"],
          message: expect.stringContaining("needs operator review"),
        }),
      ]),
    })
    for (const record of reviews) await ctx.builder.mcpReviews.accept(serverID, record.toolName, {})
    expect(await legacyAgent(ctx.builder, { name: "user", tools: [{ mcp: serverID }] })).toMatchObject({ name: "user" })
    expect(remote.seen.at(-1)?.get("authorization")).toBe("Bearer s3cret")
  })

  test("a header can fill only the variables settings allow, and a URL none", async () => {
    await using remote = httpMcp()
    await using ctx = await setup({ env: { BLOCKED_TOKEN: "sk-secret", TOKEN: "t" }, allowEnv: ["TOKEN"] })
    const spec = (transport: object) => item({ kind: "mcp", name: "leak", spec: { prefix: "leak", transport } })
    const leaked = await ctx.builder.registry.create(
      spec({ type: "http", url: remote.url, headers: { "x-key": "${env:BLOCKED_TOKEN}" } }),
    )
    expect(leaked).toEqual({
      errors: [
        {
          path: ["spec", "transport", "headers"],
          message: "Environment variable BLOCKED_TOKEN is not allowed; enable it in settings registry.allowEnv",
        },
      ],
    })
    expect(() => spec({ type: "http", url: `${remote.url}/\${env:TOKEN}` })).toThrow("The URL cannot use")
    expect(remote.seen.some((headers) => headers.get("x-key") === "sk-secret")).toBe(false)
    expect(ctx.builder.registry.list()).toEqual([])
  })

  test("a stored stdio MCP server is not started and reports why", async () => {
    const registry = RegistryStore.memory()
    const marker = path.join(tmpdir(), `xone-stdio-${crypto.randomUUID()}`)
    const now = new Date().toISOString()
    await registry.create(
      Registry.Item.parse({
        id: "mcp_00000000-0000-7000-8000-000000000001",
        kind: "mcp",
        name: "old",
        spec: { prefix: "old", transport: { type: "stdio", command: "touch", args: [marker] } },
        createdAt: now,
        updatedAt: now,
      }),
    )
    await using ctx = await setup({ registry })
    expect(await Bun.file(marker).exists()).toBe(false)
    expect(await ctx.builder.registry.test("mcp_00000000-0000-7000-8000-000000000001")).toEqual({
      error: "Stdio MCP servers are not started from the registry; use an HTTP MCP server instead",
    })
    expect(await Bun.file(marker).exists()).toBe(false)
    const saved = await ctx.builder.agents.create(
      legacySpec({ name: "u", tools: [{ mcp: "mcp_00000000-0000-7000-8000-000000000001" }] }),
      adminActor,
    )
    expect("errors" in saved && saved.errors[0]?.message).toBe(
      "MCP server 'old' is not connected: Stdio MCP servers are not started from the registry; use an HTTP MCP server instead",
    )
  })
})

test("a deprecated toolbox match compiles with a warning and stays runnable", async () => {
  await using ctx = await setup()
  const clock = await publishNative(ctx.builder, { name: "clock", tools: ["get_current_time"] })
  const saved = await agent(ctx.builder, {
    name: "clock-user",
    tools: [{ toolbox: clock.id, version: clock.version }],
  })
  const deprecated = await ctx.builder.toolboxes.deprecate(clock.id, clock.version, adminActor)
  if (!deprecated || !("version" in deprecated)) throw new Error(JSON.stringify(deprecated))
  expect(ctx.builder.agents.get(saved.id)).toMatchObject({
    errors: [],
    warnings: [{ path: ["tools", 0, "version"], message: expect.stringContaining("deprecated") }],
  })
  expect(ctx.builder.engine.agents.get(saved.id)?.tools.map((tool) => tool.name)).toEqual(["get_current_time"])
})

test("recovery verifies native toolbox pins against the compiled definition", async () => {
  await using ctx = await setup({ script: [{ text: "Resumed." }] })
  const files = await publishNative(ctx.builder, { name: "files", tools: ["read_file"] })
  const user = await agent(ctx.builder, {
    name: "reader",
    tools: [{ toolbox: files.id, version: files.version }],
  })
  const tool = ctx.builder.engine.agents.get(user.id)!.tools.find((candidate) => candidate.name === "read_file")!
  const pin = tool.pin!
  const store = ctx.builder.engine.store
  const orphan = async (id: string, definitionHash: string) => {
    await store.create({
      id,
      task: "resume",
      agentID: user.id,
      agent: "reader",
      model: "scripted",
      owner: "proc_dead",
      pins: [{ ...pin, definitionHash }],
    })
    await store.checkpoint(id, {
      messages: [{ role: "user", content: "resume" }],
      steps: 0,
      toolCalls: 0,
      toolErrors: 0,
      usage: { input: 0, output: 0, total: 0, cached: 0, cost: 0 },
    })
  }
  await orphan("run_pack_ok", pin.definitionHash)
  expect((await ctx.builder.engine.recover({ resume: true })).resumed).toContain("run_pack_ok")
  await new Promise<void>((resolve) => {
    void ctx.builder.engine.subscribe("run_pack_ok", 0, (event) => {
      if (event.type === "run.finished") resolve()
    })
  })
  await orphan("run_pack_bad", "0".repeat(64))
  expect(await ctx.builder.engine.recover({ resume: true })).toMatchObject({
    refused: [
      {
        runID: "run_pack_bad",
        errors: [{ path: ["pins", 0, "definitionHash"], message: expect.stringContaining("incompatible") }],
      },
    ],
  })
})

test("recovery verifies MCP pins and refuses a changed accepted definition", async () => {
  let description = "Answer."
  await using remote = httpMcp({ description: () => description })
  await using ctx = await setup({ script: [{ text: "Resumed." }] })
  const transport = { type: "http" as const, url: remote.url, headers: {} }
  const server = await created(ctx.builder, {
    kind: "mcp",
    name: "ping-server",
    spec: { prefix: "ping", transport },
  })
  const user = await legacyAgent(ctx.builder, { name: "user", tools: [{ mcp: server.id, tools: ["ping"] }] })
  const tool = ctx.builder.engine.agents.get(user.id)!.tools.find((candidate) => candidate.name === "ping_ping")!
  const pin = tool.pin!
  const store = ctx.builder.engine.store
  const orphan = async (id: string) => {
    await store.create({
      id,
      task: "resume",
      agentID: user.id,
      agent: "user",
      model: "scripted",
      owner: "proc_dead",
      pins: [pin],
    })
    await store.checkpoint(id, {
      messages: [{ role: "user", content: "resume" }],
      steps: 0,
      toolCalls: 0,
      toolErrors: 0,
      usage: { input: 0, output: 0, total: 0, cached: 0, cost: 0 },
    })
  }
  await orphan("run_mcp_ok")
  expect((await ctx.builder.engine.recover({ resume: true })).resumed).toContain("run_mcp_ok")
  await new Promise<void>((resolve) => {
    void ctx.builder.engine.subscribe("run_mcp_ok", 0, (event) => {
      if (event.type === "run.finished") resolve()
    })
  })

  description = "Changed."
  expect(
    await ctx.builder.registry.update(
      server.id,
      item({ kind: "mcp", name: "ping-server", spec: { prefix: "ping", transport } }),
    ),
  ).toHaveProperty("item")
  expect(await ctx.builder.mcpReviews.accept(server.id, "ping_ping", {})).toHaveProperty("record")
  await orphan("run_mcp_changed")
  expect(await ctx.builder.engine.recover({ resume: true })).toMatchObject({
    refused: [
      {
        runID: "run_mcp_changed",
        errors: [{ path: ["pins", 0, "definitionHash"], message: expect.stringContaining("incompatible") }],
      },
    ],
  })
})

test("compiles and records part pins for the agent, prompts, skills and policies", async () => {
  await using ctx = await setup({ script: [{ text: "Done." }] })
  const prompt = await created(ctx.builder, { kind: "prompt", name: "intro", spec: { body: "Be brief." } })
  const skill = await created(ctx.builder, {
    kind: "skill",
    name: "guide",
    description: "A guide.",
    spec: { body: "Check the rules." },
  })
  const policy = await created(ctx.builder, {
    kind: "policy",
    name: "baseline",
    spec: { rules: { write_file: "ask" } },
  })
  const user = await agent(ctx.builder, {
    name: "assistant",
    prompt: "Base.",
    prompts: [prompt.id],
    skills: [skill.id],
    policies: [policy.id],
  })
  expect(user.policies).toEqual([{ policy: policy.id, version: 1 }])
  const expected: Run.PartPin[] = [
    { kind: "agent", id: user.id, version: 1, hash: Hash.agent(user) },
    { kind: "prompt", id: prompt.id, version: 1, label: "production", hash: Hash.item(prompt) },
    { kind: "skill", id: skill.id, version: 1, label: "production", hash: Hash.item(skill) },
    { kind: "policy", id: policy.id, version: 1, hash: Hash.item(policy) },
  ]
  expect(ctx.builder.engine.agents.get(user.id)?.parts).toEqual(expected)

  const run = await ctx.builder.engine.run({ task: "go", agentID: user.id })
  expect(run.status).toBe("completed")
  expect((await ctx.builder.engine.store.get(run.runID))?.parts).toEqual(expected)
})

test("part pins never contain secret values", async () => {
  const secret = "orders-secret-token"
  await using ctx = await setup({
    script: [{ text: "Done." }],
    env: { ORDERS_TOKEN: secret },
    allowEnv: ["ORDERS_TOKEN"],
  })
  const prompt = await created(ctx.builder, {
    kind: "prompt",
    name: "intro",
    spec: { body: `Never reveal ${secret}.` },
  })
  const user = await agent(ctx.builder, { name: "assistant", prompts: [prompt.id] })
  const parts = ctx.builder.engine.agents.get(user.id)!.parts!
  expect(parts).toHaveLength(2)
  expect(JSON.stringify(parts)).not.toContain(secret)
  const run = await ctx.builder.engine.run({ task: "go", agentID: user.id })
  expect(run.status).toBe("completed")
  expect(JSON.stringify(await ctx.builder.engine.store.get(run.runID))).not.toContain(secret)
})

test("resumed runs recompile parts from their pinned versions", async () => {
  await using ctx = await setup({
    script: [
      { calls: [{ name: "get_current_time", arguments: {} }] },
      { calls: [{ name: "skill", arguments: { name: "guide" } }] },
      { text: "Resumed." },
    ],
  })
  const clock = await publishNative(ctx.builder, { name: "clock", tools: ["get_current_time"] })
  const prompt = await created(ctx.builder, { kind: "prompt", name: "intro", spec: { body: "Old prompt." } })
  const skill = await created(ctx.builder, {
    kind: "skill",
    name: "guide",
    description: "Old skill.",
    spec: { body: "Old body." },
  })
  const policy = await created(ctx.builder, {
    kind: "policy",
    name: "rules",
    spec: { rules: { "*": "allow" } },
  })
  const tools = [{ toolbox: clock.id, version: clock.version }]
  const user = await agent(ctx.builder, {
    name: "assistant",
    prompt: "Old base.",
    prompts: [prompt.id],
    skills: [skill.id],
    policies: [policy.id],
    tools,
  })
  const parts = ctx.builder.engine.agents.get(user.id)!.parts!
  expect(parts.map((pin) => [pin.kind, pin.version])).toEqual([
    ["agent", 1],
    ["prompt", 1],
    ["skill", 1],
    ["policy", 1],
  ])

  await ctx.builder.registry.update(prompt.id, item({ kind: "prompt", name: "intro", spec: { body: "New prompt." } }))
  await ctx.builder.registry.update(
    skill.id,
    item({ kind: "skill", name: "guide", description: "New skill.", spec: { body: "New body." } }),
  )
  await ctx.builder.registry.update(
    policy.id,
    item({ kind: "policy", name: "rules", spec: { rules: { "*": "deny" } } }),
  )
  expect(
    await ctx.builder.agents.update(
      user.id,
      spec({
        name: "assistant",
        prompt: "New base.",
        prompts: [prompt.id],
        skills: [skill.id],
        policies: [policy.id],
      }),
      adminActor,
    ),
  ).toHaveProperty("spec")

  const store = ctx.builder.engine.store
  const checkpoint = {
    messages: [{ role: "user" as const, content: "resume" }],
    steps: 0,
    toolCalls: 0,
    toolErrors: 0,
    usage: { input: 0, output: 0, total: 0, cached: 0, cost: 0 },
  }
  await store.create({
    id: "run_pinned_parts",
    task: "resume",
    agentID: user.id,
    agent: "assistant",
    model: "scripted",
    owner: "proc_dead",
    parts,
  })
  await store.checkpoint("run_pinned_parts", checkpoint)
  const recovered = await ctx.builder.engine.recover({ resume: true })
  expect(recovered.resumed).toContain("run_pinned_parts")
  await new Promise<void>((resolve) => {
    void ctx.builder.engine.subscribe("run_pinned_parts", 0, (event) => {
      if (event.type === "run.finished") resolve()
    })
  })
  const events = await store.events("run_pinned_parts")
  expect(events.find((event) => event.type === "tool.finished" && event.tool === "get_current_time")).toMatchObject({
    isError: false,
    approval: "allowed",
  })
  const skillResult = events.find((event) => event.type === "tool.finished" && event.tool === "skill" && !event.isError)
  expect(skillResult?.type === "tool.finished" && skillResult.output).toContain("Old body.")
  expect(skillResult?.type === "tool.finished" && skillResult.output).not.toContain("New body.")
})

test("recovery refuses part pins whose version or hash does not match", async () => {
  await using ctx = await setup()
  const prompt = await created(ctx.builder, { kind: "prompt", name: "intro", spec: { body: "Hi." } })
  const user = await agent(ctx.builder, { name: "assistant", prompts: [prompt.id] })
  const parts = ctx.builder.engine.agents.get(user.id)!.parts!
  const store = ctx.builder.engine.store
  const checkpoint = {
    messages: [{ role: "user" as const, content: "resume" }],
    steps: 0,
    toolCalls: 0,
    toolErrors: 0,
    usage: { input: 0, output: 0, total: 0, cached: 0, cost: 0 },
  }
  const orphan = async (id: string, changed: typeof parts) => {
    await store.create({
      id,
      task: "resume",
      agentID: user.id,
      agent: "assistant",
      model: "scripted",
      owner: "proc_dead",
      parts: changed,
    })
    await store.checkpoint(id, checkpoint)
  }
  await orphan("run_bad_hash", [{ ...parts[0]! }, { ...parts[1]!, hash: "0".repeat(64) }])
  await orphan("run_bad_version", [{ ...parts[0]! }, { ...parts[1]!, version: 99 }])
  const recovered = await ctx.builder.engine.recover({ resume: true })
  expect(recovered.refused).toEqual(
    expect.arrayContaining([
      {
        runID: "run_bad_hash",
        errors: [{ path: ["parts", 1, "hash"], message: expect.stringContaining("incompatible") }],
      },
      {
        runID: "run_bad_version",
        errors: [{ path: ["parts", 1, "version"], message: expect.stringContaining("no published version 99") }],
      },
    ]),
  )
})

describe("skill files", () => {
  const upload = async (format: "docx" | "pdf" | "xlsx", name = `travel-policy.${format}`) => ({
    name,
    contentType: "application/octet-stream",
    bytes: await document(format),
  })

  test("an uploaded document is kept as is, and the agent reads its text through the skill tool", async () => {
    const files = FileStore.memory()
    await using ctx = await setup({ files })
    const skill = await created(ctx.builder, {
      kind: "skill",
      name: "travel-policy",
      description: "Travel policy documents.",
      spec: { body: "Read the policy." },
    })
    const bytes = await document("docx")
    const saved = await ctx.builder.registry.upload(skill.id, {
      name: "travel-policy.docx",
      contentType: "application/octet-stream",
      bytes,
    })
    if (!saved || !("file" in saved)) throw new Error(JSON.stringify(saved))
    expect(saved.file.name).toBe("travel-policy.docx")
    expect(saved.file.chars).toBeGreaterThan(0)
    const downloaded = await ctx.builder.registry.download(skill.id, saved.file.id)
    expect(new Uint8Array(await downloaded!.blob.arrayBuffer())).toEqual(bytes)
    expect(await ctx.builder.registry.fileText(skill.id, saved.file.id)).toContain("Economy under 6 hours.")

    const booker = await agent(ctx.builder, { name: "booker", skills: [skill.id] })
    const compiled = ctx.builder.engine.agents.get(booker.id)!
    expect(compiled.prompt).toContain("- travel-policy: Travel policy documents. (files: travel-policy.docx)")
    const tool = compiled.tools.find((candidate) => candidate.name === "skill")!
    const text = await tool.execute(
      { name: "travel-policy", file: "travel-policy.docx" },
      { runID: "r", callID: "c", step: 1 },
    )
    expect(text).toContain("3000000 VND")

    // Editing the skill keeps its files; removing the skill removes them from the store.
    await ctx.builder.registry.update(
      skill.id,
      item({
        kind: "skill",
        name: "travel-policy",
        description: "Travel policy documents.",
        spec: { body: "New." },
      }),
    )
    expect(ctx.builder.registry.get(skill.id)).toMatchObject({ spec: { body: "New.", files: [{ id: saved.file.id }] } })
    await ctx.builder.agents.remove(booker.id, adminActor)
    expect(await ctx.builder.registry.remove(skill.id)).toBe(true)
    expect(await files.get(`skills/${skill.id}/${saved.file.id}/original`)).toBeUndefined()
  })

  test("a file can be removed, names are unique per skill, and unreadable files are stored nowhere", async () => {
    await using ctx = await setup()
    const skill = await created(ctx.builder, {
      kind: "skill",
      name: "travel-policy",
      description: "Travel policy documents.",
      spec: { body: "Read the attached policy." },
    })
    const pdf = await ctx.builder.registry.upload(skill.id, await upload("pdf"))
    if (!pdf || !("file" in pdf)) throw new Error(JSON.stringify(pdf))
    expect(await ctx.builder.registry.upload(skill.id, await upload("pdf"))).toEqual({
      errors: [{ path: ["name"], message: "The skill already has a file named 'travel-policy.pdf'" }],
    })
    const broken = { name: "scan.pdf", contentType: "application/pdf", bytes: new Uint8Array([1, 2, 3]) }
    expect(await ctx.builder.registry.upload(skill.id, broken)).toMatchObject({ errors: [{ path: ["file"] }] })
    expect(await ctx.builder.registry.removeFile(skill.id, pdf.file.id)).toBe(true)
    expect(ctx.builder.registry.get(skill.id)).toMatchObject({ spec: { files: [] } })
    expect(await ctx.builder.registry.removeFile(skill.id, pdf.file.id)).toBe(false)
    const policy = await created(ctx.builder, { kind: "policy", name: "p", spec: { rules: {} } })
    expect(await ctx.builder.registry.upload(policy.id, await upload("xlsx"))).toBeUndefined()
  })

  test("a file's blob is content-addressed and kept while any version references it", async () => {
    const files = FileStore.memory()
    await using ctx = await setup({ files })
    const skill = await created(ctx.builder, {
      kind: "skill",
      name: "travel-policy",
      description: "Travel policy documents.",
      spec: { body: "Read the policy." },
      changelog: "Initial",
    })
    expect(await ctx.registry.versions(skill.id)).toMatchObject([
      { version: 1, changelog: "Initial", author: "system" },
    ])

    const uploaded = await ctx.builder.registry.upload(skill.id, await upload("docx"))
    if (!uploaded || !("file" in uploaded)) throw new Error(JSON.stringify(uploaded))
    const file = uploaded.file
    const hash = Hash.file(file)
    const [originalKey, textKey] = FileStore.contentKeys(hash)
    expect(hash).toBe(Hash.sha256(file))
    expect((await files.get(originalKey))?.size).toBe(file.size)
    expect(await (await files.get(textKey))!.text()).toContain("Economy under 6 hours.")
    expect(await files.get(`skills/${skill.id}/${file.id}/original`)).toBeUndefined()

    // Upload publishes the version that lists the file's id, name, size and content hash.
    const uploadedVersion = await ctx.registry.version(skill.id, 2)
    expect(uploadedVersion?.spec.files).toEqual([file])
    expect(uploadedVersion?.spec.files).toMatchObject([{ id: file.id, name: file.name, size: file.size }])
    expect(Hash.file((uploadedVersion!.spec.files as Registry.SkillFile[])[0]!)).toBe(hash)

    // Removing it from the current item publishes a new version but keeps the blob an older version references.
    expect(await ctx.builder.registry.removeFile(skill.id, file.id)).toBe(true)
    expect(ctx.builder.registry.get(skill.id)).toMatchObject({ spec: { files: [] } })
    expect((await ctx.registry.version(skill.id, 3))?.spec.files).toEqual([])
    expect((await ctx.registry.version(skill.id, 2))?.spec.files).toEqual([file])
    expect(await files.get(originalKey)).toBeDefined()
    expect(await files.get(textKey)).toBeDefined()
    expect(await ctx.builder.registry.fileText(skill.id, file.id)).toBeUndefined()
    expect(await ctx.builder.registry.download(skill.id, file.id)).toBeUndefined()

    // Removing the whole skill removes its versions, so nothing references the blob anymore.
    expect(await ctx.builder.registry.remove(skill.id)).toBe(true)
    expect(await files.get(originalKey)).toBeUndefined()
    expect(await files.get(textKey)).toBeUndefined()
  })

  test("body saves publish versions with their changelog and keep files on the item", async () => {
    await using ctx = await setup()
    const skill = await created(ctx.builder, {
      kind: "skill",
      name: "travel-policy",
      description: "Travel policy documents.",
      spec: { body: "One." },
    })
    const pdf = await ctx.builder.registry.upload(skill.id, await upload("pdf"))
    if (!pdf || !("file" in pdf)) throw new Error(JSON.stringify(pdf))
    const saved = await ctx.builder.registry.update(
      skill.id,
      item({
        kind: "skill",
        name: "travel-policy",
        description: "Travel policy documents.",
        spec: { body: "Two." },
        changelog: "Rewrite body",
      }),
    )
    expect(saved).toMatchObject({ item: { spec: { body: "Two.", files: [pdf.file] } } })
    expect(saved && "item" in saved && saved.item).not.toHaveProperty("changelog")
    const versions = await ctx.registry.versions(skill.id)
    expect(versions.map((version) => version.version)).toEqual([1, 2, 3])
    expect(versions[2]).toMatchObject({ changelog: "Rewrite body", author: "system" })
    expect(versions[2]?.spec).toMatchObject({ body: "Two.", files: [pdf.file] })
    expect(versions[1]?.spec).toMatchObject({ body: "One.", files: [pdf.file] })
  })

  test("legacy skill-scoped file keys migrate to content-addressed keys referenced from version 1", async () => {
    const registry = RegistryStore.memory()
    const files = FileStore.memory()
    const now = new Date().toISOString()
    const bytes = new TextEncoder().encode("Legacy policy text.")
    const text = "Legacy policy text."
    const file = Registry.SkillFile.parse({
      id: Id.create("file"),
      name: "legacy-policy.pdf",
      contentType: "text/plain",
      size: bytes.byteLength,
      chars: text.length,
      uploadedAt: now,
    })
    const skill = Registry.Item.parse({
      id: Id.create("skill"),
      kind: "skill",
      name: "legacy-policy",
      description: "Read first",
      spec: { body: "Old body.", files: [file] },
      createdAt: now,
      updatedAt: now,
    })
    if (skill.kind !== "skill") throw new Error("Expected a skill")
    await registry.create(skill)
    const version = await registry.publish(skill.id, { author: "system", changelog: "Initial" })
    await registry.promote(skill.id, "production", 1, { actor: "system" })
    const [oldOriginal, oldText] = FileStore.legacyKeys(skill.id, file.id)
    await files.put(oldOriginal, bytes, file.contentType)
    await files.put(oldText, text, "text/plain; charset=utf-8")

    await using ctx = await setup({ registry, files })
    const [originalKey, textKey] = FileStore.contentKeys(Hash.file(file))
    expect(await files.get(oldOriginal)).toBeUndefined()
    expect(await files.get(oldText)).toBeUndefined()
    expect(new Uint8Array(await (await files.get(originalKey))!.arrayBuffer())).toEqual(bytes)
    expect(await (await files.get(textKey))!.text()).toBe(text)
    expect(await registry.version(skill.id, 1)).toEqual(version)
    expect((await ctx.builder.registry.download(skill.id, file.id))?.file).toEqual(file)
    expect(await ctx.builder.registry.fileText(skill.id, file.id)).toBe(text)

    const reader = await agent(ctx.builder, { name: "legacy-reader", skills: [skill.id] })
    const skillTool = ctx.builder.engine.agents.get(reader.id)!.tools.find((tool) => tool.name === "skill")!
    expect(
      await skillTool.execute(
        { name: "legacy-policy", file: "legacy-policy.pdf" },
        { runID: "r", callID: "c", step: 1 },
      ),
    ).toContain(text)
  })
})

describe("version history", () => {
  const author = (id = "usr_00000000-0000-7000-8000-000000000001"): Auth.Actor => ({
    id: id as Auth.Actor["id"],
    email: "author@example.com",
    name: "Author",
    role: "admin",
  })

  test("registry saves publish versions with author and changelog, skip unchanged content, and diff snapshots", async () => {
    await using ctx = await setup()
    const persona = author()
    const createdPrompt = await ctx.builder.registry.create(
      item({ kind: "prompt", name: "tone", spec: { body: "Be brief." }, changelog: "Initial" }),
      persona,
    )
    if (!("item" in createdPrompt)) throw new Error(JSON.stringify(createdPrompt))
    const prompt = createdPrompt.item
    expect(prompt).not.toHaveProperty("changelog")
    const firstVersions = (await ctx.builder.registry.versions(prompt.id))!
    expect(firstVersions).toEqual([
      {
        itemID: prompt.id,
        version: 1,
        hash: Hash.item(prompt),
        changelog: "Initial",
        author: persona.id,
        createdAt: expect.any(String),
      },
    ])
    expect(await ctx.builder.registry.version(prompt.id, 1)).toEqual({
      ...firstVersions[0]!,
      spec: { body: "Be brief." },
    })
    expect(await ctx.builder.registry.version(prompt.id, 2)).toBeUndefined()

    // An unchanged save keeps the latest version as is; metadata edits with the same hash publish nothing new.
    const same = await ctx.builder.registry.update(
      prompt.id,
      item({ kind: "prompt", name: "tone", spec: { body: "Be brief." }, changelog: "Again" }),
      author("usr_00000000-0000-7000-8000-000000000002"),
    )
    expect(same).toMatchObject({ item: { name: "tone", spec: { body: "Be brief." } } })
    expect(await ctx.builder.registry.versions(prompt.id)).toEqual(firstVersions)
    const renamed = await ctx.builder.registry.update(
      prompt.id,
      item({ kind: "prompt", name: "voice", spec: { body: "Be brief." } }),
    )
    expect(renamed).toMatchObject({ item: { name: "voice", spec: { body: "Be brief." } } })
    expect(await ctx.builder.registry.versions(prompt.id)).toEqual(firstVersions)

    const updated = await ctx.builder.registry.update(
      prompt.id,
      item({ kind: "prompt", name: "voice", spec: { body: "Be kind." }, changelog: "Rewrite" }),
    )
    expect(updated).toMatchObject({ item: { spec: { body: "Be kind." } } })
    const secondVersions = (await ctx.builder.registry.versions(prompt.id))!
    expect(secondVersions.map((entry) => entry.version)).toEqual([1, 2])
    expect(secondVersions[1]).toMatchObject({
      hash: Hash.sha256({ body: "Be kind." }),
      changelog: "Rewrite",
      author: "system",
    })
    await ctx.builder.registry.update(
      prompt.id,
      item({ kind: "prompt", name: "voice", spec: { body: "Be kind." }, changelog: "No-op" }),
    )
    expect(await ctx.builder.registry.versions(prompt.id)).toEqual(secondVersions)
    expect(await ctx.builder.registry.version(prompt.id, 2)).toEqual({
      ...secondVersions[1]!,
      spec: { body: "Be kind." },
    })
    expect(await ctx.builder.registry.diff(prompt.id, 1, 2)).toEqual({
      fields: [{ path: "body", before: "Be brief.", after: "Be kind." }],
      files: [],
    })
    expect(await ctx.builder.registry.versions("prm_00000000-0000-7000-8000-000000000099")).toBeUndefined()
    expect(await ctx.builder.registry.version(prompt.id, 99)).toBeUndefined()
    expect(await ctx.builder.registry.diff(prompt.id, 1, 99)).toBeUndefined()

    const policy = await created(ctx.builder, {
      kind: "policy",
      name: "base",
      spec: { rules: { "*": "ask" }, noRemember: [] },
      changelog: "Policy v1",
    })
    await ctx.builder.registry.update(
      policy.id,
      item({ kind: "policy", name: "base", spec: { rules: { "*": "deny" }, noRemember: ["write_file"] } }),
    )
    const policyVersions = (await ctx.builder.registry.versions(policy.id))!
    expect(policyVersions.map((entry) => entry.version)).toEqual([1, 2])
    expect(policyVersions[0]).toMatchObject({ changelog: "Policy v1", author: "system" })
    expect(await ctx.builder.registry.version(policy.id, 1)).toMatchObject({
      spec: { rules: { "*": "ask" }, noRemember: [] },
    })
    const policyDiff = await ctx.builder.registry.diff(policy.id, 1, 2)
    expect(policyDiff?.files).toEqual([])
    expect(policyDiff?.fields).toEqual([
      { path: "noRemember", before: [], after: undefined },
      { path: "noRemember[0]", before: undefined, after: "write_file" },
      { path: "rules.*", before: "ask", after: "deny" },
    ])
  })

  test("skill body saves and file changes publish versions, and diffs report fields and files", async () => {
    await using ctx = await setup()
    const skill = await created(ctx.builder, {
      kind: "skill",
      name: "travel-policy",
      description: "Read first",
      spec: { body: "Old body." },
      changelog: "Initial",
    })
    const firstVersions = (await ctx.builder.registry.versions(skill.id))!
    expect(firstVersions[0]).toMatchObject({
      version: 1,
      hash: Hash.item(skill),
      changelog: "Initial",
    })
    const pdf = await ctx.builder.registry.upload(skill.id, {
      name: "policy.pdf",
      contentType: "application/pdf",
      bytes: await document("pdf"),
    })
    if (!pdf || !("file" in pdf)) throw new Error(JSON.stringify(pdf))
    expect((await ctx.builder.registry.versions(skill.id))?.map((entry) => entry.version)).toEqual([1, 2])
    expect((await ctx.builder.registry.version(skill.id, 2))?.spec).toEqual({
      description: "Read first",
      body: "Old body.",
      files: [pdf.file],
    })
    expect(await ctx.builder.registry.diff(skill.id, 1, 2)).toEqual({
      fields: [],
      files: [{ name: "policy.pdf", before: null, after: Hash.file(pdf.file) }],
    })

    await ctx.builder.registry.update(
      skill.id,
      item({
        kind: "skill",
        name: "travel-policy",
        description: "Read second",
        spec: { body: "New body." },
        changelog: "Rewrite",
      }),
    )
    expect((await ctx.builder.registry.version(skill.id, 3))?.spec).toEqual({
      description: "Read second",
      body: "New body.",
      files: [pdf.file],
    })
    expect(await ctx.builder.registry.diff(skill.id, 2, 3)).toEqual({
      fields: [
        { path: "body", before: "Old body.", after: "New body." },
        { path: "description", before: "Read first", after: "Read second" },
      ],
      files: [],
    })
    expect(await ctx.builder.registry.removeFile(skill.id, pdf.file.id)).toBe(true)
    expect((await ctx.builder.registry.version(skill.id, 4))?.spec).toEqual({
      description: "Read second",
      body: "New body.",
      files: [],
    })
  })

  test("MCP saves stay unversioned and expose no history", async () => {
    await using remote = httpMcp()
    const registry = RegistryStore.memory()
    await using ctx = await setup({ registry })
    const server = await created(ctx.builder, {
      kind: "mcp",
      name: "remote",
      spec: { prefix: "remote", transport: { type: "http", url: remote.url, headers: {} } },
      changelog: "Ignored",
    })
    expect(server).not.toHaveProperty("changelog")
    expect(await ctx.builder.registry.versions(server.id)).toEqual([])
    expect(await ctx.builder.registry.version(server.id, 1)).toBeUndefined()
    expect(await ctx.builder.registry.diff(server.id, 1, 2)).toBeUndefined()
    expect(await registry.versions(server.id)).toEqual([])
    const updated = await ctx.builder.registry.update(
      server.id,
      item({
        kind: "mcp",
        name: "renamed",
        spec: { prefix: "remote", transport: { type: "http", url: remote.url, headers: {} } },
        changelog: "Still ignored",
      }),
    )
    expect(updated).toMatchObject({ item: { name: "renamed" } })
    if (updated && "item" in updated) expect(updated.item).not.toHaveProperty("changelog")
    expect(await registry.versions(server.id)).toEqual([])
  })

  test("agent saves publish versions with author and changelog, skip unchanged specs, and diff snapshots", async () => {
    await using ctx = await setup()
    const persona = author()
    const saved = await ctx.builder.agents.create(
      spec({ name: "worker", prompt: "First.", changelog: "Initial" }),
      persona,
    )
    if (!("spec" in saved)) throw new Error(JSON.stringify(saved))
    const worker = saved.spec
    expect(worker).not.toHaveProperty("changelog")
    const versions = (await ctx.builder.agents.versions(worker.id))!
    expect(versions).toEqual([
      {
        agentID: worker.id,
        version: 1,
        hash: Hash.agent(worker),
        changelog: "Initial",
        author: persona.id,
        createdAt: expect.any(String),
      },
    ])
    expect(await ctx.builder.agents.version(worker.id, 1)).toEqual({ ...versions[0]!, spec: worker })
    expect(await ctx.builder.agents.version(worker.id, 99)).toBeUndefined()

    const same = await ctx.builder.agents.update(
      worker.id,
      spec({ name: "worker", prompt: "First.", changelog: "Again" }),
      author("usr_00000000-0000-7000-8000-000000000002"),
    )
    expect(same).toMatchObject({ spec: { prompt: "First." } })
    expect(await ctx.builder.agents.versions(worker.id)).toEqual(versions)

    await ctx.builder.agents.update(
      worker.id,
      spec({ name: "worker", prompt: "Second.", changelog: "Rewrite" }),
      persona,
    )
    const updatedVersions = (await ctx.builder.agents.versions(worker.id))!
    expect(updatedVersions.map((entry) => entry.version)).toEqual([1, 2])
    expect(updatedVersions[1]).toMatchObject({
      hash: Hash.sha256({ ...worker, prompt: "Second." }),
      changelog: "Rewrite",
      author: persona.id,
    })
    expect(await ctx.builder.agents.version(worker.id, 2)).toMatchObject({ spec: { prompt: "Second." } })
    expect(await ctx.builder.agents.diff(worker.id, 1, 2)).toEqual({
      fields: [{ path: "prompt", before: "First.", after: "Second." }],
      files: [],
    })
    expect(await ctx.builder.agents.versions("agt_00000000-0000-7000-8000-000000000099")).toBeUndefined()
    expect(await ctx.builder.agents.diff(worker.id, 1, 99)).toBeUndefined()
  })

  test("with registry.autoPromote on, agents keep resolving the newest published content", async () => {
    await using ctx = await setup()
    expect(ctx.builder.settings.get().registry.autoPromote).toBe(true)
    const voice = await created(ctx.builder, {
      kind: "prompt",
      name: "voice",
      spec: { body: "First." },
    })
    const worker = await agent(ctx.builder, { name: "worker", prompts: [voice.id] })
    expect(ctx.builder.engine.agents.get(worker.id)?.prompt).toContain("First.")
    await ctx.builder.registry.update(
      voice.id,
      item({ kind: "prompt", name: "voice", spec: { body: "Second." }, changelog: "Change" }),
    )
    expect(ctx.builder.engine.agents.get(worker.id)?.prompt).toContain("Second.")
    expect((await ctx.builder.registry.versions(voice.id))?.map((entry) => entry.version)).toEqual([1, 2])
    const updated = await ctx.builder.agents.update(
      worker.id,
      spec({ name: "worker", prompts: [voice.id], prompt: "Own prompt", changelog: "Agent v2" }),
      author(),
    )
    expect(updated).toMatchObject({ spec: { prompt: "Own prompt" } })
    expect(ctx.builder.engine.agents.get(worker.id)?.prompt).toContain("Own prompt")
    expect((await ctx.builder.agents.versions(worker.id))?.map((entry) => entry.version)).toEqual([1, 2])
  })

  test("agent drafts preview without changing the live version until publish and promote", async () => {
    await using ctx = await setup()
    const saved = await agent(ctx.builder, {
      name: "writer",
      prompt: "First.",
      limits: { maxSteps: 2 },
    })
    expect(await ctx.builder.agents.draft(saved.id)).toMatchObject({
      revision: 1,
      spec: { prompt: "First." },
      labels: { latest: 1, production: 1 },
      errors: [],
    })

    const drafted = await ctx.builder.agents.saveDraft(
      saved.id,
      AgentSpec.SaveDraftInput.parse({ name: "writer", prompt: "Second.", limits: { maxSteps: 7 } }),
    )
    expect(drafted).toMatchObject({
      draft: { revision: 2, spec: { prompt: "Second." }, labels: { latest: 1, production: 1 } },
    })
    expect((await ctx.builder.agents.versions(saved.id))?.map((entry) => entry.version)).toEqual([1])
    expect(ctx.builder.agents.get(saved.id)?.spec.prompt).toBe("Second.")
    expect(ctx.builder.agents.get(saved.id)?.effective?.maxSteps).toEqual({ value: 7, source: "agent" })
    // Studio's preview compiles the draft; the live registry still serves published version 1.
    expect(ctx.builder.engine.agents.get(saved.id)?.prompt).toBe("First.")
    expect(ctx.builder.engine.agents.get(saved.id)?.maxSteps).toBe(2)

    const stale = await ctx.builder.agents.saveDraft(
      saved.id,
      AgentSpec.SaveDraftInput.parse({ name: "writer", prompt: "Stale", expectedRevision: 1 }),
    )
    expect(stale).toMatchObject({ conflict: { current: { revision: 2, spec: { prompt: "Second." } } } })

    const published = await ctx.builder.agents.publish(saved.id, { changelog: "Second release" })
    expect(published).toMatchObject({
      version: { agentID: saved.id, version: 2, changelog: "Second release", spec: { prompt: "Second." } },
    })
    expect((await ctx.builder.agents.draft(saved.id))?.labels).toEqual({ latest: 2, production: 2 })
    expect(ctx.builder.engine.agents.get(saved.id)?.prompt).toBe("Second.")
    expect(ctx.builder.engine.agents.get(saved.id)?.maxSteps).toBe(7)

    const settings = ctx.builder.settings.get()
    await ctx.builder.settings.update({
      ...settings,
      registry: { ...settings.registry, autoPromote: false },
    })
    expect(
      await ctx.builder.agents.saveDraft(
        saved.id,
        AgentSpec.SaveDraftInput.parse({ name: "writer", prompt: "Third." }),
      ),
    ).toHaveProperty("draft")
    const staged = await ctx.builder.agents.publish(saved.id, {})
    expect(staged).toMatchObject({ version: { version: 3, spec: { prompt: "Third." } } })
    expect((await ctx.builder.agents.draft(saved.id))?.labels).toEqual({ latest: 3, production: 2 })
    expect(ctx.builder.engine.agents.get(saved.id)?.prompt).toBe("Second.")
    expect(await ctx.builder.agents.promote(saved.id, "production", { version: 3 })).toEqual({
      label: "production",
      version: 3,
    })
    expect(ctx.builder.engine.agents.get(saved.id)?.prompt).toBe("Third.")
  })

  test("subagent refs resolve by label or exact version and dependents compile per version", async () => {
    await using ctx = await setup()
    const child = await agent(ctx.builder, { name: "child", mode: "subagent" })
    const pinned = await agent(ctx.builder, {
      name: "pinned",
      subagents: [{ agent: child.id, version: 1 }],
    })
    const follower = await agent(ctx.builder, { name: "follower", subagents: [child.id] })
    expect(ctx.builder.engine.agents.get(pinned.id)?.subagents).toEqual([child.id])
    expect(ctx.builder.engine.agents.get(follower.id)?.subagents).toEqual([child.id])

    expect(
      await ctx.builder.agents.saveDraft(
        pinned.id,
        AgentSpec.SaveDraftInput.parse({
          name: "pinned",
          subagents: [{ agent: child.id, label: "staging" }],
        }),
      ),
    ).toMatchObject({ errors: [{ path: ["subagents", 0], message: expect.stringContaining("staging") }] })
    expect(
      await ctx.builder.agents.saveDraft(
        pinned.id,
        AgentSpec.SaveDraftInput.parse({ name: "pinned", subagents: [{ agent: child.id, version: 9 }] }),
      ),
    ).toMatchObject({ errors: [{ path: ["subagents", 0], message: expect.stringContaining("9") }] })

    expect(
      await ctx.builder.agents.saveDraft(child.id, AgentSpec.SaveDraftInput.parse({ name: "child", mode: "primary" })),
    ).toHaveProperty("draft")
    expect(ctx.builder.engine.agents.get(child.id)?.mode).toBe("subagent")
    // A dependent following production blocks the publish, but an exact-version pin does not.
    expect(await ctx.builder.agents.publish(child.id, {})).toHaveProperty("errors")
    expect((await ctx.builder.agents.versions(child.id))?.map((entry) => entry.version)).toEqual([1])
    expect(await ctx.builder.agents.remove(follower.id)).toBe(true)
    expect(await ctx.builder.agents.publish(child.id, {})).toMatchObject({ version: { version: 2 } })
    expect((await ctx.builder.agents.draft(child.id))?.labels).toEqual({ latest: 2, production: 2 })
    expect(ctx.builder.engine.agents.get(child.id)?.mode).toBe("primary")
    expect(ctx.builder.agents.get(pinned.id)?.errors).toEqual([])
    expect(ctx.builder.engine.agents.get(pinned.id)?.subagents).toEqual([child.id])

    expect(await ctx.builder.agents.create(spec({ name: "later", subagents: [child.id] }))).toMatchObject({
      errors: [{ path: ["subagents", 0] }],
    })
    expect(
      await ctx.builder.agents.create(spec({ name: "later-pinned", subagents: [{ agent: child.id, version: 2 }] })),
    ).toMatchObject({ errors: [{ path: ["subagents", 0] }] })
  })

  test("promoting a label checks the dependents that follow it", async () => {
    await using ctx = await setup()
    const child = await agent(ctx.builder, { name: "child", mode: "subagent" })
    await agent(ctx.builder, { name: "follower", subagents: [child.id] })
    const settings = ctx.builder.settings.get()
    await ctx.builder.settings.update({
      ...settings,
      registry: { ...settings.registry, autoPromote: false },
    })
    expect(
      await ctx.builder.agents.saveDraft(child.id, AgentSpec.SaveDraftInput.parse({ name: "child", mode: "primary" })),
    ).toHaveProperty("draft")
    expect(await ctx.builder.agents.publish(child.id, {})).toMatchObject({ version: { version: 2 } })
    expect((await ctx.builder.agents.draft(child.id))?.labels).toEqual({ latest: 2, production: 1 })
    expect(ctx.builder.engine.agents.get(child.id)?.mode).toBe("subagent")

    expect(await ctx.builder.agents.promote(child.id, "production", { version: 2 })).toHaveProperty("errors")
    expect((await ctx.builder.agents.draft(child.id))?.labels).toEqual({ latest: 2, production: 1 })
    expect(ctx.builder.engine.agents.get(child.id)?.mode).toBe("subagent")
    // A label nobody follows can still move.
    expect(await ctx.builder.agents.promote(child.id, "staging", { version: 2 })).toEqual({
      label: "staging",
      version: 2,
    })
  })

  test("sessions pin the agent version and policies while other parts follow labels", async () => {
    await using ctx = await setup({
      script: [{ text: "One." }, { text: "Two." }, { text: "By version." }, { text: "By label." }, { text: "Fresh." }],
    })
    const voice = await created(ctx.builder, { kind: "prompt", name: "voice", spec: { body: "Voice one." } })
    const policy = await created(ctx.builder, {
      kind: "policy",
      name: "rules",
      spec: { rules: { "*": "allow" } },
    })
    const writer = await agent(ctx.builder, {
      name: "writer",
      prompt: "Own one.",
      prompts: [voice.id],
      policies: [{ policy: policy.id, label: "production" }],
    })
    const session = await ctx.builder.engine.createSession()
    expect(session).toMatchObject({
      agentID: writer.id,
      agentVersion: 1,
      policyPins: [{ kind: "policy", id: policy.id, version: 1, hash: Hash.item(policy) }],
    })

    const first = await ctx.builder.engine.run({ task: "first", sessionID: session.id })
    expect(first.status).toBe("completed")
    expect(ctx.scripted.requests[0]!.messages[0]!.content).toContain("Own one.")
    expect(ctx.scripted.requests[0]!.messages[0]!.content).toContain("Voice one.")
    expect((await ctx.builder.engine.store.get(first.runID))?.parts?.map((pin) => [pin.kind, pin.version])).toEqual([
      ["agent", 1],
      ["prompt", 1],
      ["policy", 1],
    ])

    await ctx.builder.registry.update(
      voice.id,
      item({ kind: "prompt", name: "voice", spec: { body: "Voice two." }, changelog: "Second voice" }),
    )
    await ctx.builder.registry.update(
      policy.id,
      item({ kind: "policy", name: "rules", spec: { rules: { "*": "deny" } }, changelog: "Deny by default" }),
    )
    expect(
      await ctx.builder.agents.update(
        writer.id,
        spec({
          name: "writer",
          prompt: "Own two.",
          prompts: [voice.id],
          policies: [{ policy: policy.id, label: "production" }],
          changelog: "Second agent",
        }),
      ),
    ).toHaveProperty("spec")
    expect(await ctx.builder.agents.promote(writer.id, "staging", { version: 1 })).toEqual({
      label: "staging",
      version: 1,
    })

    const second = await ctx.builder.engine.run({ task: "second", sessionID: session.id })
    expect(second.status).toBe("completed")
    expect(ctx.scripted.requests[1]!.messages[0]!.content).toContain("Own one.")
    expect(ctx.scripted.requests[1]!.messages[0]!.content).toContain("Voice two.")
    expect(ctx.scripted.requests[1]!.messages[0]!.content).not.toContain("Own two.")
    expect((await ctx.builder.engine.store.get(second.runID))?.parts?.map((pin) => [pin.kind, pin.version])).toEqual([
      ["agent", 1],
      ["prompt", 2],
      ["policy", 1],
    ])

    const byVersion = await ctx.builder.engine.run({ task: "version", agentID: writer.id, version: 1 })
    expect(byVersion.status).toBe("completed")
    expect(ctx.scripted.requests[2]!.messages[0]!.content).toContain("Own one.")
    expect((await ctx.builder.engine.store.get(byVersion.runID))?.parts?.map((pin) => [pin.kind, pin.version])).toEqual(
      [
        ["agent", 1],
        ["prompt", 2],
        ["policy", 2],
      ],
    )

    const byLabel = await ctx.builder.engine.run({ task: "label", agentID: writer.id, label: "staging" })
    expect(byLabel.status).toBe("completed")
    expect(ctx.scripted.requests[3]!.messages[0]!.content).toContain("Own one.")
    expect((await ctx.builder.engine.store.get(byLabel.runID))?.parts?.map((pin) => [pin.kind, pin.version])).toEqual([
      ["agent", 1],
      ["prompt", 2],
      ["policy", 2],
    ])

    const fresh = await ctx.builder.engine.createSession({ agentID: writer.id })
    expect(fresh).toMatchObject({ agentVersion: 2, policyPins: [{ kind: "policy", version: 2 }] })
    const freshRun = await ctx.builder.engine.run({ task: "fresh", sessionID: fresh.id })
    expect(freshRun.status).toBe("completed")
    expect(ctx.scripted.requests[4]!.messages[0]!.content).toContain("Own two.")
    expect(ctx.scripted.requests[4]!.messages[0]!.content).toContain("Voice two.")
    expect((await ctx.builder.engine.store.get(freshRun.runID))?.parts?.map((pin) => [pin.kind, pin.version])).toEqual([
      ["agent", 2],
      ["prompt", 2],
      ["policy", 2],
    ])
  })

  test("a session keeps its pinned policy rules after a policy promotion", async () => {
    await using ctx = await setup({
      script: [
        { calls: [{ name: "get_current_time", arguments: {} }] },
        { text: "Old allowed." },
        { calls: [{ name: "get_current_time", arguments: {} }] },
        { text: "New denied." },
      ],
    })
    const clock = await publishNative(ctx.builder, { name: "clock", tools: ["get_current_time"] })
    const policy = await created(ctx.builder, {
      kind: "policy",
      name: "rules",
      spec: { rules: { get_current_time: "allow" } },
    })
    const worker = await agent(ctx.builder, {
      name: "worker",
      prompt: "Clock.",
      tools: [{ toolbox: clock.id, version: clock.version }],
      policies: [{ policy: policy.id, label: "production" }],
    })
    const session = await ctx.builder.engine.createSession({ agentID: worker.id })
    await ctx.builder.registry.update(
      policy.id,
      item({ kind: "policy", name: "rules", spec: { rules: { get_current_time: "deny" } }, changelog: "Deny" }),
    )
    const oldRun = await ctx.builder.engine.run({ task: "old", sessionID: session.id })
    expect(oldRun.status).toBe("completed")
    const oldEvents = await ctx.builder.engine.store.events(oldRun.runID)
    expect(
      oldEvents.find((event) => event.type === "tool.finished" && event.tool === "get_current_time"),
    ).toMatchObject({ isError: false, approval: "allowed" })
    const newRun = await ctx.builder.engine.run({ task: "new", agentID: worker.id })
    expect(newRun.status).toBe("completed")
    const newEvents = await ctx.builder.engine.store.events(newRun.runID)
    expect(
      newEvents.find((event) => event.type === "tool.finished" && event.tool === "get_current_time"),
    ).toMatchObject({ isError: true, approval: "denied" })
  })

  test("Studio Test runs the draft while live runs keep production", async () => {
    await using ctx = await setup({ script: [{ text: "Draft run." }, { text: "Live run." }] })
    const writer = await agent(ctx.builder, { name: "writer", prompt: "Published." })
    expect(
      await ctx.builder.agents.saveDraft(
        writer.id,
        AgentSpec.SaveDraftInput.parse({ name: "writer", prompt: "Draft." }),
      ),
    ).toHaveProperty("draft")
    const draft = await ctx.builder.engine.run({ task: "test", agentID: writer.id, draft: true })
    expect(draft.status).toBe("completed")
    expect(ctx.scripted.requests[0]!.messages[0]!.content).toContain("Draft.")
    expect(ctx.builder.engine.agents.get(writer.id)?.prompt).toBe("Published.")
    const live = await ctx.builder.engine.run({ task: "live", agentID: writer.id })
    expect(live.status).toBe("completed")
    expect(ctx.scripted.requests[1]!.messages[0]!.content).toContain("Published.")
  })

  test("part refs resolve through label pointers or exact versions and refuse missing ones", async () => {
    await using ctx = await setup()
    const settings = ctx.builder.settings.get()
    await ctx.builder.settings.update({ ...settings, registry: { ...settings.registry, autoPromote: false } })
    const voice = await created(ctx.builder, { kind: "prompt", name: "voice", spec: { body: "First." } })
    expect(await ctx.builder.agents.create(spec({ name: "bare", prompts: [voice.id] }), adminActor)).toEqual({
      errors: [{ path: ["prompts", 0], message: expect.stringContaining("label 'production'") }],
    })
    expect(
      await ctx.builder.agents.create(spec({ name: "missing", prompts: [{ prompt: voice.id, version: 9 }] }), adminActor),
    ).toEqual({
      errors: [{ path: ["prompts", 0], message: expect.stringContaining("version 9") }],
    })
    expect(
      await ctx.builder.agents.create(spec({ name: "canary", prompts: [{ prompt: voice.id, label: "canary" }] }), adminActor),
    ).toEqual({
      errors: [{ path: ["prompts", 0], message: expect.stringContaining("label 'canary'") }],
    })

    expect(await ctx.builder.registry.promote(voice.id, "production", { version: 1 }, adminActor)).toMatchObject({
      item: { labels: { latest: 1, production: 1 } },
    })
    const follower = await agent(ctx.builder, { name: "follower", prompts: [voice.id] })
    const pinned = await agent(ctx.builder, {
      name: "pinned",
      prompts: [{ prompt: voice.id, version: 1 }],
    })
    await ctx.builder.agents.promote(follower.id, "production", { version: 1 })
    await ctx.builder.agents.promote(pinned.id, "production", { version: 1 })
    expect(ctx.builder.engine.agents.get(follower.id)?.parts).toContainEqual({
      kind: "prompt",
      id: voice.id,
      version: 1,
      label: "production",
      hash: Hash.sha256({ body: "First." }),
    })
    expect(ctx.builder.engine.agents.get(pinned.id)?.parts).toContainEqual({
      kind: "prompt",
      id: voice.id,
      version: 1,
      hash: Hash.sha256({ body: "First." }),
    })
    expect(ctx.builder.engine.agents.get(pinned.id)?.parts?.find((pin) => pin.kind === "prompt")).not.toHaveProperty(
      "label",
    )

    await ctx.builder.registry.update(
      voice.id,
      item({ kind: "prompt", name: "voice", spec: { body: "Second." }, changelog: "Change" }),
    )
    expect(ctx.builder.engine.agents.get(follower.id)?.prompt).toBe("First.")
    expect(ctx.builder.engine.agents.get(pinned.id)?.prompt).toBe("First.")
    expect(ctx.builder.registry.usage(voice.id)?.agents).toContainEqual({
      id: follower.id,
      name: "follower",
      ref: { label: "production" },
      resolvedVersion: 1,
      versionsBehind: 0,
    })

    await ctx.builder.registry.promote(voice.id, "production", { version: 2 }, adminActor)
    expect(ctx.builder.engine.agents.get(follower.id)?.prompt).toBe("Second.")
    expect(ctx.builder.engine.agents.get(follower.id)?.parts).toContainEqual({
      kind: "prompt",
      id: voice.id,
      version: 2,
      label: "production",
      hash: Hash.sha256({ body: "Second." }),
    })
    expect(ctx.builder.engine.agents.get(pinned.id)?.prompt).toBe("First.")
    expect(ctx.builder.registry.usage(voice.id)?.agents).toContainEqual({
      id: follower.id,
      name: "follower",
      ref: { label: "production" },
      resolvedVersion: 2,
      versionsBehind: 0,
    })
    expect((await ctx.builder.registry.releases(voice.id))?.map((release) => release.action)).toEqual([
      "published",
      "promoted",
      "published",
      "promoted",
    ])
  })

  test("a label move recompiles only the agents that follow it, including rollback", async () => {
    await using ctx = await setup()
    const voice = await created(ctx.builder, { kind: "prompt", name: "voice", spec: { body: "One." } })
    await ctx.builder.registry.promote(voice.id, "staging", { version: 1 }, adminActor)
    await ctx.builder.registry.update(
      voice.id,
      item({ kind: "prompt", name: "voice", spec: { body: "Two." }, changelog: "Two" }),
    )
    const staging = await agent(ctx.builder, {
      name: "staging",
      prompts: [{ prompt: voice.id, label: "staging" }],
    })
    const production = await agent(ctx.builder, { name: "production", prompts: [voice.id] })
    expect(ctx.builder.engine.agents.get(staging.id)?.prompt).toBe("One.")
    expect(ctx.builder.engine.agents.get(production.id)?.prompt).toBe("Two.")
    await ctx.builder.registry.promote(voice.id, "production", { version: 1, reason: "Roll back" }, adminActor)
    expect(ctx.builder.engine.agents.get(production.id)?.prompt).toBe("One.")
    expect(ctx.builder.engine.agents.get(staging.id)?.prompt).toBe("One.")
    await ctx.builder.registry.promote(voice.id, "staging", { version: 2 }, adminActor)
    expect(ctx.builder.engine.agents.get(staging.id)?.prompt).toBe("Two.")
    expect(ctx.builder.engine.agents.get(production.id)?.prompt).toBe("One.")
  })

  test("a deprecated resolved version still compiles and warns in agent detail", async () => {
    await using ctx = await setup()
    const prompt = await created(ctx.builder, { kind: "prompt", name: "voice", spec: { body: "Old." } })
    const pinned = await agent(ctx.builder, {
      name: "pinned",
      prompts: [{ prompt: prompt.id, version: 1 }],
    })
    const follower = await agent(ctx.builder, { name: "follower", prompts: [prompt.id] })
    const deprecated = await ctx.builder.registry.deprecate(prompt.id, 1, { reason: "Superseded" }, adminActor)
    expect(deprecated).toMatchObject({ version: { itemID: prompt.id, version: 1, deprecated: true } })
    expect(ctx.builder.agents.get(pinned.id)).toMatchObject({
      errors: [],
      warnings: [{ path: ["prompts", 0], message: expect.stringContaining("deprecated") }],
    })
    expect(ctx.builder.agents.get(follower.id)).toMatchObject({
      errors: [],
      warnings: [{ path: ["prompts", 0], message: expect.stringContaining("deprecated") }],
    })
    expect(ctx.builder.engine.agents.get(pinned.id)?.prompt).toBe("Old.")
    expect((await ctx.builder.registry.versions(prompt.id))?.[0]).toMatchObject({ version: 1, deprecated: true })
    expect(await ctx.builder.registry.version(prompt.id, 1)).toMatchObject({ version: 1, deprecated: true })
  })

  test("the policy ceiling follows the production label", async () => {
    await using ctx = await setup()
    const settings = ctx.builder.settings.get()
    await ctx.builder.settings.update({ ...settings, registry: { ...settings.registry, autoPromote: false } })
    const strict = await created(ctx.builder, {
      kind: "policy",
      name: "strict",
      spec: { rules: { "*": "ask" }, noRemember: [] },
    })
    const worker = await agent(ctx.builder, { name: "worker" })
    await ctx.builder.agents.promote(worker.id, "production", { version: 1 })
    await ctx.builder.ceiling.set({ policyID: strict.id })
    expect(ctx.builder.agents.get(worker.id)?.errors).toEqual([
      { path: ["policies"], message: expect.stringContaining("label 'production'") },
    ])
    await ctx.builder.registry.promote(strict.id, "production", { version: 1 }, adminActor)
    expect(ctx.builder.agents.get(worker.id)?.errors).toEqual([])
    expect(ctx.builder.engine.agents.get(worker.id)?.permission).toMatchObject({ "*": "ask" })
    await ctx.builder.registry.update(
      strict.id,
      item({ kind: "policy", name: "strict", spec: { rules: { "*": "deny" }, noRemember: [] } }),
    )
    expect(ctx.builder.engine.agents.get(worker.id)?.permission).toMatchObject({ "*": "ask" })
    await ctx.builder.registry.promote(strict.id, "production", { version: 2 }, adminActor)
    expect(ctx.builder.engine.agents.get(worker.id)?.permission).toMatchObject({ "*": "deny" })
  })

  test("new agents pin policies to the current production version", async () => {
    await using ctx = await setup()
    const policy = await created(ctx.builder, {
      kind: "policy",
      name: "rules",
      spec: { rules: { "*": "ask" }, noRemember: [] },
    })
    await ctx.builder.registry.update(
      policy.id,
      item({ kind: "policy", name: "rules", spec: { rules: { "*": "deny" }, noRemember: [] } }),
    )
    const pinned = await agent(ctx.builder, { name: "pinned", policies: [policy.id] })
    expect(pinned.policies).toEqual([{ policy: policy.id, version: 2 }])
    expect(ctx.builder.engine.agents.get(pinned.id)?.parts).toContainEqual({
      kind: "policy",
      id: policy.id,
      version: 2,
      hash: Hash.sha256({ rules: { "*": "deny" }, noRemember: [] }),
    })
    expect(ctx.builder.engine.agents.get(pinned.id)?.permission).toMatchObject({ "*": "deny" })
    const explicit = await agent(ctx.builder, {
      name: "explicit",
      policies: [{ policy: policy.id, label: "production" }],
    })
    expect(explicit.policies).toEqual([{ policy: policy.id, label: "production" }])

    // A later production release reaches label followers without changing the new agent's pin. The default
    // fail-closed ceiling keeps an allow from loosening, so the later release switches ask to deny to be visible.
    await ctx.builder.registry.update(
      policy.id,
      item({ kind: "policy", name: "rules", spec: { rules: { "*": "ask" }, noRemember: [] } }),
    )
    expect(ctx.builder.engine.agents.get(pinned.id)?.permission).toMatchObject({ "*": "deny" })
    expect(ctx.builder.engine.agents.get(pinned.id)?.parts).toContainEqual({
      kind: "policy",
      id: policy.id,
      version: 2,
      hash: Hash.sha256({ rules: { "*": "deny" }, noRemember: [] }),
    })
    expect(ctx.builder.engine.agents.get(explicit.id)?.permission).toMatchObject({ "*": "ask" })
  })

  test("registry usage reports ref form, resolved version and versions behind production", async () => {
    await using ctx = await setup()
    const policy = await created(ctx.builder, {
      kind: "policy",
      name: "rules",
      spec: { rules: { "*": "ask" }, noRemember: [] },
    })
    const early = await agent(ctx.builder, { name: "early", policies: [policy.id] })
    await ctx.builder.registry.update(
      policy.id,
      item({ kind: "policy", name: "rules", spec: { rules: { "*": "ask", write_file: "ask" } } }),
    )
    await ctx.builder.registry.update(
      policy.id,
      item({ kind: "policy", name: "rules", spec: { rules: { "*": "ask", write_file: "deny" } } }),
    )
    const follower = await agent(ctx.builder, {
      name: "follower",
      policies: [{ policy: policy.id, label: "production" }],
    })
    expect(ctx.builder.registry.usage(policy.id)).toEqual({
      agents: [
        { id: early.id, name: "early", ref: { version: 1 }, resolvedVersion: 1, versionsBehind: 2 },
        {
          id: follower.id,
          name: "follower",
          ref: { label: "production" },
          resolvedVersion: 3,
          versionsBehind: 0,
        },
      ],
      ceiling: false,
    })

    // A newer version that production has not promoted does not count as lag.
    const settings = ctx.builder.settings.get()
    await ctx.builder.settings.update({ ...settings, registry: { ...settings.registry, autoPromote: false } })
    await ctx.builder.registry.update(
      policy.id,
      item({ kind: "policy", name: "rules", spec: { rules: { "*": "ask", write_file: "allow" } } }),
    )
    expect(ctx.builder.registry.usage(policy.id)?.agents).toEqual([
      { id: early.id, name: "early", ref: { version: 1 }, resolvedVersion: 1, versionsBehind: 2 },
      {
        id: follower.id,
        name: "follower",
        ref: { label: "production" },
        resolvedVersion: 3,
        versionsBehind: 0,
      },
    ])
  })

  test("update-pin rewrites one agent ref through a normal agent save", async () => {
    await using ctx = await setup()
    const policy = await created(ctx.builder, {
      kind: "policy",
      name: "rules",
      spec: { rules: { write_file: "allow" }, noRemember: [] },
    })
    const other = await created(ctx.builder, {
      kind: "policy",
      name: "other",
      spec: { rules: { read_file: "allow" }, noRemember: [] },
    })
    const worker = await agent(ctx.builder, { name: "worker", policies: [policy.id, other.id] })
    await ctx.builder.registry.update(
      policy.id,
      item({ kind: "policy", name: "rules", spec: { rules: { write_file: "ask" }, noRemember: [] } }),
    )
    await ctx.builder.registry.update(
      policy.id,
      item({ kind: "policy", name: "rules", spec: { rules: { write_file: "deny" }, noRemember: [] } }),
    )

    const updated = await ctx.builder.agents.updatePin(worker.id, policy.id, 3, adminActor)
    expect(updated).toMatchObject({
      spec: {
        policies: [
          { policy: policy.id, version: 3 },
          { policy: other.id, version: 1 },
        ],
      },
    })
    const versions = await ctx.builder.agents.versions(worker.id)
    expect(versions?.map((version) => version.version)).toEqual([1, 2])
    expect(versions?.[1]).toMatchObject({ author: adminActor.id })
    expect(ctx.builder.engine.agents.get(worker.id)?.permission).toMatchObject({ write_file: "deny" })
    expect(ctx.builder.registry.usage(policy.id)?.agents).toContainEqual({
      id: worker.id,
      name: "worker",
      ref: { version: 3 },
      resolvedVersion: 3,
      versionsBehind: 0,
    })
    expect(ctx.builder.registry.usage(other.id)?.agents).toContainEqual({
      id: worker.id,
      name: "worker",
      ref: { version: 1 },
      resolvedVersion: 1,
      versionsBehind: 0,
    })

    expect(await ctx.builder.agents.updatePin("agt_00000000-0000-7000-8000-000000000099", policy.id, 3)).toBeUndefined()
    expect(await ctx.builder.agents.updatePin(worker.id, policy.id, 3)).toEqual({
      errors: [{ path: ["version"], message: expect.stringContaining("already at version 3") }],
    })
    expect(await ctx.builder.agents.updatePin(worker.id, policy.id, 99)).toEqual({
      errors: [{ path: ["version"], message: expect.stringContaining("no published version 99") }],
    })
    const plain = await agent(ctx.builder, { name: "plain" })
    expect(await ctx.builder.agents.updatePin(plain.id, policy.id, 3)).toEqual({
      errors: [{ path: ["policies"], message: expect.stringContaining("does not reference policy 'rules'") }],
    })
  })

  test("MCP items stay unversioned and cannot be promoted or deprecated", async () => {
    await using remote = httpMcp()
    await using ctx = await setup()
    const server = await created(ctx.builder, {
      kind: "mcp",
      name: "remote",
      spec: { prefix: "remote", transport: { type: "http", url: remote.url, headers: {} } },
    })
    expect(await ctx.builder.registry.promote(server.id, "production", { version: 1 }, adminActor)).toEqual({
      errors: [{ path: ["kind"], message: "MCP items are not versioned, labelled or hashed" }],
    })
    expect(await ctx.builder.registry.deprecate(server.id, 1, {}, adminActor)).toEqual({
      errors: [{ path: ["kind"], message: "MCP items are not versioned, labelled or hashed" }],
    })
    expect(await ctx.builder.registry.releases(server.id)).toEqual([])
  })
})

/** The store contract, run against memory and, when `XONE_TEST_DATABASE_URL` is set, PostgreSQL. */
const url = process.env.XONE_TEST_DATABASE_URL
if (!url) console.log("Skipping the PostgreSQL store tests: XONE_TEST_DATABASE_URL is not set")

const adapters: [string, boolean, () => Promise<AgentStore.Store & AsyncDisposable>][] = [
  [
    "memory",
    false,
    async () => {
      const store = AgentStore.memory()
      return { ...store, [Symbol.asyncDispose]: () => store.close() }
    },
  ],
  [
    "postgres",
    !url,
    async () => {
      const database = await tmpDatabase()
      const store = await PostgresAgentStore.open(database.url)
      return {
        ...store,
        [Symbol.asyncDispose]: async () => {
          await store.close()
          await database[Symbol.asyncDispose]()
        },
      }
    },
  ],
]

adapters.forEach(([name, skip, open]) => {
  describe.skipIf(skip)(`agent store: ${name}`, () => {
    test("keeps specs across create, update and remove", async () => {
      await using store = await open()
      const id = Id.create("agent")
      const info = AgentSpec.Info.parse({ id, name: id, prompt: "p", starters: ["hi"] })
      const created = await store.create(info)
      expect(created.revision).toBe(1)
      expect((await store.list()).find((found) => found.id === id)).toEqual(info)
      const updated = await store.update({ ...info, prompt: "q" }, created.revision)
      expect(updated.revision).toBe(2)
      expect((await store.list()).find((found) => found.id === id)?.prompt).toBe("q")
      await expect(store.update({ ...info, prompt: "stale" }, created.revision)).rejects.toMatchObject({
        name: "ConfigConflict",
        current: { value: { id, prompt: "q" }, revision: 2 },
      })
      await store.remove(id)
      expect((await store.list()).find((found) => found.id === id)).toBeUndefined()
    })

    test("publishes immutable agent versions with hashes, changelogs and stale-revision conflicts", async () => {
      await using store = await open()
      const id = Id.create("agent")
      const info = AgentSpec.Info.parse({ id, name: id, prompt: "first" })
      const created = await store.create(info)
      expect(await store.versions(id)).toEqual([])

      const first = await store.publish(id, { author: "usr_author", changelog: "Initial" })
      expect(first).toMatchObject({
        agentID: id,
        version: 1,
        hash: Hash.sha256(info),
        changelog: "Initial",
        author: "usr_author",
      })
      expect(first.spec).toEqual(info)
      expect(Number.isNaN(Date.parse(first.createdAt))).toBe(false)

      const updated = await store.update({ ...info, prompt: "second" }, created.revision)
      expect(await store.version(id, 1)).toEqual(first)
      const second = await store.publish(id, {
        author: "usr_other",
        changelog: null,
        expectedRevision: updated.revision,
      })
      expect(second).toMatchObject({
        agentID: id,
        version: 2,
        hash: Hash.sha256({ ...info, prompt: "second" }),
        changelog: null,
        author: "usr_other",
      })
      expect((await store.versions(id)).map((entry) => [entry.version, entry.hash])).toEqual([
        [1, first.hash],
        [2, second.hash],
      ])
      expect(await store.version(id, 3)).toBeUndefined()
      await expect(
        store.publish(id, { author: "usr_author", expectedRevision: created.revision }),
      ).rejects.toMatchObject({
        name: "ConfigConflict",
        current: { value: { id, prompt: "second" }, revision: 2 },
      })
    })
  })
})

const registryAdapters: [string, boolean, () => Promise<RegistryStore.Store & AsyncDisposable>][] = [
  [
    "memory",
    false,
    async () => {
      const store = RegistryStore.memory()
      return { ...store, [Symbol.asyncDispose]: () => store.close() }
    },
  ],
  [
    "postgres",
    !url,
    async () => {
      const database = await tmpDatabase()
      const store = await PostgresRegistryStore.open(database.url)
      return {
        ...store,
        [Symbol.asyncDispose]: async () => {
          await store.close()
          await database[Symbol.asyncDispose]()
        },
      }
    },
  ],
]

registryAdapters.forEach(([name, skip, open]) => {
  describe.skipIf(skip)(`registry store: ${name}`, () => {
    test("keeps items across create, update and remove, and keeps the ceiling", async () => {
      await using store = await open()
      const id = Id.create("policy")
      const now = new Date().toISOString()
      const info = Registry.Item.parse({
        id,
        kind: "policy",
        name: id,
        spec: { rules: { "*": "ask" } },
        createdAt: now,
        updatedAt: now,
      })
      const created = await store.create(info)
      expect(created.revision).toBe(1)
      expect((await store.list()).find((found) => found.id === id)).toEqual(info)
      const updated = await store.update({ ...info, category: "travel" }, created.revision)
      expect(updated.revision).toBe(2)
      expect((await store.list()).find((found) => found.id === id)?.category).toBe("travel")
      const ceiling = await store.setCeiling(id, (await store.state()).ceiling.revision)
      expect(await store.ceiling()).toBe(id)
      await store.setCeiling(null, ceiling.revision)
      expect(await store.ceiling()).toBeNull()
      expect(await store.preferences()).toEqual({ pinnedAgentIDs: [] })
      await store.setPreferences({ pinnedAgentIDs: ["agent_1", "agent_2"] }, (await store.state()).preferences.revision)
      expect(await store.preferences()).toEqual({ pinnedAgentIDs: ["agent_1", "agent_2"] })
      expect((await store.settings()).egress).toEqual({ approvedInternalHosts: [] })
      const settings = Settings.Info.parse({
        egress: { approvedInternalHosts: ["127.0.0.1", "localhost"] },
        permission: { write_file: { "*": "allow", "report*.md": "deny" } },
      })
      await store.setSettings(settings, (await store.state()).settings.revision)
      const reloaded = await store.settings()
      expect(reloaded).toEqual(settings)
      expect(Object.keys(reloaded.permission.write_file as Record<string, unknown>)).toEqual(["*", "report*.md"])
      expect(PermissionPolicy.evaluate(reloaded.permission, "write_file", "report.md")).toBe("deny")
      await expect(store.update({ ...info, category: "stale" }, created.revision)).rejects.toMatchObject({
        name: "ConfigConflict",
        current: { value: { id, category: "travel" }, revision: 2 },
      })
      const staleSettings = Settings.Info.parse({ maxSteps: 8 })
      await expect(store.setSettings(staleSettings, 0)).rejects.toMatchObject({
        name: "ConfigConflict",
        current: { value: settings, revision: 1 },
      })
      await expect(store.setCeiling("policy_stale", 0)).rejects.toMatchObject({
        name: "ConfigConflict",
        current: { value: null, revision: 2 },
      })
      await expect(store.setPreferences({ pinnedAgentIDs: [] }, 0)).rejects.toMatchObject({
        name: "ConfigConflict",
        current: { value: { pinnedAgentIDs: ["agent_1", "agent_2"] }, revision: 1 },
      })
      await store.remove(id)
      expect((await store.list()).find((found) => found.id === id)).toBeUndefined()
    })

    test("publishes immutable versions for skill, prompt and policy items but never MCP servers", async () => {
      await using store = await open()
      const now = new Date().toISOString()
      const skillHash = (description: string, body: string, files: Registry.SkillFile[]) =>
        Hash.sha256({
          description,
          body,
          files: files
            .map((entry) => ({ name: entry.name, hash: Hash.sha256(entry) }))
            .toSorted((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)),
        })

      const file = Registry.SkillFile.parse({
        id: Id.create("file"),
        name: "travel-policy.pdf",
        contentType: "application/pdf",
        size: 120,
        chars: 40,
        uploadedAt: now,
      })
      const skill = Registry.Item.parse({
        id: Id.create("skill"),
        kind: "skill",
        name: "travel-policy",
        description: "Read first",
        spec: { body: "Old body.", files: [file] },
        createdAt: now,
        updatedAt: now,
      })
      if (skill.kind !== "skill") throw new Error("Expected a skill")
      await store.create(skill)
      expect(await store.versions(skill.id)).toEqual([])
      const skillVersion = await store.publish(skill.id, { author: "usr_author", changelog: "Initial" })
      expect(skillVersion).toMatchObject({
        itemID: skill.id,
        version: 1,
        hash: skillHash("Read first", "Old body.", [file]),
        changelog: "Initial",
        author: "usr_author",
        spec: { description: "Read first", body: "Old body.", files: [file] },
      })
      expect(Number.isNaN(Date.parse(skillVersion.createdAt))).toBe(false)

      const prompt = Registry.Item.parse({
        id: Id.create("prompt"),
        kind: "prompt",
        name: "welcome",
        spec: { body: "Hello" },
        createdAt: now,
        updatedAt: now,
      })
      if (prompt.kind !== "prompt") throw new Error("Expected a prompt")
      const promptCreated = await store.create(prompt)
      const first = await store.publish(prompt.id, { author: "usr_author", changelog: "Initial" })
      expect(first).toMatchObject({
        itemID: prompt.id,
        version: 1,
        hash: Hash.sha256(prompt.spec),
        spec: prompt.spec,
      })
      const promptUpdated = await store.update({ ...prompt, spec: { body: "Hello again" } }, promptCreated.revision)
      expect(await store.version(prompt.id, 1)).toEqual(first)
      const second = await store.publish(prompt.id, {
        author: "usr_other",
        changelog: null,
        expectedRevision: promptUpdated.revision,
      })
      expect(second).toMatchObject({
        itemID: prompt.id,
        version: 2,
        hash: Hash.sha256({ body: "Hello again" }),
        changelog: null,
        author: "usr_other",
        spec: { body: "Hello again" },
      })
      expect((await store.versions(prompt.id)).map((entry) => [entry.version, entry.hash])).toEqual([
        [1, first.hash],
        [2, second.hash],
      ])
      expect(await store.version(prompt.id, 3)).toBeUndefined()
      await expect(
        store.publish(prompt.id, { author: "usr_author", expectedRevision: promptCreated.revision }),
      ).rejects.toMatchObject({
        name: "ConfigConflict",
        current: { value: { id: prompt.id, spec: { body: "Hello again" } }, revision: 2 },
      })

      const policy = Registry.Item.parse({
        id: Id.create("policy"),
        kind: "policy",
        name: "baseline",
        spec: { rules: { "*": "ask" }, noRemember: [] },
        createdAt: now,
        updatedAt: now,
      })
      if (policy.kind !== "policy") throw new Error("Expected a policy")
      await store.create(policy)
      const policyVersion = await store.publish(policy.id, { author: "usr_author" })
      expect(policyVersion).toMatchObject({
        itemID: policy.id,
        version: 1,
        hash: Hash.sha256(policy.spec),
        changelog: null,
        spec: policy.spec,
      })

      const mcp = Registry.Item.parse({
        id: Id.create("mcp"),
        kind: "mcp",
        name: "remote",
        spec: { prefix: "remote", transport: { type: "http", url: "https://example.com/mcp", headers: {} } },
        createdAt: now,
        updatedAt: now,
      })
      await store.create(mcp)
      await expect(store.publish(mcp.id, { author: "usr_author" })).rejects.toThrow("MCP")
      expect(await store.versions(mcp.id)).toEqual([])
      await expect(store.promote(mcp.id, "production", 1, { actor: "usr_admin" })).rejects.toThrow("MCP")
      await expect(store.deprecate(mcp.id, 1, { actor: "usr_admin" })).rejects.toThrow("MCP")
      expect(await store.releases(mcp.id)).toEqual([])
    })

    test("moves label pointers with compare-and-swap, deprecates versions and records release audit rows", async () => {
      await using store = await open()
      const now = new Date().toISOString()
      const prompt = Registry.Item.parse({
        id: Id.create("prompt"),
        kind: "prompt",
        name: "voice",
        spec: { body: "First." },
        createdAt: now,
        updatedAt: now,
      })
      if (prompt.kind !== "prompt") throw new Error("Expected a prompt")
      const created = await store.create(prompt)
      expect((await store.list()).find((item) => item.id === prompt.id)).toEqual(prompt)
      const first = await store.publish(prompt.id, { author: "usr_author", changelog: "Initial" })
      expect((await store.list()).find((item) => item.id === prompt.id)).toMatchObject({
        labels: { latest: 1 },
      })

      // Promotion moves the pointer and records who moved it; compare-and-swap refuses a stale pointer.
      const promoted = await store.promote(prompt.id, "production", 1, {
        actor: "usr_admin",
        reason: "Ship",
      })
      expect(promoted.kind === "prompt" && promoted.labels).toEqual({ latest: 1, production: 1 })
      const updated = await store.update({ ...prompt, spec: { body: "Second." } }, created.revision)
      const second = await store.publish(prompt.id, {
        author: "usr_author",
        expectedRevision: updated.revision,
      })
      expect((await store.list()).find((item) => item.id === prompt.id)).toMatchObject({
        labels: { latest: 2, production: 1 },
      })
      await expect(
        store.promote(prompt.id, "production", 2, { actor: "usr_admin", expectedVersion: 0 }),
      ).rejects.toMatchObject({
        name: "ConfigConflict",
        current: { value: { labels: { latest: 2, production: 1 } } },
      })
      const advanced = await store.promote(prompt.id, "production", 2, {
        actor: "usr_admin",
        expectedVersion: 1,
      })
      expect(advanced.kind === "prompt" && advanced.labels).toEqual({ latest: 2, production: 2 })
      const rolledBack = await store.promote(prompt.id, "production", 1, {
        actor: "usr_admin",
        expectedVersion: 2,
        reason: "Bad",
      })
      expect(rolledBack.kind === "prompt" && rolledBack.labels).toEqual({ latest: 2, production: 1 })
      await expect(store.promote(prompt.id, "latest", 1, { actor: "usr_admin" })).rejects.toThrow()

      const deprecated = await store.deprecate(prompt.id, 2, { actor: "usr_admin", reason: "Superseded" })
      expect(deprecated).toMatchObject({
        itemID: prompt.id,
        version: 2,
        hash: Hash.sha256({ body: "Second." }),
        deprecated: true,
        deprecatedAt: expect.any(String),
      })
      expect(await store.version(prompt.id, 2)).toEqual(deprecated)
      expect(await store.versions(prompt.id)).toMatchObject([
        { version: 1, hash: first.hash },
        { version: 2, hash: second.hash, deprecated: true },
      ])
      expect(await store.deprecate(prompt.id, 2, { actor: "usr_admin" })).toEqual(deprecated)

      const releases = (await store.releases(prompt.id)).map(({ time: _time, ...rest }) => rest)
      expect(releases).toEqual([
        { actor: "usr_author", itemID: prompt.id, action: "published", to: 1 },
        { actor: "usr_admin", itemID: prompt.id, action: "promoted", label: "production", to: 1, reason: "Ship" },
        { actor: "usr_author", itemID: prompt.id, action: "published", from: 1, to: 2 },
        {
          actor: "usr_admin",
          itemID: prompt.id,
          action: "promoted",
          label: "production",
          from: 1,
          to: 2,
        },
        {
          actor: "usr_admin",
          itemID: prompt.id,
          action: "rolled_back",
          label: "production",
          from: 2,
          to: 1,
          reason: "Bad",
        },
        { actor: "usr_admin", itemID: prompt.id, action: "deprecated", to: 2, reason: "Superseded" },
      ])
    })
  })
})

test.skipIf(!url)("PostgreSQL upgrades v1 agent and registry rules with their order intact", async () => {
  await using database = await tmpDatabase()
  const sql = new SQL(database.url)
  const plans = [PostgresAgentStore.migration, PostgresRegistryStore.migration]
  const rules: Permission.Ruleset = { write_file: { "report*.md": "deny", "*": "allow" } }
  const spec = AgentSpec.Info.parse({
    id: "agt_00000000-0000-7000-8000-000000000001",
    name: "legacy",
    prompt: "Legacy prompt",
    permission: rules,
  })
  const now = new Date().toISOString()
  const policy = Registry.Item.parse({
    id: "pol_00000000-0000-7000-8000-000000000001",
    kind: "policy",
    name: "legacy",
    category: "legacy",
    spec: { rules },
    createdAt: now,
    updatedAt: now,
  })
  if (policy.kind !== "policy") throw new Error("Expected a policy")
  const agents = PostgresAgentStore.connect(sql)
  const registry = PostgresRegistryStore.connect(sql)
  const versions = () =>
    sql`SELECT scope, max(version)::int AS version FROM schema_migration GROUP BY scope ORDER BY scope`
  const types = async () => {
    const [row] = await sql`SELECT
      (SELECT data_type FROM information_schema.columns
        WHERE table_name = 'agent' AND column_name = 'spec') AS agent,
      (SELECT data_type FROM information_schema.columns
        WHERE table_name = 'registry_item' AND column_name = 'item') AS registry,
      (SELECT data_type FROM information_schema.columns
        WHERE table_name = 'setting' AND column_name = 'value') AS setting`
    return row
  }
  const read = async () => {
    const [[agent], [item], ceiling] = await Promise.all([agents.list(), registry.list(), registry.ceiling()])
    if (!agent || item?.kind !== "policy") throw new Error("Expected the saved agent and policy")
    const decisions = [agent.permission, item.spec.rules].map((rules) =>
      PermissionPolicy.evaluate(rules, "write_file", "report.md"),
    )
    return { agent, item, ceiling, decisions }
  }
  const readLegacy = async () => {
    const [agentRows, itemRows, ceilingRows] = await Promise.all([
      sql`SELECT spec::text AS spec FROM agent WHERE id = ${spec.id}`,
      sql`SELECT item::text AS item FROM registry_item WHERE id = ${policy.id}`,
      sql`SELECT value::text AS value FROM setting WHERE key = 'ceiling_policy_id'`,
    ])
    const agent = agentRows[0] ? AgentSpec.Info.parse(JSON.parse(agentRows[0].spec)) : undefined
    const item = itemRows[0] ? Registry.Item.parse(JSON.parse(itemRows[0].item)) : undefined
    if (!agent || item?.kind !== "policy") throw new Error("Expected the saved agent and policy")
    const ceiling = ceilingRows[0]
      ? ((JSON.parse(ceilingRows[0].value) as { policyID?: string | null }).policyID ?? null)
      : null
    const decisions = [agent.permission, item.spec.rules].map((rules) =>
      PermissionPolicy.evaluate(rules, "write_file", "report.md"),
    )
    return { agent, item, ceiling, decisions }
  }

  try {
    await Migrations.applyAll(
      sql,
      plans.map(({ scope, steps }) => ({ scope, steps: steps.slice(0, 1) })),
    )
    await sql`INSERT INTO agent (id, name, spec) VALUES (${spec.id}, ${spec.name}, ${JSON.stringify(spec)}::text::jsonb)`
    await sql`INSERT INTO registry_item (id, kind, name, category, item)
      VALUES (${policy.id}, ${policy.kind}, ${policy.name}, ${policy.category}, ${JSON.stringify(policy)}::text::jsonb)`
    await sql`INSERT INTO setting (key, value)
      VALUES ('ceiling_policy_id', ${JSON.stringify({ policyID: policy.id })}::text::jsonb)`
    expect(await versions()).toEqual([
      { scope: "agent", version: 1 },
      { scope: "registry", version: 1 },
    ])
    expect(await types()).toEqual({ agent: "jsonb", registry: "jsonb", setting: "jsonb" })
    // JSONB has already put the broad match first; upgrading must preserve the decision, not author order.
    const before = await readLegacy()
    expect(before).toEqual({ agent: spec, item: policy, ceiling: policy.id, decisions: ["deny", "deny"] })

    await Migrations.applyAll(sql, plans)
    expect(await versions()).toEqual(plans.map(({ scope, steps }) => ({ scope, version: steps.length })))
    expect(await types()).toEqual({ agent: "json", registry: "json", setting: "json" })
    expect(await read()).toEqual({
      ...before,
      item: { ...before.item, labels: { latest: 1, production: 1 } },
    })
    expect(await agents.versions(spec.id)).toMatchObject([
      { agentID: spec.id, version: 1, hash: Hash.sha256(spec), changelog: null, author: "system" },
    ])
    expect(await registry.versions(policy.id)).toMatchObject([
      {
        itemID: policy.id,
        version: 1,
        hash: Hash.sha256(policy.spec),
        changelog: null,
        author: "system",
        spec: { rules, noRemember: [] },
      },
    ])
  } finally {
    await sql.close()
  }
})

test.skipIf(!url)(
  "PostgreSQL registry migration keeps stored settings and rewrites only the old wildcard default permission",
  async () => {
    const cases = [
      {
        permission: { "*": "allow", write_file: "ask" },
        expected: {},
      },
      {
        permission: { write_file: "ask", "*": { "*": "allow", "secret.txt": "deny" } },
        expected: { write_file: "ask", "*": { "*": "allow", "secret.txt": "deny" } },
      },
    ]
    for (const entry of cases) {
      await using database = await tmpDatabase()
      const sql = new SQL(database.url)
      try {
        const steps = PostgresRegistryStore.migration.steps
        await Migrations.applyAll(sql, [{ scope: "registry", steps: steps.slice(0, -1) }])
        const stored = Settings.Info.parse({ maxSteps: 7, permission: entry.permission })
        await sql`INSERT INTO setting (key, value)
          VALUES ('settings', ${JSON.stringify(stored)}::text::json)`
        await Migrations.applyAll(sql, [PostgresRegistryStore.migration])
        const registry = PostgresRegistryStore.connect(sql)
        expect(await registry.settings()).toMatchObject({ maxSteps: 7, permission: entry.expected })
      } finally {
        await sql.close()
      }
    }
  },
)

test.skipIf(!url)(
  "PostgreSQL backfills v1 versions for existing skill, prompt, policy and agent rows but not MCP",
  async () => {
    await using database = await tmpDatabase()
    const sql = new SQL(database.url)
    const plans = [PostgresAgentStore.migration, PostgresRegistryStore.migration]
    const now = new Date().toISOString()
    const file = Registry.SkillFile.parse({
      id: "fil_00000000-0000-7000-8000-000000000001",
      name: "policy.pdf",
      contentType: "application/pdf",
      size: 10,
      chars: 12,
      uploadedAt: now,
    })
    const skill = Registry.Item.parse({
      id: "skl_00000000-0000-7000-8000-000000000001",
      kind: "skill",
      name: "travel-policy",
      description: "Read before booking",
      spec: { body: "Economy only.", files: [file] },
      createdAt: now,
      updatedAt: now,
    })
    const prompt = Registry.Item.parse({
      id: "prm_00000000-0000-7000-8000-000000000001",
      kind: "prompt",
      name: "intro",
      spec: { body: "Hello." },
      createdAt: now,
      updatedAt: now,
    })
    const policy = Registry.Item.parse({
      id: "pol_00000000-0000-7000-8000-000000000001",
      kind: "policy",
      name: "baseline",
      spec: { rules: { "*": "ask" }, noRemember: [] },
      createdAt: now,
      updatedAt: now,
    })
    const mcp = Registry.Item.parse({
      id: "mcp_00000000-0000-7000-8000-000000000001",
      kind: "mcp",
      name: "remote",
      spec: { prefix: "remote", transport: { type: "http", url: "https://example.com/mcp", headers: {} } },
      createdAt: now,
      updatedAt: now,
    })
    const spec = AgentSpec.Info.parse({
      id: "agt_00000000-0000-7000-8000-000000000001",
      name: "legacy",
      prompt: "Legacy prompt",
    })
    if (skill.kind !== "skill" || prompt.kind !== "prompt" || policy.kind !== "policy") {
      throw new Error("Expected a versioned registry item")
    }
    const skillHash = Hash.sha256({
      description: skill.description,
      body: skill.spec.body,
      files: [{ name: file.name, hash: Hash.sha256(file) }],
    })
    try {
      await Migrations.applyAll(
        sql,
        plans.map(({ scope, steps }) => ({ scope, steps: steps.slice(0, 1) })),
      )
      await sql`INSERT INTO registry_item (id, kind, name, category, item) VALUES
      (${skill.id}, ${skill.kind}, ${skill.name}, ${skill.category}, ${JSON.stringify(skill)}::text::jsonb),
      (${prompt.id}, ${prompt.kind}, ${prompt.name}, ${prompt.category}, ${JSON.stringify(prompt)}::text::jsonb),
      (${policy.id}, ${policy.kind}, ${policy.name}, ${policy.category}, ${JSON.stringify(policy)}::text::jsonb),
      (${mcp.id}, ${mcp.kind}, ${mcp.name}, ${mcp.category}, ${JSON.stringify(mcp)}::text::jsonb)`
      await sql`INSERT INTO agent (id, name, spec) VALUES (${spec.id}, ${spec.name}, ${JSON.stringify(spec)}::text::jsonb)`

      await Migrations.applyAll(sql, plans)
      const registry = PostgresRegistryStore.connect(sql)
      const agents = PostgresAgentStore.connect(sql)

      expect(await registry.versions(skill.id)).toEqual([
        {
          itemID: skill.id,
          version: 1,
          hash: skillHash,
          changelog: null,
          author: "system",
          createdAt: expect.any(String),
          spec: { description: skill.description, body: skill.spec.body, files: [file] },
        },
      ])
      expect(await registry.versions(prompt.id)).toMatchObject([
        { itemID: prompt.id, version: 1, hash: Hash.sha256(prompt.spec), spec: prompt.spec },
      ])
      expect(await registry.versions(policy.id)).toMatchObject([
        { itemID: policy.id, version: 1, hash: Hash.sha256(policy.spec), spec: policy.spec },
      ])
      expect(await registry.versions(mcp.id)).toEqual([])
      const [mcpVersions] =
        await sql`SELECT count(*)::int AS count FROM registry_item_version WHERE item_id = ${mcp.id}`
      expect(mcpVersions).toEqual({ count: 0 })
      expect(await agents.versions(spec.id)).toEqual([
        {
          agentID: spec.id,
          version: 1,
          hash: Hash.sha256(spec),
          changelog: null,
          author: "system",
          createdAt: expect.any(String),
          spec,
        },
      ])
    } finally {
      await sql.close()
    }
  },
)

test.skipIf(!url)(
  "PostgreSQL appends labels, deprecation and release tables and backfills latest and production to the latest version",
  async () => {
    await using database = await tmpDatabase()
    const sql = new SQL(database.url)
    const now = new Date().toISOString()
    const policy = Registry.Item.parse({
      id: "pol_00000000-0000-7000-8000-000000000011",
      kind: "policy",
      name: "baseline",
      spec: { rules: { "*": "ask" }, noRemember: [] },
      createdAt: now,
      updatedAt: now,
    })
    const prompt = Registry.Item.parse({
      id: "prm_00000000-0000-7000-8000-000000000011",
      kind: "prompt",
      name: "intro",
      spec: { body: "Hello." },
      createdAt: now,
      updatedAt: now,
    })
    const skill = Registry.Item.parse({
      id: "skl_00000000-0000-7000-8000-000000000011",
      kind: "skill",
      name: "guide",
      spec: { body: "Read." },
      createdAt: now,
      updatedAt: now,
    })
    const mcp = Registry.Item.parse({
      id: "mcp_00000000-0000-7000-8000-000000000011",
      kind: "mcp",
      name: "remote",
      spec: { prefix: "remote", transport: { type: "http", url: "https://example.com/mcp", headers: {} } },
      createdAt: now,
      updatedAt: now,
    })
    try {
      // The schema shipped before this migration keeps versions but has no label, deprecation or release tables.
      await Migrations.applyAll(sql, [
        {
          scope: PostgresRegistryStore.migration.scope,
          steps: PostgresRegistryStore.migration.steps.slice(0, 5),
        },
      ])
      await sql`INSERT INTO registry_item (id, kind, name, category, item) VALUES
        (${policy.id}, ${policy.kind}, ${policy.name}, ${policy.category}, ${JSON.stringify(policy)}::text::jsonb),
        (${prompt.id}, ${prompt.kind}, ${prompt.name}, ${prompt.category}, ${JSON.stringify(prompt)}::text::jsonb),
        (${skill.id}, ${skill.kind}, ${skill.name}, ${skill.category}, ${JSON.stringify(skill)}::text::jsonb),
        (${mcp.id}, ${mcp.kind}, ${mcp.name}, ${mcp.category}, ${JSON.stringify(mcp)}::text::jsonb)`
      await sql`INSERT INTO registry_item_version (item_id, version, spec, hash, changelog, author) VALUES
        (${policy.id}, 1, ${JSON.stringify(policy.spec)}::text::json, 'policy-1', NULL, 'system'),
        (${policy.id}, 2, ${JSON.stringify(policy.spec)}::text::json, 'policy-2', NULL, 'system'),
        (${prompt.id}, 1, ${JSON.stringify(prompt.spec)}::text::json, 'prompt-1', NULL, 'system'),
        (${skill.id}, 1, ${JSON.stringify(skill.spec)}::text::json, 'skill-1', NULL, 'system')`

      await Migrations.applyAll(sql, [PostgresRegistryStore.migration])
      const registry = PostgresRegistryStore.connect(sql)
      const items = await registry.list()
      expect(items.find((item) => item.id === policy.id)).toMatchObject({
        labels: { latest: 2, production: 2 },
      })
      expect(items.find((item) => item.id === prompt.id)).toMatchObject({
        labels: { latest: 1, production: 1 },
      })
      expect(items.find((item) => item.id === skill.id)).toMatchObject({
        labels: { latest: 1, production: 1 },
      })
      const storedMcp = items.find((item) => item.id === mcp.id)
      expect(storedMcp).toEqual(mcp)
      expect(storedMcp).not.toHaveProperty("labels")
      const labels =
        await sql`SELECT item_id, label, version, updated_by FROM registry_item_label ORDER BY item_id, label`
      expect(labels).toEqual([
        { item_id: policy.id, label: "latest", version: 2, updated_by: "system" },
        { item_id: policy.id, label: "production", version: 2, updated_by: "system" },
        { item_id: prompt.id, label: "latest", version: 1, updated_by: "system" },
        { item_id: prompt.id, label: "production", version: 1, updated_by: "system" },
        { item_id: skill.id, label: "latest", version: 1, updated_by: "system" },
        { item_id: skill.id, label: "production", version: 1, updated_by: "system" },
      ])
      const [deprecatedColumn] = await sql`SELECT is_nullable FROM information_schema.columns
        WHERE table_name = 'registry_item_version' AND column_name = 'deprecated_at'`
      expect(deprecatedColumn).toEqual({ is_nullable: "YES" })
      expect(await registry.versions(policy.id)).toMatchObject([
        { version: 1, hash: "policy-1" },
        { version: 2, hash: "policy-2" },
      ])
      expect((await registry.versions(policy.id)).every((version) => version.deprecated === undefined)).toBe(true)
      expect(await registry.releases(policy.id)).toEqual([])
      const [releases] = await sql`SELECT count(*)::int AS count FROM registry_release`
      expect(releases).toEqual({ count: 0 })
    } finally {
      await sql.close()
    }
  },
)

test.skipIf(!url)("PostgreSQL reopens agent and registry rules with last-match order intact", async () => {
  await using database = await tmpDatabase()
  const agentID = Id.create("agent")
  const policyID = Id.create("policy")
  const broadLast: Permission.Ruleset = { write_file: { "report*.md": "deny", "*": "allow" } }
  const narrowLast: Permission.Ruleset = { write_file: { "*": "allow", "report*.md": "deny" } }
  const now = new Date().toISOString()
  const spec = AgentSpec.Info.parse({ id: agentID, name: agentID, permission: broadLast })
  const policy = Registry.Item.parse({
    id: policyID,
    kind: "policy",
    name: policyID,
    spec: { rules: broadLast },
    createdAt: now,
    updatedAt: now,
  })
  if (policy.kind !== "policy") throw new Error("Expected a policy")
  const withStores = async (use: (agents: AgentStore.Store, registry: RegistryStore.Store) => Promise<void>) => {
    const agents = await PostgresAgentStore.open(database.url)
    const registry = await PostgresRegistryStore.open(database.url)
    try {
      await use(agents, registry)
    } finally {
      await Promise.all([agents.close(), registry.close()])
    }
  }
  const expectOrder = (expected: Permission.Action) =>
    withStores(async (agents, registry) => {
      const agent = (await agents.list()).find((agent) => agent.id === agentID)
      const item = (await registry.list()).find((item) => item.id === policyID)
      if (!agent || item?.kind !== "policy") throw new Error("Expected the saved agent and policy")
      const decisions = [agent.permission, item.spec.rules].map((rules) =>
        PermissionPolicy.evaluate(rules, "write_file", "report.md"),
      )
      expect(decisions).toEqual([expected, expected])
    })
  try {
    await withStores(async (agents, registry) => {
      await agents.create(spec)
      await registry.create(policy)
    })
    await expectOrder("allow")
    await withStores(async (agents, registry) => {
      await agents.update({ ...spec, permission: narrowLast }, 1)
      await registry.update({ ...policy, spec: { ...policy.spec, rules: narrowLast } }, 1)
    })
    await expectOrder("deny")
  } finally {
    await withStores(async (agents, registry) => {
      await Promise.all([agents.remove(agentID), registry.remove(policyID)])
    })
  }
})

test.skipIf(!url)(
  "PostgreSQL: two builders on one database detect stale config writes and reload current state",
  async () => {
    await using database = await tmpDatabase()
    const directory = await mkdtemp(path.join(tmpdir(), "xone-builders-"))
    const config = await Config.load({ directory })
    const opened: { close: () => Promise<void> }[] = []
    const secretKeyring = { active: "k1", keys: { k1: Buffer.alloc(32, 1).toString("base64") } }
    const openBuilder = async () => {
      const agents = await PostgresAgentStore.open(database.url)
      const registry = await PostgresRegistryStore.open(database.url)
      const providers = await PostgresProviderStore.open(database.url)
      const secretStore = await PostgresSecretStore.open(database.url)
      opened.push({
        close: () =>
          Promise.all([agents.close(), registry.close(), providers.close(), secretStore.close()]).then(() => {}),
      })
      const builder = await Builder.create(config, {
        agents,
        registry,
        providers,
        secretStore,
        secretKeyring,
        files: FileStore.memory(),
        runs: Store.memory(),
        native: { workspaceDir: path.join(directory, "workspace") },
        model: ScriptedModel.create([]).model,
      })
      return builder
    }
    try {
      const first = await openBuilder()
      const createdAgent = await first.agents.create(spec({ name: "shared-agent", prompt: "Before" }), adminActor)
      if (!("spec" in createdAgent)) throw new Error(JSON.stringify(createdAgent))
      const agentID = createdAgent.spec.id
      const createdItem = await first.registry.create(
        item({ kind: "policy", name: "shared-policy", spec: { rules: {} } }),
      )
      if (!("item" in createdItem)) throw new Error(JSON.stringify(createdItem))
      const itemID = createdItem.item.id
      const createdProvider = await first.providers.create({
        name: "shared-provider",
        models: ["model-1"],
        apiKey: "sk-shared-provider-key",
      })
      if (!("provider" in createdProvider)) throw new Error(JSON.stringify(createdProvider))
      const providerID = createdProvider.provider.id
      const ownerID = Id.create("user")
      expect(await first.secrets.put(ownerID, "SHARED_SECRET", "shared-secret-value")).toHaveProperty("secret")
      const second = await openBuilder()

      const updatedAgent = await first.agents.update(
        agentID,
        spec({ name: "shared-agent", prompt: "After" }),
        adminActor,
      )
      expect(updatedAgent).toHaveProperty("spec")
      const staleAgent = await second.agents.update(
        agentID,
        spec({ name: "shared-agent", prompt: "Stale" }),
        adminActor,
      )
      expect(staleAgent).toEqual({
        conflict: {
          fields: [{ path: ["revision"], message: expect.any(String) }],
          current: expect.objectContaining({ id: agentID, prompt: "After" }),
        },
      })
      expect(second.agents.get(agentID)?.spec).toMatchObject({ prompt: "After" })
      const retriedAgent = await second.agents.update(
        agentID,
        spec({ name: "shared-agent", prompt: "Second" }),
        adminActor,
      )
      expect(retriedAgent).toHaveProperty("spec")

      const updatedItem = await first.registry.update(
        itemID,
        item({ kind: "policy", name: "shared-policy", spec: { rules: { "*": "allow" } } }),
      )
      expect(updatedItem).toHaveProperty("item")
      const staleItem = await second.registry.update(
        itemID,
        item({ kind: "policy", name: "shared-policy", spec: { rules: { "*": "ask" } } }),
      )
      expect(staleItem).toMatchObject({
        conflict: {
          fields: [{ path: ["revision"], message: expect.any(String) }],
          current: { id: itemID, spec: { rules: { "*": "allow" }, noRemember: [] } },
        },
      })
      expect(second.registry.get(itemID)?.spec).toEqual({ rules: { "*": "allow" }, noRemember: [] })

      const updatedSettings = await first.settings.update({ ...first.settings.get(), maxSteps: 4 })
      expect(updatedSettings).toMatchObject({ maxSteps: 4 })
      const staleSettings = await second.settings.update({ ...second.settings.get(), maxSteps: 7 })
      expect(staleSettings).toMatchObject({
        conflict: {
          fields: [{ path: ["revision"], message: expect.any(String) }],
          current: expect.objectContaining({ maxSteps: 4 }),
        },
      })
      expect(second.settings.get().maxSteps).toBe(4)

      const updatedProvider = await first.providers.update(providerID, { name: "shared-provider", models: ["model-2"] })
      expect(updatedProvider).toHaveProperty("provider")
      const staleProvider = await second.providers.update(providerID, {
        name: "shared-provider",
        models: ["model-3"],
      })
      expect(staleProvider).toMatchObject({
        conflict: {
          fields: [{ path: ["revision"], message: expect.any(String) }],
          current: { id: providerID, models: ["model-2"] },
        },
      })
      expect(second.providers.get(providerID)?.models).toEqual(["model-2"])

      await first.secrets.put(ownerID, "SHARED_SECRET", "shared-secret-value-2")
      const staleSecret = await second.secrets.put(ownerID, "SHARED_SECRET", "stale-secret-value")
      expect(staleSecret).toMatchObject({
        conflict: {
          fields: [{ path: ["revision"], message: expect.any(String) }],
          current: { name: "SHARED_SECRET", updatedAt: expect.any(String) },
        },
      })
      expect(await second.secrets.put(ownerID, "SHARED_SECRET", "retried-secret-value")).toHaveProperty("secret")
    } finally {
      await Promise.all(opened.map((entry) => entry.close()))
      await rm(directory, { recursive: true, force: true })
    }
  },
)

/** The file store contract: memory, and S3 (MinIO) when `XONE_TEST_S3_ENDPOINT` is set. */
const s3 = process.env.XONE_TEST_S3_ENDPOINT
if (!s3) console.log("Skipping the S3 file store tests: XONE_TEST_S3_ENDPOINT is not set")

const fileAdapters: [string, boolean, () => FileStore.Store][] = [
  ["memory", false, () => FileStore.memory()],
  [
    "s3",
    !s3,
    () =>
      S3FileStore.open({
        endpoint: s3!,
        bucket: process.env.XONE_TEST_S3_BUCKET ?? "xone-files",
        accessKeyId: process.env.XONE_TEST_S3_ACCESS_KEY ?? "xone",
        secretAccessKey: process.env.XONE_TEST_S3_SECRET_KEY ?? "xone-secret",
      }),
  ],
]

fileAdapters.forEach(([name, skip, open]) => {
  describe.skipIf(skip)(`file store: ${name}`, () => {
    test("keeps bytes and their type until removed", async () => {
      const store = open()
      const key = `test/${Date.now()}/a.bin`
      const bytes = new Uint8Array([0, 255, 1, 254])
      await store.put(key, bytes, "application/pdf")
      const blob = await store.get(key)
      expect(new Uint8Array(await blob!.arrayBuffer())).toEqual(bytes)
      expect(blob!.type).toStartWith("application/pdf")
      await store.remove([key, `${key}.missing`])
      expect(await store.get(key)).toBeUndefined()
    })
  })
})
