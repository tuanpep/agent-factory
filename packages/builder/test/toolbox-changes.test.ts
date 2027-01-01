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
import { Settings } from "@xone/contracts/settings"
import { Toolbox } from "@xone/contracts/toolbox"

import { Access } from "../src/access"
import { AgentStore } from "../src/agent-store"
import { Builder } from "../src/builder"
import { FileStore } from "../src/file-store"
import { Hash } from "../src/hash"
import { RegistryStore } from "../src/registry-store"
import { SecretBox } from "../src/secret-box"
import { SecretStore } from "../src/secret-store"
import { ToolboxStore } from "../src/toolbox-store"

const admin: Auth.Actor = {
  id: "usr_00000000-0000-7000-8000-000000000001",
  email: "admin@example.com",
  name: "Admin",
  role: "admin",
}
const contributorA: Auth.Actor = {
  id: "usr_00000000-0000-7000-8000-000000000002",
  email: "a@example.com",
  name: "Ada",
  role: "contributor",
}
const contributorB: Auth.Actor = {
  id: "usr_00000000-0000-7000-8000-000000000003",
  email: "b@example.com",
  name: "Ben",
  role: "contributor",
}

function keyring(): SecretBox.Keyring {
  return { active: "k1", keys: { k1: Buffer.alloc(32, 1).toString("base64") } }
}

function getOrderOperation(overrides: object = {}): Toolbox.HttpOperation {
  return Toolbox.HttpOperation.parse({
    name: "get_order",
    description: "Look up one order.",
    method: "GET",
    path: "/orders/{id}",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["id"],
      properties: { id: { type: "string" } },
    },
    fixed: { query: {} },
    response: { select: ["id"], maxBytes: 2000 },
    risk: "read",
    ...overrides,
  })
}

function withOperationDescription(input: Toolbox.Spec, description: string): Toolbox.Spec {
  const source = input.sources[0]
  if (!source || source.type !== "api") throw new Error("Expected an API source")
  return { ...input, sources: [{ ...source, operations: [getOrderOperation({ description })] }] }
}

function withOperationTrust(input: Toolbox.Spec, trust: Toolbox.Trust): Toolbox.Spec {
  const source = input.sources[0]
  if (!source || source.type !== "api") throw new Error("Expected an API source")
  return { ...input, sources: [{ ...source, operations: [getOrderOperation({ trust })] }] }
}

function toolboxInput(overrides: object = {}) {
  const host = "api.example.com"
  return Toolbox.Input.parse({
    name: "orders",
    description: "Read orders.",
    category: "travel",
    prefix: "orders",
    enabled: true,
    sources: [
      {
        type: "api",
        id: "orders-api",
        name: "Orders API",
        baseUrl: "https://api.example.com",
        credentials: [{ secret: "ORDERS_TOKEN", header: "Authorization", prefix: "Bearer ", host, scheme: "https" }],
        allowHosts: [host],
        limits: { rateLimitPerMinute: 0, timeoutMs: 5000 },
        operations: [getOrderOperation()],
      },
    ],
    ...overrides,
  })
}

async function setup() {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-toolbox-changes-"))
  const config = await Config.load({ directory })
  const registry = RegistryStore.memory()
  await registry.setSettings(
    Settings.Info.parse({
      permission: { "*": "allow" },
      registry: { allowEnv: [] },
      egress: { approvedInternalHosts: ["127.0.0.1"] },
    }),
    (await registry.state()).settings.revision,
  )
  const toolboxes = ToolboxStore.memory()
  const input = toolboxInput()
  const id = Id.create("toolbox")
  const now = new Date().toISOString()
  const head: ToolboxStore.HeadRecord = {
    id,
    name: input.name,
    enabled: input.enabled,
    draftVersion: 1,
    publishedVersion: 1,
    ownerID: admin.id,
    envFallback: false,
    visibility: "org",
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  }
  const version: ToolboxStore.VersionRecord = {
    id,
    version: 1,
    spec: input,
    hash: Hash.toolboxSpec(input),
    status: "published",
    note: null,
    revertedFrom: null,
    ownerID: admin.id,
    envFallback: false,
    createdAt: now,
    publishedAt: now,
  }
  await toolboxes.create(head, version)
  await toolboxes.saveMaintainers(head, [admin.id])
  const builder = await Builder.create(config, {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry,
    files: FileStore.memory(),
    toolboxes,
    runs: Store.memory(),
    secretStore: SecretStore.memory(),
    secretKeyring: keyring(),
    env: {},
    native: { workspaceDir: path.join(directory, "workspace") },
    model: ScriptedModel.create([]).model,
  })
  await builder.secrets.put(admin.id, "ORDERS_TOKEN", "owner-secret")
  return {
    builder,
    toolboxes,
    input,
    toolboxID: id,
    async [Symbol.asyncDispose]() {
      await builder.close()
      await rm(directory, { recursive: true, force: true })
    },
  }
}

