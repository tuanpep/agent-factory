import { afterEach, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentPluginFolder } from "@xone/builder/agent-plugin-folder"
import { AgentStore } from "@xone/builder/agent-store"
import { Artifacts } from "@xone/builder/artifacts"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { RegistryStore } from "@xone/builder/registry-store"
import { SecretStore } from "@xone/builder/secret-store"
import { ToolboxStore } from "@xone/builder/toolbox-store"
import { AgentPlugin } from "@xone/contracts/agent-plugin"
import { Id } from "@xone/contracts/id"
import { Toolbox } from "@xone/contracts/toolbox"

import Ajv2020 from "ajv/dist/2020"

import { httpMcp } from "../../../packages/builder/test/lib/http-mcp"
import { Server } from "../src/server"
// The official Agent Plugins 1.1.0 schemas, copied unchanged from github.com/agentplugins/agent-plugins-spec at
// 3d00b03add3144cf21697ece5b233cb2af41d886 (Apache-2.0, see LICENSE.txt beside them).
import mcpSchema from "./fixtures/agent-plugins-1.1.0/mcp.schema.json"
import pluginSchema from "./fixtures/agent-plugins-1.1.0/plugin.schema.json"
import { adminSession, userSession } from "./lib/client"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  for (const stop of cleanup.splice(0)) await stop()
})

async function install() {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-plugin-export-"))
  cleanup.push(() => rm(directory, { recursive: true, force: true }))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const identity = IdentityStore.memory()
  const application = await Server.compose(config, {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    secretStore: SecretStore.memory(),
    secretKeyring: { active: "k1", keys: { k1: Buffer.alloc(32, 9).toString("base64") } },
    identity,
    toolboxes: ToolboxStore.memory(),
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
    runs: Store.memory(),
    model: ScriptedModel.create([]).model,
  })
  const server = Server.listen(application, { port: 0 })
  cleanup.unshift(async () => {
    await server.stop(true)
    await application.builder.close()
  })
  const origin = server.url.origin
  const admin = await adminSession(origin, identity)
  const settings = await admin.client.settings.get()
  await admin.client.settings.update({ ...settings, egress: { approvedInternalHosts: ["127.0.0.1"] } })
  return { origin, identity, app: application.builder, admin: admin.client, account: admin.account }
}

type Admin = Awaited<ReturnType<typeof install>>["admin"]

const file = (name: string, content: string) => ({ path: name, content: Buffer.from(content).toString("base64") })
const text = (exported: AgentPlugin.Export, name: string) =>
  Buffer.from(exported.files.find((entry) => entry.path === name)?.content ?? "", "base64").toString("utf8")

/** Publishes every draft and returns them as export items. */
async function publishAll(admin: Admin) {
  const skills = await admin.registry.list()
  for (const skill of skills) await admin.registry.publish(skill.id, {})
  const boxes = await admin.toolbox.list()
  for (const box of boxes) {
    await admin.toolbox.testSource(box.id)
    await admin.toolbox.publish(box.id)
  }
  return [...skills, ...boxes].map(({ id }) => ({ id }))
}

const ajv = new Ajv2020({ strict: false, allErrors: true })
const schemas = { "plugin.json": ajv.compile(pluginSchema), "mcp.json": ajv.compile(mcpSchema) }

/** Holds each JSON document the package has to the official schema for it. */
function conforms(exported: AgentPlugin.Export) {
  for (const [name, validate] of Object.entries(schemas)) {
    if (!exported.files.some((entry) => entry.path === name)) continue
    validate(JSON.parse(text(exported, name)))
    expect(validate.errors ?? []).toEqual([])
  }
}

/** The package as our own reader sees it. */
async function read(exported: AgentPlugin.Export) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-plugin-read-"))
  cleanup.push(() => rm(directory, { recursive: true, force: true }))
  for (const entry of exported.files)
    await Bun.write(path.join(directory, entry.path), Buffer.from(entry.content, "base64"))
  return AgentPluginFolder.read(directory)
}

test("export, import into another install and export again gives the same package", async () => {
  const mcp = httpMcp()
  cleanup.push(() => mcp[Symbol.asyncDispose]())
  const source = {
    source: "shop.zip",
    files: [
      file("plugin.json", JSON.stringify({ $schema: AgentPlugin.PLUGIN_SCHEMA, name: "shop" })),
      file(
        "skills/refunds/SKILL.md",
        "---\nname: refunds\ndescription: Refund an order.\nlicense: Apache-2.0\ncompatibility: Needs a shell.\n---\nAsk.\n",
      ),
      file("skills/refunds/scripts/refund.sh", "#!/bin/sh\nexit 1\n"),
      file(
        "mcp.json",
        JSON.stringify({
          $schema: AgentPlugin.MCP_SCHEMA,
          mcpServers: {
            orders: { type: "streamable-http", url: `${mcp.url}?region=eu`, headers: { "X-Team": "shop" } },
          },
        }),
      ),
    ],
  }
  const exportFrom = async (upload: AgentPlugin.Upload) => {
    const { admin } = await install()
    await admin.plugin.apply(upload)
    // Saving a draft by hand, which sends no license or compatibility, keeps them.
    const skill = (await admin.registry.list())[0]!
    const draft = await admin.registry.get(skill.id)
    if (draft.kind !== "skill") throw new Error("Expected a skill")
    const { name, category, description, revision } = draft
    const spec = { body: draft.spec.body }
    await admin.registry.update(skill.id, { kind: "skill", name, category, description, revision, spec })
    return admin.plugin.export({ name: "shop", version: "1.0", items: await publishAll(admin) })
  }

  const first = await exportFrom(source)
  expect(first.omitted).toEqual([])
  expect(first.included.map((item) => [item.kind, item.name])).toEqual([
    ["skill", "refunds"],
    ["mcp", "orders"],
  ])
  expect(text(first, "skills/refunds/SKILL.md")).toContain("license: Apache-2.0")
  expect(text(first, "skills/refunds/SKILL.md")).toContain("compatibility: Needs a shell.")
  const reread = await read(first)
  if (!reread.ok) throw new Error("Expected a readable package")
  expect([reread.invalid, reread.skipped]).toEqual([[], []])
  expect(reread.skills[0]).toMatchObject({ license: "Apache-2.0", compatibility: "Needs a shell." })
  expect(reread.servers).toEqual([{ name: "orders", url: `${mcp.url}?region=eu`, headers: { "X-Team": "shop" } }])

  const second = await exportFrom({ source: "again.zip", files: first.files })
  expect(second.files).toEqual(first.files)
})

