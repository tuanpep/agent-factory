/**
 * The preview of a saved draft, compared with what a run of the same person and draft really uses, through a real
 * server and client. The model is scripted and the outside API is a local server, so both can be counted.
 */
import { describe, expect, test } from "bun:test"

import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentStore } from "@xone/builder/agent-store"
import { Artifacts } from "@xone/builder/artifacts"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { ConnectionStore } from "@xone/builder/connection-store"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { KnowledgeStore } from "@xone/builder/knowledge-store"
import { RegistryStore } from "@xone/builder/registry-store"
import { SecretStore } from "@xone/builder/secret-store"
import { ToolboxStore } from "@xone/builder/toolbox-store"
import type { AgentPreview } from "@xone/contracts/agent-preview"
import { Client } from "@xone/contracts/client"
import { Toolbox } from "@xone/contracts/toolbox"

import { tmpProject } from "../../../packages/agent/test/lib/project"
import { Server } from "../src/server"
import { adminSession, userSession } from "./lib/client"

const SECRET_VALUE = "synthetic-credential-4f9c1e"
const KEYRING = { active: "k1", keys: { k1: Buffer.alloc(32, 7).toString("base64") } }

const operation = (name: string, method: "GET" | "POST") => ({
  name,
  description: `${name} on the sample API.`,
  method,
  path: `/items/${name}`,
  parameters: { type: "object", additionalProperties: false, required: [], properties: {} },
  risk: method === "GET" ? ("read" as const) : ("write" as const),
})

async function world() {
  const project = await tmpProject()
  const identity = IdentityStore.memory()
  const scripted = ScriptedModel.create(Array.from({ length: 20 }, () => ({ text: "Done." })))
  const calls: string[] = []
  const files = FileStore.memory()
  const api = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      calls.push(new URL(request.url).pathname)
      return Response.json({ ok: true })
    },
  })
  const application = await Server.compose(project.config, {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    toolboxes: ToolboxStore.memory(),
    connections: ConnectionStore.memory(),
    knowledgeStore: KnowledgeStore.memory(),
    secretStore: SecretStore.memory(),
    secretKeyring: KEYRING,
    identity,
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
    runs: Store.memory(),
    model: scripted.model,
  })
  const app = application.builder
  await app.settings.update({ ...app.settings.get(), egress: { approvedInternalHosts: ["127.0.0.1"] } })
  const server = Server.listen(application, { port: 0 })
  const url = server.url.origin
  const admin = await adminSession(url, identity)
  const builder = await userSession(url, identity, { email: "builder@example.test" })
  const actorOf = (session: typeof admin) => ({
    id: session.account.id as never,
    email: session.account.email,
    name: session.account.name,
    role: session.account.role,
  })
  await admin.client.secret.put("SAMPLE_KEY", { value: SECRET_VALUE })

  const host = `127.0.0.1:${api.port}`
  const published = new Map<string, number>()
  /** An API toolbox published by the admin; `shared` makes it readable by everyone. */
  const toolbox = async (
    name: string,
    options: {
      shared?: boolean
      auth?: boolean
      credential?: string
      operations?: ReturnType<typeof operation>[]
      prefix?: string
    } = {},
  ) => {
    const created = await admin.client.toolbox.create(
      Toolbox.Input.parse({
        name,
        description: `${name} sample toolbox.`,
        prefix: options.prefix ?? name,
        ...(options.auth ? { auth: [{ id: "key", type: "bearer", hosts: [host], scheme: "http" }] } : {}),
        sources: [
          {
            type: "api",
            baseUrl: `http://${host}`,
            credentials: options.credential
              ? [{ secret: options.credential, header: "X-Key", host: "127.0.0.1", scheme: "http" }]
              : [],
            operations: options.operations ?? [operation("lookup", "GET"), operation("change", "POST")],
          },
        ],
      }),
    )
    published.set(created.id, (await admin.client.toolbox.publish(created.id, {})).publishedVersion!)
    if (options.shared)
      await admin.client.toolbox.maintainers(created.id, {
        maintainers: [admin.account.id as never],
        visibility: "org",
      })
    return created.id
  }
  const connect = async (toolboxID: string) => {
    const saved = await app.connections.create(
      { toolboxID: toolboxID as never, authSchemeID: "key", scope: "shared", secret: "SAMPLE_KEY" },
      actorOf(admin),
    )
    if (!("connection" in saved)) throw new Error(JSON.stringify(saved))
    return saved.connection.id
  }
  const tool = (id: string, extra: object = {}) => ({ toolbox: id as never, version: published.get(id)!, ...extra })
  /** An agent the builder maintains. */
  const agent = async (input: Parameters<typeof admin.client.agent.create>[0]) => {
    const created = await admin.client.agent.create(input)
    await admin.client.agent.maintainers(created.id, { maintainers: [builder.account.id as never] })
    return created.id
  }
  /** Everything a preview must leave untouched. */
  const activity = async () => ({
    runs: (await admin.client.run.list()).items.length,
    sessions: (await admin.client.session.list()).items.length,
    model: scripted.requests.length,
    api: calls.length,
  })

  return {
    url,
    app,
    identity,
    admin,
    builder,
    scripted,
    calls,
    toolbox,
    connect,
    tool,
    agent,
    actorOf,
    activity,
    async [Symbol.asyncDispose]() {
      server.stop(true)
      await app.close()
      api.stop(true)
      await project[Symbol.asyncDispose]()
    },
  }
}

