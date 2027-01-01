import { expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import type { Tool } from "@xone/agent/tool"
import type { Auth } from "@xone/contracts/auth"
import { Settings } from "@xone/contracts/settings"
import { Toolbox } from "@xone/contracts/toolbox"

import { AgentStore } from "../src/agent-store"
import { AuditStore } from "../src/audit-store"
import { Builder } from "../src/builder"
import { ConnectionStore } from "../src/connection-store"
import { FileStore } from "../src/file-store"
import { McpServers } from "../src/mcp-servers"
import { ProviderStore } from "../src/provider-store"
import { RegistryStore } from "../src/registry-store"
import { SecretBox } from "../src/secret-box"
import { SecretStore } from "../src/secret-store"
import { Secrets } from "../src/secrets"
import { ToolboxStore } from "../src/toolbox-store"
import { httpMcp } from "./lib/http-mcp"

const actor = (index: number, role: Auth.Role): Auth.Actor => ({
  id: `usr_00000000-0000-7000-8000-00000000000${index}`,
  email: `user${index}@example.com`,
  name: `User ${index}`,
  role,
})
const admin = actor(1, "admin")
const ada = actor(2, "contributor")
const ben = actor(3, "contributor")

function api() {
  const seen: (string | null)[] = []
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      seen.push(request.headers.get("authorization"))
      return Response.json({ id: "1" })
    },
  })
  return { url: `http://127.0.0.1:${server.port}`, seen, [Symbol.asyncDispose]: () => server.stop(true) }
}

function input(baseUrl: string, secrets: string[]) {
  return Toolbox.Input.parse({
    name: "orders",
    description: "Read orders.",
    category: "travel",
    prefix: "orders",
    enabled: true,
    sources: [
      {
        type: "api",
        id: "api",
        name: "API",
        baseUrl,
        credentials: secrets.map((secret) => ({
          secret,
          header: "Authorization",
          prefix: "",
          host: "127.0.0.1",
          scheme: "http",
        })),
        allowHosts: ["127.0.0.1"],
        limits: { rateLimitPerMinute: 0, timeoutMs: 3000 },
        operations: [
          {
            name: "get",
            description: "Get.",
            method: "GET",
            path: "/orders",
            parameters: { type: "object", additionalProperties: false, properties: {} },
            fixed: { query: {} },
            response: { select: ["id"], maxBytes: 2000 },
            risk: "read",
          },
        ],
      },
    ],
  })
}

interface Shared {
  secretStore: SecretStore.Store
  providers: ProviderStore.Store
  connections: ConnectionStore.Store
  toolboxes: ToolboxStore.Store
  secretKeyring: SecretBox.Keyring
}

const newKey = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64")

function shared(): Shared {
  return {
    secretStore: SecretStore.memory(),
    providers: ProviderStore.memory(),
    connections: ConnectionStore.memory(),
    toolboxes: ToolboxStore.memory(),
    secretKeyring: { active: "k1", keys: { k1: newKey() } },
  }
}

async function setup(
  env: Record<string, string> = {},
  stores = shared(),
  options: { live?: boolean; admins?: Set<string> } = {},
) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-boundary-"))
  const registry = RegistryStore.memory()
  await registry.setSettings(
    Settings.Info.parse({ egress: { approvedInternalHosts: ["127.0.0.1"] } }),
    (await registry.state()).settings.revision,
  )
  const audit = AuditStore.memory()
  const builder = await Builder.create(await Config.load({ directory }), {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry,
    files: FileStore.memory(),
    runs: Store.memory(),
    env,
    audit,
    ...stores,
    isAdminOwner: (id) => (options.admins ?? new Set([admin.id])).has(id),
    native: { workspaceDir: path.join(directory, "workspace") },
    ...(options.live ? {} : { model: ScriptedModel.create([]).model }),
  })
  return {
    builder,
    audit,
    stores,
    async [Symbol.asyncDispose]() {
      await builder.close()
      await rm(directory, { recursive: true, force: true })
    },
  }
}

