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
import { AgentPlugin } from "@xone/contracts/agent-plugin"

import { httpMcp } from "../../../packages/builder/test/lib/http-mcp"
import { Server } from "../src/server"
import { adminSession, userSession } from "./lib/client"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  for (const stop of cleanup.splice(0)) await stop()
})

async function setup() {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-plugin-server-"))
  cleanup.push(() => rm(directory, { recursive: true, force: true }))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const identity = IdentityStore.memory()
  const stores = {
    newInstallMode: "observe" as const,
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    secretStore: SecretStore.memory(),
    identity,
    toolboxes: ToolboxStore.memory(),
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
    runs: Store.memory(),
    model: ScriptedModel.create([]).model,
  }
  const start = async () => {
    const application = await Server.compose(config, stores)
    const server = Server.listen(application, { port: 0 })
    cleanup.unshift(async () => {
      await server.stop(true)
      await application.builder.close()
    })
    return server.url.origin
  }
  const origin = await start()
  const admin = await adminSession(origin, identity)
  const mcp = httpMcp()
  cleanup.push(() => mcp[Symbol.asyncDispose]())
  const settings = await admin.client.settings.get()
  await admin.client.settings.update({ ...settings, egress: { approvedInternalHosts: ["127.0.0.1"] } })
  return { origin, identity, admin: admin.client, token: admin.token, mcp, start }
}

const file = (name: string, content: unknown) => ({
  path: name,
  content: Buffer.from(typeof content === "string" ? content : JSON.stringify(content)).toString("base64"),
})

const skillFile = (name: string, body: string) =>
  file(`skills/${name}/SKILL.md`, `---\nname: ${name}\ndescription: Refund an order.\n---\n${body}\n`)

const upload = (url: string, options: { body?: string; version?: string } = {}) => ({
  source: "shop.zip",
  files: [
    file("plugin.json", { $schema: AgentPlugin.PLUGIN_SCHEMA, name: "shop", version: options.version ?? "1.0" }),
    skillFile("refunds", options.body ?? "Ask for the order number."),
    file("skills/refunds/scripts/refund.sh", "#!/bin/sh\nexit 1\n"),
    file("mcp.json", {
      $schema: AgentPlugin.MCP_SCHEMA,
      mcpServers: {
        orders: {
          type: "streamable-http",
          url,
          headers: { Authorization: "Bearer plugin-secret-value", "X-Team": "shop" },
        },
        local: { type: "stdio", command: "node" },
        legacy: { type: "sse", url: "https://legacy.example.com/sse" },
        env: { type: "streamable-http", url: "https://env.example.com", headers: { "X-A": "${env:HOME}" } },
        keyed: { type: "streamable-http", url: "https://keyed.example.com/mcp?api_key=abc" },
      },
    }),
    file("hooks.json", { $schema: AgentPlugin.HOOKS_SCHEMA, hooks: { PreToolUse: [] } }),
  ],
})

const outcome = (preview: AgentPlugin.Preview) =>
  Object.fromEntries(preview.items.map((item) => [item.key, [item.action, item.reason].filter(Boolean).join(":")]))

test("previews and applies drafts without publishing or contacting a server, and applies only once", async () => {
  const { admin, mcp, start } = await setup()
  const preview = await admin.plugin.preview(upload(mcp.url))
  expect(preview.plugin).toEqual({ name: "shop", version: "1.0", source: "shop.zip" })
  expect(outcome(preview)).toEqual({
    "skill:refunds": "create",
    "mcp:orders": "create",
    "mcp:local": "skipped:code_not_run",
    "mcp:legacy": "skipped:sse_unsupported",
    "mcp:env": "skipped:env_reference",
    "mcp:keyed": "skipped:credential_in_url",
    "hook:PreToolUse": "skipped:code_not_run",
  })
  expect(preview.items[1]!.secretHeaders).toEqual(["Authorization"])
  expect(JSON.stringify(preview)).not.toContain("plugin-secret-value")
  expect(await admin.toolbox.list()).toEqual([])
  expect(await admin.registry.list()).toEqual([])

  const [applied] = await Promise.all([admin.plugin.apply(upload(mcp.url)), admin.plugin.apply(upload(mcp.url))])
  expect(applied.items.filter((item) => item.applied).map((item) => item.key)).toEqual(["skill:refunds", "mcp:orders"])
  const again = await admin.plugin.apply(upload(mcp.url))
  expect(outcome(again)).toMatchObject({ "skill:refunds": "unchanged", "mcp:orders": "unchanged" })

  const skills = await admin.registry.list()
  const toolboxes = await admin.toolbox.list()
  expect([skills.length, toolboxes.length]).toEqual([1, 1])
  const skill = await admin.registry.get(skills[0]!.id)
  expect(skill.kind === "skill" && skill.spec.files.map((found) => found.name)).toEqual(["scripts/refund.sh"])
  expect(await admin.registry.versions(skill.id)).toEqual([])
  const toolbox = await admin.toolbox.get(toolboxes[0]!.id)
  expect(toolbox.publishedVersion).toBeNull()
  expect(toolbox.spec.sources[0]).toMatchObject({ transport: { url: mcp.url, headers: { "X-Team": "shop" } } })
  expect(JSON.stringify(toolbox)).not.toContain("plugin-secret-value")

  // Neither a settings change nor a restart connects a draft nobody has reviewed.
  const settings = await admin.settings.get()
  await admin.settings.update({ ...settings, egress: { approvedInternalHosts: ["127.0.0.1", "localhost"] } })
  await start()
  expect(mcp.seen.length).toBe(0)

  await admin.toolbox.testSource(toolbox.id)
  expect(mcp.seen.length).toBeGreaterThan(0)
})

