/** A private toolbox answers with its owner's credentials, so an agent's draft may use it only for people who can read it. */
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

import { Access } from "../src/access"
import { AgentStore } from "../src/agent-store"
import { Builder } from "../src/builder"
import { FileStore } from "../src/file-store"
import { RegistryStore } from "../src/registry-store"

const admin: Auth.Actor = {
  id: "usr_00000000-0000-7000-8000-000000000001",
  email: "admin@example.com",
  name: "Admin",
  role: "admin",
}
const ada: Auth.Actor = {
  id: "usr_00000000-0000-7000-8000-000000000002",
  email: "ada@example.com",
  name: "Ada",
  role: "contributor",
}

const CALL = { calls: [{ name: "orders_get_order", arguments: { id: "1" } }] }

/** An admin's private toolbox, a public one, and an unpublished agent that the contributor Ada maintains. */
async function setup(script: ScriptedModel.Reply[] = []) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-draft-toolbox-"))
  const seen: (string | null)[] = []
  const hooks: { onCall?: () => Promise<unknown> } = {}
  const api = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      seen.push(request.headers.get("authorization"))
      await hooks.onCall?.()
      return Response.json({ id: "1" })
    },
  })
  const registry = RegistryStore.memory()
  await registry.setSettings(
    Settings.Info.parse({
      permission: { "*": "allow" },
      registry: { allowEnv: ["ORDERS_TOKEN"] },
      egress: { approvedInternalHosts: ["127.0.0.1"] },
    }),
    (await registry.state()).settings.revision,
  )
  const scripted = ScriptedModel.create(script)
  const builder = await Builder.create(await Config.load({ directory }), {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry,
    files: FileStore.memory(),
    runs: Store.memory(),
    env: { ORDERS_TOKEN: "admin-token" },
    native: { workspaceDir: path.join(directory, "workspace") },
    model: scripted.model,
    activeUser: async (id) => [admin, ada].find((user) => user.id === id),
  })
  const publish = async (name: string) => {
    const created = await builder.toolboxes.create(toolboxInput(name, `http://127.0.0.1:${api.port}`), admin)
    if (!("detail" in created)) throw new Error(JSON.stringify(created))
    const published = await builder.toolboxes.publish(created.detail.id, {}, admin)
    if (!published || !("detail" in published)) throw new Error(JSON.stringify(published))
    return { id: created.detail.id, version: published.detail.publishedVersion! }
  }
  const box = await publish("orders")
  const orders = box.id
  const share = (visibility: Toolbox.Visibility) =>
    builder.toolboxes.maintainers(orders, { maintainers: [admin.id as never], visibility }, admin)
  const agent = await saved(
    builder.agents.createDraft(AgentSpec.Input.parse({ name: "helper", prompt: "Help." }), admin),
  )
  await builder.agents.maintainers(agent.id, { maintainers: [ada.id as never] }, admin)
  const draftInput = (fields: object = {}): AgentSpec.SaveDraftInput => {
    const { id: _id, ...current } = builder.agents.get(agent.id)!.spec
    return { ...current, ...fields, expectedRevision: builder.agents.get(agent.id)!.revision } as never
  }
  return {
    builder,
    agent,
    orders,
    share,
    seen,
    hooks,
    requests: scripted.requests,
    withOrders: { tools: [{ toolbox: orders, version: box.version }] },
    saveDraft: (actor: Auth.Actor, fields: object = {}) =>
      builder.agents.saveDraft(agent.id, draftInput(fields), actor),
    start: async (actor: Auth.Actor, request: Partial<Builder.RunRequest> = {}) => {
      const { start } = await builder.admitRun(
        { transport: "api", actor },
        { agentID: agent.id, task: "Find order 1", ...request },
      )
      const { runID } = await builder.engine.run(start)
      return (await builder.engine.store.get(runID))!
    },
    async [Symbol.asyncDispose]() {
      await builder.close()
      api.stop(true)
      await rm(directory, { recursive: true, force: true })
    },
  }
}

async function saved(result: Promise<unknown>) {
  const value = (await result) as { spec?: AgentSpec.Info }
  if (!value.spec) throw new Error(JSON.stringify(value))
  return value.spec
}

function toolboxInput(name: string, baseUrl: string) {
  const host = new URL(baseUrl).hostname
  return Toolbox.Input.parse({
    name,
    description: "Read orders.",
    category: "travel",
    prefix: name,
    enabled: true,
    sources: [
      {
        type: "api",
        id: `${name}-api`,
        name: "Orders API",
        baseUrl,
        credentials: [{ secret: "ORDERS_TOKEN", header: "Authorization", prefix: "Bearer ", host, scheme: "http" }],
        allowHosts: [host],
        limits: { rateLimitPerMinute: 0, timeoutMs: 5000 },
        operations: ["get_order", "list_orders"].map((operation) => ({
          name: operation,
          description: "Look up orders.",
          method: "GET",
          path: "/orders/{id}",
          parameters: {
            type: "object",
            additionalProperties: false,
            required: ["id"],
            properties: { id: { type: "string" } },
          },
          fixed: { query: {} },
          response: { select: ["id"], maxBytes: 2000 },
          risk: "read",
        })),
      },
    ],
  })
}

const refused = { errors: [{ path: ["tools", 0], message: expect.stringContaining("Unknown toolbox") }] }