const call = { operation: "get", arguments: {}, confirm: false }

async function adminToolbox(builder: Builder.Info, spec: Toolbox.Input) {
  const created = await builder.toolboxes.create(spec, admin)
  if (!("detail" in created)) throw new Error(JSON.stringify(created))
  const id = created.detail.id
  await builder.toolboxes.maintainers(id, { maintainers: [admin.id, ada.id, ben.id], visibility: "org" }, admin)
  return id
}

test("a contributor who maintains an admin's toolbox cannot add a credential reference to it", async () => {
  await using target = api()
  await using ctx = await setup({ SERVICE_TOKEN: "environment-service-token" })
  await ctx.builder.secrets.put(admin.id, "ADMIN_ONLY", "admin-private-value")
  const id = await adminToolbox(ctx.builder, input(target.url, []))
  for (const name of ["SERVICE_TOKEN", "ADMIN_ONLY"]) {
    const saved = await ctx.builder.toolboxes.update(id, input(target.url, [name]), ada)
    expect(saved).toMatchObject({ errors: [{ path: ["sources", 0, "credentials", 0] }] })
  }
  await ctx.builder.toolboxes.test(id, call, ada)
  expect(target.seen).toEqual([null])
})

test("an unpublished credential stays unusable to a non-owner, and a published one keeps working", async () => {
  await using target = api()
  await using ctx = await setup({ SERVICE_TOKEN: "environment-service-token" })
  const id = await adminToolbox(ctx.builder, input(target.url, ["SERVICE_TOKEN"]))
  expect(await ctx.builder.toolboxes.test(id, call, ada)).toMatchObject({ passed: false })
  expect(target.seen).toEqual([])
  expect(await ctx.builder.toolboxes.test(id, call, admin)).toMatchObject({ passed: true })
  expect(await ctx.builder.toolboxes.publish(id, {}, admin)).toHaveProperty("detail")
  expect(await ctx.builder.toolboxes.test(id, call, ada)).toMatchObject({ passed: true })
  const edited = { ...input(target.url, ["SERVICE_TOKEN"]), description: "Edited by a maintainer." }
  expect(await ctx.builder.toolboxes.update(id, edited, ada)).toHaveProperty("detail")
  expect(target.seen).toEqual(["environment-service-token", "environment-service-token"])
})

test("two contributors cannot publish a new credential for an admin's toolbox through a change request", async () => {
  await using target = api()
  await using ctx = await setup({ SERVICE_TOKEN: "environment-service-token" })
  const id = await adminToolbox(ctx.builder, input(target.url, []))
  await ctx.builder.toolboxes.publish(id, {}, admin)
  const published = ctx.builder.toolboxes.get(id)!.publishedVersion!
  const opened = await ctx.builder.toolboxes.openChange(id, { baseVersion: published, title: "Add token" }, ada)
  if (!opened || !("change" in opened)) throw new Error(JSON.stringify(opened))
  const updated = await ctx.builder.toolboxes.updateChange(
    id,
    opened.change.id,
    { ...input(target.url, ["SERVICE_TOKEN"]), expectedRevision: opened.change.revision },
    ada,
  )
  if (!updated || !("change" in updated)) throw new Error(JSON.stringify(updated))
  const revision = updated.change.revision
  const submitted = await ctx.builder.toolboxes.submitChange(id, updated.change.id, { expectedRevision: revision }, ada)
  if (!submitted || !("change" in submitted)) throw new Error(JSON.stringify(submitted))
  const decision = { expectedRevision: submitted.change.revision }
  expect(await ctx.builder.toolboxes.approveChange(id, updated.change.id, decision, ben)).toHaveProperty("errors")
  expect(ctx.builder.toolboxes.get(id)!.publishedVersion).toBe(published)
  expect(await ctx.builder.toolboxes.approveChange(id, updated.change.id, decision, admin)).toHaveProperty("change")
})

