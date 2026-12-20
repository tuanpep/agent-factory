import { describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentSpec } from "@xone/contracts/agent-spec"
import { Id } from "@xone/contracts/id"
import { Manifest } from "@xone/contracts/manifest"
import { Registry } from "@xone/contracts/registry"

import { AgentStore } from "../src/agent-store"
import { Builder } from "../src/builder"
import { FileStore } from "../src/file-store"
import { ManifestExport } from "../src/manifest-export"
import { ProviderStore } from "../src/provider-store"
import { RegistryStore } from "../src/registry-store"
import { ToolboxStore } from "../src/toolbox-store"
import { adminActor, publishNative } from "./lib/native"

const itemInput = (input: object) => Registry.Input.parse(input)
const agentInput = (input: object) => AgentSpec.Input.parse(input)

async function setup() {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-manifest-export-"))
  const config = await Config.load({ directory })
  const builder = await Builder.create(config, {
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    files: FileStore.memory(),
    providers: ProviderStore.memory(),
    secretKeyring: { active: "k1", keys: { k1: Buffer.alloc(32, 3).toString("base64") } },
    toolboxes: ToolboxStore.memory(),
    env: {},
    native: { workspaceDir: path.join(directory, "workspace") },
    runs: Store.memory(),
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
  const saved = await builder.registry.create(itemInput(input))
  if (!("item" in saved)) throw new Error(JSON.stringify(saved))
  return saved.item
}

async function createdAgent(builder: Builder.Info, input: object) {
  const saved = await builder.agents.create(agentInput(input), adminActor)
  if (!("spec" in saved)) throw new Error(JSON.stringify(saved))
  return saved.spec
}

function ok<T>(result: T | undefined, label: string): Exclude<T, { errors: unknown[] }> {
  if (!result) throw new Error(`${label}: missing export`)
  if (typeof result === "object" && result !== null && "errors" in result)
    throw new Error(`${label}: ${JSON.stringify(result.errors)}`)
  return result as Exclude<T, { errors: unknown[] }>
}

function readZip(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let end = -1
  for (let index = bytes.length - 22; index >= 0; index--) {
    if (view.getUint32(index, true) === 0x06054b50) {
      end = index
      break
    }
  }
  if (end < 0) throw new Error("Not a zip file")
  const count = view.getUint16(end + 10, true)
  const directoryOffset = view.getUint32(end + 16, true)
  const decoder = new TextDecoder()
  const entries = new Map<string, Uint8Array>()
  let cursor = directoryOffset
  for (let index = 0; index < count; index++) {
    expect(view.getUint32(cursor, true)).toBe(0x02014b50)
    expect(view.getUint16(cursor + 10, true)).toBe(0)
    const size = view.getUint32(cursor + 24, true)
    const nameLength = view.getUint16(cursor + 28, true)
    const extraLength = view.getUint16(cursor + 30, true)
    const commentLength = view.getUint16(cursor + 32, true)
    const localOffset = view.getUint32(cursor + 42, true)
    const name = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLength))
    expect(view.getUint32(localOffset, true)).toBe(0x04034b50)
    const localNameLength = view.getUint16(localOffset + 26, true)
    const localExtraLength = view.getUint16(localOffset + 28, true)
    const dataStart = localOffset + 30 + localNameLength + localExtraLength
    entries.set(name, bytes.slice(dataStart, dataStart + size))
    cursor += 46 + nameLength + extraLength + commentLength
  }
  return entries
}

function frontmatter(text: string) {
  expect(text.startsWith("---\n")).toBe(true)
  const end = text.indexOf("\n---\n", 4)
  if (end < 0) throw new Error("Missing closing frontmatter delimiter")
  return {
    front: Bun.YAML.parse(text.slice(4, end)) as Record<string, unknown>,
    body: text.slice(end + 5),
  }
}

