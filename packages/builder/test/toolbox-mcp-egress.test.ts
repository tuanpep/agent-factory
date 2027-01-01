import { expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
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
    approvedInternalHosts?: string[]
  } = {},
) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-toolbox-mcp-egress-"))
  const config = await Config.load({ directory })
  const scripted = ScriptedModel.create(options.script ?? [])
  const registry = RegistryStore.memory()
  await registry.setSettings(
    Settings.Info.parse({
      permission: { "*": "allow" },
      egress: { approvedInternalHosts: options.approvedInternalHosts ?? [] },
    }),
    (await registry.state()).settings.revision,
  )
  const builder = await Builder.create(config, {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry,
    files: FileStore.memory(),
    toolboxes: ToolboxStore.memory(),
    env: {},
    native: { workspaceDir: path.join(directory, "workspace") },
    runs: Store.memory(),
    model: scripted.model,
  })
  return {
    builder,
    async [Symbol.asyncDispose]() {
      await builder.close()
      await rm(directory, { recursive: true, force: true })
    },
  }
}

function mcpInput(url: string): Toolbox.Input {
  return Toolbox.Input.parse({
    name: "echo",
    prefix: "echo",
    sources: [{ type: "mcp", transport: { type: "http", url, headers: {} } }],
  })
}

async function createToolbox(builder: Builder.Info, input: Toolbox.Input): Promise<Toolbox.Detail> {
  const saved = await builder.toolboxes.create(input, admin)
  if (!("detail" in saved)) throw new Error(JSON.stringify(saved))
  return saved.detail
}

test("an MCP connection to a loopback service is refused without operator approval", async () => {
  await using remote = httpMcp({ tools: () => [{ name: "ping", annotations: { readOnlyHint: true } }] })
  await using ctx = await setup()
  const created = await ctx.builder.toolboxes.create(mcpInput(remote.url), admin)
  expect(created).toMatchObject({
    errors: [
      {
        path: ["sources", 0, "transport", "url"],
        message: expect.stringContaining("operator"),
      },
    ],
  })
  expect(remote.seen).toEqual([])
})

test("testSource and sync refuse an MCP internal host once approval is removed", async () => {
  await using remote = httpMcp({ tools: () => [{ name: "ping", annotations: { readOnlyHint: true } }] })
  await using ctx = await setup({ approvedInternalHosts: ["127.0.0.1"] })
  const created = await createToolbox(ctx.builder, mcpInput(remote.url))
  const seenBefore = remote.seen.length
  await ctx.builder.settings.update({
    ...ctx.builder.settings.get(),
    egress: { approvedInternalHosts: [] },
  })

  const tested = await ctx.builder.toolboxes.testSource(created.id, {}, admin)
  expect(tested).toMatchObject({
    errors: [
      {
        path: ["sources", 0, "transport", "url"],
        message: expect.stringContaining("operator"),
      },
    ],
  })
  const synced = await ctx.builder.toolboxes.sync(created.id, "mcp", {}, admin)
  expect(synced).toMatchObject({
    errors: [
      {
        path: ["sources", 0, "transport", "url"],
        message: expect.stringContaining("operator"),
      },
    ],
  })
  expect(remote.seen.length).toBe(seenBefore)
})

test("a live MCP connection stops reaching an internal host once approval is removed", async () => {
  await using remote = httpMcp({ tools: () => [{ name: "ping", annotations: { readOnlyHint: true } }] })
  await using ctx = await setup({
    approvedInternalHosts: ["127.0.0.1"],
    script: [{ calls: [{ name: "echo_ping", arguments: {} }] }, { text: "First." }],
  })
  const created = await createToolbox(ctx.builder, mcpInput(remote.url))
  const published = await ctx.builder.toolboxes.publish(created.id, {}, admin)
  if (!published || !("detail" in published)) throw new Error(JSON.stringify(published))
  const saved = await ctx.builder.agents.create(
    AgentSpec.Input.parse({ name: "assistant", tools: [{ toolbox: created.id, version: 2, tools: ["ping"] }] }),
    admin,
  )
  if (!("spec" in saved)) throw new Error(JSON.stringify(saved))

  const first = await ctx.builder.engine.run({ task: "ping", agentID: saved.spec.id })
  expect(first.status).toBe("completed")
  expect(remote.called).toEqual(["ping"])

  await ctx.builder.settings.update({
    ...ctx.builder.settings.get(),
    egress: { approvedInternalHosts: [] },
  })
  const seen = remote.seen.length
  await ctx.builder.engine.run({ task: "ping", agentID: saved.spec.id }).catch(() => undefined)
  expect(remote.seen.length).toBe(seen)
  expect(remote.called).toEqual(["ping"])
})