test("the server's own XONE_ variables never resolve, not even for an admin", async () => {
  const env = { XONE_SECRET_KEYS: "k1:generated-keyring-material", TOKEN: "service-token-value" }
  const resolver = Secrets.fromEnv(env, () => Object.keys(env))
  expect(() => resolver.resolve("XONE_SECRET_KEYS")).toThrow("cannot be used")
  expect(resolver.has("XONE_SECRET_KEYS")).toBe(false)
  expect(resolver.resolve("TOKEN")).toBe("service-token-value")

  await using target = api()
  await using ctx = await setup(env)
  const id = await adminToolbox(ctx.builder, input(target.url, ["XONE_SECRET_KEYS"]))
  expect(await ctx.builder.toolboxes.test(id, call, admin)).toMatchObject({ passed: false })
  expect(target.seen).toEqual([])

  const transport = { type: "http" as const, url: target.url, headers: { "X-Key": "${env:XONE_SECRET_KEYS}" } }
  await expect(
    McpServers.pool(env, ["XONE_SECRET_KEYS"]).test({ id: "m", prefix: "m", transport, mayUseEnv: () => true }),
  ).rejects.toThrow("not allowed")
  expect(target.seen).toEqual([])
})

test("a second server stops using a secret as soon as the first replaces or deletes it", async () => {
  await using target = api()
  const stores = shared()
  await using first = await setup({}, stores)
  await first.builder.secrets.put(admin.id, "ORDERS_TOKEN", "first-value")
  const id = await adminToolbox(first.builder, input(target.url, ["ORDERS_TOKEN"]))
  await using second = await setup({}, stores)
  expect(await second.builder.toolboxes.test(id, call, admin)).toMatchObject({ passed: true })

  await first.builder.secrets.put(admin.id, "ORDERS_TOKEN", "second-value")
  await second.builder.toolboxes.test(id, call, admin)
  expect(target.seen).toEqual(["first-value", "second-value"])
  expect((await second.builder.secrets.list(admin.id))[0]).toMatchObject({ revision: 2 })
  expect((await second.builder.secrets.list(admin.id))[0]?.lastUsedAt).toBeString()

  // Deleted and set again starts over at revision 1, which must not look like the first value.
  await first.builder.secrets.remove(admin.id, "ORDERS_TOKEN")
  expect(await second.builder.toolboxes.test(id, call, admin)).toMatchObject({ passed: false })
  expect(await second.builder.secrets.list(admin.id)).toEqual([])
  await first.builder.secrets.put(admin.id, "ORDERS_TOKEN", "third-value")
  await second.builder.toolboxes.test(id, call, admin)
  expect(target.seen).toEqual(["first-value", "second-value", "third-value"])
})

test("a second server stops using a provider key as soon as the first replaces or deletes the provider", async () => {
  const keys: (string | null)[] = []
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      keys.push(request.headers.get("authorization"))
      return Response.json({
        id: "c",
        object: "chat.completion",
        created: 1,
        model: "m",
        choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: "ok" } }],
      })
    },
  })
  try {
    const stores = shared()
    await using first = await setup({}, stores)
    const baseUrl = `http://127.0.0.1:${server.port}/v1`
    const fields = { name: "Models", models: ["m"], baseUrl }
    const created = await first.builder.providers.create({ ...fields, apiKey: "first-provider-key" })
    if (!("provider" in created)) throw new Error(JSON.stringify(created))
    const id = created.provider.id
    await using second = await setup({}, stores, { live: true })
    const model = second.builder.engine.modelFor({ provider: id, model: "m" } as never)
    const ask = () => model.generate({ system: "", messages: [{ role: "user", content: "hi" }], tools: [] } as never)
    await ask()
    await first.builder.providers.update(id, { ...fields, apiKey: "second-provider-key" })
    await ask()
    expect(keys).toEqual(["Bearer first-provider-key", "Bearer second-provider-key"])
    await first.builder.providers.remove(id)
    await expect(ask()).rejects.toThrow("was removed")
    expect(keys).toHaveLength(2)
  } finally {
    server.stop(true)
  }
})