test("writes no credential, reports what it leaves out and hides what the caller cannot see", async () => {
  const { origin, identity, app, admin, account } = await install()
  const mcp = httpMcp()
  cleanup.push(() => mcp[Symbol.asyncDispose]())
  // Nothing about these values looks like a credential: only knowing them keeps them out.
  const stored = "correct-horse-battery"
  const header = "Bearer literal-header-value"
  const query = "literal-query-value"
  await app.secrets.put(account.id, "TICKET_TOKEN", stored)

  const toolbox = async (name: string, sources: unknown[]) => {
    const box = await admin.toolbox.create(Toolbox.Input.parse({ name, prefix: name, sources }))
    if (sources.some((entry) => (entry as { type: string }).type === "mcp")) await admin.toolbox.testSource(box.id)
    await admin.toolbox.publish(box.id)
    return box.id
  }
  const orders = await toolbox("orders", [
    {
      type: "mcp",
      tools: ["ping"],
      transport: {
        type: "http",
        url: `${mcp.url}?region=eu&api_key=${query}&tag=${stored}`,
        headers: { Authorization: header, "X-Note": stored, "X-Team": "shop" },
      },
    },
  ])
  const native = await toolbox("files", [{ type: "native", tools: ["list_files"] }])

  const create = async (name: string, body: string) =>
    (await admin.registry.create({ kind: "skill", name, description: "Does it.", spec: { body } })).id
  const leaking = await create("leaking", `Use ${stored}.`)
  const underscored = await create("not_portable", "Body.")
  // An import writes a draft only.
  const unpublished = (
    await admin.registry.import({
      kind: "skill",
      manifest: { name: "unpublished", description: "Later.", metadata: { category: "common" }, files: [] },
    })
  ).item.id
  const policy = await admin.registry.create({ kind: "policy", name: "rules", spec: { rules: { "*": "ask" } } })
  const missing = Id.create("toolbox")

  const exported = await admin.plugin.export({
    name: "shop",
    items: [orders, native, leaking, unpublished, underscored, policy.id, missing].map((id) => ({ id })),
  })
  expect(exported.included.map((item) => item.name)).toEqual(["orders"])
  expect(JSON.parse(text(exported, "mcp.json")).mcpServers.orders).toEqual({
    type: "streamable-http",
    url: `${mcp.url}?region=eu`,
    headers: { "X-Team": "shop" },
  })
  expect(exported.omitted.map((entry) => [entry.id, entry.reason, entry.field])).toEqual([
    [orders, "unsupported_setting", "tools"],
    [orders, "credential_in_url", "url.query.api_key"],
    [orders, "credential_in_url", "url.query.tag"],
    [orders, "secret", "headers.Authorization"],
    [orders, "secret", "headers.X-Note"],
    [native, "unsupported_source", "sources.core"],
    [leaking, "secret", undefined],
    [unpublished, "not_published", undefined],
    [underscored, "invalid", undefined],
    [policy.id, "unsupported_kind", undefined],
    [missing, "not_found", undefined],
  ])
  const everything = JSON.stringify(exported) + exported.files.map((entry) => text(exported, entry.path)).join("\n")
  for (const value of [stored, "literal-header-value", query]) expect(everything).not.toContain(value)
  conforms(exported)
  const reread = await read(exported)
  expect(reread).toMatchObject({ ok: true, invalid: [], skipped: [] })

  // What the caller types about the package goes into plugin.json, so it is held to the same rule.
  for (const typed of [{ description: `Uses ${stored}.` }, { version: stored }, { name: stored }]) {
    const refused = await admin.plugin.export({ name: "shop", items: [{ id: orders }], ...typed }).catch(String)
    expect(refused).toContain("secret value")
    expect(refused).not.toContain(stored)
  }

  const hidden = await admin.toolbox.create(
    Toolbox.Input.parse({
      name: "private",
      prefix: "private",
      sources: [{ type: "mcp", transport: { type: "http", url: mcp.url } }],
    }),
  )
  await admin.toolbox.maintainers(hidden.id, { maintainers: [account.id], visibility: "private" })
  const contributor = await userSession(origin, identity, { email: "reader@example.test" })
  const theirs = await contributor.client.plugin.export({ name: "shop", items: [{ id: hidden.id }, { id: missing }] })
  expect(theirs.files.map((entry) => entry.path)).toEqual(["plugin.json"])
  conforms(theirs)
  expect(theirs.omitted).toEqual(
    [hidden.id, missing].map((id) => ({ id, reason: "not_found", message: "No item with that ID" })),
  )
})