test("proposes updates to the same drafts and leaves hand edits unless they are chosen", async () => {
  const { admin, mcp } = await setup()
  await admin.plugin.apply(upload(mcp.url))
  const newer = upload(mcp.url, { body: "Ask for the receipt.", version: "2.0" })
  const preview = await admin.plugin.preview(newer)
  expect(preview.items[0]).toMatchObject({ action: "update", previous: { version: "1.0", source: "shop.zip" } })
  expect(preview.items[0]!.edited).toBeUndefined()

  const id = preview.items[0]!.targetID!
  const current = await admin.registry.get(id)
  if (current.kind !== "skill") throw new Error("Expected a skill")
  await admin.registry.update(id, {
    kind: "skill",
    name: current.name,
    description: "Edited here.",
    category: current.category,
    spec: { body: current.spec.body },
    revision: current.revision,
  })
  expect((await admin.plugin.apply(newer)).items[0]).toMatchObject({ action: "update", edited: true })
  expect((await admin.registry.get(id)).description).toBe("Edited here.")
  const chosen = await admin.plugin.apply({ ...newer, items: ["skill:refunds"] })
  expect(chosen.items[0]).toMatchObject({ applied: true, targetID: id })
  expect((await admin.registry.get(id)).description).toBe("Refund an order.")
  expect((await admin.registry.list()).length).toBe(1)
  expect(mcp.seen.length).toBe(0)
})

test("gives each role what creating by hand does, and a conflict stops only its item", async () => {
  const { origin, identity, admin, mcp } = await setup()
  const contributor = await userSession(origin, identity, { email: "writer@example.test" })
  const theirs = await contributor.client.plugin.apply(upload(mcp.url))
  expect(outcome(theirs)).toMatchObject({ "skill:refunds": "conflict:not_permitted", "mcp:orders": "create" })
  expect(await admin.registry.list()).toEqual([])

  await admin.registry.create({ kind: "skill", name: "refunds", description: "Ours.", spec: { body: "Ours." } })
  const preview = await admin.plugin.preview(upload(mcp.url))
  expect(outcome(preview)).toMatchObject({ "skill:refunds": "conflict:name_taken", "mcp:orders": "unchanged" })
  expect(mcp.seen.length).toBe(0)
})

test("does not let an admin token without the admin scope write skills", async () => {
  const { origin, token, mcp } = await setup()
  const post = async (bearer: string, body: unknown) =>
    await fetch(`${origin}/api/plugins/apply`, {
      method: "POST",
      headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    })
  const narrow = await fetch(`${origin}/api/tokens`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ name: "narrow", scopes: ["read", "write"] }),
  })
  const { token: writeOnly } = (await narrow.json()) as { token: string }
  expect((await post(writeOnly, upload(mcp.url))).status).toBe(403)
  expect((await post(writeOnly, { ...upload(mcp.url), items: ["mcp:orders"] })).status).toBe(200)
})

test.each(["../escape", "/absolute", "a/./b", "a\\b"])("refuses the file path %p", async (name) => {
  const { admin, mcp } = await setup()
  const given = upload(mcp.url)
  await expect(admin.plugin.preview({ ...given, files: [...given.files, file(name, "x")] })).rejects.toMatchObject({
    status: 400,
  })
})

test("refuses a package over the size or file limit", async () => {
  const { admin, mcp } = await setup()
  const given = upload(mcp.url)
  const big = file("skills/refunds/big.txt", "x".repeat(AgentPlugin.MAX_PACKAGE_BYTES))
  await expect(admin.plugin.preview({ ...given, files: [...given.files, big] })).rejects.toMatchObject({ status: 400 })
  const many = Array.from({ length: AgentPlugin.MAX_ENTRIES + 1 }, (_, index) => file(`a/${index}`, ""))
  await expect(admin.plugin.preview({ ...given, files: many })).rejects.toMatchObject({ status: 400 })
})
