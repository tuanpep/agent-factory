import { describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentSpec } from "@xone/contracts/agent-spec"
import type { Auth } from "@xone/contracts/auth"
import { Id } from "@xone/contracts/id"
import { Registry } from "@xone/contracts/registry"

import { AgentStore } from "../src/agent-store"
import { Builder } from "../src/builder"
import { FileStore } from "../src/file-store"
import { RegistryStore } from "../src/registry-store"
import { httpMcp } from "./lib/http-mcp"
import { adminActor } from "./lib/native"

const contributor: Auth.Actor = {
  id: "usr_00000000-0000-7000-8000-000000000002",
  email: "contributor@example.com",
  name: "Contributor",
  role: "contributor",
}

const item = (input: object) => Registry.Input.parse(input)
const spec = (input: object) => AgentSpec.Input.parse(input)

async function setup(options: { registry?: RegistryStore.Store } = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-registry-releases-"))
  const config = await Config.load({ directory })
  const registry = options.registry ?? RegistryStore.memory()
  const builder = await Builder.create(config, {
    agents: AgentStore.memory(),
    registry,
    files: FileStore.memory(),
    runs: Store.memory(),
    env: {},
    native: { workspaceDir: path.join(directory, "workspace") },
    model: ScriptedModel.create([]).model,
  })
  return {
    builder,
    registry,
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

async function setAutoPromote(builder: Builder.Info, autoPromote: boolean) {
  const settings = builder.settings.get()
  await builder.settings.update({ ...settings, registry: { ...settings.registry, autoPromote } })
}

const releases = async (builder: Builder.Info, id: string) =>
  (await builder.registry.releases(id))!.map(({ time: _time, ...rest }) => rest)

describe("registry releases", () => {
  test("publish and promote are admin-only registry writes", async () => {
    await using ctx = await setup()
    const prompt = await created(ctx.builder, { kind: "prompt", name: "voice", spec: { body: "One." } })

    await expect(ctx.builder.registry.publish(prompt.id, { changelog: "No" }, contributor)).rejects.toMatchObject({
      name: "ForbiddenError",
    })
    await expect(
      ctx.builder.registry.promote(prompt.id, "production", { version: 1 }, contributor),
    ).rejects.toMatchObject({ name: "ForbiddenError" })
    await expect(ctx.builder.registry.deprecate(prompt.id, 1, {}, contributor)).rejects.toMatchObject({
      name: "ForbiddenError",
    })
    await expect(
      ctx.builder.registry.update(
        prompt.id,
        item({ kind: "prompt", name: "voice", spec: { body: "Two." } }),
        contributor,
      ),
    ).rejects.toMatchObject({ name: "ForbiddenError" })

    expect((await ctx.builder.registry.versions(prompt.id))?.map((version) => version.version)).toEqual([1])
    expect(ctx.builder.registry.get(prompt.id)).toMatchObject({ labels: { latest: 1, production: 1 } })
    expect(await releases(ctx.builder, prompt.id)).toHaveLength(2)
    expect(
      await ctx.builder.registry.promote(prompt.id, "production", { version: 1, reason: "Same" }, adminActor),
    ).toMatchObject({ item: { labels: { latest: 1, production: 1 } } })
  })

  test("with autoPromote on, legacy saves publish a version and move production", async () => {
    await using ctx = await setup()
    expect(ctx.builder.settings.get().registry.autoPromote).toBe(true)
    const prompt = await created(ctx.builder, {
      kind: "prompt",
      name: "voice",
      spec: { body: "One." },
      changelog: "Initial",
    })
    expect(prompt).not.toHaveProperty("changelog")
    expect(ctx.builder.registry.get(prompt.id)).toMatchObject({ labels: { latest: 1, production: 1 } })
    expect(await releases(ctx.builder, prompt.id)).toEqual([
      { actor: "system", itemID: prompt.id, action: "published", to: 1 },
      { actor: "system", itemID: prompt.id, action: "promoted", label: "production", to: 1 },
    ])

    const updated = await ctx.builder.registry.update(
      prompt.id,
      item({ kind: "prompt", name: "voice", spec: { body: "Two." }, changelog: "Rewrite" }),
      adminActor,
    )
    expect(updated).toMatchObject({
      item: { spec: { body: "Two." }, labels: { latest: 2, production: 2 } },
    })
    expect(await ctx.builder.registry.versions(prompt.id)).toMatchObject([
      { version: 1, changelog: "Initial", author: "system" },
      { version: 2, changelog: "Rewrite", author: adminActor.id },
    ])
    expect(await releases(ctx.builder, prompt.id)).toEqual([
      { actor: "system", itemID: prompt.id, action: "published", to: 1 },
      { actor: "system", itemID: prompt.id, action: "promoted", label: "production", to: 1 },
      { actor: adminActor.id, itemID: prompt.id, action: "published", from: 1, to: 2 },
      { actor: adminActor.id, itemID: prompt.id, action: "promoted", label: "production", from: 1, to: 2 },
    ])
  })

  test("with autoPromote off, saves stop being production changes until promoted with CAS", async () => {
    await using ctx = await setup()
    await setAutoPromote(ctx.builder, false)
    const prompt = await created(ctx.builder, { kind: "prompt", name: "voice", spec: { body: "One." } })
    expect(await releases(ctx.builder, prompt.id)).toEqual([
      { actor: "system", itemID: prompt.id, action: "published", to: 1 },
    ])
    const first = ctx.builder.registry.get(prompt.id)
    expect(first?.kind === "prompt" ? first.labels : undefined).toEqual({ latest: 1 })

    await ctx.builder.registry.update(
      prompt.id,
      item({ kind: "prompt", name: "voice", spec: { body: "Two." }, changelog: "Rewrite" }),
      adminActor,
    )
    const saved = ctx.builder.registry.get(prompt.id)
    expect(saved?.kind === "prompt" ? saved.labels : undefined).toEqual({ latest: 2 })
    expect((await ctx.builder.registry.versions(prompt.id))?.map((version) => version.version)).toEqual([1, 2])

    await ctx.builder.registry.promote(prompt.id, "production", { version: 1, reason: "Stage" }, adminActor)
    expect(ctx.builder.registry.get(prompt.id)).toMatchObject({ labels: { latest: 2, production: 1 } })
    const follower = await ctx.builder.agents.create(spec({ name: "follower", prompts: [prompt.id] }), adminActor)
    if (!("spec" in follower)) throw new Error(JSON.stringify(follower))
    expect(ctx.builder.registry.usage(prompt.id)?.agents).toEqual([
      { id: follower.spec.id, name: "follower", ref: { label: "production" }, resolvedVersion: 1, versionsBehind: 0 },
    ])

    await expect(
      ctx.builder.registry.promote(prompt.id, "production", { version: 2, expectedVersion: 2 }, adminActor),
    ).resolves.toMatchObject({
      conflict: {
        fields: [{ path: ["revision"] }],
        current: { labels: { latest: 2, production: 1 } },
      },
    })
    expect(ctx.builder.registry.get(prompt.id)).toMatchObject({ labels: { latest: 2, production: 1 } })

    await ctx.builder.registry.promote(prompt.id, "production", { version: 2, expectedVersion: 1 }, adminActor)
    expect(ctx.builder.registry.usage(prompt.id)?.agents).toEqual([
      { id: follower.spec.id, name: "follower", ref: { label: "production" }, resolvedVersion: 2, versionsBehind: 0 },
    ])
    const rolledBack = await ctx.builder.registry.promote(
      prompt.id,
      "production",
      { version: 1, expectedVersion: 2, reason: "Bad rollout" },
      adminActor,
    )
    expect(rolledBack).toMatchObject({ item: { labels: { latest: 2, production: 1 } } })
    expect(await releases(ctx.builder, prompt.id)).toEqual([
      { actor: "system", itemID: prompt.id, action: "published", to: 1 },
      { actor: adminActor.id, itemID: prompt.id, action: "published", from: 1, to: 2 },
      { actor: adminActor.id, itemID: prompt.id, action: "promoted", label: "production", to: 1, reason: "Stage" },
      { actor: adminActor.id, itemID: prompt.id, action: "promoted", label: "production", from: 1, to: 2 },
      {
        actor: adminActor.id,
        itemID: prompt.id,
        action: "rolled_back",
        label: "production",
        from: 2,
        to: 1,
        reason: "Bad rollout",
      },
    ])
  })

  test("manual label moves stay in sync with store labels after an auto-promoted save", async () => {
    await using ctx = await setup()
    const prompt = await created(ctx.builder, { kind: "prompt", name: "voice", spec: { body: "One." } })
    await ctx.builder.registry.promote(prompt.id, "staging", { version: 1 }, adminActor)
    expect(ctx.builder.registry.get(prompt.id)).toMatchObject({
      labels: { latest: 1, production: 1, staging: 1 },
    })

    await ctx.builder.registry.update(
      prompt.id,
      item({ kind: "prompt", name: "voice", spec: { body: "Two." } }),
      adminActor,
    )
    expect(ctx.builder.registry.get(prompt.id)).toMatchObject({
      labels: { latest: 2, production: 2, staging: 1 },
    })

    const moved = await ctx.builder.registry.promote(
      prompt.id,
      "production",
      { version: 1, expectedVersion: 2 },
      adminActor,
    )
    expect(moved).toMatchObject({ item: { labels: { latest: 2, production: 1, staging: 1 } } })
    const staged = await ctx.builder.registry.promote(
      prompt.id,
      "staging",
      { version: 2, expectedVersion: 1 },
      adminActor,
    )
    expect(staged).toMatchObject({ item: { labels: { latest: 2, production: 1, staging: 2 } } })
    expect(ctx.builder.registry.get(prompt.id)).toMatchObject({
      labels: { latest: 2, production: 1, staging: 2 },
    })
  })

  test("publish creates the first version of a saved draft, honors CAS and autoPromote", async () => {
    const registry = RegistryStore.memory()
    const now = new Date().toISOString()
    const draft = Registry.Item.parse({
      id: Id.create("prompt"),
      kind: "prompt",
      name: "draft",
      spec: { body: "First." },
      createdAt: now,
      updatedAt: now,
    })
    const stored = await registry.create(draft)
    await using ctx = await setup({ registry })

    const first = await ctx.builder.registry.publish(
      draft.id,
      { changelog: "Initial", expectedDraftRevision: stored.revision },
      adminActor,
    )
    expect(first).toMatchObject({
      version: {
        itemID: draft.id,
        version: 1,
        changelog: "Initial",
        author: adminActor.id,
        spec: { body: "First." },
      },
    })
    expect(ctx.builder.registry.get(draft.id)).toMatchObject({ labels: { latest: 1, production: 1 } })
    expect(await releases(ctx.builder, draft.id)).toEqual([
      { actor: adminActor.id, itemID: draft.id, action: "published", to: 1 },
      { actor: adminActor.id, itemID: draft.id, action: "promoted", label: "production", to: 1 },
    ])

    await expect(
      ctx.builder.registry.publish(draft.id, { expectedDraftRevision: stored.revision + 99 }, adminActor),
    ).resolves.toMatchObject({
      conflict: { fields: [{ path: ["revision"] }], current: { labels: { latest: 1, production: 1 } } },
    })
    await expect(
      ctx.builder.registry.publish(draft.id, { expectedDraftRevision: 0 }, adminActor),
    ).resolves.toHaveProperty("errors")
    expect((await ctx.builder.registry.versions(draft.id))?.map((version) => version.version)).toEqual([1])
    expect(
      await ctx.builder.registry.publish("prm_00000000-0000-7000-8000-000000000099", {}, adminActor),
    ).toBeUndefined()
  })

  test("publishing unchanged content is a no-op, while autoPromote still moves production when on", async () => {
    const registry = RegistryStore.memory()
    const now = new Date().toISOString()
    const draft = Registry.Item.parse({
      id: Id.create("prompt"),
      kind: "prompt",
      name: "draft",
      spec: { body: "First." },
      createdAt: now,
      updatedAt: now,
    })
    await registry.create(draft)
    await using ctx = await setup({ registry })
    await setAutoPromote(ctx.builder, false)

    await ctx.builder.registry.publish(draft.id, { changelog: "Initial" }, adminActor)
    const unpublished = ctx.builder.registry.get(draft.id)
    expect(unpublished?.kind === "prompt" ? unpublished.labels : undefined).toEqual({ latest: 1 })
    const again = await ctx.builder.registry.publish(draft.id, { changelog: "Ignored" }, adminActor)
    expect(again).toMatchObject({ version: { version: 1, changelog: "Initial" } })
    expect((await ctx.builder.registry.versions(draft.id))?.map((version) => version.version)).toEqual([1])
    expect(await releases(ctx.builder, draft.id)).toEqual([
      { actor: adminActor.id, itemID: draft.id, action: "published", to: 1 },
    ])

    await setAutoPromote(ctx.builder, true)
    const promoted = await ctx.builder.registry.publish(draft.id, { changelog: "No-op" }, adminActor)
    expect(promoted).toMatchObject({ version: { version: 1 } })
    expect(ctx.builder.registry.get(draft.id)).toMatchObject({ labels: { latest: 1, production: 1 } })
    expect((await ctx.builder.registry.versions(draft.id))?.map((version) => version.version)).toEqual([1])
    expect(await releases(ctx.builder, draft.id)).toEqual([
      { actor: adminActor.id, itemID: draft.id, action: "published", to: 1 },
      { actor: adminActor.id, itemID: draft.id, action: "promoted", label: "production", to: 1 },
    ])
  })

  test("deprecate marks a version once and removal is refused while an agent labels or pins the item", async () => {
    await using ctx = await setup()
    const prompt = await created(ctx.builder, { kind: "prompt", name: "voice", spec: { body: "One." } })
    const deprecated = await ctx.builder.registry.deprecate(prompt.id, 1, { reason: "Superseded" }, adminActor)
    expect(deprecated).toMatchObject({ version: { itemID: prompt.id, version: 1, deprecated: true } })
    expect((await ctx.builder.registry.versions(prompt.id))?.[0]).toMatchObject({ version: 1, deprecated: true })
    expect(await ctx.builder.registry.version(prompt.id, 1)).toMatchObject({ version: 1, deprecated: true })
    expect(await ctx.builder.registry.deprecate(prompt.id, 99, {}, adminActor)).toBeUndefined()
    expect(await ctx.builder.registry.deprecate(prompt.id, 1, { reason: "Again" }, adminActor)).toEqual(deprecated)
    expect(await releases(ctx.builder, prompt.id)).toEqual([
      { actor: "system", itemID: prompt.id, action: "published", to: 1 },
      { actor: "system", itemID: prompt.id, action: "promoted", label: "production", to: 1 },
      { actor: adminActor.id, itemID: prompt.id, action: "deprecated", to: 1, reason: "Superseded" },
    ])

    const labelled = await ctx.builder.agents.create(
      spec({ name: "labelled", prompts: [{ prompt: prompt.id, label: "production" }] }),
      adminActor,
    )
    const pinned = await ctx.builder.agents.create(
      spec({ name: "pinned", prompts: [{ prompt: prompt.id, version: 1 }] }),
      adminActor,
    )
    if (!("spec" in labelled) || !("spec" in pinned)) throw new Error("Expected both agents")
    expect(await ctx.builder.registry.remove(prompt.id)).toEqual({
      errors: [{ path: ["id"], message: "Used by: labelled, pinned" }],
    })
    await ctx.builder.agents.remove(labelled.spec.id, adminActor)
    await ctx.builder.agents.remove(pinned.spec.id, adminActor)
    expect(await ctx.builder.registry.remove(prompt.id)).toBe(true)
    expect(await ctx.builder.registry.releases(prompt.id)).toBeUndefined()

    expect(await ctx.builder.registry.promote(prompt.id, "production", { version: 1 }, adminActor)).toBeUndefined()
    expect(await ctx.builder.registry.deprecate(prompt.id, 1, {}, adminActor)).toBeUndefined()
  })

  test("MCP items stay unversioned, unlabelled and outside release routes", async () => {
    await using remote = httpMcp()
    await using ctx = await setup()
    const server = await created(ctx.builder, {
      kind: "mcp",
      name: "remote",
      spec: { prefix: "remote", transport: { type: "http", url: remote.url, headers: {} } },
    })
    expect(ctx.builder.registry.get(server.id)).not.toHaveProperty("labels")
    expect(await ctx.builder.registry.publish(server.id, {}, adminActor)).toEqual({
      errors: [{ path: ["kind"], message: "MCP items are not versioned, labelled or hashed" }],
    })
    expect(await ctx.builder.registry.promote(server.id, "production", { version: 1 }, adminActor)).toEqual({
      errors: [{ path: ["kind"], message: "MCP items are not versioned, labelled or hashed" }],
    })
    expect(await ctx.builder.registry.deprecate(server.id, 1, {}, adminActor)).toEqual({
      errors: [{ path: ["kind"], message: "MCP items are not versioned, labelled or hashed" }],
    })
    expect(await ctx.builder.registry.releases(server.id)).toEqual([])
    expect(await ctx.builder.registry.versions(server.id)).toEqual([])
  })
})
