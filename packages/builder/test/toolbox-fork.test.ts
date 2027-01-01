import { describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import type { Auth } from "@xone/contracts/auth"
import { Id } from "@xone/contracts/id"
import { Settings } from "@xone/contracts/settings"
import { Toolbox } from "@xone/contracts/toolbox"

import { AgentStore } from "../src/agent-store"
import { Builder } from "../src/builder"
import { FileStore } from "../src/file-store"
import { Hash } from "../src/hash"
import { RegistryStore } from "../src/registry-store"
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

function toolboxInput(overrides: object = {}): Toolbox.Input {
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
        credentials: [
          {
            secret: "ORDERS_TOKEN",
            header: "Authorization",
            prefix: "Bearer ",
            host: "api.example.com",
            scheme: "https",
          },
        ],
        allowHosts: ["api.example.com"],
        limits: { rateLimitPerMinute: 0, timeoutMs: 5000 },
        operations: [getOrderOperation()],
      },
    ],
    ...overrides,
  })
}

async function setup(
  options: {
    toolboxes?: ToolboxStore.Store
    userName?: (userID: string | null) => string | null
  } = {},
) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-toolbox-fork-"))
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
  const toolboxes = options.toolboxes ?? ToolboxStore.memory()
  const builder = await Builder.create(config, {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry,
    files: FileStore.memory(),
    toolboxes,
    runs: Store.memory(),
    secretStore: SecretStore.memory(),
    ...(options.userName ? { userName: options.userName } : {}),
    env: {},
    native: { workspaceDir: path.join(directory, "workspace") },
    model: ScriptedModel.create([]).model,
  })
  return {
    builder,
    toolboxes,
    async [Symbol.asyncDispose]() {
      await builder.close()
      await rm(directory, { recursive: true, force: true })
    },
  }
}

async function seed(
  store: ToolboxStore.Store,
  versions: { spec: Toolbox.Input; status: Toolbox.VersionStatus }[],
  options: {
    ownerID: string
    maintainers: string[]
    visibility?: Toolbox.Visibility
    envFallback?: boolean
    publishedVersion?: number | null
  },
) {
  const id = Id.create("toolbox")
  const now = new Date().toISOString()
  const envFallback = options.envFallback ?? false
  const draft = versions.at(-1)!
  const draftVersion = versions.length
  const head: ToolboxStore.HeadRecord = {
    id,
    name: draft.spec.name,
    enabled: draft.spec.enabled,
    draftVersion,
    publishedVersion: options.publishedVersion ?? null,
    ownerID: options.ownerID,
    envFallback,
    visibility: options.visibility ?? "private",
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  }
  const first: ToolboxStore.VersionRecord = {
    id,
    version: 1,
    spec: versions[0]!.spec,
    hash: Hash.toolboxSpec(versions[0]!.spec),
    status: versions[0]!.status,
    note: null,
    revertedFrom: null,
    ownerID: options.ownerID,
    envFallback,
    createdAt: now,
    publishedAt: versions[0]!.status === "published" ? now : null,
  }
  await store.create(head, first)
  for (const [index, entry] of versions.slice(1).entries()) {
    const version = index + 2
    await store.save(
      { ...head, draftVersion: version },
      {
        ...first,
        version,
        spec: entry.spec,
        hash: Hash.toolboxSpec(entry.spec),
        status: entry.status,
        publishedAt: entry.status === "published" ? now : null,
      },
    )
  }
  await store.saveMaintainers(head, options.maintainers)
  return { id, head }
}

