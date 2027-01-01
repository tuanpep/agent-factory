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

import { Access } from "../src/access"
import { AgentStore } from "../src/agent-store"
import { Builder } from "../src/builder"
import { FileStore } from "../src/file-store"
import { Hash } from "../src/hash"
import { RegistryStore } from "../src/registry-store"
import { SecretBox } from "../src/secret-box"
import { SecretStore } from "../src/secret-store"
import { ToolboxStore } from "../src/toolbox-store"
import { httpMcp } from "./lib/http-mcp"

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
const contributorC: Auth.Actor = {
  id: "usr_00000000-0000-7000-8000-000000000004",
  email: "c@example.com",
  name: "Cy",
  role: "contributor",
}

function keyring(): SecretBox.Keyring {
  return { active: "k1", keys: { k1: Buffer.alloc(32, 1).toString("base64") } }
}

function getOrderOperation() {
  return {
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
    response: { select: ["id", "auth"], maxBytes: 2000 },
    risk: "read",
  }
}

function toolboxInput(baseUrl: string, overrides: object = {}) {
  const host = new URL(baseUrl).hostname
  const scheme = new URL(baseUrl).protocol === "http:" ? "http" : "https"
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
        baseUrl,
        credentials: [{ secret: "ORDERS_TOKEN", header: "Authorization", prefix: "Bearer ", host, scheme }],
        allowHosts: [host],
        limits: { rateLimitPerMinute: 0, timeoutMs: 5000 },
        operations: [getOrderOperation()],
      },
    ],
    ...overrides,
  })
}

function serve() {
  const seen: (string | null)[] = []
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      const auth = request.headers.get("authorization")
      seen.push(auth)
      const url = new URL(request.url)
      const id = decodeURIComponent(url.pathname.slice("/orders/".length))
      return Response.json({ id, auth })
    },
  })
  return {
    url: `http://127.0.0.1:${server.port}`,
    seen,
    stop: () => server.stop(true),
  }
}

async function setup(
  options: {
    toolboxes?: ToolboxStore.Store
    env?: Record<string, string>
    secretKeyring?: SecretBox.Keyring
    userName?: (userID: string | null) => string | null
  } = {},
) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-toolbox-access-"))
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
    env: options.env ?? {},
    secretStore: SecretStore.memory(),
    ...(options.secretKeyring ? { secretKeyring: options.secretKeyring } : {}),
    ...(options.userName ? { userName: options.userName } : {}),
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
  input: Toolbox.Input,
  options: {
    ownerID: string
    maintainers: string[]
    visibility?: Toolbox.Visibility
    envFallback?: boolean
  },
) {
  const id = Id.create("toolbox")
  const now = new Date().toISOString()
  const envFallback = options.envFallback ?? false
  const head: ToolboxStore.HeadRecord = {
    id,
    name: input.name,
    enabled: input.enabled,
    draftVersion: 1,
    publishedVersion: null,
    ownerID: options.ownerID,
    envFallback,
    visibility: options.visibility ?? "private",
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  }
  const version: ToolboxStore.VersionRecord = {
    id,
    version: 1,
    spec: input,
    hash: Hash.toolboxSpec(input),
    status: "draft",
    note: null,
    revertedFrom: null,
    ownerID: options.ownerID,
    envFallback,
    createdAt: now,
    publishedAt: null,
  }
  await store.create(head, version)
  await store.saveMaintainers(head, options.maintainers)
  return head
}

