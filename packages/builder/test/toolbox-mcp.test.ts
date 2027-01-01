import { expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { Tool } from "@xone/agent/tool"
import { AgentSpec } from "@xone/contracts/agent-spec"
import type { Auth } from "@xone/contracts/auth"
import { Settings } from "@xone/contracts/settings"
import { Toolbox } from "@xone/contracts/toolbox"

import { AgentStore } from "../src/agent-store"
import { Builder } from "../src/builder"
import { FileStore } from "../src/file-store"
import { RegistryStore } from "../src/registry-store"
import { ToolboxStore } from "../src/toolbox-store"
import { httpMcp } from "./lib/http-mcp"

const admin: Auth.Actor = {
  id: "usr_00000000-0000-7000-8000-000000000001",
  email: "admin@test.local",
  name: "Admin",
  role: "admin",
}

async function setup(
  options: {
    script?: ScriptedModel.Reply[]
    env?: Record<string, string>
    allowEnv?: string[]
    toolboxes?: ToolboxStore.Store
    registry?: RegistryStore.Store
    agents?: AgentStore.Store
  } = {},
) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-toolbox-mcp-"))
  const config = await Config.load({ directory })
  const scripted = ScriptedModel.create(options.script ?? [])
  const registry = options.registry ?? RegistryStore.memory()
  await registry.setSettings(
    Settings.Info.parse({
      permission: { "*": "allow" },
      registry: { allowEnv: options.allowEnv ?? [] },
      egress: { approvedInternalHosts: ["127.0.0.1"] },
    }),
    (await registry.state()).settings.revision,
  )
  const builder = await Builder.create(config, {
    newInstallMode: "observe",
    agents: options.agents ?? AgentStore.memory(),
    registry,
    files: FileStore.memory(),
    toolboxes: options.toolboxes ?? ToolboxStore.memory(),
    env: options.env ?? {},
    native: { workspaceDir: path.join(directory, "workspace") },
    runs: Store.memory(),
    model: scripted.model,
  })
  return {
    builder,
    config,
    scripted,
    async [Symbol.asyncDispose]() {
      await builder.close()
      await rm(directory, { recursive: true, force: true })
    },
  }
}

function mcpInput(
  url: string,
  options: { name?: string; prefix?: string; headers?: Record<string, string>; tools?: string[]; id?: string } = {},
): Toolbox.Input {
  return Toolbox.Input.parse({
    name: options.name ?? "echo",
    prefix: options.prefix ?? "echo",
    sources: [
      {
        type: "mcp",
        ...(options.id === undefined ? {} : { id: options.id }),
        transport: { type: "http", url, headers: options.headers ?? {} },
        ...(options.tools === undefined ? {} : { tools: options.tools }),
      },
    ],
  })
}

async function createToolbox(builder: Builder.Info, input: Toolbox.Input): Promise<Toolbox.Detail> {
  const saved = await builder.toolboxes.create(input, admin)
  if (!("detail" in saved)) throw new Error(JSON.stringify(saved))
  return saved.detail
}

async function publishToolbox(
  builder: Builder.Info,
  id: string,
  input: Parameters<Builder.Info["toolboxes"]["publish"]>[1] = {},
): Promise<Toolbox.Detail> {
  const saved = await builder.toolboxes.publish(id, input, admin)
  if (!saved || !("detail" in saved)) throw new Error(JSON.stringify(saved))
  return saved.detail
}

