import { afterEach, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client"
import { TasksClientExtension } from "@modelcontextprotocol/client/ext/tasks"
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
import { AgentSpec } from "@xone/contracts/agent-spec"

import { Server } from "../src/server"
import { adminSession } from "./lib/client"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  for (const stop of cleanup.splice(0).reverse()) await stop()
})

const PUBLIC = "https://studio.example.test"
const FORWARDED = { "x-forwarded-host": "localhost:3002", "x-forwarded-proto": "https" }

/** The real server, one agent that writes a file and an API key for it. */
async function setup(options: { publicOrigin?: string } = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-public-origin-"))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const identity = IdentityStore.memory()
  const scripted = ScriptedModel.create([
    { calls: [{ name: "write_file", arguments: { filename: "report.md", content: "# hi" } }] },
    { text: "Wrote it." },
  ])
  const application = await Server.compose(config, {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    secretStore: SecretStore.memory(),
    identity,
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
    runs: Store.memory(),
    model: scripted.model,
    ...(options.publicOrigin === undefined ? {} : { env: { XONE_PUBLIC_ORIGIN: options.publicOrigin } }),
  })
  const app = application.builder
  const server = Server.listen(application, { port: 0 })
  cleanup.push(
    () => rm(directory, { recursive: true, force: true }),
    () => app.close(),
    () => server.stop(true),
  )
  const url = server.url.origin
  const admin = await adminSession(url, identity)
  const settings = await admin.client.settings.get()
  await admin.client.settings.update({
    ...settings,
    permission: { write_file: "allow" },
    governance: { mode: "observe" },
    a2aServer: { enabled: true },
    mcpServer: { ...settings.mcpServer, enabled: true },
  })
  const toolbox = await admin.client.toolbox.create({
    name: "core",
    description: "Core tools.",
    prefix: "core",
    sources: [{ type: "native", tools: ["write_file"] }],
  })
  const { publishedVersion } = await admin.client.toolbox.publish(toolbox.id, {})
  const agent = await admin.client.agent.create(
    AgentSpec.Input.parse({
      name: "runner",
      description: "Runs tasks.",
      tools: [{ toolbox: toolbox.id, version: publishedVersion }],
    }),
  )
  const key = await admin.client.agentKey.create(agent.id, { name: "MCP" })
  const bind = () =>
    admin.client.integration.create(agent.id, {
      name: "Support",
      caller: { kind: "agent_key", keyID: key.info.id },
      version: 1,
    })
  return { url, token: admin.token, key: key.key, agentID: agent.id, bind }
}

type Ctx = Awaited<ReturnType<typeof setup>>

type Result = {
  content: { type: string; uri?: string }[]
  structuredContent?: unknown
}

const linkOf = (result: unknown) => {
  const link = (result as Result).content.find((part) => part.type === "resource_link")
  if (!link?.uri) throw new Error(`No resource link: ${JSON.stringify(result)}`)
  return link.uri
}

const originOf = (result: unknown) => new URL(linkOf(result)).origin

/** A pre-2026 MCP session, and the messages of each answer on it. */
async function session(ctx: Ctx, token: string, forwarded: Record<string, string>) {
  const headers: Record<string, string> = {
    authorization: `Bearer ${token}`,
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    ...forwarded,
  }
  const rpc = async (method: string, params?: object, extra: Record<string, string> = {}) => {
    const response = await fetch(`${ctx.url}/api/mcp`, {
      method: "POST",
      headers: { ...headers, ...extra },
      body: JSON.stringify({
        jsonrpc: "2.0",
        ...(method.startsWith("notifications/") ? {} : { id: 1 }),
        method,
        params,
      }),
    })
    const id = response.headers.get("mcp-session-id")
    if (id) headers["mcp-session-id"] = id
    const text = await response.text()
    const messages = text.startsWith("{")
      ? [JSON.parse(text)]
      : text
          .split("\n")
          .filter((line) => line.startsWith("data: "))
          .map((line) => JSON.parse(line.slice(6)))
    return messages.at(-1)?.result
  }
  await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } })
  await rpc("notifications/initialized")
  return rpc
}

const ASK = { name: "ask_runner", arguments: { task: "write a report" } }

