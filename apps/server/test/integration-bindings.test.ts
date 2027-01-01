/**
 * AGE-30: a bound agent key or trigger starts one approved release and reads back only its own runs. Every case runs
 * on the memory and the PostgreSQL run and trigger stores.
 */
import { afterEach, describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import type { Model } from "@xone/agent/model"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { PostgresStore } from "@xone/agent/store/postgres"
import { AgentStore } from "@xone/builder/agent-store"
import { Artifacts } from "@xone/builder/artifacts"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { RegistryStore } from "@xone/builder/registry-store"
import { SecretStore } from "@xone/builder/secret-store"
import { ToolboxStore } from "@xone/builder/toolbox-store"
import { TriggerStore } from "@xone/builder/trigger-store"
import { PostgresTriggerStore } from "@xone/builder/trigger-store/postgres"
import { AgentSpec } from "@xone/contracts/agent-spec"
import { Api } from "@xone/contracts/api"
import { Client } from "@xone/contracts/client"
import { Integration } from "@xone/contracts/integration"
import { Toolbox } from "@xone/contracts/toolbox"
import { Trigger } from "@xone/contracts/trigger"

import { tmpDatabase, url as postgres } from "../../../packages/agent/test/lib/postgres"
import { Server } from "../src/server"
import { adminSession, userSession } from "./lib/client"
import { enableMcp } from "./lib/mcp"

if (!postgres) console.log("Skipping the PostgreSQL integration binding tests: XONE_TEST_DATABASE_URL is not set")

const TICKET_TOOL = "tickets_create_ticket"
const RESULT = { verdict: "ok" }

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  // Newest first: the server stops before its database goes.
  for (const stop of cleanup.splice(0).reverse()) await stop()
})

const adapters = {
  memory: async () => ({ runs: Store.memory(), triggers: TriggerStore.memory() }),
  postgres: async () => {
    const database = await tmpDatabase()
    const runs = await PostgresStore.open(database.url)
    const triggers = await PostgresTriggerStore.open(database.url)
    cleanup.push(
      () => database[Symbol.asyncDispose](),
      () => Promise.all([runs.close(), triggers.close()]),
    )
    return { runs, triggers }
  },
}

/** Counts ticket writes. `hold` takes a write and never answers it: a lost acknowledgement. */
function ticketService() {
  const writes: unknown[] = []
  const release = Promise.withResolvers<void>()
  const state = { holding: false }
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      writes.push(await request.json())
      if (state.holding) await release.promise
      return Response.json({ id: "TICKET-1" })
    },
  })
  cleanup.push(() => {
    release.resolve()
    server.stop(true)
  })
  return { url: `http://127.0.0.1:${server.port}`, writes, state }
}

/**
 * A model that does what the task says: `ticket 1` files a ticket with that amount, a `checker` agent submits its typed
 * result, and every other call ends the run.
 */
function model(): Model.Info {
  return {
    id: "by-task",
    async generate(request, ...rest) {
      const tools = request.tools?.map((tool) => tool.name) ?? []
      const last = request.messages.at(-1)
      const task = String(request.messages.findLast((message) => message.role === "user")?.content)
      const amount = /ticket (\d+)/.exec(task)?.[1]
      const reply: ScriptedModel.Reply =
        last?.role === "tool"
          ? { text: "Done." }
          : amount !== undefined && tools.includes(TICKET_TOOL)
            ? { calls: [{ name: TICKET_TOOL, arguments: { amount: Number(amount) } }] }
            : tools.includes("submit_result")
              ? { text: "Checked.", calls: [{ name: "submit_result", arguments: RESULT }] }
              : { text: "Answered." }
      return ScriptedModel.create([reply]).model.generate(request, ...rest)
    },
  }
}