describe("builder toolbox fork", () => {
  test("forks a visible published version into a new private draft toolbox owned by the forker", async () => {
    const store = ToolboxStore.memory()
    const published = toolboxInput({
      name: "orders",
      prefix: "orders",
      description: "Published orders.",
      tests: [{ operation: "get_order", arguments: { id: "1" }, assertions: [{ status: "2xx" }] }],
    })
    const draft = toolboxInput({ name: "orders", prefix: "orders", description: "Unpublished draft." })
    const { id: sourceID } = await seed(
      store,
      [
        { spec: toolboxInput({ description: "First draft." }), status: "draft" },
        { spec: published, status: "published" },
        { spec: draft, status: "draft" },
      ],
      {
        ownerID: admin.id,
        maintainers: [admin.id],
        visibility: "org",
        publishedVersion: 2,
      },
    )
    await using ctx = await setup({
      toolboxes: store,
      userName: (id) => (id === contributorB.id ? contributorB.name : id === admin.id ? admin.name : null),
    })

    const forked = await ctx.builder.toolboxes.fork(
      sourceID,
      { name: "orders-fork", prefix: "ordersf", description: "Team variant" },
      contributorB,
    )
    if (!forked || !("detail" in forked)) throw new Error(JSON.stringify(forked))
    expect(forked.detail).toMatchObject({
      spec: {
        ...published,
        name: "orders-fork",
        prefix: "ordersf",
        description: "Team variant",
      },
      draftVersion: 1,
      publishedVersion: null,
      publishedHash: null,
      publishedAt: null,
      ownerID: contributorB.id,
      ownerName: contributorB.name,
      visibility: "private",
      maintainers: [{ id: contributorB.id, name: contributorB.name }],
    })
    expect(forked.detail.id).not.toBe(sourceID)

    const stored = await store.load()
    const forkedVersion = stored.versions.filter((entry) => entry.id === forked.detail.id)
    expect(forkedVersion).toHaveLength(1)
    expect(forkedVersion[0]).toMatchObject({
      version: 1,
      status: "draft",
      spec: { ...published, name: "orders-fork", prefix: "ordersf", description: "Team variant" },
      ownerID: contributorB.id,
      publishedAt: null,
    })
    expect(stored.heads.find((entry) => entry.id === forked.detail.id)).toMatchObject({
      ownerID: contributorB.id,
      draftVersion: 1,
      publishedVersion: null,
      visibility: "private",
    })
    expect(
      stored.maintainers.filter((entry) => entry.toolboxID === forked.detail.id).map((entry) => entry.userID),
    ).toEqual([contributorB.id])

    // The source toolbox and its versions are untouched.
    expect(ctx.builder.toolboxes.get(sourceID, contributorB)).toMatchObject({
      id: sourceID,
      ownerID: admin.id,
      visibility: "org",
      draftVersion: 3,
      publishedVersion: 2,
      maintainers: [{ id: admin.id, name: admin.name }],
      spec: { description: "Unpublished draft." },
    })
    expect(ctx.builder.toolboxes.versions(sourceID, contributorB)?.map((entry) => entry.version)).toEqual([1, 2, 3])

    // The forker maintains the new toolbox.
    const updated = await ctx.builder.toolboxes.update(
      forked.detail.id,
      { ...published, name: "orders-fork", prefix: "ordersf", description: "Edited by the forker" },
      contributorB,
    )
    expect(updated).toMatchObject({
      detail: {
        ownerID: contributorB.id,
        maintainers: [{ id: contributorB.id, name: contributorB.name }],
        spec: { description: "Edited by the forker" },
      },
    })
  })

  test("forks an explicit visible version, including a draft or an unpublished toolbox", async () => {
    const store = ToolboxStore.memory()
    const draft = toolboxInput({ name: "orders", prefix: "orders", description: "Draft." })
    const { id: sourceID } = await seed(
      store,
      [
        { spec: toolboxInput({ description: "First." }), status: "published" },
        { spec: draft, status: "draft" },
      ],
      {
        ownerID: admin.id,
        maintainers: [admin.id],
        visibility: "org",
        publishedVersion: 1,
      },
    )
    const draftOnly = toolboxInput({ name: "draft-only", prefix: "draftonly" })
    const { id: draftOnlyID } = await seed(store, [{ spec: draftOnly, status: "draft" }], {
      ownerID: admin.id,
      maintainers: [admin.id],
      visibility: "org",
      publishedVersion: null,
    })
    await using ctx = await setup({ toolboxes: store })

    const fromDraft = await ctx.builder.toolboxes.fork(
      sourceID,
      { version: 2, name: "orders-draft", prefix: "ordersd", description: "" },
      contributorA,
    )
    if (!fromDraft || !("detail" in fromDraft)) throw new Error(JSON.stringify(fromDraft))
    expect(fromDraft.detail.spec).toMatchObject({ name: "orders-draft", prefix: "ordersd", description: "" })
    expect(fromDraft.detail.spec.sources).toEqual(draft.sources)

    const fromPublished = await ctx.builder.toolboxes.fork(
      sourceID,
      { version: 1, name: "orders-published", prefix: "ordersp", description: "" },
      contributorA,
    )
    if (!fromPublished || !("detail" in fromPublished)) throw new Error(JSON.stringify(fromPublished))
    expect(fromPublished.detail.spec).toMatchObject({ name: "orders-published", prefix: "ordersp", description: "" })
    expect(fromPublished.detail.spec.sources).toEqual(toolboxInput({ description: "First." }).sources)

    // With no version, a toolbox that was never published forks its draft.
    const fromDraftOnly = await ctx.builder.toolboxes.fork(
      draftOnlyID,
      { name: "draft-copy", prefix: "draftc", description: "" },
      contributorA,
    )
    if (!fromDraftOnly || !("detail" in fromDraftOnly)) throw new Error(JSON.stringify(fromDraftOnly))
    expect(fromDraftOnly.detail.spec).toMatchObject({ name: "draft-copy", prefix: "draftc", description: "" })
  })

  test("refuses invisible toolboxes, unknown versions and conflicting names or prefixes", async () => {
    const store = ToolboxStore.memory()
    const input = toolboxInput()
    const privateSource = await seed(store, [{ spec: input, status: "draft" }], {
      ownerID: admin.id,
      maintainers: [admin.id],
      visibility: "private",
    })
    const openSource = await seed(
      store,
      [{ spec: toolboxInput({ name: "open", prefix: "open" }), status: "published" }],
      {
        ownerID: admin.id,
        maintainers: [admin.id],
        visibility: "org",
        publishedVersion: 1,
      },
    )
    await using ctx = await setup({ toolboxes: store })
    const before = ctx.builder.toolboxes.list().length

    expect(
      await ctx.builder.toolboxes.fork(
        privateSource.id,
        { name: "stolen", prefix: "stolen", description: "" },
        contributorA,
      ),
    ).toBeUndefined()
    expect(ctx.builder.toolboxes.list().length).toBe(before)

    const forkAdmin = await ctx.builder.toolboxes.fork(
      privateSource.id,
      { name: "admin-copy", prefix: "adminc", description: "" },
      admin,
    )
    if (!forkAdmin || !("detail" in forkAdmin)) throw new Error(JSON.stringify(forkAdmin))
    expect(forkAdmin.detail.ownerID).toBe(admin.id)

    expect(
      await ctx.builder.toolboxes.fork(
        openSource.id,
        { version: 99, name: "missing-version", prefix: "missing", description: "" },
        contributorA,
      ),
    ).toMatchObject({ errors: [{ path: ["version"], message: expect.any(String) }] })

    expect(
      await ctx.builder.toolboxes.fork(openSource.id, { name: "open", prefix: "fresh", description: "" }, contributorA),
    ).toMatchObject({ errors: [{ path: ["name"], message: expect.stringContaining("open") }] })

    expect(
      await ctx.builder.toolboxes.fork(
        openSource.id,
        { name: "fresh-name", prefix: "open", description: "" },
        contributorA,
      ),
    ).toMatchObject({ errors: [{ path: ["prefix"], message: expect.stringContaining("open") }] })

    const createdAt = ctx.builder.toolboxes.list().length
    expect(
      await ctx.builder.toolboxes.fork(
        "tbx_00000000-0000-7000-8000-000000000000",
        {
          name: "ghost",
          prefix: "ghost",
          description: "",
        },
        contributorA,
      ),
    ).toBeUndefined()
    expect(ctx.builder.toolboxes.list().length).toBe(createdAt)
  })
})
