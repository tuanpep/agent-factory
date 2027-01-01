/** AGE-153: a run an agent key starts over MCP or A2A is unattended, like any other agent-key run. */
import { afterEach, describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Role, type Task, TaskState } from "@a2a-js/sdk"
import { ClientFactory, DefaultAgentCardResolver, JsonRpcTransportFactory } from "@a2a-js/sdk/client"
import { Config } from "@xone/agent/config"
import type { Model } from "@xone/agent/model"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentRecordStore } from "@xone/builder/agent-record-store"
import { AgentStore } from "@xone/builder/agent-store"
import { Artifacts } from "@xone/builder/artifacts"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { KnowledgeStore } from "@xone/builder/knowledge-store"
import { RegistryStore } from "@xone/builder/registry-store"
import { ToolboxStore } from "@xone/builder/toolbox-store"
import { McpEndpoint } from "@xone/contracts/mcp-endpoint"

import { Server } from "../src/server"
import { adminSession } from "./lib/client"
import { enableMcp } from "./lib/mcp"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  for (const stop of cleanup.splice(0)) await stop()
})

async function setup(script: ScriptedModel.Reply[]) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-agent-key-unattended-"))
  const identity = IdentityStore.memory()
  const files = FileStore.memory()
  const scripted = ScriptedModel.create(script)
  const during: { call?: () => Promise<unknown> } = {}
  const model: Model.Info = {
    ...scripted.model,
    async generate(request) {
      await during.call?.()
      return scripted.model.generate(request)
    },
    async stream(request, onDelta) {
      await during.call?.()
      return scripted.model.stream!(request, onDelta)
    },
  }
  const application = await Server.compose(await Config.load({ directory }), {
    // This is about what an agent key may do, not about approving releases.
    newInstallMode: "observe",
    runs: Store.memory(),
    agents: AgentStore.memory(),
    agentRecords: AgentRecordStore.memory(),
    knowledgeStore: KnowledgeStore.memory(),
    registry: RegistryStore.memory(),
    toolboxes: ToolboxStore.memory(),
    identity,
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
    model,
  })
  const app = application.builder
  await app.settings.update({ ...app.settings.get(), permission: { "*": "allow" } })
  await enableMcp(app)
  const server = Server.listen(application, { port: 0 })
  cleanup.push(
    () => server.stop(true),
    () => app.close(),
    () => rm(directory, { recursive: true, force: true }),
  )
  const url = server.url.origin
  const admin = await adminSession(url, identity)
  await admin.client.settings.update({ ...(await admin.client.settings.get()), a2aServer: { enabled: true } })

  const own = await admin.client.knowledge.create({ name: "mine", description: "Private notes" })
  const org = await admin.client.knowledge.create({ name: "company", description: "Policies", visibility: "org" })
  await admin.client.knowledge.upload(org.id, new Blob(["PUBLIC allowance is 100."]), "company.txt")
  const toolbox = await admin.client.toolbox.create({
    name: "core",
    description: "Core tools.",
    prefix: "core",
    sources: [{ type: "native", tools: ["knowledge_search"] }],
  })
  const published = await admin.client.toolbox.publish(toolbox.id, {})
  const agent = await admin.client.agent.create({
    name: "clerk",
    description: "Answers.",
    prompt: "Help.",
    tools: [{ toolbox: toolbox.id, version: published.publishedVersion! }],
    knowledgeBases: [own.id, org.id],
  })
  await admin.client.agent.publish(agent.id, {})
  const record = await admin.client.agent.record(agent.id)
  await admin.client.agent.actsAsRecord(agent.id, { actsAs: "agent", expectedRevision: record.revision })
  const key = await admin.client.agentKey.create(agent.id, { name: "CI" })

  const finished = async () => {
    for (let attempt = 0; attempt < 500; attempt++) {
      const [run] = await app.engine.store.list(1)
      if (run && run.status !== "running") return run
      await Bun.sleep(20)
    }
    throw new Error("The run did not finish")
  }
  const prompt = () =>
    scripted.requests[0]!.messages.filter((message) => message.role === "system")
      .map((message) => message.content)
      .join("\n")
  const disableCreator = async () => {
    const creator = await identity.user(admin.account.id)
    await identity.updateUser({ ...creator!, disabled: true, updatedAt: new Date().toISOString() })
  }
  return { app, url, admin, agent, key: key.key, during, finished, prompt, disableCreator, requests: scripted.requests }
}

