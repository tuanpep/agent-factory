import { describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import type { Auth } from "@xone/contracts/auth"
import { Toolbox } from "@xone/contracts/toolbox"

import { Access } from "../src/access"
import type { AuditReport } from "../src/audit"
import { AgentStore } from "../src/agent-store"
import { Builder } from "../src/builder"
import { FileStore } from "../src/file-store"
import { RegistryStore } from "../src/registry-store"
import { ToolboxStore } from "../src/toolbox-store"
import { nativeInput } from "./lib/native"

const admin: Auth.Actor = {
  id: "usr_00000000-0000-7000-8000-000000000001",
  email: "admin@test.local",
  name: "Admin",
  role: "admin",
}

const contributor: Auth.Actor = {
  id: "usr_00000000-0000-7000-8000-000000000002",
  email: "contributor@test.local",
  name: "Contributor",
  role: "contributor",
}

const other: Auth.Actor = {
  id: "usr_00000000-0000-7000-8000-000000000003",
  email: "other@test.local",
  name: "Other",
  role: "contributor",
}

async function setup(options: { audit?: (entry: AuditReport.LifecycleEntry) => void | Promise<void> } = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-publish-semver-"))
  const config = await Config.load({ directory })
  const builder = await Builder.create(config, {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    files: FileStore.memory(),
    toolboxes: ToolboxStore.memory(),
    env: {},
    ...(options.audit === undefined ? {} : { lifecycleAudit: options.audit }),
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

function input(tools: Toolbox.NativeTool[], description = "Useful tools.") {
  return nativeInput({ name: "core-tools", prefix: "core", tools, description })
}

async function created(builder: Builder.Info, spec: Toolbox.Input, actor: Auth.Actor = admin) {
  const result = await builder.toolboxes.create(spec, actor)
  if (!("detail" in result)) throw new Error(JSON.stringify(result))
  return result.detail
}

function detailOf(saved: Awaited<ReturnType<Builder.Info["toolboxes"]["publish"]>>) {
  if (!saved || !("detail" in saved)) throw new Error(JSON.stringify(saved))
  return saved.detail
}

describe("publish and review approval assign semver", () => {
  test("first publish is 0.1.0 and later publishes use the computed diff with max(computed, requested)", async () => {
    await using ctx = await setup()
    const toolbox = await created(ctx.builder, input(["get_current_time"]))

    const first = detailOf(await ctx.builder.toolboxes.publish(toolbox.id, {}, admin))
    expect(first.publishedVersion).toBe(2)
    expect(ctx.builder.toolboxes.version(toolbox.id, 2)!.semver).toBe("0.1.0")
    expect(ctx.builder.toolboxes.list().find((entry) => entry.id === toolbox.id)).toMatchObject({
      semver: "0.1.0",
      build: 2,
    })

    // A description-only change is a patch.
    await ctx.builder.toolboxes.update(toolbox.id, input(["get_current_time"], "Updated description."), admin)
    const patched = detailOf(await ctx.builder.toolboxes.publish(toolbox.id, {}, admin))
    expect(patched.publishedVersion).toBe(4)
    expect(ctx.builder.toolboxes.version(toolbox.id, 4)!.semver).toBe("0.1.1")

    // The publisher may request a higher bump than computed.
    await ctx.builder.toolboxes.update(toolbox.id, input(["get_current_time"], "Raised description."), admin)
    const raised = detailOf(await ctx.builder.toolboxes.publish(toolbox.id, { bump: "minor" }, admin))
    expect(raised.publishedVersion).toBe(6)
    expect(ctx.builder.toolboxes.version(toolbox.id, 6)!.semver).toBe("0.2.0")

    // Adding a tool is a minor bump.
    await ctx.builder.toolboxes.update(toolbox.id, input(["get_current_time", "memory_save"]), admin)
    const computedMinor = detailOf(await ctx.builder.toolboxes.publish(toolbox.id, {}, admin))
    expect(computedMinor.publishedVersion).toBe(8)
    expect(ctx.builder.toolboxes.version(toolbox.id, 8)!.semver).toBe("0.3.0")

    // Requesting a lower bump never lowers the computed major bump.
    await ctx.builder.toolboxes.update(toolbox.id, input(["get_current_time"]), admin)
    const removed = detailOf(await ctx.builder.toolboxes.publish(toolbox.id, { bump: "patch" }, admin))
    expect(removed.publishedVersion).toBe(10)
    expect(ctx.builder.toolboxes.version(toolbox.id, 10)!.semver).toBe("1.0.0")
  })

  test("approving a contributor review computes the semver bump against the latest published version", async () => {
    await using ctx = await setup()
    const toolbox = await created(ctx.builder, input(["get_current_time"]), contributor)

    const submitted = await ctx.builder.toolboxes.submit(toolbox.id, { expectedDraftVersion: 1 }, contributor)
    if (!submitted || !("review" in submitted)) throw new Error(JSON.stringify(submitted))
    const first = await ctx.builder.toolboxes.approve(
      toolbox.id,
      submitted.review.id,
      { expectedDraftVersion: 1 },
      admin,
    )
    expect(detailOf(first).publishedVersion).toBe(2)
    expect(ctx.builder.toolboxes.version(toolbox.id, 2)!.semver).toBe("0.1.0")

    await ctx.builder.toolboxes.update(
      toolbox.id,
      input(["get_current_time", "memory_save"], "Added memory_save."),
      contributor,
    )
    const secondReview = await ctx.builder.toolboxes.submit(
      toolbox.id,
      { expectedDraftVersion: 3, expectedPublishedVersion: 2 },
      contributor,
    )
    if (!secondReview || !("review" in secondReview)) throw new Error(JSON.stringify(secondReview))
    const approved = await ctx.builder.toolboxes.approve(
      toolbox.id,
      secondReview.review.id,
      { expectedDraftVersion: 3, expectedPublishedVersion: 2 },
      admin,
    )
    expect(detailOf(approved).publishedVersion).toBe(4)
    expect(ctx.builder.toolboxes.version(toolbox.id, 4)!.semver).toBe("0.2.0")
    expect(
      ctx.builder.toolboxes.reviews(toolbox.id)!.find((entry) => entry.id === secondReview.review.id),
    ).toMatchObject({
      state: "approved",
      publishedVersion: 4,
    })
  })

  test("rollback publishes older content as a new patch version without rewriting versions", async () => {
    await using ctx = await setup()
    const toolbox = await created(ctx.builder, input(["get_current_time"]))
    const first = detailOf(await ctx.builder.toolboxes.publish(toolbox.id, { note: "first" }, admin))
    expect(ctx.builder.toolboxes.version(toolbox.id, 2)!.semver).toBe("0.1.0")

    await ctx.builder.toolboxes.update(toolbox.id, input(["get_current_time"], "Changed description."), admin)
    const second = detailOf(await ctx.builder.toolboxes.publish(toolbox.id, { note: "second" }, admin))
    expect(ctx.builder.toolboxes.version(toolbox.id, 4)!.semver).toBe("0.1.1")

    const before = ctx.builder.toolboxes.versions(toolbox.id)!
    const rolled = detailOf(await ctx.builder.toolboxes.rollback(toolbox.id, { version: 2 }, admin))
    expect(rolled.publishedVersion).toBe(5)

    const rollbackVersion = ctx.builder.toolboxes.version(toolbox.id, 5)!
    expect(rollbackVersion).toMatchObject({
      version: 5,
      semver: "0.1.2",
      build: 5,
      status: "published",
      revertedFrom: 2,
      note: null,
      deprecatedAt: null,
      yankedAt: null,
    })
    expect(rollbackVersion.spec).toEqual(first.spec)

    // Existing published versions keep their content, semver and lifecycle fields unchanged.
    const after = ctx.builder.toolboxes.versions(toolbox.id)!
    expect(after.slice(0, before.length)).toEqual(before)
    expect(ctx.builder.toolboxes.version(toolbox.id, 2)!.spec).toEqual(first.spec)
    expect(ctx.builder.toolboxes.version(toolbox.id, 2)!.semver).toBe("0.1.0")
    expect(ctx.builder.toolboxes.version(toolbox.id, 4)!.semver).toBe("0.1.1")
    expect(second.publishedVersion).toBe(4)

    // Rolling back to a newer published version still creates a patch and never rewrites the old content.
    const again = detailOf(await ctx.builder.toolboxes.rollback(toolbox.id, { version: 4 }, admin))
    expect(again.publishedVersion).toBe(6)
    expect(ctx.builder.toolboxes.version(toolbox.id, 6)).toMatchObject({
      semver: "0.1.3",
      revertedFrom: 4,
    })
    expect(ctx.builder.toolboxes.version(toolbox.id, 6)!.spec).toEqual(second.spec)
  })
})

describe("deprecate, yank and undeprecate", () => {
  test("owner and admin may change lifecycle with timestamps, audit entries and draft protection", async () => {
    const sink: AuditReport.LifecycleEntry[] = []
    await using ctx = await setup({ audit: (entry) => void sink.push(entry) })
    const toolbox = await created(ctx.builder, input(["get_current_time"]), contributor)
    const submitted = await ctx.builder.toolboxes.submit(toolbox.id, { expectedDraftVersion: 1 }, contributor)
    if (!submitted || !("review" in submitted)) throw new Error(JSON.stringify(submitted))
    const approved = await ctx.builder.toolboxes.approve(
      toolbox.id,
      submitted.review.id,
      { expectedDraftVersion: 1 },
      admin,
    )
    expect(detailOf(approved).publishedVersion).toBe(2)

    await expect(ctx.builder.toolboxes.deprecate(toolbox.id, 2, other)).rejects.toBeInstanceOf(Access.ForbiddenError)
    await expect(ctx.builder.toolboxes.yank(toolbox.id, 2, other)).rejects.toBeInstanceOf(Access.ForbiddenError)
    await expect(ctx.builder.toolboxes.undeprecate(toolbox.id, 2, other)).rejects.toBeInstanceOf(Access.ForbiddenError)

    const deprecated = await ctx.builder.toolboxes.deprecate(toolbox.id, 2, contributor)
    if (!deprecated || !("version" in deprecated)) throw new Error(JSON.stringify(deprecated))
    expect(deprecated.version).toMatchObject({ version: 2, semver: "0.1.0", yankedAt: null })
    expect(deprecated.version.deprecatedAt).toEqual(expect.any(String))
    const firstDeprecatedAt = deprecated.version.deprecatedAt

    // Repeating deprecate keeps the original timestamp.
    const repeated = await ctx.builder.toolboxes.deprecate(toolbox.id, 2, contributor)
    if (!repeated || !("version" in repeated)) throw new Error(JSON.stringify(repeated))
    expect(repeated.version.deprecatedAt).toBe(firstDeprecatedAt)

    const yanked = await ctx.builder.toolboxes.yank(toolbox.id, 2, contributor)
    if (!yanked || !("version" in yanked)) throw new Error(JSON.stringify(yanked))
    expect(yanked.version).toMatchObject({ deprecatedAt: firstDeprecatedAt })
    expect(yanked.version.yankedAt).toEqual(expect.any(String))

    const undeprecated = await ctx.builder.toolboxes.undeprecate(toolbox.id, 2, contributor)
    if (!undeprecated || !("version" in undeprecated)) throw new Error(JSON.stringify(undeprecated))
    expect(undeprecated.version.deprecatedAt).toBeNull()
    expect(undeprecated.version.yankedAt).toBe(yanked.version.yankedAt)

    expect(ctx.builder.toolboxes.versions(toolbox.id)!.find((entry) => entry.version === 2)).toMatchObject({
      deprecatedAt: null,
      yankedAt: yanked.version.yankedAt,
    })
    expect(ctx.builder.toolboxes.list().find((entry) => entry.id === toolbox.id)).toMatchObject({
      semver: "0.1.0",
      deprecatedAt: null,
      yankedAt: yanked.version.yankedAt,
    })

    // Admins may manage lifecycle on any toolbox.
    const adminUndeprecate = await ctx.builder.toolboxes.deprecate(toolbox.id, 2, admin)
    expect(adminUndeprecate).toMatchObject({ version: { version: 2 } })
    const adminUndeprecateAgain = await ctx.builder.toolboxes.undeprecate(toolbox.id, 2, admin)
    expect(adminUndeprecateAgain).toMatchObject({ version: { deprecatedAt: null } })

    // Drafts and unknown versions are refused without changing state.
    expect(await ctx.builder.toolboxes.deprecate(toolbox.id, 1, admin)).toMatchObject({
      errors: [{ path: ["version"], message: "Version 1 is not a published version" }],
    })
    expect(await ctx.builder.toolboxes.yank(toolbox.id, 99, admin)).toBeUndefined()

    const entries = ctx.builder.auditToolboxLifecycle()
    expect(entries).toEqual(sink)
    expect(entries.map((entry) => entry.action)).toEqual([
      "deprecate",
      "deprecate",
      "yank",
      "undeprecate",
      "deprecate",
      "undeprecate",
    ])
    expect(entries[0]).toEqual({
      at: expect.any(String),
      action: "deprecate",
      toolboxID: toolbox.id,
      version: 2,
      semver: "0.1.0",
      actorID: contributor.id,
      actorName: contributor.name,
      actorRole: "contributor",
    })
    expect(entries.at(-1)).toMatchObject({
      action: "undeprecate",
      actorID: admin.id,
      actorRole: "admin",
    })
  })

  test("lifecycle changes survive a builder restart on the same store", async () => {
    const store = ToolboxStore.memory()
    const directory = await mkdtemp(path.join(tmpdir(), "xone-lifecycle-restart-"))
    const config = await Config.load({ directory })
    const options = {
      newInstallMode: "observe" as const,
      agents: AgentStore.memory(),
      registry: RegistryStore.memory(),
      files: FileStore.memory(),
      toolboxes: store,
      env: {},
      native: { workspaceDir: path.join(directory, "workspace") },
      runs: Store.memory(),
      model: ScriptedModel.create([]).model,
    }
    const first = await Builder.create(config, options)
    try {
      const toolbox = await created(first, input(["get_current_time"]))
      detailOf(await first.toolboxes.publish(toolbox.id, {}, admin))
      const deprecated = await first.toolboxes.deprecate(toolbox.id, 2, admin)
      if (!deprecated || !("version" in deprecated)) throw new Error(JSON.stringify(deprecated))
      const yanked = await first.toolboxes.yank(toolbox.id, 2, admin)
      if (!yanked || !("version" in yanked)) throw new Error(JSON.stringify(yanked))
    } finally {
      await first.close()
    }
    const restarted = await Builder.create(config, options)
    try {
      const listed = restarted.toolboxes.list()
      expect(listed).toHaveLength(1)
      expect(restarted.toolboxes.version(listed[0]!.id, 2)).toMatchObject({
        semver: "0.1.0",
        deprecatedAt: expect.any(String),
        yankedAt: expect.any(String),
      })
    } finally {
      await restarted.close()
      await rm(directory, { recursive: true, force: true })
    }
  })
})