describe("builder change request lifecycle", () => {
  test("open, edit with expectedRevision, submit, approve publishes, and reject works", async () => {
    await using ctx = await setup()
    const toolboxID = ctx.toolboxID
    const opened = await ctx.builder.toolboxes.openChange(
      toolboxID,
      { baseVersion: 1, title: "Add orders", description: "Change request description" },
      contributorB,
    )
    if (!opened || !("change" in opened)) throw new Error(JSON.stringify(opened))
    expect(opened.change).toMatchObject({
      toolboxID,
      baseVersion: 1,
      revision: 1,
      state: "open",
      title: "Add orders",
      description: "Change request description",
      authorID: contributorB.id,
      authorName: contributorB.name,
      review: null,
      spec: ctx.input,
    })

    const updated = await ctx.builder.toolboxes.updateChange(
      toolboxID,
      opened.change.id,
      { ...ctx.input, description: "Better lookup.", expectedRevision: 1, title: "Updated title" },
      contributorB,
    )
    if (!updated || !("change" in updated)) throw new Error(JSON.stringify(updated))
    expect(updated.change).toMatchObject({
      revision: 2,
      state: "open",
      title: "Updated title",
      spec: { description: "Better lookup." },
    })
    expect(updated.change.hash).toBe(Hash.toolboxSpec(updated.change.spec))

    const stale = await ctx.builder.toolboxes.updateChange(
      toolboxID,
      opened.change.id,
      { ...ctx.input, expectedRevision: 1 },
      contributorB,
    )
    expect(stale).toMatchObject({
      conflict: { fields: [{ path: ["expectedRevision"] }], current: { revision: 2 } },
    })

    await expect(
      ctx.builder.toolboxes.updateChange(
        toolboxID,
        opened.change.id,
        { ...ctx.input, expectedRevision: 2 },
        contributorA,
      ),
    ).rejects.toBeInstanceOf(Access.ForbiddenError)

    const submitted = await ctx.builder.toolboxes.submitChange(
      toolboxID,
      opened.change.id,
      { expectedRevision: 2, note: "Please review" },
      contributorB,
    )
    if (!submitted || !("change" in submitted)) throw new Error(JSON.stringify(submitted))
    expect(submitted.change).toMatchObject({
      state: "submitted",
      revision: 2,
      review: {
        state: "pending",
        changeID: opened.change.id,
        revision: 2,
        hash: updated.change.hash,
        submitterID: contributorB.id,
        note: "Please review",
      },
    })

    const approved = await ctx.builder.toolboxes.approveChange(
      toolboxID,
      opened.change.id,
      { expectedRevision: 2, note: "Approved" },
      admin,
    )
    if (!approved || !("change" in approved)) throw new Error(JSON.stringify(approved))
    expect(approved.change).toMatchObject({
      state: "approved",
      revision: 2,
      review: {
        state: "approved",
        changeID: opened.change.id,
        revision: 2,
        publishedVersion: 2,
        reviewerID: admin.id,
        decisionNote: "Approved",
      },
    })
    expect(ctx.builder.toolboxes.get(toolboxID)?.publishedVersion).toBe(2)
    expect(ctx.builder.toolboxes.version(toolboxID, 2)).toMatchObject({
      status: "published",
      spec: { description: "Better lookup." },
    })

    const second = await ctx.builder.toolboxes.openChange(toolboxID, { baseVersion: 2 }, contributorB)
    if (!second || !("change" in second)) throw new Error(JSON.stringify(second))
    const secondSubmitted = await ctx.builder.toolboxes.submitChange(
      toolboxID,
      second.change.id,
      { expectedRevision: 1 },
      contributorB,
    )
    expect(secondSubmitted).toMatchObject({ change: { state: "submitted" } })
    await expect(
      ctx.builder.toolboxes.rejectChange(toolboxID, second.change.id, { expectedRevision: 1 }, contributorB),
    ).rejects.toBeInstanceOf(Access.ForbiddenError)
    const rejected = await ctx.builder.toolboxes.rejectChange(
      toolboxID,
      second.change.id,
      { expectedRevision: 1, note: "Not now" },
      admin,
    )
    if (!rejected || !("change" in rejected)) throw new Error(JSON.stringify(rejected))
    expect(rejected.change).toMatchObject({
      state: "rejected",
      review: { state: "rejected", reviewerID: admin.id, decisionNote: "Not now" },
    })
    expect(
      await ctx.builder.toolboxes.approveChange(toolboxID, second.change.id, { expectedRevision: 1 }, admin),
    ).toMatchObject({ errors: [{ path: ["state"] }] })
  })

  test("editing a submitted change keeps the review bound to its revision as changed-since-review", async () => {
    await using ctx = await setup()
    const toolboxID = ctx.toolboxID
    const opened = await ctx.builder.toolboxes.openChange(toolboxID, { baseVersion: 1 }, contributorB)
    if (!opened || !("change" in opened)) throw new Error(JSON.stringify(opened))
    const submitted = await ctx.builder.toolboxes.submitChange(
      toolboxID,
      opened.change.id,
      { expectedRevision: 1 },
      contributorB,
    )
    if (!submitted || !("change" in submitted)) throw new Error(JSON.stringify(submitted))
    const firstReview = submitted.change.review!

    const edited = await ctx.builder.toolboxes.updateChange(
      toolboxID,
      opened.change.id,
      { ...ctx.input, description: "Edited after submit.", expectedRevision: 1 },
      contributorB,
    )
    if (!edited || !("change" in edited)) throw new Error(JSON.stringify(edited))
    expect(edited.change).toMatchObject({
      revision: 2,
      state: "submitted",
      review: { id: firstReview.id, state: "pending", revision: 1 },
    })
    expect(ctx.builder.toolboxes.reviews(toolboxID)).toMatchObject([
      { id: firstReview.id, state: "pending", revision: 1 },
    ])

    const stale = await ctx.builder.toolboxes.approveChange(toolboxID, opened.change.id, { expectedRevision: 2 }, admin)
    expect(stale).toMatchObject({
      errors: [{ path: ["review"], message: expect.stringContaining("changed since") }],
    })

    const resubmitted = await ctx.builder.toolboxes.submitChange(
      toolboxID,
      opened.change.id,
      { expectedRevision: 2 },
      contributorB,
    )
    if (!resubmitted || !("change" in resubmitted)) throw new Error(JSON.stringify(resubmitted))
    expect(resubmitted.change.review).toMatchObject({ state: "pending", revision: 2 })
    expect(resubmitted.change.review?.id).not.toBe(firstReview.id)
    expect(ctx.builder.toolboxes.reviews(toolboxID)!.find((entry) => entry.id === firstReview.id)).toMatchObject({
      state: "superseded",
    })

    const approved = await ctx.builder.toolboxes.approveChange(
      toolboxID,
      opened.change.id,
      { expectedRevision: 2 },
      admin,
    )
    expect(approved).toMatchObject({ change: { state: "approved", review: { state: "approved", revision: 2 } } })
  })

  test("rebase merges non-conflicting fields onto the latest version and reports per-field conflicts", async () => {
    await using ctx = await setup()
    const toolboxID = ctx.toolboxID

    const first = await ctx.builder.toolboxes.openChange(toolboxID, { baseVersion: 1 }, contributorB)
    if (!first || !("change" in first)) throw new Error(JSON.stringify(first))
    const edited = await ctx.builder.toolboxes.updateChange(
      toolboxID,
      first.change.id,
      {
        ...withOperationDescription(ctx.input, "Contributor lookup."),
        expectedRevision: 1,
      },
      contributorB,
    )
    expect(edited).toMatchObject({ change: { revision: 2 } })

    const draftOne = await ctx.builder.toolboxes.update(
      toolboxID,
      { ...ctx.input, description: "Admin read orders.", expectedDraftVersion: 1 },
      admin,
    )
    expect(draftOne).toMatchObject({ detail: { draftVersion: 2 } })
    const publishedOne = await ctx.builder.toolboxes.publish(
      toolboxID,
      { expectedDraftVersion: 2, expectedPublishedVersion: 1 },
      admin,
    )
    expect(publishedOne).toMatchObject({ detail: { publishedVersion: 3 } })

    const rebased = await ctx.builder.toolboxes.rebaseChange(
      toolboxID,
      first.change.id,
      { expectedRevision: 2 },
      contributorB,
    )
    if (!rebased || !("change" in rebased)) throw new Error(JSON.stringify(rebased))
    expect(rebased.change).toMatchObject({
      baseVersion: 3,
      revision: 3,
      state: "open",
      conflicts: [],
      spec: {
        description: "Admin read orders.",
        sources: [{ operations: [{ description: "Contributor lookup." }] }],
      },
    })
    expect(rebased.change.hash).toBe(Hash.toolboxSpec(rebased.change.spec))

    const noop = await ctx.builder.toolboxes.rebaseChange(
      toolboxID,
      first.change.id,
      { expectedRevision: 3 },
      contributorB,
    )
    expect(noop).toMatchObject({ change: { baseVersion: 3, revision: 3, conflicts: [] } })

    const second = await ctx.builder.toolboxes.openChange(toolboxID, { baseVersion: 3 }, contributorB)
    if (!second || !("change" in second)) throw new Error(JSON.stringify(second))
    const secondEdited = await ctx.builder.toolboxes.updateChange(
      toolboxID,
      second.change.id,
      {
        ...withOperationDescription(ctx.input, "Contributor get order."),
        description: "Contributor read orders.",
        expectedRevision: 1,
      },
      contributorB,
    )
    expect(secondEdited).toMatchObject({ change: { revision: 2 } })

    const draftTwo = await ctx.builder.toolboxes.update(
      toolboxID,
      {
        ...withOperationDescription(ctx.input, "Admin get order."),
        description: "Admin read orders.",
        expectedDraftVersion: 2,
      },
      admin,
    )
    expect(draftTwo).toMatchObject({ detail: { draftVersion: 4 } })
    const publishedTwo = await ctx.builder.toolboxes.publish(
      toolboxID,
      { expectedDraftVersion: 4, expectedPublishedVersion: 3 },
      admin,
    )
    expect(publishedTwo).toMatchObject({ detail: { publishedVersion: 5 } })

    const conflicting = await ctx.builder.toolboxes.rebaseChange(
      toolboxID,
      second.change.id,
      { expectedRevision: 2 },
      contributorB,
    )
    if (!conflicting || !("change" in conflicting)) throw new Error(JSON.stringify(conflicting))
    expect(conflicting.change).toMatchObject({
      baseVersion: 5,
      revision: 3,
      conflicts: [
        {
          path: ["sources", 0, "operations", 0, "description"],
          message: expect.any(String),
        },
      ],
      spec: {
        description: "Contributor read orders.",
        sources: [{ operations: [{ description: "Contributor get order." }] }],
      },
    })

    const repeated = await ctx.builder.toolboxes.rebaseChange(
      toolboxID,
      second.change.id,
      { expectedRevision: 3 },
      contributorB,
    )
    if (!repeated || !("change" in repeated)) throw new Error(JSON.stringify(repeated))
    expect(repeated.change).toMatchObject({
      baseVersion: 5,
      revision: 3,
      conflicts: [
        {
          path: ["sources", 0, "operations", 0, "description"],
          message: expect.any(String),
        },
      ],
      spec: {
        description: "Contributor read orders.",
        sources: [{ operations: [{ description: "Contributor get order." }] }],
      },
    })

    const submitted = await ctx.builder.toolboxes.submitChange(
      toolboxID,
      second.change.id,
      { expectedRevision: 3 },
      contributorB,
    )
    expect(submitted).toMatchObject({ change: { state: "submitted" } })
    expect(
      await ctx.builder.toolboxes.approveChange(toolboxID, second.change.id, { expectedRevision: 3 }, admin),
    ).toMatchObject({ errors: [{ path: ["conflicts"] }] })

    const resolved = await ctx.builder.toolboxes.updateChange(
      toolboxID,
      second.change.id,
      {
        ...withOperationDescription(ctx.input, "Admin get order."),
        description: "Contributor read orders.",
        expectedRevision: 3,
      },
      contributorB,
    )
    if (!resolved || !("change" in resolved)) throw new Error(JSON.stringify(resolved))
    expect(resolved.change).toMatchObject({ revision: 4 })
    expect(resolved.change.conflicts).toBeUndefined()
    await ctx.builder.toolboxes.submitChange(toolboxID, second.change.id, { expectedRevision: 4 }, contributorB)
    expect(
      await ctx.builder.toolboxes.approveChange(toolboxID, second.change.id, { expectedRevision: 4 }, admin),
    ).toMatchObject({ change: { state: "approved" } })
  })

  test("a maintainer-approved change request can mark an operation trusted", async () => {
    await using ctx = await setup()
    const toolboxID = ctx.toolboxID
    const initialAgent = await ctx.builder.agents.create(
      AgentSpec.Input.parse({
        name: "initial-trust",
        prompt: "Read orders.",
        tools: [{ toolbox: toolboxID, version: 1, tools: ["get_order"] }],
      }),
      admin,
    )
    if (!("spec" in initialAgent)) throw new Error(JSON.stringify(initialAgent))
    const initialTool = ctx.builder.engine.agents
      .get(initialAgent.spec.id)!
      .tools.find((tool) => tool.name === "orders_get_order")!
    expect(initialTool.trust).toBe("untrusted")

    const opened = await ctx.builder.toolboxes.openChange(toolboxID, { baseVersion: 1 }, contributorB)
    if (!opened || !("change" in opened)) throw new Error(JSON.stringify(opened))
    const updated = await ctx.builder.toolboxes.updateChange(
      toolboxID,
      opened.change.id,
      { ...withOperationTrust(ctx.input, "trusted"), expectedRevision: 1 },
      contributorB,
    )
    if (!updated || !("change" in updated)) throw new Error(JSON.stringify(updated))
    expect(updated.change.spec).toMatchObject({
      sources: [{ operations: [{ trust: "trusted" }] }],
    })
    await ctx.builder.toolboxes.submitChange(toolboxID, opened.change.id, { expectedRevision: 2 }, contributorB)
    const approved = await ctx.builder.toolboxes.approveChange(
      toolboxID,
      opened.change.id,
      { expectedRevision: 2 },
      admin,
    )
    if (!approved || !("change" in approved)) throw new Error(JSON.stringify(approved))

    const agent = await ctx.builder.agents.create(
      AgentSpec.Input.parse({
        name: "trusted-reader",
        prompt: "Read orders.",
        tools: [{ toolbox: toolboxID, version: 2, tools: ["get_order"] }],
      }),
      admin,
    )
    if (!("spec" in agent)) throw new Error(JSON.stringify(agent))
    const tool = ctx.builder.engine.agents
      .get(agent.spec.id)!
      .tools.find((candidate) => candidate.name === "orders_get_order")!
    expect(tool.trust).toBe("trusted")
  })
})