describe("registry manifest export", () => {
  test("exports a skill draft and any published version as a folder zip with SKILL.md and files", async () => {
    await using ctx = await setup()
    const skill = await created(ctx.builder, {
      kind: "skill",
      name: "leave-policy",
      description: "Answers questions about employee leave.",
      category: "hr",
      spec: { body: "# Leave policy\n\nAsk HR." },
    })
    const uploaded = await ctx.builder.registry.upload(skill.id, {
      name: "handbook.txt",
      contentType: "text/plain",
      bytes: new TextEncoder().encode("Employee handbook\n"),
    })
    if (!uploaded || !("file" in uploaded)) throw new Error(JSON.stringify(uploaded))
    const updated = await ctx.builder.registry.update(skill.id, {
      kind: "skill",
      name: "leave-policy",
      description: "Answers questions about employee leave.",
      category: "hr",
      spec: { body: "# Leave policy\n\nUpdated rules." },
    })
    if (!updated || !("item" in updated)) throw new Error(JSON.stringify(updated))

    const draft = ok(await ctx.builder.registry.export(skill.id), "skill draft")
    expect(draft.kind).toBe("skill")
    expect(draft.filename).toBe("leave-policy.zip")
    expect(draft.contentType).toBe("application/zip")
    const draftEntries = readZip(draft.content as Uint8Array)
    expect([...draftEntries.keys()].sort()).toEqual(["leave-policy/SKILL.md", "leave-policy/handbook.txt"])
    const draftSkill = frontmatter(new TextDecoder().decode(draftEntries.get("leave-policy/SKILL.md")))
    expect(draftSkill.front).toMatchObject({
      name: "leave-policy",
      description: "Answers questions about employee leave.",
      metadata: { category: "hr", "xone-id": skill.id },
    })
    expect((draftSkill.front.metadata as Record<string, unknown>).version).toBeUndefined()
    expect(draftSkill.body).toBe("# Leave policy\n\nUpdated rules.")
    expect(new TextDecoder().decode(draftEntries.get("leave-policy/handbook.txt"))).toBe("Employee handbook\n")

    const first = ok(await ctx.builder.registry.export(skill.id, { version: 1 }), "skill version 1")
    expect((first.manifest as Manifest.Skill).metadata.version).toBe("1")
    const firstEntries = readZip(first.content as Uint8Array)
    expect([...firstEntries.keys()]).toEqual(["leave-policy/SKILL.md"])
    expect(frontmatter(new TextDecoder().decode(firstEntries.get("leave-policy/SKILL.md"))).body).toBe(
      "# Leave policy\n\nAsk HR.",
    )

    const second = ok(await ctx.builder.registry.export(skill.id, { version: 2 }), "skill version 2")
    const secondEntries = readZip(second.content as Uint8Array)
    expect([...secondEntries.keys()].sort()).toEqual(["leave-policy/SKILL.md", "leave-policy/handbook.txt"])
    const secondSkill = frontmatter(new TextDecoder().decode(secondEntries.get("leave-policy/SKILL.md")))
    expect((secondSkill.front.metadata as Record<string, unknown>).version).toBe("2")
    expect(secondSkill.body).toBe("# Leave policy\n\nAsk HR.")

    expect(await ctx.builder.registry.export(skill.id, { version: 99 })).toBeUndefined()
    expect(await ctx.builder.registry.export(Id.create("skill"))).toBeUndefined()
  })

  test("exports a prompt draft and version as Markdown with YAML frontmatter", async () => {
    await using ctx = await setup()
    const prompt = await created(ctx.builder, {
      kind: "prompt",
      name: "system-rules",
      description: "Shared instructions for support agents.",
      category: "support",
      spec: { body: "You are a helpful support agent." },
    })
    const updated = await ctx.builder.registry.update(prompt.id, {
      kind: "prompt",
      name: "system-rules",
      description: "Shared instructions for support agents.",
      category: "support",
      spec: { body: "You are a very helpful support agent." },
    })
    if (!updated || !("item" in updated)) throw new Error(JSON.stringify(updated))

    const draft = ok(await ctx.builder.registry.export(prompt.id), "prompt draft")
    expect(draft.kind).toBe("prompt")
    expect(draft.filename).toBe("system-rules.md")
    expect(draft.contentType).toBe("text/markdown; charset=utf-8")
    const draftText = new TextDecoder().decode(draft.content as Uint8Array)
    expect(frontmatter(draftText)).toEqual({
      front: {
        name: "system-rules",
        description: "Shared instructions for support agents.",
        metadata: { category: "support", "xone-id": prompt.id },
      },
      body: "You are a very helpful support agent.",
    })

    const first = ok(await ctx.builder.registry.export(prompt.id, { version: 1 }), "prompt version 1")
    expect(frontmatter(new TextDecoder().decode(first.content as Uint8Array))).toEqual({
      front: {
        name: "system-rules",
        description: "Shared instructions for support agents.",
        metadata: { version: "1", category: "support", "xone-id": prompt.id },
      },
      body: "You are a helpful support agent.",
    })
  })

  test("exports a policy draft and version as YAML with apiVersion", async () => {
    await using ctx = await setup()
    const policy = await created(ctx.builder, {
      kind: "policy",
      name: "spend-approval",
      description: "Ask before spending money.",
      category: "finance",
      spec: { rules: { "payment_*": "ask" }, noRemember: ["payment_create"] },
    })
    const updated = await ctx.builder.registry.update(policy.id, {
      kind: "policy",
      name: "spend-approval",
      description: "Ask before spending money.",
      category: "finance",
      spec: { rules: { "payment_*": "allow" }, noRemember: ["payment_create"] },
    })
    if (!updated || !("item" in updated)) throw new Error(JSON.stringify(updated))

    const draft = ok(await ctx.builder.registry.export(policy.id), "policy draft")
    expect(draft.kind).toBe("policy")
    expect(draft.filename).toBe("spend-approval.yaml")
    expect(draft.contentType).toBe("application/yaml")
    const draftYaml = Bun.YAML.parse(new TextDecoder().decode(draft.content as Uint8Array)) as Record<string, unknown>
    expect(draftYaml).toMatchObject({
      apiVersion: "xone.dev/policy/v1",
      name: "spend-approval",
      description: "Ask before spending money.",
      category: "finance",
      "xone-id": policy.id,
      rules: { "payment_*": "allow" },
      noRemember: ["payment_create"],
    })
    expect(draftYaml).not.toHaveProperty("version")

    const first = ok(await ctx.builder.registry.export(policy.id, { version: 1 }), "policy version 1")
    expect(Bun.YAML.parse(new TextDecoder().decode(first.content as Uint8Array))).toMatchObject({
      apiVersion: "xone.dev/policy/v1",
      name: "spend-approval",
      version: 1,
      "xone-id": policy.id,
      rules: { "payment_*": "ask" },
      noRemember: ["payment_create"],
    })
  })
})

