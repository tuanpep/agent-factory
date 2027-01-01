import { describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentSpec } from "@xone/contracts/agent-spec"
import { Id } from "@xone/contracts/id"
import type { Manifest } from "@xone/contracts/manifest"
import { Registry } from "@xone/contracts/registry"

import { AgentStore } from "../src/agent-store"
import { Builder } from "../src/builder"
import { FileStore } from "../src/file-store"
import { Hash } from "../src/hash"
import { ProviderStore } from "../src/provider-store"
import { RegistryStore } from "../src/registry-store"
import { ToolboxStore } from "../src/toolbox-store"
import { adminActor, publishNative } from "./lib/native"

const itemInput = (input: object) => Registry.Input.parse(input)
const agentInput = (input: object) => AgentSpec.Input.parse(input)

async function setup() {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-manifest-import-"))
  const config = await Config.load({ directory })
  const builder = await Builder.create(config, {
    newInstallMode: "observe",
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

async function createdItem(builder: Builder.Info, input: object) {
  const saved = await builder.registry.create(itemInput(input))
  if (!("item" in saved)) throw new Error(JSON.stringify(saved))
  return saved.item
}

async function createdAgent(builder: Builder.Info, input: object) {
  const saved = await builder.agents.create(agentInput(input), adminActor)
  if (!("spec" in saved)) throw new Error(JSON.stringify(saved))
  return saved.spec
}

function importedItem(result: Builder.SavedItem | undefined) {
  if (!result) throw new Error("missing import result")
  if (!("item" in result)) throw new Error(JSON.stringify(result))
  return result.item
}

function importedAgent(result: Builder.Saved | undefined) {
  if (!result) throw new Error("missing import result")
  if (!("spec" in result)) throw new Error(JSON.stringify(result))
  return result.spec
}

const base64 = (text: string) => Buffer.from(text).toString("base64")

const agentManifest = (input: Record<string, unknown>): Record<string, unknown> => ({
  apiVersion: "xone.dev/agent/v1",
  ...input,
})

describe("registry manifest import", () => {
  test("imports a skill folder with files as an unpublished draft and keeps names and bytes", async () => {
    await using ctx = await setup()
    const saved = await ctx.builder.registry.import(
      {
        kind: "skill",
        manifest: {
          name: "leave-policy",
          description: "Answers questions about employee leave.",
          metadata: { version: "7", category: "hr", "xone-id": Id.create("skill") },
          body: "# Leave policy\n\nAsk HR.",
          files: [{ name: "handbook.txt", content: base64("Employee handbook\n") }],
          license: "MIT",
          compatibility: "works with xone",
        },
      },
      adminActor,
    )
    const item = importedItem(saved)
    expect(item).toMatchObject({
      kind: "skill",
      name: "leave-policy",
      description: "Answers questions about employee leave.",
      category: "hr",
      spec: { body: "# Leave policy\n\nAsk HR." },
    })
    if (item.kind !== "skill") throw new Error("expected a skill")
    const [file] = item.spec.files
    expect(file).toMatchObject({
      name: "handbook.txt",
      size: Buffer.byteLength("Employee handbook\n"),
      chars: "Employee handbook".length,
    })
    expect(file?.id.startsWith("fil_")).toBe(true)
    expect(await ctx.builder.registry.fileText(item.id, file!.id)).toBe("Employee handbook")
    const download = await ctx.builder.registry.download(item.id, file!.id)
    expect(new TextDecoder().decode(new Uint8Array(await download!.blob.arrayBuffer()))).toBe("Employee handbook\n")
    expect(await ctx.builder.registry.versions(item.id)).toEqual([])
    expect(ctx.builder.registry.get(item.id)?.name).toBe("leave-policy")

    const external = importedItem(
      await ctx.builder.registry.import({
        kind: "skill",
        manifest: {
          name: "external",
          description: "Plain external Agent Skills folder.",
          metadata: {},
          files: [],
          body: "Do the thing.",
        },
      }),
    )
    expect(external).toMatchObject({ kind: "skill", category: "common", spec: { body: "Do the thing." } })
    expect(await ctx.builder.registry.versions(external.id)).toEqual([])

    const failed = await ctx.builder.registry.import({
      kind: "skill",
      manifest: {
        name: "broken-files",
        description: "Skips a broken attachment.",
        metadata: {},
        files: [{ name: "scan.pdf", content: base64("%%%") }],
        body: "Body.",
      },
    })
    expect(failed).toMatchObject({ errors: [{ path: ["files", 0] }] })
    expect(ctx.builder.registry.list({ kind: "skill" }).some((entry) => entry.name === "broken-files")).toBe(false)
  })

  test("imports nested files, keeps assets without text and exports the same paths", async () => {
    await using ctx = await setup()
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]).toString("base64")
    const files = [
      { name: "assets/logo.png", content: png },
      { name: "references/guide.md", content: base64("# Guide") },
      { name: "scripts/fill.py", content: base64("print(1)\n") },
    ]
    const saved = await ctx.builder.registry.import({
      kind: "skill",
      manifest: { name: "pdf-tools", description: "Works with PDFs.", metadata: { author: "Ada" }, files, body: "B." },
    })
    if (!saved || !("item" in saved) || saved.item.kind !== "skill") throw new Error(JSON.stringify(saved))
    const stored = saved.item.spec.files
    expect(stored.map((file) => [file.name, file.chars])).toEqual([
      ["assets/logo.png", 0],
      ["references/guide.md", 7],
      ["scripts/fill.py", 8],
    ])
    expect(await ctx.builder.registry.fileText(saved.item.id, stored[0]!.id)).toBe("")
    expect(await ctx.builder.registry.fileText(saved.item.id, stored[2]!.id)).toBe("print(1)")
    const exported = await ctx.builder.registry.export(saved.item.id)
    if (!exported || !("manifest" in exported)) throw new Error(JSON.stringify(exported))
    expect((exported.manifest as Manifest.Skill).files).toEqual(files)

    const upload = (name: string) =>
      ctx.builder.registry.upload(saved.item.id, {
        name,
        contentType: "text/plain",
        bytes: new TextEncoder().encode("text"),
      })
    expect(await upload("scripts")).toMatchObject({ errors: [{ path: ["name"] }] })
    expect(
      await ctx.builder.registry.upload(saved.item.id, {
        name: "photo.png",
        contentType: "image/png",
        bytes: new Uint8Array(Buffer.from(png, "base64")),
      }),
    ).toMatchObject({ errors: [{ path: ["file"] }] })
  })

  test("refuses an imported file over the size limit, and a path out of the skill", async () => {
    await using ctx = await setup()
    const manifest = { name: "big", description: "d", metadata: {}, body: "B." }
    const content = Buffer.alloc(Registry.MAX_FILE_BYTES + 1, "a").toString("base64")
    expect(
      await ctx.builder.registry.import({
        kind: "skill",
        manifest: { ...manifest, files: [{ name: "assets/big.bin", content }] },
      }),
    ).toMatchObject({ errors: [{ path: ["files", 0] }] })
    expect(
      await ctx.builder.registry.import({
        kind: "skill",
        manifest: { ...manifest, files: [{ name: "../out.txt", content: base64("x") }] },
      }),
    ).toMatchObject({ errors: [{ path: ["files", 0, "name"] }] })
    expect(ctx.builder.registry.list({ kind: "skill" }).some((entry) => entry.name === "big")).toBe(false)
  })

  test("updates an existing draft by name or ID, guards revision, and never publishes", async () => {
    await using ctx = await setup()
    expect(ctx.builder.settings.get().registry.autoPromote).toBe(true)
    const prompt = await createdItem(ctx.builder, {
      kind: "prompt",
      name: "system-rules",
      description: "Shared rules.",
      category: "support",
      spec: { body: "First." },
    })
    expect((await ctx.builder.registry.versions(prompt.id))?.map((entry) => entry.version)).toEqual([1])

    const updated = importedItem(
      await ctx.builder.registry.import(
        {
          kind: "prompt",
          manifest: {
            name: "System-Rules",
            description: "Shared rules.",
            metadata: { version: "1", category: "support" },
            body: "Second.",
          },
        },
        adminActor,
      ),
    )
    expect(updated.id).toBe(prompt.id)
    expect(updated).toMatchObject({ name: "System-Rules", spec: { body: "Second." } })
    const versions = await ctx.builder.registry.versions(prompt.id)
    expect(versions?.map((entry) => entry.version)).toEqual([1])
    expect((await ctx.builder.registry.version(prompt.id, 1))?.spec).toEqual({ body: "First." })

    const revision = 2
    const byID = importedItem(
      await ctx.builder.registry.import({
        kind: "prompt",
        itemID: prompt.id,
        expectedDraftRevision: revision,
        manifest: { name: "system-rules", description: "Shared rules.", metadata: {}, body: "Third." },
      }),
    )
    expect(byID.id).toBe(prompt.id)
    expect(byID.spec).toEqual({ body: "Third." })
    expect((await ctx.builder.registry.versions(prompt.id))?.map((entry) => entry.version)).toEqual([1])

    const stale = await ctx.builder.registry.import({
      kind: "prompt",
      itemID: prompt.id,
      expectedDraftRevision: revision,
      manifest: { name: "system-rules", description: "Shared rules.", metadata: {}, body: "Fourth." },
    })
    expect(stale).toMatchObject({
      conflict: {
        fields: [{ path: ["expectedDraftRevision"], message: "Draft is at revision 3; expected 2" }],
        current: { id: prompt.id, spec: { body: "Third." } },
      },
    })
    expect(
      await ctx.builder.registry.import({
        kind: "prompt",
        manifest: { name: "fresh", description: "New prompt.", metadata: {}, body: "Body." },
        expectedDraftRevision: 1,
      }),
    ).toEqual({
      errors: [
        {
          path: ["expectedDraftRevision"],
          message: "expectedDraftRevision is only valid when updating an existing item",
        },
      ],
    })
    expect(
      await ctx.builder.registry.import({
        kind: "prompt",
        itemID: Id.create("prompt"),
        manifest: {
          name: "missing",
          description: "Missing prompt.",
          metadata: {},
          body: "Body.",
        },
      }),
    ).toBeUndefined()

    const policy = importedItem(
      await ctx.builder.registry.import({
        kind: "policy",
        manifest: {
          apiVersion: "xone.dev/policy/v1",
          name: "spend-approval",
          description: "Ask before spending.",
          category: "finance",
          version: 3,
          "xone-id": Id.create("policy"),
          rules: { "payment_*": "ask" },
          noRemember: ["payment_create"],
        },
      }),
    )
    expect(policy).toMatchObject({
      kind: "policy",
      name: "spend-approval",
      category: "finance",
      spec: { rules: { "payment_*": "ask" }, noRemember: ["payment_create"] },
    })
    expect(await ctx.builder.registry.versions(policy.id)).toEqual([])
  })

  test("refuses unknown import kinds and reports schema errors at manifest paths", async () => {
    await using ctx = await setup()
    const unknown = await ctx.builder.registry.import({
      kind: "mcp",
      manifest: { name: "orders", category: "common", description: "", spec: { prefix: "orders" } },
    })
    expect(unknown).toMatchObject({ errors: [{ path: ["kind"] }] })
    const invalid = await ctx.builder.registry.import({
      kind: "prompt",
      manifest: { name: "Bad Name", description: "", metadata: {}, body: "", extra: true },
    })
    expect(invalid).toMatchObject({
      errors: expect.arrayContaining([
        expect.objectContaining({ path: ["name"] }),
        expect.objectContaining({ path: ["description"] }),
        expect.objectContaining({ path: ["body"] }),
        expect.objectContaining({ path: ["extra"] }),
      ]),
    })
  })
})

describe("agent manifest import", () => {
  test("resolves refs by name, ignores lock by default, and never publishes", async () => {
    await using ctx = await setup()
    const prompt = await createdItem(ctx.builder, {
      kind: "prompt",
      name: "system-rules",
      description: "Shared rules.",
      category: "support",
      spec: { body: "Be helpful." },
    })
    const skill = await createdItem(ctx.builder, {
      kind: "skill",
      name: "leave-policy",
      description: "Leave rules.",
      category: "hr",
      spec: { body: "Ask HR." },
    })
    const policy = await createdItem(ctx.builder, {
      kind: "policy",
      name: "spend-approval",
      description: "Ask before spending.",
      category: "finance",
      spec: { rules: { "payment_*": "ask" }, noRemember: [] },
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

    const manifest = agentManifest({
      name: "travel-planner",
      description: "Plans trips.",
      category: "travel",
      version: 4,
      "xone-id": Id.create("agent"),
      mode: "primary",
      provider: "openai-default",
      model: "gpt-5",
      prompt: "You are the travel planner.",
      prompts: [{ prompt: "System-Rules", label: "production" }],
      skills: [{ skill: "leave-policy", label: "production" }],
      policies: [{ policy: "spend-approval", version: 1 }],
      subagents: [{ agent: "booking", label: "production" }],
      tools: [{ toolbox: "core-tools", version: "0.1.0", tools: ["get_current_time"] }],
      permission: { "payment_*": "ask" },
      memory: { scope: "user" },
      limits: { maxSteps: 12 },
      lock: [{ kind: "skill", name: "leave-policy", version: 99, hash: "a".repeat(64) }],
    })
    const saved = importedAgent(await ctx.builder.agents.import({ manifest }, adminActor))
    expect(saved).toMatchObject({
      name: "travel-planner",
      description: "Plans trips.",
      category: "travel",
      prompt: "You are the travel planner.",
      prompts: [{ prompt: prompt.id, label: "production" }],
      skills: [{ skill: skill.id, label: "production" }],
      policies: [{ policy: policy.id, version: 1 }],
      subagents: [subagent.id],
      provider: provider.provider.id,
      model: "gpt-5",
      memory: { scope: "user" },
      limits: { maxSteps: 12 },
      tools: [{ toolbox: toolbox.id, version: "0.1.0", tools: ["get_current_time"] }],
    })
    expect(saved).not.toHaveProperty("lock")
    expect(await ctx.builder.agents.versions(saved.id)).toEqual([])
    expect(ctx.builder.agents.get(saved.id)?.errors).toEqual([])

    const updated = importedAgent(
      await ctx.builder.agents.import({
        manifest: { ...manifest, name: "travel-planner", prompt: "Updated planner." },
      }),
    )
    expect(updated.id).toBe(saved.id)
    expect(updated.prompt).toBe("Updated planner.")
    expect(await ctx.builder.agents.versions(saved.id)).toEqual([])
    expect(
      await ctx.builder.agents.import({ manifest: { ...manifest, name: "other" }, agentID: Id.create("agent") }),
    ).toBeUndefined()
  })

  test("reports missing names and selectors at each reference path, and guards revision", async () => {
    await using ctx = await setup()
    const missing = await ctx.builder.agents.import({
      manifest: agentManifest({
        name: "broken",
        prompts: [{ prompt: "missing", label: "production" }],
        skills: [{ skill: "missing", version: 1 }],
        policies: [{ policy: "missing", label: "production" }],
        subagents: [{ agent: "missing", label: "production" }],
        tools: [{ toolbox: "orders", version: "^1.0" }],
        provider: "nope",
      }),
    })
    expect(missing).toEqual({
      errors: [
        { path: ["prompts", 0], message: "The prompt 'missing' does not exist" },
        { path: ["skills", 0], message: "The skill 'missing' does not exist" },
        { path: ["policies", 0], message: "The policy 'missing' does not exist" },
        { path: ["subagents", 0], message: "The subagent 'missing' does not exist" },
        { path: ["tools", 0, "toolbox"], message: "The toolbox 'orders' does not exist" },
        { path: ["provider"], message: "The model provider 'nope' does not exist" },
      ],
    })

    await createdItem(ctx.builder, {
      kind: "prompt",
      name: "system-rules",
      description: "Rules.",
      category: "support",
      spec: { body: "Hi." },
    })
    const selectors = await ctx.builder.agents.import({
      manifest: agentManifest({
        name: "bad-selectors",
        prompts: [{ prompt: "system-rules", label: "staging" }],
        skills: [{ skill: "system-rules", version: 1 }],
        policies: [{ policy: "system-rules", version: 1 }],
      }),
    })
    expect(selectors).toEqual({
      errors: [
        { path: ["prompts", 0, "label"], message: "The prompt 'system-rules' has no label 'staging'" },
        { path: ["skills", 0], message: "The skill 'system-rules' does not exist" },
        { path: ["policies", 0], message: "The policy 'system-rules' does not exist" },
      ],
    })

    const created = importedAgent(await ctx.builder.agents.import({ manifest: agentManifest({ name: "worker" }) }))
    expect(created.name).toBe("worker")
    const stale = await ctx.builder.agents.import({
      manifest: agentManifest({ name: "worker", prompt: "Changed." }),
      agentID: created.id,
      expectedDraftRevision: 5,
    })
    expect(stale).toMatchObject({
      conflict: {
        fields: [{ path: ["expectedDraftRevision"], message: "Draft is at revision 1; expected 5" }],
        current: { id: created.id, name: "worker" },
      },
    })
    expect(
      await ctx.builder.agents.import({
        manifest: agentManifest({ name: "fresh" }),
        expectedDraftRevision: 1,
      }),
    ).toEqual({
      errors: [
        {
          path: ["expectedDraftRevision"],
          message: "expectedDraftRevision is only valid when updating an existing agent",
        },
      ],
    })
    expect(
      await ctx.builder.agents.import({ manifest: agentManifest({ name: "gone" }), agentID: Id.create("agent") }),
    ).toBeUndefined()
  })

  test("a locked import verifies versions, hashes and labels, and changing nothing on refusal", async () => {
    await using ctx = await setup()
    const skill = await createdItem(ctx.builder, {
      kind: "skill",
      name: "leave-policy",
      description: "Leave rules.",
      category: "hr",
      spec: { body: "Ask HR." },
    })
    const prompt = await createdItem(ctx.builder, {
      kind: "prompt",
      name: "system-rules",
      description: "Rules.",
      category: "support",
      spec: { body: "Be helpful." },
    })
    const policy = await createdItem(ctx.builder, {
      kind: "policy",
      name: "spend-approval",
      description: "Ask before spending.",
      category: "finance",
      spec: { rules: { "payment_*": "ask" }, noRemember: [] },
    })
    const agent = await createdAgent(ctx.builder, {
      name: "travel-planner",
      skills: [skill.id],
      prompts: [prompt.id],
      policies: [policy.id],
      prompt: "Original.",
    })
    const exported = await ctx.builder.agents.export(agent.id, { lock: "true" })
    if (!exported || "errors" in exported) throw new Error(JSON.stringify(exported))
    const manifest = exported.manifest as Manifest.AgentInfo
    expect(manifest.lock?.length).toBe(3)

    const imported = importedAgent(
      await ctx.builder.agents.import({
        manifest: { ...manifest, prompt: "Locked change." },
        agentID: agent.id,
        expectedDraftRevision: 1,
        locked: true,
      }),
    )
    expect(imported.prompt).toBe("Locked change.")
    expect((await ctx.builder.agents.versions(agent.id))?.map((entry) => entry.version)).toEqual([1])
    expect((await ctx.builder.agents.version(agent.id, 1))?.spec.prompt).toBe("Original.")

    const wrongHash = {
      ...manifest,
      lock: manifest.lock!.map((entry) => (entry.kind === "skill" ? { ...entry, hash: "f".repeat(64) } : entry)),
    }
    expect(await ctx.builder.agents.import({ manifest: wrongHash, agentID: agent.id, locked: true })).toEqual({
      errors: [{ path: ["skills", 0], message: "The skill 'leave-policy' version 1 does not match the lock hash" }],
    })

    const missingEntry = { ...manifest, lock: manifest.lock!.filter((entry) => entry.kind !== "skill") }
    expect(await ctx.builder.agents.import({ manifest: missingEntry, agentID: agent.id, locked: true })).toEqual({
      errors: [{ path: ["skills", 0], message: "The lock has no entry for skill 'leave-policy'" }],
    })

    const versionMismatch = {
      ...manifest,
      policies: [{ policy: "spend-approval", version: 1 }],
      lock: manifest.lock!.map((entry) => {
        if (entry.kind !== "policy") return entry
        const { label: _label, ...rest } = entry
        return { ...rest, version: 2 }
      }),
    }
    expect(await ctx.builder.agents.import({ manifest: versionMismatch, agentID: agent.id, locked: true })).toEqual({
      errors: [
        {
          path: ["policies", 0, "version"],
          message: "The lock pins version 2 of policy 'spend-approval', but the reference pins version 1",
        },
      ],
    })

    await ctx.builder.registry.update(skill.id, {
      kind: "skill",
      name: "leave-policy",
      description: "Leave rules.",
      category: "hr",
      spec: { body: "Ask HR early." },
    })
    const drift = await ctx.builder.agents.import({ manifest, agentID: agent.id, locked: true })
    expect(drift).toMatchObject({
      errors: [
        {
          path: ["skills", 0],
          message:
            "The label 'production' on skill 'leave-policy' now resolves to version 2, but the lock expects version 1",
        },
      ],
    })
    expect(ctx.builder.agents.get(agent.id)?.spec.prompt).toBe("Locked change.")
  })
})

describe("agent manifest io", () => {
  const io = AgentSpec.IO.parse({
    input: {
      schema: { type: "object", properties: { month: { type: "string", format: "date" } }, required: ["month"] },
      files: { accept: ["text/csv", ".pdf"], min: 1, max: 3, description: "Monthly receipts." },
    },
    output: {
      schema: { type: "object", properties: { total: { type: "number" } }, required: ["total"] },
      files: [{ name: "report.md", mediaType: "text/markdown", required: true }, { name: "notes.txt" }],
      filenameTemplate: "{name}-{runId}-{index}",
    },
  })

  async function exported(builder: Builder.Info, id: string, query: object = {}) {
    const result = await builder.agents.export(id, query)
    if (!result || "errors" in result) throw new Error(JSON.stringify(result))
    return { manifest: Bun.YAML.parse(new TextDecoder().decode(result.content)) as Record<string, unknown> }
  }

  test("keeps io through draft export, version export and import", async () => {
    await using ctx = await setup()
    await using target = await setup()
    const agent = await createdAgent(ctx.builder, { name: "expense-reporter", io })
    const version = await exported(ctx.builder, agent.id, { version: 1 })
    expect(version.manifest.io).toEqual(io)
    const draft = await exported(ctx.builder, agent.id)
    expect(draft.manifest.io).toEqual(io)

    const created = importedAgent(await target.builder.agents.import({ manifest: version.manifest }, adminActor))
    expect(created.io).toEqual(io)
    expect((await exported(target.builder, created.id)).manifest.io).toEqual(io)

    const updated = importedAgent(
      await ctx.builder.agents.import({ manifest: draft.manifest, agentID: agent.id }, adminActor),
    )
    expect(updated.io).toEqual(io)
    expect(Hash.agent(updated)).toBe(Hash.agent(agent))
  })

  test("leaves omitted io settings omitted and legacy specs unchanged", async () => {
    await using ctx = await setup()
    const legacy = await createdAgent(ctx.builder, { name: "legacy" })
    const partial = await createdAgent(ctx.builder, { name: "partial", io: { output: { files: [{ name: "a.md" }] } } })

    const manifest = (await exported(ctx.builder, legacy.id)).manifest
    expect(manifest).not.toHaveProperty("io")
    const imported = importedAgent(await ctx.builder.agents.import({ manifest, agentID: legacy.id }, adminActor))
    expect(imported).not.toHaveProperty("io")
    expect(Hash.agent(imported)).toBe(Hash.agent(legacy))

    const again = (await exported(ctx.builder, partial.id)).manifest
    expect(again.io).toStrictEqual({ output: { files: [{ name: "a.md" }] } })
  })
})