test("saving a draft refuses a private toolbox its author cannot read, and takes a shared one", async () => {
  await using ctx = await setup()
  expect(await ctx.saveDraft(ada, ctx.withOrders)).toMatchObject(refused)
  expect(ctx.builder.agents.get(ctx.agent.id)?.spec.tools).toEqual([])
  await ctx.share("org")
  expect(await ctx.saveDraft(ada, ctx.withOrders)).toMatchObject({ draft: { spec: ctx.withOrders } })
})

test("a maintainer may keep a private tool someone else added, but not change what it reaches", async () => {
  await using ctx = await setup()
  const narrow = { tools: [{ ...ctx.withOrders.tools[0], tools: ["get_order"] }] }
  expect(await ctx.saveDraft(admin, narrow)).toHaveProperty("draft")
  expect(await ctx.saveDraft(ada, { prompt: "Help more." })).toMatchObject({ draft: { spec: narrow } })
  expect(await ctx.saveDraft(ada, ctx.withOrders)).toMatchObject(refused)
  expect(await ctx.saveDraft(ada, { tools: [] })).toHaveProperty("draft")
  expect(await ctx.saveDraft(ada, narrow)).toMatchObject(refused)
})

test("saving a draft refuses a knowledge base its author cannot search", async () => {
  await using ctx = await setup()
  const created = await ctx.builder.knowledge.create({ name: "notes", description: "", visibility: "private" }, admin)
  if (!("base" in created)) throw new Error(JSON.stringify(created))
  const { base } = created
  expect(await ctx.saveDraft(ada, { knowledgeBases: [base.id] })).toMatchObject({
    errors: [{ path: ["knowledgeBases", 0] }],
  })
  expect(await ctx.saveDraft(admin, { knowledgeBases: [base.id] })).toHaveProperty("draft")
  expect(await ctx.saveDraft(ada, { prompt: "Help more." })).toHaveProperty("draft")
})

test("importing over a draft does not find a private toolbox by its name", async () => {
  await using ctx = await setup()
  await ctx.saveDraft(admin, ctx.withOrders)
  const manifest = (await ctx.builder.agents.export(ctx.agent.id, {}, admin))!
  if ("errors" in manifest) throw new Error(JSON.stringify(manifest))
  const value = { manifest: manifest.manifest }
  // Someone who already has the tool in the draft may import it back.
  expect(await ctx.builder.agents.import(value, ada)).toHaveProperty("spec")
  await ctx.saveDraft(ada, { tools: [] })
  expect(await ctx.builder.agents.import(value, ada)).toHaveProperty("errors")
  expect(ctx.builder.agents.get(ctx.agent.id)?.spec.tools).toEqual([])
})

test("a change request refuses a private toolbox its author cannot read", async () => {
  await using ctx = await setup()
  expect(await ctx.builder.agents.publish(ctx.agent.id, {}, ada)).not.toHaveProperty("errors")
  const opened = await ctx.builder.agents.openChange(ctx.agent.id, { baseVersion: 1 }, ada)
  if (!opened || !("change" in opened)) throw new Error(JSON.stringify(opened))
  const { id: _id, ...spec } = opened.change.spec
  const update = { ...spec, ...ctx.withOrders, expectedRevision: 1 } as never
  expect(await ctx.builder.agents.updateChange(ctx.agent.id, opened.change.id, update, ada)).toMatchObject(refused)
})

test("running a draft refuses a private toolbox, named as a draft or because nothing is published", async () => {
  await using ctx = await setup([CALL, { text: "Found." }])
  await ctx.saveDraft(admin, ctx.withOrders)
  await expect(ctx.start(ada, { draft: true })).rejects.toBeInstanceOf(Access.ForbiddenError)
  await expect(ctx.start(ada)).rejects.toBeInstanceOf(Access.ForbiddenError)
  expect(ctx.requests).toEqual([])
  expect(ctx.seen).toEqual([])
  expect(await ctx.start(admin, { draft: true })).toMatchObject({ status: "completed" })
  expect(ctx.seen).toEqual(["Bearer admin-token"])
})

test("continuing a draft session is refused once its toolbox becomes private", async () => {
  await using ctx = await setup([{ text: "Hello." }, { text: "Again." }])
  await ctx.share("org")
  await ctx.saveDraft(ada, ctx.withOrders)
  const session = await ctx.builder.engine.createSession({ agentID: ctx.agent.id }, ada.id)
  expect(await ctx.start(ada, { sessionID: session.id, draft: true })).toMatchObject({ status: "completed" })
  await ctx.share("private")
  await expect(ctx.start(ada, { sessionID: session.id, draft: true })).rejects.toBeInstanceOf(Access.ForbiddenError)
  expect(ctx.requests).toHaveLength(1)
})

test("a running draft makes no more calls once its toolbox becomes private", async () => {
  await using ctx = await setup([CALL, CALL, { text: "Done." }])
  await ctx.share("org")
  await ctx.saveDraft(ada, ctx.withOrders)
  ctx.hooks.onCall = () => ctx.share("private")
  await ctx.start(ada, { draft: true })
  expect(ctx.seen).toHaveLength(1)
})

test("everyone may still run a published version that uses a private toolbox", async () => {
  await using ctx = await setup([CALL, { text: "Found." }])
  await ctx.saveDraft(admin, ctx.withOrders)
  expect(await ctx.builder.agents.publish(ctx.agent.id, {}, admin)).not.toHaveProperty("errors")
  await ctx.builder.agents.promote(ctx.agent.id, "production", { version: 1 } as never, admin)
  expect(await ctx.start(ada)).toMatchObject({ status: "completed", snapshot: { target: { kind: "version" } } })
  expect(ctx.seen).toEqual(["Bearer admin-token"])
})
