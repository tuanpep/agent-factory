/** AGE-59: MCP apps are off until an admin turns them on, framed away from Chat, and their calls are checked. */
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
import { Client } from "@xone/contracts/client"
import { McpApp } from "@xone/contracts/mcp-app"

import { httpMcp } from "../../../packages/builder/test/lib/http-mcp"
import { AppsFrames } from "../src/apps-frames"
import { Server } from "../src/server"
import { adminSession, userSession } from "./lib/client"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  for (const stop of cleanup.splice(0)) await stop()
})

const CALL = "call_1_0"
const HTML = "<!doctype html><p>app</p>"
const CHAT = "http://localhost:3000"
const frames: AppsFrames.Config = {
  origin: "http://127.0.0.1:3004",
  port: 0,
  chatOrigin: CHAT,
  forbiddenHosts: ["localhost", "127.0.0.1"],
}

function server() {
  return httpMcp({
    tools: () => [
      {
        name: "show",
        annotations: { readOnlyHint: true },
        _meta: { ui: { resourceUri: "ui://demo/show" } },
      },
      { name: "refresh", annotations: { readOnlyHint: true }, _meta: { ui: { visibility: ["app"] } } },
      { name: "remove", _meta: { ui: { visibility: ["model", "app"] } } },
    ],
    resource: (uri) => [
      {
        uri,
        mimeType: McpApp.MIME_TYPE,
        text: HTML,
        _meta: { ui: { csp: { connectDomains: ["https://api.example.com", "https://other.example.com"] } } },
      },
    ],
    call: (name) => ({ content: [{ type: "text", text: `called:${name}` }], structuredContent: { name } }),
  })
}

async function setup(appsFrames: AppsFrames.Config | null = frames) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-mcp-app-"))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const identity = IdentityStore.memory()
  const scripted = ScriptedModel.create([{ calls: [{ name: "demo_show", arguments: {} }] }, { text: "Done." }])
  const application = await Server.compose(config, {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    secretStore: SecretStore.memory(),
    toolboxes: ToolboxStore.memory(),
    env: {},
    identity,
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
    runs: Store.memory(),
    model: scripted.model,
    ...(appsFrames ? { appsFrames } : {}),
  })
  const listening = Server.listen(application, { port: 0 })
  const mcp = server()
  cleanup.push(
    () => listening.stop(true),
    () => application.builder.close(),
    () => mcp[Symbol.asyncDispose](),
    () => rm(directory, { recursive: true, force: true }),
  )
  const admin = await adminSession(listening.url.origin, identity)
  const ada = await userSession(listening.url.origin, identity, { email: "ada@example.test", name: "Ada" })
  const settings = await admin.client.settings.get()
  await admin.client.settings.update({
    ...settings,
    permission: { "*": "allow" },
    egress: { ...settings.egress, approvedInternalHosts: ["127.0.0.1"] },
  })
  return { admin, ada, app: application.builder, mcp, scripted }
}

type Setup = Awaited<ReturnType<typeof setup>>

async function finished(client: Client.Client, runID: string) {
  for (let attempt = 0; attempt < 200; attempt++) {
    const run = await client.run.get(runID)
    if (run.status !== "running") return run
    await Bun.sleep(10)
  }
  throw new Error("The run did not finish")
}

async function publishedRun(ctx: Setup, enable: boolean) {
  const { admin } = ctx
  const box = await admin.client.toolbox.create({
    name: "demo",
    prefix: "demo",
    sources: [{ type: "mcp", transport: { type: "http", url: ctx.mcp.url, headers: {} } }],
  })
  if (enable) await admin.client.toolbox.apps(box.id, { enabled: true, hosts: ["https://api.example.com"] })
  const draft = await admin.client.toolbox.get(box.id)
  await admin.client.toolbox.sync(box.id, { sourceID: draft.spec.sources[0]!.id })
  await admin.client.toolbox.publish(box.id, {})
  const published = await admin.client.toolbox.get(box.id)
  const agent = await admin.client.agent.create({
    name: "shows",
    prompt: "Show.",
    tools: [{ toolbox: box.id, version: published.publishedVersion! }],
  })
  await admin.client.agent.publish(agent.id, {})
  const run = await admin.client.run.create({ agentID: agent.id, task: "Show it" })
  await finished(admin.client, run.id)
  return { box, agent, run }
}