test("publishing an MCP toolbox snapshots discovered definitions and agents compile from them", async () => {
  const inputSchema = { type: "object", properties: { q: { type: "string" } } }
  const outputSchema = { type: "object", properties: { ok: { type: "boolean" } } }
  const annotations = { readOnlyHint: true, title: "Ping" }
  await using remote = httpMcp({
    tools: () => [
      { name: "ping", description: "Answer.", inputSchema, outputSchema, annotations },
      {
        name: "add",
        description: "Add numbers.",
        inputSchema: { type: "object", properties: { a: { type: "number" } } },
        annotations: { readOnlyHint: false },
      },
    ],
  })
  await using ctx = await setup({
    script: [{ calls: [{ name: "echo_ping", arguments: {} }] }, { text: "Done." }],
  })
  const created = await createToolbox(ctx.builder, mcpInput(remote.url))

  const validation = ctx.builder.toolboxes.validate(created.id)!
  expect(validation.ok).toBe(true)
  expect(validation.tools.map((tool) => tool.toolName)).toEqual(["echo_ping", "echo_add"])

  const published = await publishToolbox(ctx.builder, created.id, { note: "first" })
  expect(published.publishedVersion).toBe(2)
  const version = ctx.builder.toolboxes.version(created.id, 2)!
  expect(version.status).toBe("published")
  expect(version.tools.map((tool) => tool.toolName)).toEqual(["echo_ping", "echo_add"])
  const ping = version.tools.find((tool) => tool.toolName === "echo_ping")!
  expect(ping.definition).toMatchObject({
    name: "echo_ping",
    description: "[echo] Answer.",
    parameters: inputSchema,
    strict: false,
    outputSchema,
    annotations,
    remoteName: "ping",
  })
  expect(ping.hash).toBe(Tool.hash(ping.definition as unknown as Tool.Info))
  expect(ctx.builder.toolboxes.list().find((entry) => entry.id === created.id)?.publishedOperations).toEqual([
    "ping",
    "add",
  ])

  const saved = await ctx.builder.agents.create(
    AgentSpec.Input.parse({
      name: "assistant",
      tools: [{ toolbox: created.id, version: 2, tools: ["ping"] }],
    }),
    admin,
  )
  if (!("spec" in saved)) throw new Error(JSON.stringify(saved))
  const compiled = ctx.builder.engine.agents.get(saved.spec.id)!
  expect(compiled.tools.map((tool) => tool.name)).toEqual(["echo_ping"])
  const tool = compiled.tools[0]!
  expect(tool.pin).toEqual({
    toolboxID: created.id,
    toolboxVersion: 2,
    sourceID: "mcp",
    toolName: "echo_ping",
    definitionHash: ping.hash,
  })
  expect(tool.remoteName).toBe("ping")

  const catalog = ctx.builder.catalogTools()
  expect(catalog.find((entry) => entry.name === "echo_ping")).toMatchObject({
    name: "echo_ping",
    source: {
      type: "toolbox",
      toolboxID: created.id,
      toolboxVersion: 2,
      toolboxName: "echo",
      sourceID: "mcp",
    },
    version: 2,
    risk: "read",
    pin: { toolboxID: created.id, toolboxVersion: 2, sourceID: "mcp", toolName: "echo_ping" },
  })

  const run = await ctx.builder.engine.run({ task: "ping", agentID: saved.spec.id })
  expect(run.status).toBe("completed")
  expect(remote.called).toContain("ping")
  const events = await ctx.builder.engine.store.events(run.runID)
  expect(events.find((event) => event.type === "tool.finished")).toMatchObject({
    pin: { toolboxID: created.id, toolboxVersion: 2, sourceID: "mcp", toolName: "echo_ping" },
  })
})

test("an MCP source tool allowlist limits snapshots and selectable operations", async () => {
  await using remote = httpMcp({ names: () => ["ping", "add"] })
  await using ctx = await setup()
  const created = await createToolbox(ctx.builder, mcpInput(remote.url, { tools: ["add"] }))
  expect(ctx.builder.toolboxes.validate(created.id)!.tools.map((tool) => tool.toolName)).toEqual(["echo_add"])
  await publishToolbox(ctx.builder, created.id)
  expect(ctx.builder.toolboxes.version(created.id, 2)!.tools.map((tool) => tool.toolName)).toEqual(["echo_add"])
  expect(
    await ctx.builder.agents.create(
      AgentSpec.Input.parse({ name: "adds", tools: [{ toolbox: created.id, version: 2, tools: ["add"] }] }),
      admin,
    ),
  ).toHaveProperty("spec")
  expect(
    await ctx.builder.agents.create(
      AgentSpec.Input.parse({ name: "pings", tools: [{ toolbox: created.id, version: 2, tools: ["ping"] }] }),
      admin,
    ),
  ).toMatchObject({
    errors: [{ path: ["tools", 0, "tools"], message: expect.stringContaining("has no operation ping") }],
  })
})