test("purging a user deletes their secrets and personal connections, and deleting a toolbox its connections", async () => {
  await using target = api()
  await using ctx = await setup()
  await ctx.builder.secrets.put(ada.id, "ORDERS_TOKEN", "ada-private-value")
  await ctx.builder.secrets.put(admin.id, "ORDERS_TOKEN", "admin-private-value")
  const base = input(target.url, [])
  const auth = [{ id: "key", type: "bearer", hosts: [new URL(target.url).host], scheme: "http" }]
  const spec = Toolbox.Input.parse({ ...base, auth })
  const id = await adminToolbox(ctx.builder, spec)
  await ctx.builder.toolboxes.publish(id, {}, admin)
  const connect = { toolboxID: id, authSchemeID: "key", secret: "ORDERS_TOKEN" }
  for (const [scope, actor] of [
    ["personal", ada],
    ["shared", admin],
  ] as const)
    expect(await ctx.builder.connections.create({ ...connect, scope }, actor)).toHaveProperty("connection")

  await ctx.builder.secrets.purgeOwner(ada.id, admin)
  expect(await ctx.stores.secretStore.list(ada.id)).toEqual([])
  expect((await ctx.stores.connections.list()).map((record) => record.scope)).toEqual(["shared"])
  expect(await ctx.builder.secrets.list(admin.id)).toHaveLength(1)

  expect(await ctx.builder.toolboxes.remove(id, admin)).toBe(true)
  expect(await ctx.stores.connections.list()).toEqual([])
  const types = (await ctx.audit.listConfig()).map((record) => record.type)
  expect(types.filter((type) => type.startsWith("config.connection"))).toEqual([
    "config.connection.created",
    "config.connection.created",
    "config.connection.removed",
    "config.connection.removed",
  ])
  expect(JSON.stringify(await ctx.audit.listConfig())).not.toContain("private-value")
})

function mcpInput(url: string, headers: Record<string, string>) {
  return Toolbox.Input.parse({
    name: "remote",
    description: "Remote tools.",
    category: "travel",
    prefix: "remote",
    enabled: true,
    sources: [{ type: "mcp", id: "mcp", name: "Remote", transport: { type: "http", url, headers }, tools: [] }],
  })
}

test("a non-owner cannot send an allowed environment value to an MCP server of their choice", async () => {
  await using target = api()
  await using other = api()
  await using ctx = await setup({ SERVICE_TOKEN: "environment-service-token" })
  const { revision: _, ...settings } = ctx.builder.settings.get()
  await ctx.builder.settings.update({ ...settings, registry: { ...settings.registry, allowEnv: ["SERVICE_TOKEN"] } })
  const headers = { Authorization: "${env:SERVICE_TOKEN}" }
  const id = await adminToolbox(ctx.builder, mcpInput(target.url, headers))
  const before = target.seen.length
  expect(before).toBeGreaterThan(0)

  expect(await ctx.builder.toolboxes.update(id, mcpInput(other.url, headers), ada)).toMatchObject({
    errors: [{ path: ["sources", 0, "transport", "headers"] }],
  })
  expect(await ctx.builder.toolboxes.testSource(id, { sourceID: "mcp" }, ada)).toMatchObject({
    errors: [{ path: ["sources", 0, "transport", "headers"] }],
  })
  expect(other.seen).toEqual([])
  expect(target.seen).toHaveLength(before)
  await ctx.builder.toolboxes.testSource(id, { sourceID: "mcp" }, admin)
  expect(target.seen.length).toBeGreaterThan(before)
})

