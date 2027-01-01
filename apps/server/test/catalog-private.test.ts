import { afterEach, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentStore } from "@xone/builder/agent-store"
import { Artifacts } from "@xone/builder/artifacts"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { RegistryStore } from "@xone/builder/registry-store"
import { SecretStore } from "@xone/builder/secret-store"
import { ToolboxStore } from "@xone/builder/toolbox-store"
import { Toolbox } from "@xone/contracts/toolbox"

import { Server } from "../src/server"
import { adminSession, userSession } from "./lib/client"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((stop) => stop()))
})

async function setup() {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-catalog-private-"))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const identity = IdentityStore.memory()
  const application = await Server.compose(config, {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    secretStore: SecretStore.memory(),
    identity,
    toolboxes: ToolboxStore.memory(),
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
    runs: Store.memory(),
    model: ScriptedModel.create([]).model,
    env: { ORDERS_TOKEN: "orders-secret-token" },
  })
  const app = application.builder
  await app.settings.update({
    ...app.settings.get(),
    egress: { approvedInternalHosts: ["127.0.0.1"] },
  })
  const server = Server.listen(application, { port: 0 })
  cleanup.push(
    () => server.stop(true),
    () => app.close(),
    () => rm(directory, { recursive: true, force: true }),
  )
  const admin = await adminSession(server.url.origin, identity)
  return { app, identity, url: server.url.origin, admin }
}

function serve() {
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch() {
      return Response.json({ id: "42" })
    },
  })
  cleanup.push(() => server.stop(true))
  return `http://127.0.0.1:${server.port}`
}

function ordersInput(baseUrl: string) {
  const host = new URL(baseUrl).hostname
  return Toolbox.Input.parse({
    name: "secret-orders",
    description: "Private orders.",
    category: "secret-travel",
    prefix: "secretorders",
    sources: [
      {
        type: "api",
        id: "orders-api",
        name: "Orders API",
        baseUrl,
        credentials: [{ secret: "ORDERS_TOKEN", header: "Authorization", prefix: "Bearer ", host, scheme: "http" }],
        allowHosts: [host],
        operations: [
          {
            name: "get_order",
            description: "Look up one order.",
            method: "GET",
            path: "/orders/{id}",
            risk: "read",
            parameters: {
              type: "object",
              additionalProperties: false,
              required: ["id"],
              properties: { id: { type: "string" } },
            },
          },
        ],
      },
    ],
  })
}

async function publishPrivate(admin: Awaited<ReturnType<typeof adminSession>>, baseUrl: string) {
  const created = await admin.client.toolbox.create(ordersInput(baseUrl))
  await admin.client.toolbox.publish(created.id, {})
  return created
}

async function publishNative(admin: Awaited<ReturnType<typeof adminSession>>) {
  const created = await admin.client.toolbox.create({
    name: "clock",
    category: "core",
    prefix: "clock",
    sources: [{ type: "native", tools: ["get_current_time"] }],
  })
  await admin.client.toolbox.publish(created.id, {})
  return created
}

function names(tools: { name: string; source: { toolboxID: string; toolboxName: string } }[]) {
  return tools.map((tool) => `${tool.name}:${tool.source.toolboxName}:${tool.source.toolboxID}`)
}

for (const isolation of [false, true]) {
  test(`private toolbox tools stay out of the catalog when isolation is ${isolation ? "on" : "off"}`, async () => {
    const ctx = await setup()
    if (isolation) {
      const settings = await ctx.admin.client.settings.get()
      await ctx.admin.client.settings.update({ ...settings, workspaces: { enforce: true } })
    }
    const baseUrl = serve()
    const box = await publishPrivate(ctx.admin, baseUrl)
    await publishNative(ctx.admin)
    const contributor = await userSession(ctx.url, ctx.identity, { email: "ada@example.test", role: "contributor" })
    await contributor.client.auth.me()

    const hidden = await contributor.client.catalog.tools()
    expect(names(hidden).join("\n")).not.toContain(box.id)
    expect(hidden.some((tool) => tool.name === "secretorders_get_order")).toBe(false)
    expect(hidden.some((tool) => tool.source.toolboxName === "secret-orders")).toBe(false)
    expect(hidden.some((tool) => tool.name === "get_current_time")).toBe(true)
    const hiddenCategories = await contributor.client.catalog.categories()
    expect(hiddenCategories.some((entry) => entry.name === "secret-travel")).toBe(false)

    expect((await ctx.admin.client.catalog.tools()).some((tool) => tool.source.toolboxID === box.id)).toBe(true)
    expect((await ctx.admin.client.catalog.categories()).some((entry) => entry.name === "secret-travel")).toBe(true)

    await ctx.admin.client.toolbox.maintainers(box.id, {
      maintainers: [ctx.admin.account.id, contributor.account.id],
      visibility: "private",
    })
    expect((await contributor.client.catalog.tools()).some((tool) => tool.source.toolboxID === box.id)).toBe(true)

    await ctx.admin.client.toolbox.maintainers(box.id, {
      maintainers: [ctx.admin.account.id],
      visibility: "org",
    })
    expect((await contributor.client.catalog.tools()).some((tool) => tool.name === "secretorders_get_order")).toBe(true)
    expect((await contributor.client.catalog.categories()).some((entry) => entry.name === "secret-travel")).toBe(true)

    await ctx.admin.client.toolbox.maintainers(box.id, {
      maintainers: [ctx.admin.account.id],
      visibility: "private",
    })
    const again = await contributor.client.catalog.tools()
    expect(again.some((tool) => tool.source.toolboxID === box.id)).toBe(false)
    expect((await contributor.client.catalog.categories()).some((entry) => entry.name === "secret-travel")).toBe(false)
  })
}