async function setup(adapter: keyof typeof adapters) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-integration-"))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const identity = IdentityStore.memory()
  const stores = await adapters[adapter]()
  const application = await Server.compose(config, {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    secretStore: SecretStore.memory(),
    toolboxes: ToolboxStore.memory(),
    identity,
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: false }),
    ...stores,
    model: model(),
  })
  const app = application.builder
  await enableMcp(app)
  await app.settings.update({ ...app.settings.get(), egress: { approvedInternalHosts: ["127.0.0.1"] } })
  const server = Server.listen(application, { port: 0 })
  cleanup.push(
    () => rm(directory, { recursive: true, force: true }),
    () => app.close(),
    () => server.stop(true),
  )
  const url = server.url.origin
  const admin = await adminSession(url, identity)
  const tickets = ticketService()

  const toolbox = await admin.client.toolbox.create(
    Toolbox.Input.parse({
      name: "tickets",
      prefix: "tickets",
      sources: [
        {
          type: "api",
          id: "tickets-api",
          name: "Tickets API",
          baseUrl: tickets.url,
          allowHosts: ["127.0.0.1"],
          limits: { timeoutMs: 500, maxRequestBytes: 4096, maxResponseBytes: 2000, rateLimitPerMinute: 0 },
          operations: [
            {
              name: "create_ticket",
              description: "Create one ticket.",
              method: "POST",
              path: "/tickets",
              fixed: { query: {} },
              parameters: {
                type: "object",
                additionalProperties: false,
                required: ["amount"],
                properties: { amount: { type: "number" } },
              },
              response: { select: ["id"], maxBytes: 2000 },
              risk: "write",
            },
          ],
        },
      ],
    }),
  )
  const published = await admin.client.toolbox.publish(toolbox.id, {})
  const tools = [{ toolbox: toolbox.id, version: published.publishedVersion! }]

  /** A published agent and an API key for it, unbound until `bind`. */
  async function agent(name: string, extra: object = {}) {
    const spec = await admin.client.agent.create(
      AgentSpec.Input.parse({ name, description: `The ${name} agent.`, prompt: `You are ${name}.`, ...extra }),
    )
    const key = await admin.client.agentKey.create(spec.id, { name })
    const client = Client.create({ baseUrl: url, token: key.key })
    const bind = (input: Partial<Integration.BindingInput> = {}) =>
      admin.client.integration.create(spec.id, {
        name: "Support",
        caller: { kind: "agent_key", keyID: key.info.id },
        version: 1,
        ...input,
      })
    return { id: spec.id, name, key: key.key, keyID: key.info.id, client, bind }
  }

  /** An agent that files tickets without an approval. */
  const clerk = async () => {
    await app.settings.update({
      ...app.settings.get(),
      permission: { [TICKET_TOOL]: "allow" },
      governance: { mode: "observe" },
    })
    return agent("clerk", { tools, description: "Files tickets." })
  }

  /** A raw call as an integration would send it. */
  const request = (token: string, target: string, body?: unknown, headers: Record<string, string> = {}) =>
    fetch(`${url}${target}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  const start = (token: string, requestID: string, body: object) =>
    request(token, "/api/runs", body, { [Integration.REQUEST_ID_HEADER]: requestID })

  return { url, app, admin, identity, stores, tickets, tools, agent, clerk, request, start }
}

async function ended(client: Client.Client, requestID: string): Promise<Integration.Status> {
  for (let attempt = 0; attempt < 500; attempt++) {
    const status = await client.integration.status(requestID)
    if (status.status !== "running") return status
    await Bun.sleep(10)
  }
  throw new Error(`The run of ${requestID} did not finish`)
}

const status = (promise: Promise<unknown>) =>
  promise.then(
    () => 200,
    (cause: unknown) => (cause instanceof Client.Error ? cause.status : Promise.reject(cause)),
  )

/** One MCP session of an agent key, and the calls a test makes on it. */
async function mcp(url: string, token: string, capabilities: object = {}) {
  const headers: Record<string, string> = {
    authorization: `Bearer ${token}`,
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
  }
  const asked: string[] = []
  const rpc = async (method: string, params?: object, extra: Record<string, string> = {}) => {
    const response = await fetch(`${url}/api/mcp?session=true`, {
      method: "POST",
      headers: { ...headers, ...extra },
      body: JSON.stringify({
        jsonrpc: "2.0",
        ...(method.startsWith("notifications/") ? {} : { id: 1 }),
        method,
        params,
      }),
    })
    const session = response.headers.get("mcp-session-id")
    if (session) headers["mcp-session-id"] = session
    const text = await response.text()
    const messages = text.startsWith("{")
      ? [JSON.parse(text)]
      : text
          .split("\n")
          .filter((line) => line.startsWith("data: "))
          .map((line) => JSON.parse(line.slice(6)))
    asked.push(...messages.flatMap((message) => (message.method === "elicitation/create" ? [message.method] : [])))
    return { status: response.status, result: messages.at(-1)?.result }
  }
  await rpc("initialize", { protocolVersion: "2025-06-18", capabilities, clientInfo: { name: "t", version: "1" } })
  await rpc("notifications/initialized")
  return {
    asked,
    rpc,
    tools: async () => (await rpc("tools/list")).result.tools as { name: string; title?: string }[],
    call: async (name: string, args: object) => (await rpc("tools/call", { name, arguments: args })).result,
  }
}

for (const adapter of Object.keys(adapters) as (keyof typeof adapters)[]) {
  describe.skipIf(adapter === "postgres" && !postgres)(`integration bindings (${adapter})`, () => {
    test("a key that was never bound starts and reads runs as before", async () => {
      const ctx = await setup(adapter)
      const clerk = await ctx.agent("plain")

      const first = await ctx.start(clerk.key, "same", { task: "hello" })
      const second = await ctx.start(clerk.key, "same", { task: "hello" })

      expect([first.status, second.status]).toEqual([201, 201])
      const runs = (await clerk.client.run.list()).items
      expect(runs).toHaveLength(2)
      expect(runs.every((run) => run.request === undefined && run.parts !== undefined)).toBe(true)
      expect((await ctx.admin.client.integration.list(clerk.id)).length).toBe(0)
      expect(await status(clerk.client.integration.status("same"))).toBe(404)
    })

    test("duplicate delivery returns the existing run and another payload under its ID fails", async () => {
      const ctx = await setup(adapter)
      const clerk = await ctx.agent("intake")
      await clerk.bind()

      // Delivered at the same moment, then again after it finished.
      const together = await Promise.all([1, 2, 3].map(() => ctx.start(clerk.key, "order-1", { task: "take it" })))
      const runs = await Promise.all(together.map((response) => response.json() as Promise<{ id: string }>))
      expect(new Set(runs.map((run) => run.id)).size).toBe(1)
      expect(together.map((response) => response.status).toSorted()).toEqual([200, 200, 201])
      await ended(clerk.client, "order-1")
      const later = await clerk.client.integration.start("order-1", { task: "take it" })
      expect(later).toMatchObject({ id: runs[0]!.id, status: "completed", answer: "Answered." })

      const conflict = await ctx.start(clerk.key, "order-1", { task: "take something else" })
      expect(conflict.status).toBe(409)
      expect(JSON.stringify(await conflict.json())).not.toContain(runs[0]!.id)
      expect((await clerk.client.run.list()).items).toHaveLength(1)
      expect((await ctx.start(clerk.key, "bad id!", { task: "x" })).status).toBe(400)
    })

    test("two callers using one request ID each get their own run and never the other's", async () => {
      const ctx = await setup(adapter)
      const [one, two] = [await ctx.agent("first"), await ctx.agent("second")]
      // A second key of the same agent is another caller too.
      const sibling = await ctx.admin.client.agentKey.create(one.id, { name: "sibling" })
      await one.bind()
      await two.bind()
      await ctx.admin.client.integration.create(one.id, {
        name: "Support",
        caller: { kind: "agent_key", keyID: sibling.info.id },
        version: 1,
      })
      const other = Client.create({ baseUrl: ctx.url, token: sibling.key })

      const mine = await one.client.integration.start("shared", { task: "private words" })
      await ended(one.client, "shared")

      expect(await status(other.integration.status("shared"))).toBe(404)
      expect(await status(two.client.integration.status("shared"))).toBe(404)
      for (const client of [other, two.client]) {
        expect(await status(client.run.get(mine.id))).toBe(404)
        expect(await status(client.run.artifacts(mine.id))).toBe(404)
        expect((await client.run.list()).items).toEqual([])
      }
      const theirs = await other.integration.start("shared", { task: "other words" })
      expect(theirs.id).not.toBe(mine.id)
      expect(JSON.stringify(theirs)).not.toContain("private words")
      expect((await one.client.integration.status("shared")).runID).toBe(mine.id)
    })

    test("bindings with the same display name resolve independently", async () => {
      const ctx = await setup(adapter)
      const [one, two] = [await ctx.agent("north"), await ctx.agent("south")]
      const bindings = [await one.bind({ name: "Support" }), await two.bind({ name: "Support" })]

      expect(bindings[0]!.id).not.toBe(bindings[1]!.id)
      expect(bindings.map((binding) => binding.id.startsWith("bnd_"))).toEqual([true, true])
      const runs = [
        await one.client.integration.start("a", { task: "hi" }),
        await two.client.integration.start("a", { task: "hi" }),
      ]
      expect(runs.map((run) => run.agentID)).toEqual([one.id, two.id])
      const sessions = [await mcp(ctx.url, one.key), await mcp(ctx.url, two.key)]
      const tools = await Promise.all(sessions.map((session) => session.tools()))
      expect(tools.map((list) => list.map((tool) => [tool.name, tool.title]))).toEqual([
        [[bindings[0]!.id, "Support"]],
        [[bindings[1]!.id, "Support"]],
      ])
      expect(await sessions[0]!.call(bindings[1]!.id, { task: "hi", requestID: "b" })).toMatchObject({ isError: true })
    })

    test("a bound key reaches only the approved release of its agent, never a draft or another target", async () => {
      const ctx = await setup(adapter)
      const clerk = await ctx.agent("front")
      const other = await ctx.agent("back")
      const binding = await clerk.bind()
      const spec = await ctx.admin.client.agent.get(clerk.id)
      // A newer published version and an unpublished draft edit after the approval.
      await ctx.app.agents.publish(clerk.id, {}, { ...ctx.admin.account, role: "admin" })
      await ctx.admin.client.agent.update(clerk.id, {
        ...(spec as any).spec,
        revision: (spec as any).revision,
        prompt: "Draft only.",
      })

      const denied = [
        { task: "x", draft: true },
        { task: "x", agentID: other.id },
        { task: "x", version: 2 },
        { task: "x", label: "latest" },
        { task: "x", sessionID: "session_01900000-0000-7000-8000-000000000001" },
      ]
      for (const [index, body] of denied.entries())
        expect((await ctx.start(clerk.key, `denied-${index}`, body)).status).toBe(403)
      expect((await ctx.request(clerk.key, "/api/runs", { task: "x" })).status).toBe(400)
      expect((await clerk.client.run.list()).items).toEqual([])

      const run = await clerk.client.integration.start("pinned", { task: "x", version: 1 })
      expect(await ended(clerk.client, "pinned")).toMatchObject({ runID: run.id, version: 1, bindingID: binding.id })

      const unpublished = ctx.admin.client.integration.create(other.id, {
        name: "n",
        caller: { kind: "agent_key", keyID: other.keyID },
        version: 9,
      })
      expect(await status(unpublished)).toBe(400)
      // A key of another agent cannot be bound here.
      const foreign = ctx.admin.client.integration.create(other.id, {
        name: "n",
        caller: { kind: "agent_key", keyID: clerk.keyID },
        version: 1,
      })
      expect(await status(foreign)).toBe(400)
      expect(await status(clerk.bind())).toBe(400)
    })

    test("revoking a binding takes all access away instead of returning the key to what it had", async () => {
      const ctx = await setup(adapter)
      const clerk = await ctx.agent("desk")
      const binding = await clerk.bind()
      const run = await clerk.client.integration.start("one", { task: "x" })
      await ended(clerk.client, "one")
      const session = await mcp(ctx.url, clerk.key)
      expect(await session.tools()).toHaveLength(1)

      const revoked = await ctx.admin.client.integration.revoke(clerk.id, binding.id)
      expect(revoked.revokedAt).not.toBeNull()

      expect((await ctx.start(clerk.key, "one", { task: "x" })).status).toBe(403)
      expect((await ctx.start(clerk.key, "two", { task: "x" })).status).toBe(403)
      expect(await status(clerk.client.integration.status("one"))).toBe(403)
      expect(await status(clerk.client.run.get(run.id))).toBe(403)
      expect(await status(clerk.client.run.list())).toBe(403)
      expect((await ctx.request(clerk.key, `/api/runs/${run.id}/events`)).status).toBe(403)
      expect((await ctx.request(clerk.key, `/api/runs/${run.id}/ag-ui`)).status).toBe(403)
      expect(await session.tools()).toEqual([])
      expect(await session.call(binding.id, { task: "x", requestID: "one" })).toMatchObject({ isError: true })
      expect(await session.call("ask_desk", { task: "x" })).toMatchObject({ isError: true })

      // A new approval is a new binding: the caller's earlier request still resolves to its own run.
      const next = await clerk.bind()
      expect(next.id).not.toBe(binding.id)
      expect((await clerk.client.integration.start("one", { task: "x" })).id).toBe(run.id)
    })

    test("a bound integration cannot approve, answer, cancel or bind, and cannot forge its origin", async () => {
      const ctx = await setup(adapter)
      const clerk = await ctx.agent("gate", { tools: ctx.tools })
      await clerk.bind()
      await ctx.app.settings.update({
        ...ctx.app.settings.get(),
        unattended: { ...ctx.app.settings.get().unattended, onAsk: "wait" },
      })

      // An MCP client that offers to approve is not asked, and the call does not send the write.
      const session = await mcp(ctx.url, clerk.key, { elicitation: {} })
      const [tool] = await session.tools()
      const pending = session.call(tool!.name, { task: "ticket 5", requestID: "ask-1" })
      let waits = await ctx.admin.client.wait.list()
      while (!waits.length) {
        await Bun.sleep(10)
        waits = await ctx.admin.client.wait.list()
      }
      const [wait] = waits
      const run = await clerk.client.integration.status("ask-1")
      for (const [target, body] of [
        [Api.path(Api.routes.wait.reply.path, { waitID: wait!.id }), { action: "once" }],
        [Api.path(Api.routes.permission.reply.path, { requestID: wait!.id }), { reply: "once" }],
        [Api.path(Api.routes.run.input.path, { runID: run.runID }), { message: "approve it" }],
        [Api.path(Api.routes.run.cancel.path, { runID: run.runID }), {}],
        [Api.path(Api.routes.integration.create.path, { agentID: clerk.id }), { name: "n" }],
      ] as const)
        expect((await ctx.request(clerk.key, target, body)).status).toBe(403)
      expect((await ctx.request(clerk.key, `/api/runs/${run.runID}/events`)).status).toBe(403)
      expect((await ctx.request(clerk.key, `/api/runs/${run.runID}/ag-ui`)).status).toBe(403)
      const member = await userSession(ctx.url, ctx.identity, { email: "member@example.test" })
      expect(await status(member.client.integration.list(clerk.id))).toBe(403)
      expect(
        await status(
          member.client.integration.create(clerk.id, {
            name: "n",
            caller: { kind: "agent_key", keyID: clerk.keyID },
            version: 1,
          }),
        ),
      ).toBe(403)
      expect(ctx.tickets.writes).toEqual([])
      await ctx.admin.client.wait.reply(wait!.id, { action: "reject" })
      await pending
      expect(session.asked).toEqual([])

      // The origin is the server's: a body cannot choose it, and a foreign Origin header is refused by MCP.
      const forged = await clerk.client.integration.start("origin", {
        task: "x",
        origin: { kind: "chat" },
        userID: "usr_01900000-0000-7000-8000-000000000001",
      } as never)
      expect(forged.origin).toEqual({ kind: "agent_key", keyID: clerk.keyID })
      expect(forged.userID).toBe(ctx.admin.account.id)
      const foreign = await fetch(`${ctx.url}/api/mcp`, {
        method: "POST",
        headers: { authorization: `Bearer ${clerk.key}`, origin: "https://elsewhere.example" },
        body: "{}",
      })
      expect(foreign.status).toBe(403)
    })

    test("an unknown write is never retried as a fresh success", async () => {
      const ctx = await setup(adapter)
      const clerk = await ctx.clerk()
      await clerk.bind()
      ctx.tickets.state.holding = true

      const first = await clerk.client.integration.start("t-1", { task: "ticket 7" })
      const held = await ended(clerk.client, "t-1")
      expect(held).toMatchObject({ unresolved: true, runID: first.id })
      expect(held.outcome!.writes).toEqual([
        expect.objectContaining({ tool: TICKET_TOOL, state: "unknown", runID: first.id }),
      ])
      ctx.tickets.state.holding = false

      // The same delivery again is the same run, still unresolved, and says so.
      const again = await clerk.client.integration.start("t-1", { task: "ticket 7" })
      expect(again.id).toBe(first.id)
      expect(again.warnings).toEqual([expect.stringContaining("unresolved")])
      // A new request ID for the same input starts nothing.
      const retried = await ctx.start(clerk.key, "t-2", { task: "ticket 7" })
      expect(retried.status).toBe(409)
      expect((await clerk.client.run.list()).items).toHaveLength(1)
      // Other input that leads to the identical write is admitted, but the write is not sent again.
      await clerk.client.integration.start("t-3", { task: "please file ticket 7" })
      const other = await ended(clerk.client, "t-3")
      expect(other.outcome!.writes.map((write) => write.state)).not.toContain("succeeded")
      expect(ctx.tickets.writes).toHaveLength(1)

      await ctx.admin.client.run.review(first.id, held.outcome!.writes[0]!.effectID, { outcome: "not_applied" })
      await clerk.client.integration.start("t-4", { task: "ticket 7" })
      expect(await ended(clerk.client, "t-4")).toMatchObject({ unresolved: false, status: "completed" })
      expect(ctx.tickets.writes).toHaveLength(2)
    })

    test("status returns the validated typed result and references, and operations narrow what is seen", async () => {
      const ctx = await setup(adapter)
      const io = {
        output: {
          schema: {
            type: "object",
            additionalProperties: false,
            required: ["verdict"],
            properties: { verdict: { type: "string" } },
          },
        },
      }
      const checker = await ctx.agent("checker", { io })
      const quiet = await ctx.agent("quiet", { io })
      await checker.bind()
      await quiet.bind({ operations: ["start", "status"] })

      await checker.client.integration.start("v", { task: "check it" })
      const full = await ended(checker.client, "v")
      expect(full).toMatchObject({ status: "completed", version: 1, unresolved: false })
      expect(full.outcome!.output).toEqual({ value: RESULT, schemaDigest: expect.stringMatching(/^[0-9a-f]{64}$/) })

      const run = await quiet.client.integration.start("v", { task: "check it" })
      const narrow = await ended(quiet.client, "v")
      expect(narrow.status).toBe("completed")
      expect(narrow.outcome).toBeUndefined()
      const read = await quiet.client.run.get(run.id)
      expect(read).toMatchObject({ answer: null, status: "completed" })
      expect([read.output, read.parts, read.snapshot, read.pins]).toEqual([undefined, undefined, undefined, undefined])
      expect((await quiet.client.integration.start("v", { task: "check it" })).answer).toBeNull()
      expect(await status(quiet.client.run.artifacts(run.id))).toBe(403)

      // Status alone cannot start; start alone cannot read.
      const writer = await ctx.agent("writer")
      await writer.bind({ operations: ["start"] })
      await writer.client.integration.start("w", { task: "x" })
      expect(await status(writer.client.integration.status("w"))).toBe(403)
    })

    test("a bound MCP client runs once per request ID and reads the typed status", async () => {
      const ctx = await setup(adapter)
      const clerk = await ctx.agent("remote")
      const binding = await clerk.bind()
      const session = await mcp(ctx.url, clerk.key)

      const first = await session.call(binding.id, { task: "hello", requestID: "m-1" })
      const second = await session.call(binding.id, { task: "hello", requestID: "m-1" })

      expect(first.structuredContent).toMatchObject({ requestID: "m-1", status: "completed", unresolved: false })
      expect(second.structuredContent.runID).toBe(first.structuredContent.runID)
      expect(await session.call(binding.id, { task: "changed", requestID: "m-1" })).toMatchObject({ isError: true })
      expect(await session.call(binding.id, { task: "hello" })).toMatchObject({ isError: true })
      // The key reads the same run over HTTP, and the session option created no conversation.
      expect((await clerk.client.integration.status("m-1")).runID).toBe(first.structuredContent.runID)
      expect((await clerk.client.run.get(first.structuredContent.runID)).sessionID).toBeNull()
    })

    test("a repeated request keeps the first caller span and adds no other", async () => {
      const ctx = await setup(adapter)
      const clerk = await ctx.agent("traced")
      await clerk.bind()
      const span = (spanId: string) => ({
        [Integration.REQUEST_ID_HEADER]: "t-1",
        traceparent: `00-4bf92f3577b34da6a3ce929d0e0e4736-${spanId}-01`,
      })
      const first = await ctx.request(clerk.key, "/api/runs", { task: "hello" }, span("00f067aa0ba902b7"))
      await ended(clerk.client, "t-1")
      const again = await ctx.request(clerk.key, "/api/runs", { task: "hello" }, span("b7ad6b7169203331"))

      expect([first.status, again.status]).toEqual([201, 200])
      const { id } = (await first.json()) as { id: string }
      expect(((await again.json()) as { id: string }).id).toBe(id)
      const started = (await ctx.app.engine.store.events(id)).filter((event) => event.type === "run.started")
      expect(started.map((event) => event.traceLink?.spanId)).toEqual(["00f067aa0ba902b7"])
    })

    test("a bound webhook runs each request once, at the approved version", async () => {
      const ctx = await setup(adapter)
      const clerk = await ctx.agent("hook")
      const made = await ctx.admin.client.trigger.create(clerk.id, {
        kind: "webhook",
        taskTemplate: "Handle {{ order }}",
        runAs: ctx.admin.account.id,
        maxConcurrentRuns: 1,
      })
      const binding = await ctx.admin.client.integration.create(clerk.id, {
        name: "Orders",
        caller: { kind: "trigger", triggerID: made.trigger.id },
        version: 1,
      })
      const target = `${ctx.url}${Api.path(Api.routes.trigger.webhook.path, { triggerID: made.trigger.id })}`
      const deliver = (body: unknown, requestID?: string, secret = made.secret!) =>
        fetch(target, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "https://elsewhere.example",
            [Trigger.WEBHOOK_SECRET_HEADER]: secret,
            ...(requestID ? { [Integration.REQUEST_ID_HEADER]: requestID } : {}),
          },
          body: JSON.stringify(body),
        })

      expect((await deliver({ order: "a" })).status).toBe(400)
      expect((await deliver({ order: "a" }, "d-1", "wrong")).status).toBe(404)
      const first = await deliver({ order: "a" }, "d-1")
      const again = await deliver({ order: "a" }, "d-1")
      expect([first.status, again.status]).toEqual([201, 200])
      const run = (await first.json()) as { id: string; origin: unknown; request: unknown; parts?: unknown }
      expect(((await again.json()) as { id: string }).id).toBe(run.id)
      expect(run.origin).toEqual({ kind: "webhook", triggerID: made.trigger.id })
      expect(run.request).toEqual({ caller: `trigger:${made.trigger.id}`, id: "d-1" })
      expect(run.parts).toBeUndefined()
      expect((await deliver({ order: "b" }, "d-1")).status).toBe(409)
      expect((await deliver({ order: "a", extra: 1 }, "d-1")).status).toBe(409)

      await ctx.admin.client.integration.revoke(clerk.id, binding.id)
      expect((await deliver({ order: "a" }, "d-1")).status).toBe(403)
      expect((await deliver({ order: "c" }, "d-2")).status).toBe(403)
    })

    test("a bound cron trigger runs its approved version once per occurrence, and nothing once revoked", async () => {
      const ctx = await setup(adapter)
      const clerk = await ctx.agent("nightly")
      const made = await ctx.admin.client.trigger.create(clerk.id, {
        kind: "cron",
        schedule: "* * * * *",
        taskTemplate: "Run the report",
        runAs: ctx.admin.account.id,
      })
      const binding = await ctx.admin.client.integration.create(clerk.id, {
        name: "Nightly",
        caller: { kind: "trigger", triggerID: made.trigger.id },
        version: 1,
      })

      const fired = await ctx.app.triggers.runDue(new Date(Date.now() + 120_000))
      expect(fired.failed).toEqual([])
      const run = await ctx.app.engine.store.get(fired.started[0]!)
      expect(run!.request?.caller).toBe(`trigger:${made.trigger.id}`)
      expect(run!.snapshot?.target).toMatchObject({ kind: "version", version: 1 })
      while ((await ctx.app.engine.store.get(run!.id))!.status === "running") await Bun.sleep(10)

      await ctx.admin.client.integration.revoke(clerk.id, binding.id)
      const refused = await ctx.app.triggers.runDue(new Date(Date.now() + 240_000))
      expect(refused.started).toEqual([])
      expect(refused.failed).toEqual([{ triggerID: made.trigger.id, message: expect.stringContaining("revoked") }])
    })

    test("no credential is in a binding, a status, a run read, the audit or the agent export", async () => {
      const ctx = await setup(adapter)
      const clerk = await ctx.clerk()
      await clerk.bind()
      const run = await clerk.client.integration.start("s", { task: "ticket 3" })
      const read = await ended(clerk.client, "s")

      const seen = JSON.stringify([
        await ctx.admin.client.integration.list(clerk.id),
        read,
        await clerk.client.run.get(run.id),
        await ctx.app.auditConfig(),
        await ctx.admin.client.agent.export(clerk.id),
      ])
      expect(seen).not.toContain(clerk.key)
      expect(seen).not.toContain("xak_")
      // Write references name the effect, not what was sent or answered.
      expect(JSON.stringify(read)).not.toContain("amount")
      expect(JSON.stringify(read)).not.toContain("TICKET-1")
      expect((await ctx.app.auditConfig()).items.map((item) => item.type)).toContain("config.binding.created")
    })
  })
}