test("a write without a revision does not overwrite what another server stored meanwhile", async () => {
  const stores = shared()
  await using first = await setup({}, stores)
  await first.builder.secrets.put(admin.id, "ORDERS_TOKEN", "original-value")
  const fields = { name: "Models", models: ["m"] }
  const created = await first.builder.providers.create({ ...fields, apiKey: "provider-key-value" })
  if (!("provider" in created)) throw new Error(JSON.stringify(created))
  await using second = await setup({}, stores)
  await first.builder.secrets.put(admin.id, "ORDERS_TOKEN", "newer-value")
  await first.builder.providers.update(created.provider.id, { ...fields, models: ["n"] })

  expect(await second.builder.secrets.put(admin.id, "ORDERS_TOKEN", "stale-write")).toHaveProperty("conflict")
  expect(await second.builder.providers.update(created.provider.id, fields)).toHaveProperty("conflict")
})

async function allowEnv(builder: Builder.Info, names: string[]) {
  const { revision: _, ...settings } = builder.settings.get()
  await builder.settings.update({ ...settings, registry: { ...settings.registry, allowEnv: names } })
}

test("a contributor's own MCP toolbox cannot use an allowed environment value", async () => {
  await using target = api()
  await using ctx = await setup({ SERVICE_TOKEN: "environment-service-token" })
  await allowEnv(ctx.builder, ["SERVICE_TOKEN"])
  const leaking = mcpInput(target.url, { Authorization: "${env:SERVICE_TOKEN}" })
  const refused = { errors: [{ path: ["sources", 0, "transport", "headers"] }] }

  expect(await ctx.builder.toolboxes.create(leaking, ada)).toMatchObject(refused)
  const own = await ctx.builder.toolboxes.create(mcpInput(target.url, {}), ada)
  if (!("detail" in own)) throw new Error(JSON.stringify(own))
  // Who edits it does not matter: the toolbox stays the contributor's.
  for (const editor of [ada, admin])
    expect(await ctx.builder.toolboxes.update(own.detail.id, leaking, editor)).toMatchObject(refused)
  expect(target.seen).not.toContain("environment-service-token")
})

test("an MCP toolbox stops using environment values when its owner is no longer an admin", async () => {
  await using target = api()
  const admins = new Set([admin.id])
  const stores = shared()
  const env = { SERVICE_TOKEN: "environment-service-token" }
  await using ctx = await setup(env, stores, { admins })
  await allowEnv(ctx.builder, ["SERVICE_TOKEN"])
  const id = await adminToolbox(ctx.builder, mcpInput(target.url, { Authorization: "${env:SERVICE_TOKEN}" }))
  expect(target.seen).toContain("environment-service-token")

  admins.clear()
  const before = target.seen.length
  expect(await ctx.builder.toolboxes.testSource(id, { sourceID: "mcp" }, admin)).toHaveProperty("errors")
  // Changing settings reconnects every stored version, and must not send the value either.
  await allowEnv(ctx.builder, ["SERVICE_TOKEN", "OTHER"])
  expect(target.seen).toHaveLength(before)
})

test("an open MCP connection refuses calls once its toolbox may no longer use environment values", async () => {
  await using remote = httpMcp({})
  const owner = { admin: true }
  const pool = McpServers.pool({ SERVICE_TOKEN: "environment-service-token" }, ["SERVICE_TOKEN"], [], ["127.0.0.1"])
  const transport = { type: "http" as const, url: remote.url, headers: { Authorization: "${env:SERVICE_TOKEN}" } }
  await pool.replace({ id: "m", prefix: "m", transport, mayUseEnv: () => owner.admin })
  const connection = pool.get("m")
  if ("error" in connection) throw new Error(connection.error)
  const context = { runID: "run", signal: AbortSignal.timeout(5000) } as Tool.Context
  await connection.tools[0]!.execute({}, context)

  owner.admin = false
  const before = remote.seen.length
  await expect(connection.tools[0]!.execute({}, context)).rejects.toThrow("owner is an admin")
  expect(remote.seen).toHaveLength(before)
  await pool.closeAll()
})