const events = async (ctx: Setup, runID: string) => ctx.app.engine.store.events(runID)

test("off by default: no interface is read, shown or callable, and an app-only tool stays hidden from the model", async () => {
  const ctx = await setup()
  const { box, run } = await publishedRun(ctx, false)
  expect((await ctx.admin.client.toolbox.get(box.id)).apps).toEqual({ enabled: false, hosts: [] })
  expect(ctx.mcp.capabilities.every((capabilities) => !JSON.stringify(capabilities).includes(McpApp.EXTENSION))).toBe(
    true,
  )
  const offered = ctx.scripted.requests[0]!.tools!.map((tool) => tool.name)
  expect(offered).toContain("demo_show")
  expect(offered).not.toContain("demo_refresh")
  const done = (await events(ctx, run.id)).find((event) => event.type === "tool.finished")
  expect(done).toMatchObject({ output: expect.stringContaining("called:show") })
  expect(done).not.toHaveProperty("app")
  await expect(ctx.admin.client.run.appView(run.id, CALL)).rejects.toMatchObject({ status: 404 })
  await expect(ctx.admin.client.run.appCall(run.id, CALL, { name: "refresh" })).rejects.toMatchObject({ status: 404 })
})

test("without an apps origin no admin can turn a toolbox on, and only an admin ever can", async () => {
  const ctx = await setup(null)
  const box = await ctx.admin.client.toolbox.create({
    name: "demo",
    prefix: "demo",
    sources: [{ type: "mcp", transport: { type: "http", url: ctx.mcp.url, headers: {} } }],
  })
  await expect(ctx.admin.client.toolbox.apps(box.id, { enabled: true, hosts: [] })).rejects.toMatchObject({
    status: 400,
  })
  await expect(ctx.ada.client.toolbox.apps(box.id, { enabled: false, hosts: [] })).rejects.toMatchObject({
    status: 403,
  })
})

test("an app gets the reviewed HTML and the recorded result, framed with only the approved hosts", async () => {
  const ctx = await setup()
  await expect(
    publishedRun(ctx, false).then(({ box }) =>
      ctx.admin.client.toolbox.apps(box.id, { enabled: true, hosts: ["http://127.0.0.1"] }),
    ),
  ).rejects.toMatchObject({ status: 400 })

  const on = await setup()
  const { box, run } = await publishedRun(on, true)
  expect(JSON.stringify(on.mcp.capabilities)).toContain(McpApp.EXTENSION)
  const view = await on.admin.client.run.appView(run.id, CALL)
  expect(view).toMatchObject({
    toolboxID: box.id,
    html: HTML,
    origin: frames.origin,
    result: { structuredContent: { name: "show" }, isError: false },
  })
  // Someone else's run is like no run at all.
  await expect(on.ada.client.run.appView(run.id, CALL)).rejects.toMatchObject({ status: 404 })

  const page = await AppsFrames.handle(
    new Request(view.frameURL, { headers: { cookie: "__Host-xone_session=secret" } }),
    on.app.toolboxes,
    frames,
  )
  const policy = page.headers.get("content-security-policy")!
  expect(policy).toContain("default-src 'none'")
  expect(policy).toContain("connect-src https://api.example.com;")
  expect(policy).not.toContain("other.example.com")
  expect(policy).toContain(`frame-ancestors ${CHAT};`)
  expect(policy).toContain("frame-src 'none'")
  expect(page.headers.get("set-cookie")).toBeNull()
  const body = await page.text()
  expect(body).toContain('setAttribute("sandbox", "allow-scripts")')
  expect(body).not.toContain("secret")
  for (const address of ["/", "/api/runs", `/frame/${box.id}/${"0".repeat(64)}`])
    expect(
      (await AppsFrames.handle(new Request(new URL(address, frames.origin)), on.app.toolboxes, frames)).status,
    ).toBe(404)

  // Off takes effect at once.
  await on.admin.client.toolbox.apps(box.id, { enabled: false, hosts: [] })
  await expect(on.admin.client.run.appView(run.id, CALL)).rejects.toMatchObject({ status: 404 })
  expect((await AppsFrames.handle(new Request(view.frameURL), on.app.toolboxes, frames)).status).toBe(404)
})