describe("agent manifest export", () => {
  test("exports by name, resolves providers and toolboxes, and adds an optional lock from resolved pins", async () => {
    await using ctx = await setup()
    const prompt = await created(ctx.builder, {
      kind: "prompt",
      name: "system-rules",
      description: "Shared instructions.",
      category: "support",
      spec: { body: "Be helpful." },
    })
    const skill = await created(ctx.builder, {
      kind: "skill",
      name: "leave-policy",
      description: "Leave rules.",
      category: "hr",
      spec: { body: "Ask HR." },
    })
    const policy = await created(ctx.builder, {
      kind: "policy",
      name: "spend-approval",
      description: "Ask before spending.",
      category: "finance",
      spec: { rules: { "payment_*": "ask" }, noRemember: ["payment_create"] },
    })
    const subagent = await createdAgent(ctx.builder, { name: "booking", mode: "subagent" })
    const toolbox = await publishNative(ctx.builder, {
      name: "core-tools",
      prefix: "core",
      tools: ["get_current_time"],
      category: "common",
      description: "Core tools.",
    })
    const provider = await ctx.builder.providers.create({
      name: "openai-default",
      models: ["gpt-5"],
      apiKey: "sk-test-provider-key",
    })
    if (!("provider" in provider)) throw new Error(JSON.stringify(provider))
    const input = {
      name: "travel-planner",
      description: "Plans trips within policy.",
      category: "travel",
      mode: "primary",
      provider: provider.provider.id,
      model: "gpt-5",
      prompt: "You are the travel planner.",
      prompts: [prompt.id],
      skills: [skill.id],
      policies: [policy.id],
      subagents: [subagent.id],
      tools: [{ toolbox: toolbox.id, version: toolbox.version, tools: ["get_current_time"] }],
      permission: { "payment_*": "ask" },
      memory: { scope: "user" },
      limits: { maxSteps: 12, budget: { maxTokens: 100 } },
    }
    const agent = await createdAgent(ctx.builder, input)

    const plain = ok(await ctx.builder.agents.export(agent.id), "agent draft")
    expect(plain.filename).toBe("travel-planner.yaml")
    expect(plain.contentType).toBe("application/yaml")
    expect(plain.manifest).toEqual({
      apiVersion: "xone.dev/agent/v1",
      name: "travel-planner",
      description: "Plans trips within policy.",
      category: "travel",
      "xone-id": agent.id,
      mode: "primary",
      provider: "openai-default",
      model: "gpt-5",
      prompt: "You are the travel planner.",
      prompts: [{ prompt: "system-rules", label: "production" }],
      skills: [{ skill: "leave-policy", label: "production" }],
      policies: [{ policy: "spend-approval", label: "production" }],
      subagents: [{ agent: "booking", label: "production" }],
      tools: [{ toolbox: "core-tools", version: "0.1.0", tools: ["get_current_time"] }],
      permission: { "payment_*": "ask" },
      memory: { scope: "user" },
      limits: { maxSteps: 12, budget: { maxTokens: 100 } },
    })
    expect(plain.manifest).not.toHaveProperty("version")
    expect(plain.manifest).not.toHaveProperty("lock")
    expect(Bun.YAML.parse(new TextDecoder().decode(plain.content as Uint8Array))).toEqual(plain.manifest)

    const locked = ok(await ctx.builder.agents.export(agent.id, { lock: "true" }), "agent locked")
    const hashes = {
      prompt: (await ctx.builder.registry.version(prompt.id, 1))!.hash,
      skill: (await ctx.builder.registry.version(skill.id, 1))!.hash,
      policy: (await ctx.builder.registry.version(policy.id, 1))!.hash,
      agent: (await ctx.builder.agents.version(subagent.id, 1))!.hash,
    }
    expect((locked.manifest as Manifest.AgentInfo).lock).toEqual([
      { kind: "prompt", name: "system-rules", label: "production", version: 1, hash: hashes.prompt },
      { kind: "skill", name: "leave-policy", label: "production", version: 1, hash: hashes.skill },
      { kind: "policy", name: "spend-approval", label: "production", version: 1, hash: hashes.policy },
      { kind: "agent", name: "booking", label: "production", version: 1, hash: hashes.agent },
    ])

    // A later referenced version is what the lock resolves to at export time, and old agent versions keep their text.
    const skillUpdated = await ctx.builder.registry.update(skill.id, {
      kind: "skill",
      name: "leave-policy",
      description: "Leave rules.",
      category: "hr",
      spec: { body: "Ask HR early." },
    })
    if (!skillUpdated || !("item" in skillUpdated)) throw new Error(JSON.stringify(skillUpdated))
    const agentUpdated = await ctx.builder.agents.update(
      agent.id,
      agentInput({ ...input, prompt: "You are the updated planner." }),
      adminActor,
    )
    if (!agentUpdated || !("spec" in agentUpdated)) throw new Error(JSON.stringify(agentUpdated))

    const versionOne = ok(await ctx.builder.agents.export(agent.id, { version: 1 }), "agent version 1")
    expect((versionOne.manifest as Manifest.AgentInfo).version).toBe(1)
    expect((versionOne.manifest as Manifest.AgentInfo).prompt).toBe("You are the travel planner.")
    const draft = ok(await ctx.builder.agents.export(agent.id), "agent updated draft")
    expect(draft.manifest).not.toHaveProperty("version")
    expect((draft.manifest as Manifest.AgentInfo).prompt).toBe("You are the updated planner.")

    const relocked = ok(await ctx.builder.agents.export(agent.id, { lock: "true" }), "agent relocked")
    expect((relocked.manifest as Manifest.AgentInfo).lock?.find((entry) => entry.kind === "skill")).toMatchObject({
      name: "leave-policy",
      version: 2,
      hash: (await ctx.builder.registry.version(skill.id, 2))!.hash,
    })
    expect(await ctx.builder.agents.export(agent.id, { version: 99 })).toBeUndefined()
    expect(await ctx.builder.agents.export(Id.create("agent"))).toBeUndefined()
  })
})