describe("toolbox access helpers", () => {
  test("maintain is admin or maintainer; read and propose are maintainers or anyone when org", () => {
    const maintainers = [contributorA.id]
    expect(Access.isMaintainer(maintainers, contributorA)).toBe(true)
    expect(Access.isMaintainer(maintainers, contributorB)).toBe(false)
    expect(Access.canMaintain(maintainers, contributorA)).toBe(true)
    expect(Access.canMaintain(maintainers, contributorB)).toBe(false)
    expect(Access.canMaintain([], admin)).toBe(true)

    expect(Access.canRead(maintainers, "private", contributorA)).toBe(true)
    expect(Access.canRead(maintainers, "private", contributorB)).toBe(false)
    expect(Access.canRead(maintainers, undefined, contributorB)).toBe(false)
    expect(Access.canRead(maintainers, "org", contributorB)).toBe(true)
    expect(Access.canRead([], "private", admin)).toBe(true)

    expect(Access.canPropose(maintainers, "private", contributorA)).toBe(true)
    expect(Access.canPropose(maintainers, "private", contributorB)).toBe(false)
    expect(Access.canPropose(maintainers, "org", contributorB)).toBe(true)

    expect(() => Access.requireMaintain(maintainers, contributorB)).toThrow(Access.ForbiddenError)
    expect(() => Access.requireRead(maintainers, "private", contributorB)).toThrow(Access.ForbiddenError)
    expect(() => Access.requirePropose(maintainers, "private", contributorB)).toThrow(Access.ForbiddenError)
    expect(() => Access.requireRead(maintainers, "org", contributorB)).not.toThrow()
    expect(() => Access.requirePropose(maintainers, "org", contributorB)).not.toThrow()
  })
})