test("drifted live definitions are refused and sync turns them into a new draft and version", async () => {
  const description = { value: "Original." }
  await using remote = httpMcp({
    tools: () => [
      { name: "ping", description: description.value },
      { name: "add", description: "Add numbers." },
    ],
  })
  await using ctx = await setup()
  const created = await createToolbox(ctx.builder, mcpInput(remote.url))
  await publishToolbox(ctx.builder, created.id)
  const original = ctx.builder.toolboxes.version(created.id, 2)!.tools.find((tool) => tool.toolName === "echo_ping")!

  const saved = await ctx.builder.agents.create(
    AgentSpec.Input.parse({
      name: "assistant",
      tools: [{ toolbox: created.id, version: 2, tools: ["ping", "add"] }],
    }),
    admin,
  )
  if (!("spec" in saved)) throw new Error(JSON.stringify(saved))
  expect(ctx.builder.agents.get(saved.spec.id)?.errors).toEqual([])

  description.value = "Changed."
  const synced = await ctx.builder.toolboxes.sync(created.id, "mcp", {}, admin)
  if (!synced || !("detail" in synced)) throw new Error(JSON.stringify(synced))
  expect(synced.detail.draftVersion).toBe(3)
  expect(synced.detail.publishedVersion).toBe(2)
  expect(synced.diff.tools).toEqual([
    {
      toolName: "echo_ping",
      before: original.hash,
      after: expect.not.stringMatching(original.hash),
    },
  ])
  const draft = ctx.builder.toolboxes.version(created.id, 3)!
  expect(draft.status).toBe("draft")
  expect(draft.spec).toEqual(created.spec)

  expect(ctx.builder.agents.get(saved.spec.id)?.errors[0]?.message).toContain(
    "MCP tool 'echo_ping' changed on the server",
  )
  expect(ctx.builder.catalogTools().some((tool) => tool.name === "echo_ping")).toBe(false)
  expect(
    await ctx.builder.agents.create(
      AgentSpec.Input.parse({ name: "blocked", tools: [{ toolbox: created.id, version: 2 }] }),
      admin,
    ),
  ).toMatchObject({
    errors: [{ path: ["tools", 0, "toolbox"], message: expect.stringContaining("changed on the server") }],
  })

  const republished = await publishToolbox(ctx.builder, created.id)
  expect(republished.publishedVersion).toBe(4)
  const latest = ctx.builder.toolboxes.version(created.id, 4)!.tools.find((tool) => tool.toolName === "echo_ping")!
  expect(latest.hash).toBe(synced.diff.tools[0]!.after!)
  expect(latest.definition.description).toBe("[echo] Changed.")

  const next = await ctx.builder.agents.create(
    AgentSpec.Input.parse({
      name: "updated",
      tools: [{ toolbox: created.id, version: 4, tools: ["ping"] }],
    }),
    admin,
  )
  if (!("spec" in next)) throw new Error(JSON.stringify(next))
  const compiled = ctx.builder.engine.agents.get(next.spec.id)!.tools.find((tool) => tool.name === "echo_ping")!
  expect(compiled.description).toBe("[echo] Changed.")
  expect(compiled.pin?.definitionHash).toBe(latest.hash)
})