type Ctx = Awaited<ReturnType<typeof setup>>

async function overMcp(ctx: Ctx) {
  const post = async (body: object, session?: string) => {
    const response = await fetch(`${ctx.url}/api/mcp`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${ctx.key}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...(session ? { "mcp-session-id": session } : {}),
      },
      body: JSON.stringify({ jsonrpc: "2.0", ...body }),
    })
    await response.text()
    return response.headers.get("mcp-session-id") ?? undefined
  }
  const session = await post({
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } },
  })
  await post({ method: "notifications/initialized" }, session)
  await post(
    { id: 2, method: "tools/call", params: { name: McpEndpoint.toolName("clerk"), arguments: { task: "allowance" } } },
    session,
  )
}

async function overA2a(ctx: Ctx) {
  const fetchImpl = ((input: string | URL | Request, init?: RequestInit) => {
    const headers = new Headers(init?.headers)
    headers.set("authorization", `Bearer ${ctx.key}`)
    return fetch(input, { ...init, headers })
  }) as typeof fetch
  const factory = new ClientFactory({
    transports: [new JsonRpcTransportFactory({ fetchImpl })],
    cardResolver: new DefaultAgentCardResolver({ fetchImpl }),
  })
  const client = await factory.createFromUrl(`${ctx.url}/api/a2a/${ctx.agent.id}/.well-known/agent-card.json`, "")
  const task = (await client.sendMessage({
    tenant: "",
    metadata: undefined,
    configuration: undefined,
    message: {
      messageId: crypto.randomUUID(),
      contextId: "",
      taskId: "",
      role: Role.ROLE_USER,
      parts: [{ content: { $case: "text", value: "allowance" }, filename: "", mediaType: "", metadata: undefined }],
      metadata: undefined,
      extensions: [],
      referenceTaskIds: [],
    },
  })) as Task
  expect(task.status?.state).toBe(TaskState.TASK_STATE_COMPLETED)
}

const script = (): ScriptedModel.Reply[] => [
  { calls: [{ name: "knowledge_search", arguments: { query: "allowance" } }] },
  { text: "Done." },
]

for (const [kind, call] of [
  ["mcp", overMcp],
  ["a2a", overA2a],
] as const) {
  describe(`an agent key over ${kind}`, () => {
    test("is authorized by the agent's account, not the person on record", async () => {
      const ctx = await setup(script())
      // The key's run-as person leaves while the run is going.
      ctx.during.call = async () => {
        ctx.during.call = undefined
        await ctx.disableCreator()
      }
      await call(ctx)
      const run = await ctx.finished()
      expect(run.origin).toMatchObject({ kind })
      expect(run.status).toBe("completed")
      expect(JSON.stringify(ctx.requests.at(-1)!.messages)).toContain("PUBLIC allowance")
    }, 60_000)

    test("names only the knowledge bases the agent's account may read", async () => {
      const ctx = await setup(script())
      await call(ctx)
      expect((await ctx.finished()).status).toBe("completed")
      expect(ctx.prompt()).toContain("- company: Policies")
      expect(ctx.prompt()).not.toContain("Private notes")
    }, 60_000)
  })
}

test("a run a person starts still names every attached knowledge base", async () => {
  const ctx = await setup(script())
  await ctx.admin.client.run.create({ task: "allowance", agentID: ctx.agent.id })
  expect((await ctx.finished()).status).toBe("completed")
  expect(ctx.prompt()).toContain("- company: Policies")
  expect(ctx.prompt()).toContain("- mine: Private notes")
}, 60_000)