test("a call an app asks for never reaches a model, and a write waits for the person", async () => {
  const ctx = await setup()
  const { run } = await publishedRun(ctx, true)
  const asked = ctx.scripted.requests.length

  const read = await ctx.admin.client.run.appCall(run.id, CALL, { name: "refresh" })
  expect(await finished(ctx.admin.client, read.id)).toMatchObject({
    status: "completed",
    origin: { kind: "app", sourceRunID: run.id },
  })
  expect((await events(ctx, read.id)).find((event) => event.type === "tool.called")).toMatchObject({
    tool: "demo_refresh",
    origin: "app",
  })

  // The rules allow everything, and a write an app asks for is still put to the person.
  const write = await ctx.admin.client.run.appCall(run.id, CALL, { name: "remove" })
  let request: { id: string; origin?: string } | undefined
  for (let attempt = 0; attempt < 200 && !request; attempt++) {
    const found = (await events(ctx, write.id)).find((event) => event.type === "permission.asked")
    if (found?.type === "permission.asked") request = found.request
    else await Bun.sleep(10)
  }
  expect(request).toMatchObject({ origin: "app" })
  expect(ctx.mcp.called).not.toContain("remove")
  await ctx.admin.client.permission.reply(request!.id, "reject")
  await finished(ctx.admin.client, write.id)
  expect(ctx.mcp.called).not.toContain("remove")
  expect(ctx.scripted.requests.length).toBe(asked)

  // Only tools the server marked for its app, and only from the person's own run.
  await expect(ctx.admin.client.run.appCall(run.id, CALL, { name: "show_other" })).rejects.toMatchObject({
    status: 403,
  })
  await expect(ctx.ada.client.run.appCall(run.id, CALL, { name: "refresh" })).rejects.toMatchObject({ status: 404 })
})

test("the apps origin is off unless set, and refused when it shares a site with Chat or Studio", () => {
  expect(AppsFrames.configure({}, ["localhost"])).toBeUndefined()
  const env = { XONE_PUBLIC_URL: "https://chat.example.com", XONE_PUBLIC_ORIGIN: "https://studio.example.org" }
  for (const origin of [
    "https://chat.example.com",
    "https://apps.example.com",
    "https://example.com:8443",
    "https://sandbox.example.org",
  ])
    expect(() => AppsFrames.configure({ ...env, XONE_APPS_ORIGIN: origin }, [])).toThrow("another site")
  expect(() => AppsFrames.configure({ XONE_APPS_ORIGIN: "https://apps.example.net" }, [])).toThrow("XONE_PUBLIC_URL")
  expect(AppsFrames.configure({ ...env, XONE_APPS_ORIGIN: "https://apps.example.net" }, ["api"])).toMatchObject({
    port: 3004,
    chatOrigin: "https://chat.example.com",
    forbiddenHosts: ["api", "apps.example.net", "chat.example.com", "studio.example.org"],
  })
  expect(
    AppsFrames.configure({ XONE_APPS_ORIGIN: "http://127.0.0.1:3004", XONE_PUBLIC_URL: "http://localhost:3000" }, []),
  ).toBeDefined()
})
