import { describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import type { Auth } from "@xone/contracts/auth"
import { Toolbox } from "@xone/contracts/toolbox"

import { AgentStore } from "../src/agent-store"
import { Builder } from "../src/builder"
import { FileStore } from "../src/file-store"
import { RegistryStore } from "../src/registry-store"
import { ToolboxManifest } from "../src/toolbox-manifest"
import { ToolboxStore } from "../src/toolbox-store"

const admin: Auth.Actor = {
  id: "usr_00000000-0000-7000-8000-000000000001",
  email: "admin@test.local",
  name: "Admin",
  role: "admin",
}

function apiSource(overrides: object = {}) {
  return {
    type: "api",
    id: "orders-api",
    name: "Orders API",
    baseUrl: "https://api.orders.example.com",
    credentials: [
      {
        secret: "ORDERS_TOKEN",
        header: "Authorization",
        prefix: "Bearer ",
        host: "api.orders.example.com",
        scheme: "https",
      },
    ],
    allowHosts: ["api.orders.example.com"],
    operations: [
      {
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
        response: { select: ["id", "status"] },
        risk: "read",
      },
    ],
    ...overrides,
  }
}

function manifest(overrides: object = {}) {
  return {
    apiVersion: "xone.dev/toolbox/v1",
    name: "orders",
    prefix: "orders",
    title: "Orders API",
    description: "Read orders.",
    category: "commerce",
    version: "1.4.0",
    auth: [],
    sources: [apiSource()],
    tests: [],
    ...overrides,
  }
}

function openApiDocument() {
  return {
    openapi: "3.0.3",
    info: { title: "Orders API", version: "1.0.0" },
    servers: [{ url: "https://api.orders.example.com" }],
    paths: {
      "/orders/{id}": {
        get: {
          operationId: "getOrder",
          summary: "Look up one order.",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          responses: { "200": { description: "ok" } },
        },
      },
    },
  }
}

async function setup() {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-manifest-"))
  const config = await Config.load({ directory })
  const builder = await Builder.create(config, {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    files: FileStore.memory(),
    toolboxes: ToolboxStore.memory(),
    env: { ORDERS_TOKEN: "orders-token" },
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

describe("ToolboxManifest conversion", () => {
  test("converts between a manifest and a toolbox spec without losing the source definition", () => {
    const converted = ToolboxManifest.toSpec(manifest())
    if ("errors" in converted) throw new Error(JSON.stringify(converted.errors))
    const source = ToolboxManifest.toManifest(converted.spec)
    expect(source).toMatchObject({
      apiVersion: "xone.dev/toolbox/v1",
      name: "orders",
      prefix: "orders",
      description: "Read orders.",
      category: "commerce",
      auth: [],
      tests: [],
    })
    expect(source).not.toHaveProperty("version")
    expect(converted.spec).toMatchObject({
      name: "orders",
      prefix: "orders",
      description: "Read orders.",
      category: "commerce",
      enabled: true,
    })
    expect(converted.spec.sources[0]).toMatchObject({
      type: "api",
      id: "orders-api",
      baseUrl: "https://api.orders.example.com",
    })
    expect(ToolboxManifest.toManifest(converted.spec, 7)).toMatchObject({
      version: "7",
      sources: converted.spec.sources,
    })
  })

  test("expands an OpenAPI source from the supplied document", () => {
    const value = manifest({
      sources: [{ type: "openapi", id: "orders", document: "./orders.openapi.json" }],
    })
    const documents = { "./orders.openapi.json": openApiDocument() }
    expect(ToolboxManifest.validate(value, { documents })).toEqual([])
    const converted = ToolboxManifest.toSpec(value, { documents })
    if ("errors" in converted) throw new Error(JSON.stringify(converted.errors))
    expect(converted.spec.sources).toHaveLength(1)
    expect(converted.spec.sources[0]).toMatchObject({
      type: "api",
      id: "orders",
      baseUrl: "https://api.orders.example.com",
      operations: [{ name: "get_order", method: "GET", path: "/orders/{id}", risk: "read" }],
    })
  })

  test("reports conversion and validation errors at manifest paths", () => {
    expect(
      ToolboxManifest.validate(
        manifest({
          sources: [{ type: "openapi", id: "orders", document: "./missing.json" }],
        }),
      ),
    ).toEqual([
      {
        path: ["sources", 0, "document"],
        message: "OpenAPI document './missing.json' was not provided",
      },
    ])

    expect(
      ToolboxManifest.validate(
        manifest({
          sources: [
            {
              type: "openapi",
              id: "orders",
              document: "./orders.openapi.json",
              overlay: "./orders.overlay.yaml",
            },
          ],
        }),
        { documents: { "./orders.openapi.json": openApiDocument() } },
      ),
    ).toEqual([{ path: ["sources", 0, "overlay"], message: "OpenAPI overlays are not supported yet" }])

    expect(
      ToolboxManifest.validate(
        manifest({
          auth: [
            { id: "orders_key", type: "apiKey", in: "header", name: "X-Api-Key", hosts: ["api.orders.example.com"] },
          ],
          tests: [{ operation: "get_order", arguments: {}, expect: {} }],
        }),
      ),
    ).toEqual([
      {
        path: ["auth"],
        message: "Auth schemes are not stored in a toolbox spec yet; bind credentials on the API source",
      },
      { path: ["tests"], message: "Saved test cases are not stored in a toolbox spec yet" },
    ])

    expect(
      ToolboxManifest.validate(
        manifest({
          sources: [
            apiSource({
              credentials: [
                {
                  secret: "ORDERS_TOKEN",
                  header: "Authorization",
                  prefix: "Bearer ",
                  host: "other.example.com",
                  scheme: "https",
                },
              ],
              operations: [
                {
                  name: "get_order",
                  description: "Look up one order.",
                  method: "GET",
                  path: "orders/{id}",
                  risk: "read",
                },
              ],
            }),
          ],
        }),
      ),
    ).toEqual([
      {
        path: ["sources", 0, "credentials", 0, "host"],
        message: "Credential host 'other.example.com' does not match the API base host 'api.orders.example.com'",
      },
      { path: ["sources", 0, "operations", 0, "path"], message: "The path must start with /" },
    ])

    expect(
      ToolboxManifest.toSpec(manifest({ sources: [{ type: "openapi", id: "orders", document: "./x.json" }] }), {
        documents: { "./x.json": { openapi: "2.0", paths: {} } },
      }),
    ).toEqual({
      errors: [
        {
          path: ["sources", 0, "document"],
          message: "Only OpenAPI 3.x JSON documents are supported.",
        },
      ],
    })
  })
})

describe("ToolboxManifest import and export", () => {
  test("import creates a draft and never publishes", async () => {
    await using ctx = await setup()
    const imported = await ToolboxManifest.importDraft(ctx.builder.toolboxes, { manifest: manifest() }, admin)
    if (!imported || !("detail" in imported)) throw new Error(JSON.stringify(imported))
    expect(imported.detail).toMatchObject({
      draftVersion: 1,
      publishedVersion: null,
      spec: { name: "orders", prefix: "orders", enabled: true },
    })
    expect(ctx.builder.toolboxes.versions(imported.detail.id)?.map((entry) => entry.status)).toEqual(["draft"])
    expect(ctx.builder.toolboxes.validate(imported.detail.id)?.ok).toBe(true)
  })

  test("import updates the target draft with expectedDraftVersion and reports stale conflicts", async () => {
    await using ctx = await setup()
    const created = await ToolboxManifest.importDraft(ctx.builder.toolboxes, { manifest: manifest() }, admin)
    if (!created || !("detail" in created)) throw new Error(JSON.stringify(created))
    const id = created.detail.id
    const published = await ctx.builder.toolboxes.publish(id, { note: "first" }, admin)
    if (!published || !("detail" in published)) throw new Error(JSON.stringify(published))
    expect(published.detail.publishedVersion).toBe(2)

    const updated = await ToolboxManifest.importDraft(
      ctx.builder.toolboxes,
      {
        toolboxID: id,
        expectedDraftVersion: 1,
        manifest: manifest({ description: "Read and update orders." }),
      },
      admin,
    )
    if (!updated || !("detail" in updated)) throw new Error(JSON.stringify(updated))
    expect(updated.detail).toMatchObject({
      draftVersion: 3,
      publishedVersion: 2,
      spec: { description: "Read and update orders." },
    })
    expect(ctx.builder.toolboxes.version(id, 2)?.spec.description).toBe("Read orders.")

    const stale = await ToolboxManifest.importDraft(
      ctx.builder.toolboxes,
      { toolboxID: id, expectedDraftVersion: 1, manifest: manifest() },
      admin,
    )
    expect(stale).toMatchObject({
      conflict: {
        fields: [{ path: ["expectedDraftVersion"], message: "Draft is at version 3; expected 1" }],
        current: { id, draftVersion: 3 },
      },
    })

    const createWithExpected = await ToolboxManifest.importDraft(
      ctx.builder.toolboxes,
      { expectedDraftVersion: 1, manifest: manifest({ name: "other", prefix: "other" }) },
      admin,
    )
    expect(createWithExpected).toEqual({
      errors: [{ path: ["expectedDraftVersion"], message: "expectedDraftVersion is only valid with toolboxID" }],
    })
    expect(
      await ToolboxManifest.importDraft(
        ctx.builder.toolboxes,
        { toolboxID: "tbx_00000000-0000-7000-8000-000000000099", manifest: manifest() },
        admin,
      ),
    ).toBeUndefined()
  })

  test("import rejects a manifest with schema errors using manifest field paths", async () => {
    await using ctx = await setup()
    const result = await ToolboxManifest.importDraft(
      ctx.builder.toolboxes,
      { manifest: { ...manifest(), extra: true, prefix: "Bad Prefix" } },
      admin,
    )
    expect(result).toEqual({
      errors: [
        { path: ["prefix"], message: "Use lowercase letters, digits and -" },
        { path: ["extra"], message: 'Unrecognized key: "extra"' },
      ],
    })
  })

  test("export reads the head draft or any published version, not an old draft", async () => {
    await using ctx = await setup()
    const created = await ToolboxManifest.importDraft(ctx.builder.toolboxes, { manifest: manifest() }, admin)
    if (!created || !("detail" in created)) throw new Error(JSON.stringify(created))
    const id = created.detail.id
    await ctx.builder.toolboxes.publish(id, {}, admin)
    await ToolboxManifest.importDraft(
      ctx.builder.toolboxes,
      {
        toolboxID: id,
        expectedDraftVersion: 1,
        manifest: manifest({ description: "Read and update orders." }),
      },
      admin,
    )

    expect(ToolboxManifest.exportManifest(ctx.builder.toolboxes, id)).toMatchObject({
      name: "orders",
      description: "Read and update orders.",
      version: "3",
    })
    expect(ToolboxManifest.exportManifest(ctx.builder.toolboxes, id, { version: "2" })).toMatchObject({
      description: "Read orders.",
      version: "2",
    })
    expect(ToolboxManifest.exportManifest(ctx.builder.toolboxes, id, { version: "3" })).toMatchObject({
      description: "Read and update orders.",
      version: "3",
    })
    expect(ToolboxManifest.exportManifest(ctx.builder.toolboxes, id, { version: "1" })).toBeUndefined()
    expect(ToolboxManifest.exportManifest(ctx.builder.toolboxes, id, { version: "not-a-number" })).toBeUndefined()
    expect(ToolboxManifest.exportManifest(ctx.builder.toolboxes, "tbx_missing")).toBeUndefined()

    const exported = ToolboxManifest.exportManifest(ctx.builder.toolboxes, id)
    expect(exported && ToolboxManifest.validate(exported)).toEqual([])
    if (!exported) throw new Error("Expected an exported manifest")
    const reimported = await ToolboxManifest.importDraft(
      ctx.builder.toolboxes,
      { toolboxID: id, expectedDraftVersion: 3, manifest: exported },
      admin,
    )
    if (!reimported || !("detail" in reimported)) throw new Error(JSON.stringify(reimported))
    expect(reimported.detail.publishedVersion).toBe(2)
    const latest = ctx.builder.toolboxes.get(id)
    if (!latest) throw new Error("Expected the reimported toolbox")
    expect(reimported.detail.spec).toEqual(latest.spec)
  })

  test("exported spec keeps the toolbox spec type-compatible", () => {
    const spec = Toolbox.Spec.parse({
      name: "orders",
      prefix: "orders",
      sources: [apiSource()],
    })
    expect(ToolboxManifest.validate(ToolboxManifest.toManifest(spec))).toEqual([])
  })
})