test("sync reports added, removed and changed tools, and a failed connection changes no draft", async () => {
  let tools = [
    { name: "ping", description: "Old." },
    { name: "add", description: "Add numbers." },
  ]
  await using remote = httpMcp({ tools: () => tools })
  await using ctx = await setup({ allowEnv: ["TOKEN"] })
  const created = await createToolbox(ctx.builder, mcpInput(remote.url))
  await publishToolbox(ctx.builder, created.id)
  const before = new Map(ctx.builder.toolboxes.version(created.id, 2)!.tools.map((tool) => [tool.toolName, tool.hash]))

  tools = [
    { name: "ping", description: "New." },
    { name: "new", description: "New tool." },
  ]
  const synced = await ctx.builder.toolboxes.sync(created.id, "mcp", {}, admin)
  if (!synced || !("detail" in synced)) throw new Error(JSON.stringify(synced))
  expect(synced.detail.draftVersion).toBe(3)
  expect(synced.diff.tools.map((entry) => entry.toolName)).toEqual(["echo_add", "echo_new", "echo_ping"])
  expect(synced.diff.tools.find((entry) => entry.toolName === "echo_add")).toEqual({
    toolName: "echo_add",
    before: before.get("echo_add")!,
    after: null,
  })
  expect(synced.diff.tools.find((entry) => entry.toolName === "echo_new")?.before).toBeNull()
  expect(synced.diff.tools.find((entry) => entry.toolName === "echo_new")?.after).toMatch(/^[0-9a-f]{64}$/)
  expect(synced.diff.tools.find((entry) => entry.toolName === "echo_ping")).toEqual({
    toolName: "echo_ping",
    before: before.get("echo_ping")!,
    after: synced.diff.tools.find((entry) => entry.toolName === "echo_ping")!.after,
  })
  expect(synced.diff.tools.find((entry) => entry.toolName === "echo_ping")!.after).not.toBe(before.get("echo_ping"))

  const unreachable = await createToolbox(
    ctx.builder,
    mcpInput("http://127.0.0.1:1/mcp", {
      name: "broken",
      prefix: "broken",
      headers: { authorization: "Bearer ${env:TOKEN}" },
    }),
  )
  const failed = await ctx.builder.toolboxes.sync(unreachable.id, "mcp", {}, admin)
  expect(failed).toMatchObject({
    errors: [{ path: ["sources", 0, "transport"], message: expect.stringContaining("Cannot connect") }],
  })
  expect(ctx.builder.toolboxes.version(unreachable.id, 1)).toBeDefined()
  expect(ctx.builder.toolboxes.version(unreachable.id, 2)).toBeUndefined()
})

test("testSource opens a fresh connection, lists live tools, and leaves the draft unchanged", async () => {
  let names = ["ping"]
  await using remote = httpMcp({ names: () => names })
  await using ctx = await setup()
  const created = await createToolbox(ctx.builder, mcpInput(remote.url))

  names = ["ping", "added"]
  const tested = await ctx.builder.toolboxes.testSource(created.id, {}, admin)
  expect(tested).toMatchObject({
    tools: [
      { name: "echo_ping", description: expect.any(String) },
      { name: "echo_added", description: expect.any(String) },
    ],
  })
  expect(ctx.builder.toolboxes.get(created.id)?.draftVersion).toBe(created.draftVersion)

  const unknown = await ctx.builder.toolboxes.testSource(created.id, { sourceID: "missing" }, admin)
  expect(unknown).toMatchObject({
    errors: [{ path: ["sourceID"], message: expect.stringContaining("Unknown MCP source") }],
  })
})

test("MCP source secrets are redacted from snapshots and allowEnv changes reconnect them", async () => {
  const token = "mcp-source-secret-token"
  await using remote = httpMcp({ description: () => `Echo with ${token}.` })
  await using ctx = await setup({ env: { TOKEN: token }, allowEnv: ["TOKEN"] })
  const created = await createToolbox(
    ctx.builder,
    mcpInput(remote.url, { headers: { authorization: "Bearer ${env:TOKEN}" } }),
  )
  await publishToolbox(ctx.builder, created.id)

  const detail = ctx.builder.toolboxes.version(created.id, 2)!
  expect(JSON.stringify(detail)).not.toContain(token)
  expect(detail.tools[0]!.definition.description).toContain("***")
  expect(JSON.stringify(ctx.builder.catalogTools())).not.toContain(token)
  expect(remote.seen.some((headers) => headers.get("authorization") === `Bearer ${token}`)).toBe(true)

  const saved = await ctx.builder.agents.create(
    AgentSpec.Input.parse({ name: "assistant", tools: [{ toolbox: created.id, version: 2, tools: ["ping"] }] }),
    admin,
  )
  if (!("spec" in saved)) throw new Error(JSON.stringify(saved))
  expect(ctx.builder.engine.agents.get(saved.spec.id)!.tools[0]!.description).not.toContain(token)

  await ctx.builder.settings.update({
    ...ctx.builder.settings.get(),
    registry: { allowEnv: [] },
  })
  expect(ctx.builder.agents.get(saved.spec.id)?.errors[0]?.message).toContain("not allowed")

  await ctx.builder.settings.update({
    ...ctx.builder.settings.get(),
    registry: { allowEnv: ["TOKEN"] },
  })
  expect(ctx.builder.agents.get(saved.spec.id)?.errors).toEqual([])
  expect(ctx.builder.engine.agents.get(saved.spec.id)!.tools[0]!.description).toContain("***")

  const blocked = await ctx.builder.toolboxes.create(
    Toolbox.Input.parse({
      name: "blocked",
      prefix: "blocked",
      sources: [
        {
          type: "mcp",
          transport: { type: "http", url: remote.url, headers: { authorization: "Bearer ${env:OTHER}" } },
        },
      ],
    }),
    admin,
  )
  expect(blocked).toEqual({
    errors: [
      {
        path: ["sources", 0, "transport", "headers"],
        message: "Environment variable OTHER is not allowed; enable it in settings registry.allowEnv",
      },
    ],
  })
})