describe("builder toolbox access", () => {
  test("creating a toolbox makes the creator its first maintainer and keeps it private", async () => {
    const api = serve()
    await using ctx = await setup({
      userName: (id) =>
        id === contributorA.id
          ? contributorA.name
          : id === contributorB.id
            ? contributorB.name
            : id === admin.id
              ? admin.name
              : null,
    })
    try {
      const created = await ctx.builder.toolboxes.create(toolboxInput(api.url), contributorA)
      if (!("detail" in created)) throw new Error(JSON.stringify(created))
      expect(created.detail).toMatchObject({
        ownerID: contributorA.id,
        ownerName: contributorA.name,
        visibility: "private",
        maintainers: [{ id: contributorA.id, name: contributorA.name }],
      })

      const listed = ctx.builder.toolboxes.list(contributorA)
      expect(listed).toHaveLength(1)
      expect(listed[0]).toMatchObject({
        visibility: "private",
        maintainers: [{ id: contributorA.id, name: contributorA.name }],
      })
      expect(ctx.builder.toolboxes.list(contributorB)).toEqual([])
      expect(ctx.builder.toolboxes.get(created.detail.id, contributorB)).toBeUndefined()
      expect(ctx.builder.toolboxes.versions(created.detail.id, contributorB)).toBeUndefined()
      expect(ctx.builder.toolboxes.version(created.detail.id, 1, contributorB)).toBeUndefined()
      expect(ctx.builder.toolboxes.reviews(created.detail.id, contributorB)).toBeUndefined()
      expect(ctx.builder.toolboxes.list(admin)).toHaveLength(1)
      expect(ctx.builder.toolboxes.get(created.detail.id, admin)?.visibility).toBe("private")

      const stored = await ctx.toolboxes.load()
      expect(stored.heads.find((head) => head.id === created.detail.id)?.visibility).toBe("private")
      expect(
        stored.maintainers.filter((entry) => entry.toolboxID === created.detail.id).map((entry) => entry.userID),
      ).toEqual([contributorA.id])

      await expect(
        ctx.builder.toolboxes.update(created.detail.id, toolboxInput(api.url), contributorB),
      ).rejects.toBeInstanceOf(Access.ForbiddenError)
      await expect(ctx.builder.toolboxes.remove(created.detail.id, contributorB)).rejects.toBeInstanceOf(
        Access.ForbiddenError,
      )
      await expect(
        ctx.builder.toolboxes.test(
          created.detail.id,
          { operation: "get_order", arguments: { id: "1" }, confirm: false },
          contributorB,
        ),
      ).rejects.toBeInstanceOf(Access.ForbiddenError)
      await expect(
        ctx.builder.toolboxes.import(created.detail.id, { document: { openapi: "3.0.3" } }, contributorB),
      ).rejects.toBeInstanceOf(Access.ForbiddenError)
      await expect(
        ctx.builder.toolboxes.submit(
          created.detail.id,
          { expectedDraftVersion: 1, expectedPublishedVersion: null },
          contributorB,
        ),
      ).rejects.toBeInstanceOf(Access.ForbiddenError)

      const edited = await ctx.builder.toolboxes.update(
        created.detail.id,
        toolboxInput(api.url, { description: "Edited by an admin." }),
        admin,
      )
      expect(edited).toMatchObject({
        detail: {
          ownerID: contributorA.id,
          visibility: "private",
          maintainers: [{ id: contributorA.id, name: contributorA.name }],
        },
      })
    } finally {
      api.stop()
    }
  })

  test("another maintainer can maintain the toolbox, but secrets still resolve for the owner", async () => {
    const api = serve()
    const store = ToolboxStore.memory()
    const input = toolboxInput(api.url)
    const head = await seed(store, input, {
      ownerID: contributorA.id,
      maintainers: [contributorA.id, contributorB.id],
    })
    await using ctx = await setup({
      toolboxes: store,
      env: { ORDERS_TOKEN: "env-token" },
      secretKeyring: keyring(),
      userName: (id) =>
        id === contributorA.id ? contributorA.name : id === contributorB.id ? contributorB.name : null,
    })
    try {
      await ctx.builder.secrets.put(contributorA.id, "ORDERS_TOKEN", "owner-secret")
      await ctx.builder.secrets.put(contributorB.id, "ORDERS_TOKEN", "maintainer-secret")

      const updated = await ctx.builder.toolboxes.update(
        head.id,
        { ...input, description: "Updated by Ben.", expectedDraftVersion: 1 },
        contributorB,
      )
      expect(updated).toMatchObject({
        detail: {
          ownerID: contributorA.id,
          ownerName: contributorA.name,
          visibility: "private",
          maintainers: [
            { id: contributorA.id, name: contributorA.name },
            { id: contributorB.id, name: contributorB.name },
          ],
          spec: { description: "Updated by Ben." },
        },
      })

      const call = { operation: "get_order", arguments: { id: "7" }, confirm: false }
      expect(await ctx.builder.toolboxes.test(head.id, call, contributorB)).toMatchObject({ passed: false })
      expect(api.seen).toEqual([])

      const imported = await ctx.builder.toolboxes.import(head.id, { document: { openapi: "3.0.3" } }, contributorB)
      expect(imported).toMatchObject({ errors: expect.any(Array) })

      const submitted = await ctx.builder.toolboxes.submit(
        head.id,
        { expectedDraftVersion: 2, expectedPublishedVersion: null, note: "Ready" },
        contributorB,
      )
      expect(submitted).toMatchObject({
        review: {
          submitterID: contributorB.id,
          state: "pending",
          version: 2,
        },
      })
      if (!submitted || !("review" in submitted)) throw new Error(JSON.stringify(submitted))
      expect(
        await ctx.builder.toolboxes.approve(head.id, submitted.review.id, { expectedDraftVersion: 2 }, admin),
      ).not.toHaveProperty("errors")
      const tested = await ctx.builder.toolboxes.test(head.id, call, contributorB)
      expect(tested).toMatchObject({ passed: true })
      expect(api.seen.at(-1)).toBe("Bearer owner-secret")

      expect(await ctx.builder.toolboxes.remove(head.id, contributorB)).toBe(true)
      expect(ctx.builder.toolboxes.get(head.id)).toBeUndefined()
    } finally {
      api.stop()
    }
  })

  test("org visibility lets other contributors read and propose, but never edit directly", async () => {
    const api = serve()
    const store = ToolboxStore.memory()
    const input = toolboxInput(api.url)
    const open = await seed(store, input, {
      ownerID: contributorA.id,
      maintainers: [contributorA.id],
      visibility: "org",
    })
    const closed = await seed(store, toolboxInput(api.url, { name: "closed", prefix: "closed" }), {
      ownerID: contributorA.id,
      maintainers: [contributorA.id],
      visibility: "private",
    })
    await using ctx = await setup({
      toolboxes: store,
      secretKeyring: keyring(),
      userName: (id) =>
        id === contributorA.id ? contributorA.name : id === contributorB.id ? contributorB.name : null,
    })
    try {
      expect(Access.canPropose([contributorA.id], open.visibility, contributorB)).toBe(true)
      expect(Access.canPropose([contributorA.id], closed.visibility, contributorB)).toBe(false)

      expect(ctx.builder.toolboxes.list(contributorB).map((entry) => entry.id)).toEqual([open.id])
      expect(ctx.builder.toolboxes.get(open.id, contributorB)).toMatchObject({ visibility: "org" })
      expect(ctx.builder.toolboxes.get(closed.id, contributorB)).toBeUndefined()
      expect(ctx.builder.toolboxes.versions(open.id, contributorB)).toHaveLength(1)
      expect(ctx.builder.toolboxes.version(open.id, 1, contributorB)).toMatchObject({ version: 1 })
      expect(ctx.builder.toolboxes.reviews(open.id, contributorB)).toEqual([])
      expect(
        ctx.builder.toolboxes
          .list(contributorA)
          .map((entry) => entry.id)
          .toSorted(),
      ).toEqual([open.id, closed.id].toSorted())
      expect(ctx.builder.toolboxes.list(admin)).toHaveLength(2)

      await expect(ctx.builder.toolboxes.update(open.id, input, contributorB)).rejects.toBeInstanceOf(
        Access.ForbiddenError,
      )
      await expect(ctx.builder.toolboxes.remove(open.id, contributorB)).rejects.toBeInstanceOf(Access.ForbiddenError)
      await expect(
        ctx.builder.toolboxes.test(
          open.id,
          { operation: "get_order", arguments: { id: "1" }, confirm: false },
          contributorB,
        ),
      ).rejects.toBeInstanceOf(Access.ForbiddenError)
      await expect(
        ctx.builder.toolboxes.import(open.id, { document: { openapi: "3.0.3" } }, contributorB),
      ).rejects.toBeInstanceOf(Access.ForbiddenError)
      await expect(
        ctx.builder.toolboxes.submit(
          open.id,
          { expectedDraftVersion: 1, expectedPublishedVersion: null },
          contributorB,
        ),
      ).rejects.toBeInstanceOf(Access.ForbiddenError)
    } finally {
      api.stop()
    }
  })

  test("a legacy owner with no maintainer rows remains its first maintainer", async () => {
    const api = serve()
    const store = ToolboxStore.memory()
    const input = toolboxInput(api.url)
    const now = new Date().toISOString()
    const id = Id.create("toolbox")
    await store.create(
      {
        id,
        name: input.name,
        enabled: input.enabled,
        draftVersion: 1,
        publishedVersion: null,
        ownerID: contributorA.id,
        envFallback: false,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      },
      {
        id,
        version: 1,
        spec: input,
        hash: Hash.toolboxSpec(input),
        status: "draft",
        note: null,
        revertedFrom: null,
        ownerID: contributorA.id,
        envFallback: false,
        createdAt: now,
        publishedAt: null,
      },
    )
    await using ctx = await setup({
      toolboxes: store,
      userName: (id) => (id === contributorA.id ? contributorA.name : null),
    })
    try {
      expect(ctx.builder.toolboxes.get(id, contributorB)).toBeUndefined()
      expect(ctx.builder.toolboxes.get(id, contributorA)).toMatchObject({
        visibility: "private",
        maintainers: [{ id: contributorA.id, name: contributorA.name }],
      })
      const updated = await ctx.builder.toolboxes.update(
        id,
        { ...input, description: "Owner keeps editing." },
        contributorA,
      )
      expect(updated).toMatchObject({ detail: { spec: { description: "Owner keeps editing." } } })
      await expect(ctx.builder.toolboxes.update(id, input, contributorB)).rejects.toBeInstanceOf(Access.ForbiddenError)
    } finally {
      api.stop()
    }
  })

  test("a non-owner maintainer can test an MCP source, but a non-maintainer is refused", async () => {
    await using remote = httpMcp({ names: () => ["ping"] })
    const store = ToolboxStore.memory()
    const input = Toolbox.Input.parse({
      name: "mcp",
      prefix: "mcp",
      sources: [{ type: "mcp", transport: { type: "http", url: remote.url, headers: {} } }],
    })
    const head = await seed(store, input, {
      ownerID: contributorA.id,
      maintainers: [contributorA.id, contributorB.id],
    })
    await using ctx = await setup({ toolboxes: store })
    const tested = await ctx.builder.toolboxes.testSource(head.id, {}, contributorB)
    expect(tested).toMatchObject({ tools: [{ name: "mcp_ping", description: expect.any(String) }] })
    await expect(ctx.builder.toolboxes.testSource(head.id, {}, contributorC)).rejects.toBeInstanceOf(
      Access.ForbiddenError,
    )
  })
})