type World = Awaited<ReturnType<typeof world>>

/** Runs the saved draft and returns what the run was given. */
async function admitted(
  ctx: World,
  client: World["admin"]["client"],
  agentID: string,
  inputs?: Record<string, unknown>,
) {
  const before = ctx.scripted.requests.length
  const run = await client.run.create({ agentID, draft: true, task: "Check it.", ...(inputs ? { inputs } : {}) })
  await client.run.events(run.id, { onEvent() {} })
  const request = ctx.scripted.requests[before]!
  return {
    run: await client.run.get(run.id),
    prompt: String(request.messages.find((message) => message.role === "system")?.content),
    // Deferred tools are listed from the start, marked; nothing has loaded one here.
    tools: request.tools!.filter((definition) => !definition.deferred).map((definition) => definition.name),
  }
}

const names = (preview: AgentPreview.Info) => preview.tools.map((tool) => tool.name).toSorted()
const offered = (preview: AgentPreview.Info) =>
  [...preview.tools.filter((tool) => !tool.deferred), ...preview.builtins].map((tool) => tool.name).toSorted()

describe("agent preview", () => {
  test("matches the model, prompt, tools and children of an admitted run, without starting anything", async () => {
    await using ctx = await world()
    const orders = await ctx.toolbox("orders", { shared: true, auth: true })
    const stock = await ctx.toolbox("stock", { shared: true })
    await ctx.connect(orders)
    const prompt = await ctx.admin.client.registry.create({
      kind: "prompt",
      name: "house-style",
      description: "Tone.",
      spec: { body: "PROMPT-BLOCK" },
    })
    const guardrail = await ctx.admin.client.registry.create({
      kind: "guardrail",
      name: "no-card-numbers",
      description: "Redacts cards.",
      spec: { type: "pii", types: ["card"], stages: ["output"], action: "redact" },
    })
    const helper = await ctx.agent({ name: "helper", mode: "subagent", prompt: "Help.", tools: [ctx.tool(stock)] })
    const agentID = await ctx.agent({
      name: "desk",
      prompt: "AGENT-PROMPT",
      prompts: [prompt.id as never],
      guardrails: [guardrail.id as never],
      tools: [ctx.tool(orders), ctx.tool(stock, { discover: true })],
      subagents: [helper as never],
      limits: { maxSteps: 4, budget: { maxTokens: 5000 } },
      permission: { stock_change: "deny" },
      // A run without these is refused; the preview is not.
      io: { input: { schema: { type: "object", properties: { amount: { type: "number" } }, required: ["amount"] } } },
    })

    const before = await ctx.activity()
    const preview = await ctx.builder.client.agent.preview(agentID)
    expect(await ctx.activity()).toEqual(before)
    expect(JSON.stringify(preview)).not.toContain(SECRET_VALUE)

    const { run, prompt: system, tools } = await admitted(ctx, ctx.builder.client, agentID, { amount: 2 })
    expect(preview).toMatchObject({ state: "ready", problems: [], hidden: [] })
    expect(preview.model?.id).toBe(run.model)
    expect(system).toContain("PROMPT-BLOCK")
    expect(system).toContain("AGENT-PROMPT")
    // `ask_user` is added by the loop to every run and is not the agent's.
    expect(offered(preview)).toEqual(tools.filter((name) => name !== "ask_user").toSorted())
    expect(
      preview.tools.map((tool) => [tool.toolboxID, tool.toolboxVersion, tool.name, tool.definitionHash]).toSorted(),
    ).toEqual(
      run.pins!.map((pin) => [pin.toolboxID!, pin.toolboxVersion!, pin.toolName, pin.definitionHash]).toSorted(),
    )
    expect(preview.parts.map((part) => [part.kind, part.id, part.version, part.hash])).toEqual(
      run.parts!.filter((part) => part.kind !== "agent").map((part) => [part.kind, part.id, part.version, part.hash]),
    )
    expect(preview.parts.map((part) => part.kind)).toEqual(["prompt", "guardrail"])
    expect(preview.revision).toBe(run.snapshot!.target.kind === "draft" ? run.snapshot!.target.revision : -1)
    expect(preview.limits).toMatchObject(run.snapshot!.limits)
    expect(
      preview.children.map((child) => [child.parentID, child.agentID, child.version, child.hash, child.model]),
    ).toEqual(
      run.snapshot!.dependencies!.map((entry) => [
        entry.parentID,
        entry.agentID,
        entry.version,
        entry.hash,
        entry.model,
      ]),
    )

    const byName = new Map(preview.tools.map((tool) => [tool.name, tool]))
    expect(byName.get("orders_lookup")).toMatchObject({
      operationID: "lookup",
      effect: "read",
      approval: "allow",
      deferred: false,
      status: "available",
      requires: [{ kind: "connection", authSchemeID: "key", mode: "shared", state: "connected" }],
    })
    expect(byName.get("orders_change")).toMatchObject({ effect: "unsafe", approval: "ask" })
    expect(byName.get("stock_change")).toMatchObject({ deferred: true, approval: "deny", status: "denied" })
    expect(preview.builtins.map((entry) => entry.name).toSorted()).toEqual(["task", "tool_search"])
    expect(preview.context!.totalTokens).toBe(preview.context!.promptTokens + preview.context!.toolTokens)
    expect(preview.context!.toolTokens).toBeGreaterThan(0)
  })

  test("tells operations with one ID apart by their toolbox", async () => {
    await using ctx = await world()
    const first = await ctx.toolbox("first", { shared: true, prefix: "crm" })
    const second = await ctx.toolbox("second", { shared: true })
    const agentID = await ctx.agent({ name: "desk", prompt: "Help.", tools: [ctx.tool(first), ctx.tool(second)] })
    const preview = await ctx.builder.client.agent.preview(agentID)
    expect(
      preview.tools.filter((tool) => tool.operationID === "lookup").map((tool) => [tool.toolboxID, tool.name]),
    ).toEqual([
      [first, "crm_lookup"],
      [second, "second_lookup"],
    ])

    // Toolbox prefixes are unique, so two sources cannot offer one model-facing name.
    await expect(ctx.toolbox("third", { prefix: "crm" })).rejects.toThrow("Another toolbox uses the prefix")
  })

  test("reports a missing, disabled or removed connection and a missing secret as needing setup", async () => {
    await using ctx = await world()
    const orders = await ctx.toolbox("orders", { shared: true, auth: true })
    const feed = await ctx.toolbox("feed", { shared: true, credential: "ABSENT_KEY" })
    const agentID = await ctx.agent({ name: "desk", prompt: "Help.", tools: [ctx.tool(orders), ctx.tool(feed)] })
    const state = (preview: AgentPreview.Info, name: string) => {
      const tool = preview.tools.find((entry) => entry.name === name)!
      return [tool.status, tool.requires[0]?.state]
    }

    const unset = await ctx.builder.client.agent.preview(agentID)
    expect(state(unset, "orders_lookup")).toEqual(["needs_setup", "missing"])
    expect(state(unset, "feed_lookup")).toEqual(["needs_setup", "missing"])

    const connectionID = await ctx.connect(orders)
    const connected = await ctx.builder.client.agent.preview(agentID)
    expect(state(connected, "orders_lookup")).toEqual(["available", "connected"])
    expect(connected.fingerprint).not.toBe(unset.fingerprint)

    await ctx.app.connections.update(connectionID, { disabled: true }, ctx.actorOf(ctx.admin))
    const disabled = await ctx.builder.client.agent.preview(agentID)
    expect(state(disabled, "orders_lookup")).toEqual(["needs_setup", "disabled"])
    expect(disabled.fingerprint).not.toBe(connected.fingerprint)

    await ctx.app.connections.remove(connectionID, ctx.actorOf(ctx.admin))
    const revoked = await ctx.builder.client.agent.preview(agentID)
    expect(state(revoked, "orders_lookup")).toEqual(["needs_setup", "missing"])
    expect(revoked.revision).toBe(connected.revision)
    expect(ctx.calls).toEqual([])
    expect(JSON.stringify([unset, connected, disabled, revoked])).not.toContain(SECRET_VALUE)
  })

  test("never names what the person may not see", async () => {
    await using ctx = await world()
    const open = await ctx.toolbox("open", { shared: true })
    const vault = await ctx.toolbox("vaultbox", { auth: true, credential: "SAMPLE_KEY" })
    await ctx.connect(vault)
    const notes = await ctx.admin.client.knowledge.create({ name: "quietarchive", visibility: "private" })
    const helper = await ctx.agent({ name: "helper", mode: "subagent", prompt: "Help.", tools: [ctx.tool(vault)] })
    const agentID = await ctx.agent({
      name: "desk",
      prompt: "Help.",
      tools: [ctx.tool(open), ctx.tool(vault)],
      knowledgeBases: [notes.id],
      subagents: [helper as never],
    })

    const preview = await ctx.builder.client.agent.preview(agentID)
    expect(preview).toMatchObject({ state: "blocked", problems: [{ path: ["tools"] }], tools: [], children: [] })
    expect(preview.hidden).toEqual(["knowledge", "tools"])
    // The run gives the same answer as the preview.
    await expect(ctx.builder.client.run.create({ task: "go", agentID, draft: true })).rejects.toThrow(
      preview.problems[0]!.message,
    )

    // A published subagent may use what its caller cannot see, so this draft runs and only names what is open.
    const frontID = await ctx.agent({
      name: "front",
      prompt: "Help.",
      tools: [ctx.tool(open)],
      knowledgeBases: [notes.id],
      subagents: [helper as never],
    })
    const front = await ctx.builder.client.agent.preview(frontID)
    expect(front.state).toBe("ready")
    expect(front.hidden).toEqual(["knowledge", "tools"])
    expect(names(front)).toEqual(["open_change", "open_lookup"])
    expect(front.knowledge).toEqual([])
    expect(front.children[0]).toMatchObject({ name: "helper", tools: [] })
    for (const secret of ["vaultbox", "quietarchive", vault, notes.id, "SAMPLE_KEY", SECRET_VALUE])
      expect(JSON.stringify([preview, front])).not.toContain(secret)

    // An admin may see the toolbox and the base, and could not search the base in a run of theirs.
    const full = await ctx.admin.client.agent.preview(agentID)
    expect(full.hidden).toEqual([])
    expect(names(full)).toContain("vaultbox_lookup")
    expect(full.knowledge).toMatchObject([{ name: "quietarchive", status: "available" }])

    // A blocked draft does not name them either.
    await ctx.admin.client.toolbox.update(vault, {
      ...(await ctx.admin.client.toolbox.get(vault)).spec!,
      enabled: false,
    })
    await ctx.admin.client.toolbox.publish(vault, { bump: "patch" })
    const blocked = await ctx.builder.client.agent.preview(agentID)
    expect(blocked.state).toBe("blocked")
    expect(JSON.stringify(blocked)).not.toContain("vaultbox")
  })

  test("follows the saved revision and the child label, and refuses a stale revision", async () => {
    await using ctx = await world()
    const helper = await ctx.agent({ name: "helper", mode: "subagent", prompt: "First." })
    const agentID = await ctx.agent({ name: "desk", prompt: "Help.", subagents: [helper as never] })
    const first = await ctx.builder.client.agent.preview(agentID)
    expect(first.children).toMatchObject([{ agentID: helper, version: 1 }])

    await ctx.admin.client.agent.saveDraft(helper, { name: "helper", mode: "subagent", prompt: "Second." })
    await ctx.admin.client.agent.publish(helper)
    const moved = await ctx.builder.client.agent.preview(agentID)
    expect(moved.revision).toBe(first.revision)
    expect(moved.children).toMatchObject([{ agentID: helper, version: 2 }])
    expect(moved.children[0]!.hash).not.toBe(first.children[0]!.hash)
    expect(moved.fingerprint).not.toBe(first.fingerprint)

    await ctx.builder.client.agent.saveDraft(agentID, { name: "desk", prompt: "Changed.", subagents: [helper] })
    await expect(
      ctx.builder.client.agent.preview(agentID, { expectedDraftRevision: first.revision }),
    ).rejects.toMatchObject({ status: 409 })
    const saved = await ctx.builder.client.agent.preview(agentID)
    expect(saved.revision).toBeGreaterThan(first.revision)
    expect(await ctx.builder.client.agent.preview(agentID, { expectedDraftRevision: saved.revision })).toEqual(saved)
  })

  test("is for the agent's maintainers and admins, never agent API keys", async () => {
    await using ctx = await world()
    const agentID = await ctx.agent({ name: "desk", prompt: "Help." })
    const outsider = await userSession(ctx.url, ctx.identity, { email: "outsider@example.test" })
    await expect(outsider.client.agent.preview(agentID)).rejects.toMatchObject({ status: 403 })
    await expect(Client.create({ baseUrl: ctx.url }).agent.preview(agentID)).rejects.toMatchObject({ status: 401 })
    const key = await ctx.admin.client.agentKey.create(agentID, { name: "sample" })
    await expect(Client.create({ baseUrl: ctx.url, token: key.key }).agent.preview(agentID)).rejects.toMatchObject({
      status: 403,
    })
    await expect(ctx.admin.client.agent.preview("agent_missing")).rejects.toMatchObject({ status: 404 })
  })
})