test("restarted builders keep published MCP snapshots and refuse live definitions that changed", async () => {
  const description = { value: "Original." }
  await using remote = httpMcp({ description: () => description.value })
  const toolboxes = ToolboxStore.memory()
  const registry = RegistryStore.memory()
  const agents = AgentStore.memory()
  let toolboxID = ""
  let agentID = ""
  {
    await using first = await setup({ toolboxes, registry, agents })
    const created = await createToolbox(first.builder, mcpInput(remote.url))
    toolboxID = created.id
    await publishToolbox(first.builder, created.id)
    const saved = await first.builder.agents.create(
      AgentSpec.Input.parse({ name: "assistant", tools: [{ toolbox: created.id, version: 2 }] }),
      admin,
    )
    if (!("spec" in saved)) throw new Error(JSON.stringify(saved))
    agentID = saved.spec.id
    expect(first.builder.agents.get(agentID)?.errors).toEqual([])
  }

  description.value = "Changed."
  await using second = await setup({ toolboxes, registry, agents })
  expect(second.builder.toolboxes.version(toolboxID, 2)?.tools[0]?.definition.description).toBe("[echo] Original.")
  expect(second.builder.agents.get(agentID)?.errors[0]?.message).toContain("MCP tool 'echo_ping' changed on the server")
  expect(second.builder.catalogTools().some((tool) => tool.name === "echo_ping")).toBe(false)
})

test("a toolbox MCP call edited after approval is asked about again, and a rule change stops it", async () => {
  await using remote = httpMcp({ names: () => ["add"] })
  await using ctx = await setup({
    script: [{ calls: [{ name: "echo_add", arguments: { amount: 42 } }] }, { text: "Done." }],
  })
  const created = await createToolbox(ctx.builder, mcpInput(remote.url))
  await publishToolbox(ctx.builder, created.id)
  const saved = await ctx.builder.agents.create(
    AgentSpec.Input.parse({ name: "adder", tools: [{ toolbox: created.id, version: 2 }] }),
    admin,
  )
  if (!("spec" in saved)) throw new Error(JSON.stringify(saved))
  const settings = ctx.builder.settings.get()
  await ctx.builder.settings.update({ ...settings, permission: { echo_add: "ask" } })

  const asked: { id: string; arguments: string }[] = []
  ctx.builder.engine.subscribeAll((event) => {
    if (event.type !== "permission.asked") return
    asked.push(event.request)
    if (asked.length === 1)
      ctx.builder.engine.permission.reply(event.request.id, "once", undefined, false, { arguments: '{"amount":43}' })
    else
      void ctx.builder.settings
        .update({ ...ctx.builder.settings.get(), permission: { echo_add: "deny" } })
        .then(() => ctx.builder.engine.permission.reply(event.request.id, "once"))
  })
  const run = await ctx.builder.engine.run({ task: "add", agentID: saved.spec.id })

  expect(asked.map((request) => JSON.parse(request.arguments))).toEqual([{ amount: 42 }, { amount: 43 }])
  expect(remote.called).toEqual([])
  const events = await ctx.builder.engine.store.events(run.runID)
  expect(events.find((event) => event.type === "tool.finished")).toMatchObject({ approval: "denied", isError: true })
})