describe("manifest export refusals", () => {
  test("refuses MCP registry items instead of exporting them", async () => {
    const item = Registry.Item.parse({
      id: Id.create("mcp"),
      kind: "mcp",
      name: "orders-mcp",
      category: "common",
      description: "",
      spec: { prefix: "orders", transport: { type: "http", url: "https://orders.example.com/mcp", headers: {} } },
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    })
    const result = await ManifestExport.exportItem(
      {
        item: (id) => (id === item.id ? item : undefined),
        versions: async () => [],
        version: async () => undefined,
        file: async () => undefined,
      },
      item.id,
    )
    expect(result).toEqual({
      errors: [{ path: ["kind"], message: "MCP items are not exported; use toolboxes instead" }],
    })
  })

  test("fails a locked agent export listing unresolved references", async () => {
    const missingPrompt = Id.create("prompt")
    const missingSkill = Id.create("skill")
    const spec = AgentSpec.Info.parse({
      id: Id.create("agent"),
      name: "broken-refs",
      prompts: [missingPrompt],
      skills: [missingSkill],
    })
    const itemSource: ManifestExport.ItemSource = {
      item: () => undefined,
      versions: async () => [],
      version: async () => undefined,
      file: async () => undefined,
    }
    const result = await ManifestExport.exportAgent(
      {
        agent: (id) => (id === spec.id ? spec : undefined),
        versions: async () => [],
        version: async () => undefined,
        providerName: () => undefined,
        toolboxName: () => undefined,
        toolboxSemver: () => undefined,
        item: itemSource,
      },
      spec.id,
      { lock: "true" },
    )
    expect(result).toEqual({
      errors: [
        { path: ["prompts", 0], message: `The prompt '${missingPrompt}' does not exist` },
        { path: ["skills", 0], message: `The skill '${missingSkill}' does not exist` },
      ],
    })
  })

  test("refuses legacy MCP tool refs and unresolved lock versions", async () => {
    const mcpID = Id.create("mcp")
    const mcpSpec = AgentSpec.Info.parse({
      id: Id.create("agent"),
      name: "legacy-mcp",
      tools: [{ mcp: mcpID, tools: ["search"] }],
    })
    const itemSource: ManifestExport.ItemSource = {
      item: () => undefined,
      versions: async () => [],
      version: async () => undefined,
      file: async () => undefined,
    }
    const baseSource: ManifestExport.AgentSource = {
      agent: (id) => (id === mcpSpec.id ? mcpSpec : undefined),
      versions: async () => [],
      version: async () => undefined,
      providerName: () => undefined,
      toolboxName: () => undefined,
      toolboxSemver: () => undefined,
      item: itemSource,
    }
    expect(await ManifestExport.exportAgent(baseSource, mcpSpec.id)).toEqual({
      errors: [{ path: ["tools", 0, "mcp"], message: "MCP refs are not exported; use toolboxes instead" }],
    })

    const skill = Registry.Item.parse({
      id: Id.create("skill"),
      kind: "skill",
      name: "unpublished-skill",
      category: "common",
      description: "No versions yet.",
      spec: { body: "Hi", files: [] },
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    })
    const lockedSpec = AgentSpec.Info.parse({
      id: Id.create("agent"),
      name: "unpublished-lock",
      skills: [skill.id],
    })
    const lockedResult = await ManifestExport.exportAgent(
      {
        ...baseSource,
        agent: (id) => (id === lockedSpec.id ? lockedSpec : undefined),
        item: { ...itemSource, item: (id) => (id === skill.id ? skill : undefined) },
      },
      lockedSpec.id,
      { lock: "true" },
    )
    expect(lockedResult).toEqual({
      errors: [
        {
          path: ["skills", 0],
          message: "The skill 'unpublished-skill' has no published version for the lock",
        },
      ],
    })
  })

  test("refuses unknown toolbox names and legacy toolbox build pins without a version record", async () => {
    const toolboxID = Id.create("toolbox")
    const spec = AgentSpec.Info.parse({
      id: Id.create("agent"),
      name: "toolbox-refs",
      tools: [
        { toolbox: toolboxID, version: 7 },
        { toolbox: Id.create("toolbox"), version: 1 },
      ],
    })
    const itemSource: ManifestExport.ItemSource = {
      item: () => undefined,
      versions: async () => [],
      version: async () => undefined,
      file: async () => undefined,
    }
    const result = await ManifestExport.exportAgent(
      {
        agent: (id) => (id === spec.id ? spec : undefined),
        versions: async () => [],
        version: async () => undefined,
        providerName: () => undefined,
        toolboxName: (id) => (id === toolboxID ? "core-tools" : undefined),
        toolboxSemver: () => "0.1.0",
        item: itemSource,
      },
      spec.id,
    )
    expect(result).toHaveProperty("errors")
    const errors = (result as { errors: AgentSpec.FieldError[] }).errors
    expect(errors).toEqual([
      {
        path: ["tools", 1, "toolbox"],
        message: `Toolbox '${spec.tools[1] && "toolbox" in spec.tools[1] ? spec.tools[1].toolbox : ""}' does not exist`,
      },
    ])

    const noVersionRecord = await ManifestExport.exportAgent(
      {
        agent: (id) => (id === spec.id ? spec : undefined),
        versions: async () => [],
        version: async () => undefined,
        providerName: () => undefined,
        toolboxName: () => "core-tools",
        toolboxSemver: () => undefined,
        item: itemSource,
      },
      spec.id,
    )
    expect(noVersionRecord).toEqual({
      errors: [
        { path: ["tools", 0, "version"], message: "Toolbox 'core-tools' has no version 7" },
        { path: ["tools", 1, "version"], message: "Toolbox 'core-tools' has no version 1" },
      ],
    })
  })
})

test("exported agent YAML parses back through the manifest schema", async () => {
  const spec = Manifest.AgentInfo.parse({
    apiVersion: "xone.dev/agent/v1",
    name: "round-trip",
    description: "A prompt",
    category: "common",
    version: 2,
    "xone-id": Id.create("agent"),
    prompt: "Hello",
    skills: [{ skill: "s", label: "production" }],
    lock: [
      {
        kind: "skill",
        name: "s",
        label: "production",
        version: 2,
        hash: "a".repeat(64),
      },
    ],
  })
  const encoded = ManifestExport.encodeAgent(spec)
  expect(Bun.YAML.parse(new TextDecoder().decode(encoded.content))).toEqual(spec)
})