async function stateless(ctx: Ctx, token: string, forwarded: Record<string, string>, tasks?: TasksClientExtension) {
  const client = new Client(
    { name: "test", version: "1" },
    {
      versionNegotiation: { mode: "auto" },
      ...(tasks ? { capabilities: { elicitation: { form: {} } }, extensions: [tasks] } : {}),
    },
  )
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${ctx.url}/api/mcp`), {
      requestInit: { headers: { authorization: `Bearer ${token}`, ...forwarded } },
    }),
  )
  cleanup.push(() => client.close())
  return client
}

/** How each kind of MCP call gets its result. */
const calls = {
  session: async (ctx: Ctx, forwarded: Record<string, string>) =>
    (await session(ctx, ctx.token, forwarded))("tools/call", ASK),
  "session task": async (ctx: Ctx, forwarded: Record<string, string>) => {
    const rpc = await session(ctx, ctx.token, forwarded)
    const { task } = await rpc("tools/call", { ...ASK, task: {} })
    return rpc("tasks/result", { taskId: task.taskId })
  },
  stateless: async (ctx: Ctx, forwarded: Record<string, string>) =>
    (await stateless(ctx, ctx.token, forwarded)).callTool(ASK),
  "stateless task": async (ctx: Ctx, forwarded: Record<string, string>) => {
    const tasks = new TasksClientExtension()
    await stateless(ctx, ctx.token, forwarded, tasks)
    const outcome = await tasks.callTool(ASK)
    if (outcome.kind !== "task") throw new Error("Expected a task")
    const done = await tasks.waitFor(outcome.task.taskId, { pollIntervalMs: 20 })
    return (done as unknown as { result: unknown }).result
  },
  "agent key": async (ctx: Ctx, forwarded: Record<string, string>) =>
    (await session(ctx, ctx.key, forwarded))("tools/call", ASK),
  "bound agent key": async (ctx: Ctx, forwarded: Record<string, string>) => {
    const binding = await ctx.bind()
    const rpc = await session(ctx, ctx.key, forwarded)
    return rpc("tools/call", { name: binding.id, arguments: { task: "write a report", requestID: "r-1" } })
  },
}

for (const [kind, call] of Object.entries(calls)) {
  test(`${kind}: links use the allowed forwarded host and scheme`, async () => {
    const ctx = await setup()
    expect(originOf(await call(ctx, FORWARDED))).toBe("https://localhost:3002")
  })

  test(`${kind}: XONE_PUBLIC_ORIGIN wins over the forwarded host`, async () => {
    const ctx = await setup({ publicOrigin: `${PUBLIC}/` })
    expect(originOf(await call(ctx, FORWARDED))).toBe(PUBLIC)
  })
}

test("a bound key can download the file it was linked, with the same key", async () => {
  const ctx = await setup()
  const result = await calls["bound agent key"](ctx, {})
  const response = await fetch(linkOf(result), { headers: { authorization: `Bearer ${ctx.key}` } })
  expect(await response.text()).toBe("# hi")
})

// The last three look like an allowed name and port but put another host in a URL built from them.
for (const host of ["evil.example", "localhost:80@evil.example", "localhost:@evil.example", "localhost:1/../x"]) {
  test(`a forwarded host of ${host} is never used`, async () => {
    const ctx = await setup()
    const result = await calls.session(ctx, { "x-forwarded-host": host, "x-forwarded-proto": "javascript" })
    expect(originOf(result)).toBe(ctx.url)
  })
}

async function card(ctx: Ctx) {
  const response = await fetch(`${ctx.url}/api/a2a/${ctx.agentID}/.well-known/agent-card.json`, {
    headers: { authorization: `Bearer ${ctx.token}`, ...FORWARDED },
  })
  return ((await response.json()) as { supportedInterfaces: { url: string }[] }).supportedInterfaces[0]!.url
}

test("the A2A card prefers XONE_PUBLIC_ORIGIN, and keeps the forwarded address without it", async () => {
  const configured = await setup({ publicOrigin: PUBLIC })
  expect(await card(configured)).toBe(`${PUBLIC}/api/a2a/${configured.agentID}`)
  const unset = await setup()
  expect(await card(unset)).toBe(`https://localhost:3002/api/a2a/${unset.agentID}`)
})

test("a XONE_PUBLIC_ORIGIN that is not an http address is ignored", async () => {
  const ctx = await setup({ publicOrigin: "studio.example.test" })
  expect(originOf(await calls.session(ctx, FORWARDED))).toBe("https://localhost:3002")
})
