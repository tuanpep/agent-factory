/**
 * Every entry point outside the engine takes the same admission decision: a browser cookie, a personal access token, an
 * agent API key, the MCP endpoint, and cron and webhook triggers. A refused request makes no run, session, model call,
 * tool call or queued text.
 */
import { describe, expect, test } from "bun:test"

import type { Model } from "@xone/agent/model"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentStore } from "@xone/builder/agent-store"
import { Artifacts } from "@xone/builder/artifacts"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { RegistryStore } from "@xone/builder/registry-store"
import { SecretStore } from "@xone/builder/secret-store"
import { Api } from "@xone/contracts/api"
import { Client } from "@xone/contracts/client"
import { McpEndpoint } from "@xone/contracts/mcp-endpoint"
import type { Run } from "@xone/contracts/run"
import { Trigger } from "@xone/contracts/trigger"

import { tmpProject } from "../../../packages/agent/test/lib/project"
import { Server } from "../src/server"
import { adminSession, cookieJar, userSession } from "./lib/client"
import { enableMcp } from "./lib/mcp"

const PUBLISHED = "PUBLISHED-DEFINITION"
const DRAFT = "DRAFT-DEFINITION"
const UNPUBLISHED = "UNPUBLISHED-DEFINITION"
const NOTHING_PUBLISHED = "has nothing published yet"
const TASK = "Check the claim."

const PDF = { name: "receipt.pdf", type: "application/pdf" }
const TEXT = { name: "receipt.txt", type: "text/plain" }
const IMAGE = { name: "receipt.png", type: "image/png" }

const contract = (field: string, type: string, files: { accept: string[]; min?: number }) => ({
  input: { schema: { type: "object", properties: { [field]: { type } }, required: [field] }, files },
})

/** The published version asks for a reference; the draft asks for an amount and a PDF. */
const intake = {
  published: {
    name: "intake",
    description: "Published intake.",
    prompt: PUBLISHED,
    io: contract("reference", "string", { accept: [PDF.type, TEXT.type] }),
  },
  draft: {
    name: "intake",
    description: "Draft intake.",
    prompt: DRAFT,
    io: contract("amount", "number", { accept: [PDF.type], min: 1 }),
  },
}
/** Takes a plain task once published; its draft has since asked for more and been described differently. */
const plain = {
  published: { name: "plain", description: "Published description.", prompt: PUBLISHED },
  draft: {
    name: "plain",
    description: "Secret draft description.",
    prompt: DRAFT,
    io: contract("amount", "number", { accept: [PDF.type] }),
  },
}
const fresh = { name: "fresh", description: "Unreleased agent.", prompt: UNPUBLISHED }

async function world(script: ScriptedModel.Reply[] = Array.from({ length: 30 }, () => ({ text: "Done." }))) {
  const project = await tmpProject()
  const files = FileStore.memory()
  const identity = IdentityStore.memory()
  const scripted = ScriptedModel.create(script)
  const held: { gate?: Promise<void> } = {}
  const model: Model.Info = {
    id: scripted.model.id,
    generate: (request) => scripted.model.generate(request),
    async stream(request, onDelta) {
      await held.gate
      return scripted.model.stream!(request, onDelta)
    },
  }
  const application = await Server.compose(project.config, {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    secretStore: SecretStore.memory(),
    identity,
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
    runs: Store.memory(),
    model,
  })
  const app = application.builder
  await enableMcp(app)
  const server = Server.listen(application, { port: 0 })
  const url = server.url.origin
  const admin = await adminSession(url, identity)
  const maintainer = await userSession(url, identity, { email: "maintainer@example.test" })
  const other = await userSession(url, identity, { email: "other@example.test" })

  /** Import is the one public route that creates an agent without publishing it. */
  const create = async (draft: { name: string }) => {
    const { spec } = await admin.client.agent.import({
      manifest: { apiVersion: "xone.dev/agent/v1", name: draft.name },
    })
    await admin.client.agent.saveDraft(spec.id, draft)
    await admin.client.agent.maintainers(spec.id, { maintainers: [maintainer.account.id] })
    return spec.id
  }
  const release = async (spec: { published: { name: string }; draft: object }) => {
    const id = await create(spec.published)
    await admin.client.agent.publish(id)
    const saved = await admin.client.agent.saveDraft(id, { ...spec.published, ...spec.draft })
    return { id, revision: saved.revision }
  }
  const agents = {
    intake: await release(intake),
    plain: await release(plain),
    fresh: { id: await create(fresh) },
  }

  return {
    url,
    app,
    identity,
    admin,
    maintainer,
    other,
    agents,
    held,
    requests: scripted.requests,
    create,
    /** Signs the user in the way the sites do, so the request is authenticated by cookie. */
    async browser(user: { account: { email: string }; password: string }) {
      const jar = cookieJar(url)
      await jar.request("/api/auth/login", {
        body: { email: user.account.email, password: user.password },
        origin: url,
      })
      return (body: unknown, origin = url) => jar.request(Api.routes.run.create.path, { body, origin })
    },
    async upload(client: Client.Client, sessionID: string, file: { name: string; type: string }) {
      const body = new Blob(["synthetic receipt, total 42"], { type: file.type })
      return (await client.session.upload(sessionID, body, file.name)).id
    },
    async key(agentID: string) {
      const created = await admin.client.agentKey.create(agentID, { name: "integration" })
      return { token: created.key, client: Client.create({ baseUrl: url, token: created.key }), id: created.info.id }
    },
    async [Symbol.asyncDispose]() {
      server.stop(true)
      await app.close()
      await project[Symbol.asyncDispose]()
    },
  }
}

type World = Awaited<ReturnType<typeof world>>

/** Everything a request may have caused. A refused one leaves it unchanged. */
async function effects(ctx: World) {
  const runs = await ctx.app.engine.store.list(10_000)
  return {
    runs: runs.length,
    sessions: (await ctx.app.engine.store.listSessions({ limit: 200 })).items.length,
    modelCalls: ctx.requests.length,
    toolCalls: runs.reduce((sum, run) => sum + run.toolCalls, 0),
  }
}

async function finish(ctx: World, client: Client.Client, run: Run.Info) {
  await client.run.events(run.id, {
    onEvent(event) {
      if (event.type === "permission.asked") void client.permission.reply(event.request.id, "once")
    },
  })
  return ctx.app.engine.store.get(run.id)
}

/** The system prompt of the latest model call: which definition ran. */
function ran(ctx: World) {
  const system = ctx.requests.at(-1)?.messages.find((message) => message.role === "system")?.content ?? ""
  return [UNPUBLISHED, PUBLISHED, DRAFT].find((marker) => system.includes(marker))
}

async function refuses(ctx: World, send: () => Promise<unknown>, expected: object) {
  const before = await effects(ctx)
  await expect(send()).rejects.toMatchObject(expected)
  expect(await effects(ctx)).toEqual(before)
}

const conflict = (field: string, message = "") => ({
  status: 409,
  fields: [{ path: [field], message: expect.stringContaining(message) }],
})
const invalid = (message: string) => ({
  status: 400,
  message: expect.stringContaining(message),
})
const forbidden = (message: string) => ({
  status: 403,
  message: expect.stringContaining(message),
})

async function mcp(ctx: World, token: string, query = "") {
  let session: string | undefined
  const post = async (body: object) => {
    const response = await fetch(`${ctx.url}${Api.routes.mcp.post.path}${query}`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...(session ? { "mcp-session-id": session } : {}),
      },
      body: JSON.stringify(body),
    })
    session ??= response.headers.get("mcp-session-id") ?? undefined
    const text = await response.text()
    const data = text.split("\n").findLast((line) => line.startsWith("data: "))
    return data ? JSON.parse(data.slice(6)) : text ? JSON.parse(text) : undefined
  }
  await post({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } },
  })
  await post({ jsonrpc: "2.0", method: "notifications/initialized" })
  return {
    async tools() {
      const listed = await post({ jsonrpc: "2.0", id: 2, method: "tools/list" })
      return listed.result.tools as McpEndpoint.Tool[]
    },
    async call(agent: string, task = TASK) {
      const answered = await post({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: McpEndpoint.toolName(agent), arguments: { task } },
      })
      return answered.result as {
        content: { text: string }[]
        isError?: boolean
        structuredContent?: McpEndpoint.RunResult
      }
    },
  }
}

async function refusedByMcp(ctx: World, server: Awaited<ReturnType<typeof mcp>>, agent: string, message: string) {
  const before = await effects(ctx)
  const result = await server.call(agent)
  expect(result.isError).toBe(true)
  expect(result.content[0]!.text).toContain(message)
  expect(await effects(ctx)).toEqual(before)
}

/** Creates one cron and one webhook trigger for the agent and fires both. */
async function fire(ctx: World, agentID: string, inputs?: Record<string, string>) {
  const shared = { taskTemplate: TASK, runAs: ctx.admin.account.id, ...(inputs ? { inputs } : {}) }
  const cron = await ctx.admin.client.trigger.create(agentID, { kind: "cron", schedule: "* * * * *", ...shared })
  const hook = await ctx.admin.client.trigger.create(agentID, { kind: "webhook", ...shared })
  const due = await ctx.app.triggers.runDue(new Date(Date.now() + 120_000))
  const response = await fetch(
    `${ctx.url}${Api.path(Api.routes.trigger.webhook.path, { triggerID: hook.trigger.id })}`,
    {
      method: "POST",
      headers: { "content-type": "application/json", [Trigger.WEBHOOK_SECRET_HEADER]: hook.secret! },
      body: "{}",
    },
  )
  await ctx.admin.client.trigger.remove(agentID, cron.trigger.id)
  await ctx.admin.client.trigger.remove(agentID, hook.trigger.id)
  return { cron: due, webhook: { status: response.status, body: await response.json() } }
}

describe("an agent with nothing published", () => {
  test("is refused to everyone but its maintainers and admins, through every entry point", async () => {
    await using ctx = await world()
    const agentID = ctx.agents.fresh.id
    const key = await ctx.key(agentID)
    const browser = await ctx.browser(ctx.other)
    const before = await effects(ctx)

    await refuses(
      ctx,
      () => ctx.other.client.run.create({ agentID, task: TASK }),
      conflict("agentID", NOTHING_PUBLISHED),
    )
    const cookie = await browser({ agentID, task: TASK })
    expect(cookie.status).toBe(409)
    expect(await cookie.json()).toMatchObject({ error: { code: "conflict", fields: [{ path: ["agentID"] }] } })
    await refuses(ctx, () => key.client.run.create({ task: TASK }), conflict("agentID", NOTHING_PUBLISHED))
    // A version or label does not change the answer to someone who may not run the draft.
    await refuses(ctx, () => key.client.run.create({ task: TASK, version: 1 }), conflict("agentID", NOTHING_PUBLISHED))
    await refuses(
      ctx,
      () => ctx.other.client.run.create({ agentID, task: TASK, draft: true }),
      forbidden("maintainers"),
    )
    await refuses(ctx, () => key.client.run.create({ task: TASK, draft: true }), forbidden("agent drafts"))

    for (const token of [ctx.other.token, key.token]) {
      const server = await mcp(ctx, token, "?session=true")
      expect((await server.tools()).map((tool) => tool.name)).not.toContain("ask_fresh")
      await refusedByMcp(ctx, server, "fresh", NOTHING_PUBLISHED)
    }

    const fired = await fire(ctx, agentID)
    expect(fired.cron.started).toEqual([])
    expect(fired.cron.failed).toEqual([
      expect.objectContaining({ message: expect.stringContaining(NOTHING_PUBLISHED) }),
    ])
    expect(fired.webhook).toMatchObject({
      status: 400,
      body: { error: { code: "bad_request", message: expect.stringContaining(NOTHING_PUBLISHED) } },
    })
    expect(await effects(ctx)).toEqual(before)
  })

  test("is run from its draft by a maintainer or admin, over the API, the sites and MCP", async () => {
    await using ctx = await world()
    const agentID = ctx.agents.fresh.id

    for (const user of [ctx.maintainer, ctx.admin]) {
      const run = await user.client.run.create({ agentID, task: TASK })
      expect((await finish(ctx, user.client, run))?.status).toBe("completed")
      expect(ran(ctx)).toBe(UNPUBLISHED)
    }
    const browser = await ctx.browser(ctx.maintainer)
    const cookie = await browser({ agentID, task: TASK })
    expect(cookie.status).toBe(201)
    await finish(ctx, ctx.maintainer.client, (await cookie.json()) as Run.Info)

    const server = await mcp(ctx, ctx.maintainer.token)
    expect((await server.tools()).find((tool) => tool.name === "ask_fresh")?.description).toBe("Unreleased agent.")
    expect((await server.call("fresh")).structuredContent).toMatchObject({ status: "completed" })
    expect(ran(ctx)).toBe(UNPUBLISHED)
  })
})

describe("the draft receipt and the published reference", () => {
  test("are each accepted only by the target that declares them", async () => {
    await using ctx = await world()
    const { id: agentID, revision } = ctx.agents.intake
    const client = ctx.maintainer.client
    const session = (await client.session.create({ agentID })).id
    const attachments = [await ctx.upload(client, session, PDF)]
    const receipt = { sessionID: session, inputs: { amount: 42 }, attachments }
    const reference = { agentID, inputs: { reference: "REF-0001" } }

    await refuses(ctx, () => client.run.create(receipt), invalid("reference"))
    await refuses(ctx, () => client.run.create({ ...reference, draft: true }), invalid("amount"))

    const draft = await client.run.create({ ...receipt, draft: true, expectedDraftRevision: revision })
    await finish(ctx, client, draft)
    expect(ran(ctx)).toBe(DRAFT)

    const published = await ctx.other.client.run.create(reference)
    await finish(ctx, ctx.other.client, published)
    expect(ran(ctx)).toBe(PUBLISHED)
  })

  test("a stale draft, a foreign file and a wrong file type are refused with typed errors", async () => {
    await using ctx = await world()
    const { id: agentID, revision } = ctx.agents.intake
    const client = ctx.maintainer.client
    const session = (await client.session.create({ agentID })).id
    const elsewhere = (await client.session.create({ agentID })).id
    const theirs = (await ctx.other.client.session.create({ agentID })).id
    const own = [await ctx.upload(client, session, PDF)]
    const stray = [await ctx.upload(client, elsewhere, PDF)]
    const foreign = [await ctx.upload(ctx.other.client, theirs, PDF)]
    const image = [await ctx.upload(client, session, IMAGE)]
    const receipt = { sessionID: session, inputs: { amount: 42 }, attachments: own, draft: true }
    const reference = { sessionID: session, inputs: { reference: "REF-0001" } }

    await refuses(
      ctx,
      () => client.run.create({ ...receipt, expectedDraftRevision: revision - 1 }),
      conflict("expectedDraftRevision"),
    )
    // A revision says nothing about a published version.
    await refuses(ctx, () => client.run.create({ ...reference, expectedDraftRevision: revision }), {
      status: 400,
    })
    for (const attachments of [stray, foreign]) {
      await refuses(ctx, () => client.run.create({ ...receipt, attachments }), invalid("not in this session"))
      await refuses(ctx, () => client.run.create({ ...reference, attachments }), invalid("not in this session"))
    }
    await refuses(ctx, () => client.run.create({ ...reference, attachments: image }), invalid("not accepted"))
    await refuses(ctx, () => client.run.create({ ...receipt, attachments: image }), invalid("not accepted"))
    await refuses(ctx, () => ctx.other.client.run.create(reference), { status: 404 })
  })

  test("a run that omits the revision still runs the current draft", async () => {
    await using ctx = await world()
    const run = await ctx.maintainer.client.run.create({
      agentID: ctx.agents.plain.id,
      inputs: { amount: 1 },
      draft: true,
    })
    await finish(ctx, ctx.maintainer.client, run)
    expect(ran(ctx)).toBe(DRAFT)
  })
})

describe("the transport decides who is asking", () => {
  test("an origin in the payload is ignored, and a forged site origin is refused", async () => {
    await using ctx = await world()
    const agentID = ctx.agents.plain.id
    const browser = await ctx.browser(ctx.maintainer)
    const before = await effects(ctx)

    const forged = await browser({ agentID, task: TASK, draft: true }, "https://studio.example.test")
    expect(forged.status).toBe(403)
    expect(await forged.json()).toMatchObject({ error: { code: "forbidden" } })
    expect(await effects(ctx)).toEqual(before)

    const claim = { agentID, task: TASK, origin: { kind: "chat" }, userID: ctx.admin.account.id, tainted: false }
    const key = await ctx.key(agentID)
    const send = async (token: string) =>
      (await (
        await fetch(`${ctx.url}${Api.routes.run.create.path}`, {
          method: "POST",
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
          body: JSON.stringify(claim),
        })
      ).json()) as Run.Info
    const api = await send(ctx.other.token)
    expect(api).toMatchObject({ origin: { kind: "api" }, userID: ctx.other.account.id })
    await finish(ctx, ctx.other.client, api)
    const byKey = await send(key.token)
    expect(byKey).toMatchObject({ origin: { kind: "agent_key", keyID: key.id }, userID: ctx.admin.account.id })
    await finish(ctx, key.client, byKey)
    const chat = (await (await browser({ agentID, task: TASK })).json()) as Run.Info
    expect(chat.origin).toEqual({ kind: "chat" })
    await finish(ctx, ctx.maintainer.client, chat)
  })

  test("accepted runs through MCP and triggers run the published version", async () => {
    await using ctx = await world()
    const server = await mcp(ctx, ctx.other.token)
    const result = await server.call("plain")
    expect(await ctx.app.engine.store.get(result.structuredContent!.runID)).toMatchObject({ origin: { kind: "mcp" } })
    expect(ran(ctx)).toBe(PUBLISHED)

    const fired = await fire(ctx, ctx.agents.intake.id, { reference: "REF-0001" })
    expect(fired.cron.failed).toEqual([])
    expect(fired.webhook.status).toBe(201)
    for (const id of [fired.cron.started[0]!, (fired.webhook.body as Run.Info).id])
      await ctx.admin.client.run.events(id, { onEvent: () => {} })
    expect(ran(ctx)).toBe(PUBLISHED)
  })
})

describe("the MCP endpoint", () => {
  test("advertises what runs, never the draft", async () => {
    await using ctx = await world()
    const key = await ctx.key(ctx.agents.plain.id)

    for (const token of [ctx.other.token, ctx.maintainer.token, ctx.admin.token, key.token]) {
      const tools = await (await mcp(ctx, token)).tools()
      expect(tools.find((tool) => tool.name === "ask_plain")?.description).toBe("Published description.")
      expect(JSON.stringify(tools)).not.toContain("Secret draft")
      expect(JSON.stringify(tools)).not.toContain("Draft intake")
    }

    // A draft that hides or renames nothing about the release cannot take it off the list either.
    await ctx.admin.client.agent.saveDraft(ctx.agents.plain.id, { ...plain.draft, description: "", mode: "subagent" })
    const tools = await (await mcp(ctx, ctx.other.token)).tools()
    expect(tools.map((tool) => tool.name).toSorted()).toEqual(["ask_intake", "ask_plain"])
  })

  test("checks input like every other entry point, and leaves no empty session behind", async () => {
    await using ctx = await world()
    for (const query of ["", "?session=true"]) {
      const server = await mcp(ctx, ctx.other.token, query)
      // The published intake needs a reference field, which a task-only tool call cannot give.
      await refusedByMcp(ctx, server, "intake", "inputs:")
    }
  })

  test("continues its mapped session, and starts another when that one was deleted", async () => {
    await using ctx = await world()
    const server = await mcp(ctx, ctx.other.token, "?session=true")
    const first = (await server.call("plain")).structuredContent!
    const second = (await server.call("plain")).structuredContent!
    expect(second.sessionID).toBe(first.sessionID!)
    await ctx.other.client.session.remove(first.sessionID!)
    const third = (await server.call("plain")).structuredContent!
    expect(third).toMatchObject({ status: "completed" })
    expect(third.sessionID).not.toBe(first.sessionID)
  })
})

describe("a continued session", () => {
  test("keeps its pins when the label moves, and refuses a request naming another version", async () => {
    await using ctx = await world()
    const agentID = ctx.agents.plain.id
    const client = ctx.other.client
    const first = await client.run.create({ agentID, task: TASK })
    await finish(ctx, client, first)
    const sessionID = first.sessionID ?? (await client.session.create({ agentID })).id
    if (!first.sessionID) await finish(ctx, client, await client.run.create({ sessionID, task: TASK }))

    await ctx.admin.client.agent.saveDraft(agentID, { ...plain.published, prompt: "VERSION-TWO" })
    await ctx.admin.client.agent.publish(agentID)

    await refuses(ctx, () => client.run.create({ sessionID, task: TASK, version: 2 }), conflict("version", "version 1"))
    await refuses(
      ctx,
      () => client.run.create({ sessionID, task: TASK, label: "production" }),
      conflict("label", "version 1"),
    )
    await refuses(ctx, () => client.run.create({ sessionID, task: TASK, label: "missing" }), conflict("label"))
    for (const named of [{}, { version: 1 }]) {
      await finish(ctx, client, await client.run.create({ sessionID, task: TASK, ...named }))
      expect(ran(ctx)).toBe(PUBLISHED)
    }
  })

  test("uses the agent the conversation was transferred to", async () => {
    await using ctx = await world([
      { calls: [{ name: "task", arguments: { agent: "helper", description: "d", prompt: "p", mode: "handoff" } }] },
      ...Array.from({ length: 8 }, () => ({ text: "Done." })),
    ])
    const helper = await ctx.admin.client.agent.create({ name: "helper", prompt: PUBLISHED, mode: "all" })
    const router = await ctx.admin.client.agent.create({ name: "router", prompt: "ROUTER", subagents: [helper.id] })
    const client = ctx.other.client
    const sessionID = (await client.session.create({ agentID: router.id })).id
    await finish(ctx, client, await client.run.create({ sessionID, task: TASK }))

    // Rights, pins and input are all those of the agent that now holds the conversation.
    await refuses(ctx, () => client.run.create({ sessionID, task: TASK, draft: true }), forbidden("maintainers"))
    await refuses(ctx, () => client.run.create({ sessionID, task: TASK, agentID: router.id }), invalid("uses agent"))
    const next = await client.run.create({ sessionID, task: TASK, version: 1 })
    expect(next.agentID).toBe(helper.id)
    await finish(ctx, client, next)
    expect(ran(ctx)).toBe(PUBLISHED)
  })

  test("queues nothing from a refused request while its run is going", async () => {
    await using ctx = await world()
    const agentID = ctx.agents.plain.id
    const client = ctx.other.client
    const sessionID = (await client.session.create({ agentID })).id
    const theirs = (await ctx.maintainer.client.session.create({ agentID })).id
    const foreign = [await ctx.upload(ctx.maintainer.client, theirs, PDF)]
    const gate = Promise.withResolvers<void>()
    ctx.held.gate = gate.promise
    const running = await client.run.create({ sessionID, task: TASK })
    const task = "REFUSED-TEXT"

    await expect(client.run.create({ sessionID, task, version: 9 })).rejects.toMatchObject(conflict("version"))
    await expect(client.run.create({ sessionID, task, draft: true })).rejects.toMatchObject(forbidden("maintainers"))
    await expect(client.run.create({ sessionID, task, attachments: foreign })).rejects.toMatchObject(
      invalid("not in this session"),
    )

    gate.resolve()
    await finish(ctx, client, running)
    expect((await ctx.app.engine.store.list()).length).toBe(1)
    expect(JSON.stringify(ctx.requests)).not.toContain(task)
  })

  test("a request joining a running session with a selector, structured inputs or files is refused", async () => {
    await using ctx = await world()
    const { client } = ctx.maintainer
    const gate = Promise.withResolvers<void>()
    ctx.held.gate = gate.promise
    const inputs = { reference: "REF-1" }
    const plainSession = (await client.session.create({ agentID: ctx.agents.plain.id })).id
    const intakeSession = (await client.session.create({ agentID: ctx.agents.intake.id })).id
    const attachments = [await ctx.upload(client, intakeSession, PDF)]
    const running = [
      await client.run.create({ sessionID: plainSession, task: TASK }),
      await client.run.create({ sessionID: intakeSession, task: TASK, inputs }),
    ]
    const task = "REFUSED-TEXT"

    // The caller may make each of these; only the run still going is in the way.
    for (const request of [
      { sessionID: plainSession, version: 1 },
      { sessionID: plainSession, draft: true, inputs: { amount: 1 } },
      { sessionID: intakeSession, inputs },
      { sessionID: intakeSession, inputs, attachments },
    ])
      await expect(client.run.create({ task, ...request })).rejects.toMatchObject(invalid("only be plain text"))
    const joined = await client.run.create({ sessionID: plainSession, task: "QUEUED-TEXT" })
    expect(joined.id).toBe(running[0]!.id)

    gate.resolve()
    for (const run of running) await finish(ctx, client, run)
    expect((await ctx.app.engine.store.list()).length).toBe(2)
    expect(JSON.stringify(ctx.requests)).not.toContain(task)
    expect(JSON.stringify(ctx.requests)).toContain("QUEUED-TEXT")
  })
})

describe("a trigger continuing a session", () => {
  const trigger = (runAs: string) =>
    ({ transport: "cron", triggerID: "trg_00000000-0000-7000-8000-000000000000", runAs }) as const
  const notFound = { name: "SessionNotFoundError", message: "No session with that ID" }

  /** Admission only reads, so a refusal or an acceptance leaves no trace. */
  const admit = (ctx: World, runAs: string, request: Parameters<World["app"]["admitRun"]>[1]) =>
    ctx.app.admitRun(trigger(runAs), request)

  test("accepts only its runAs user's own session, with no admin override", async () => {
    await using ctx = await world()
    const agentID = ctx.agents.plain.id
    const sessionID = (await ctx.other.client.session.create({ agentID })).id
    const ownerless = (await ctx.app.engine.createSession({ agentID })).id
    const before = await effects(ctx)

    const admitted = await admit(ctx, ctx.other.account.id, { sessionID, task: TASK })
    expect(admitted.start).toMatchObject({ sessionID, agentID, userID: ctx.other.account.id })
    for (const runAs of [ctx.maintainer.account.id, ctx.admin.account.id])
      await expect(admit(ctx, runAs, { sessionID, task: TASK })).rejects.toMatchObject(notFound)
    // An ID cannot be probed: whatever else is wrong with the request, the answer is the same.
    for (const id of [sessionID, ownerless, "ses_00000000-0000-7000-8000-000000000000"])
      await expect(
        admit(ctx, ctx.admin.account.id, { sessionID: id, agentID: ctx.agents.intake.id, task: TASK }),
      ).rejects.toMatchObject(notFound)
    expect(await effects(ctx)).toEqual(before)
  })

  test("is refused once the runAs account is disabled", async () => {
    await using ctx = await world()
    const sessionID = (await ctx.other.client.session.create({ agentID: ctx.agents.plain.id })).id
    await ctx.admin.client.user.update(ctx.other.account.id, { disabled: true })
    await expect(admit(ctx, ctx.other.account.id, { sessionID, task: TASK })).rejects.toMatchObject(notFound)
  })

  test("is refused once the runAs user left the workspace, or it was archived", async () => {
    await using ctx = await world()
    const settings = await ctx.admin.client.settings.get()
    await ctx.admin.client.settings.update({ ...settings, workspaces: { enforce: true } })
    const finance = await ctx.admin.client.workspace.create({ name: "Finance", slug: "finance" })
    const members = (ids: (typeof ctx.other.account.id)[]) =>
      ctx.admin.client.workspace.setMembers(finance.id, {
        members: [
          { userID: ctx.admin.account.id, role: "admin" },
          ...ids.map((userID) => ({ userID, role: "builder" as const })),
        ],
      })
    await members([ctx.other.account.id])
    const agent = await ctx.admin.client.agent.create({ name: "ledger", prompt: PUBLISHED })
    await ctx.app.workspaces.place("agent", agent.id, finance.id)
    const sessionID = (await ctx.other.client.session.create({ agentID: agent.id })).id
    const own = (await ctx.admin.client.session.create({ agentID: agent.id })).id

    await admit(ctx, ctx.other.account.id, { sessionID, task: TASK })
    await members([])
    await expect(admit(ctx, ctx.other.account.id, { sessionID, task: TASK })).rejects.toMatchObject(notFound)

    await members([ctx.other.account.id])
    await admit(ctx, ctx.admin.account.id, { sessionID: own, task: TASK })
    await ctx.admin.client.workspace.archive(finance.id)
    await expect(admit(ctx, ctx.other.account.id, { sessionID, task: TASK })).rejects.toMatchObject(notFound)
    await expect(admit(ctx, ctx.admin.account.id, { sessionID: own, task: TASK })).rejects.toMatchObject(notFound)
  })

  test("follows the session to the agent it was transferred to, and checks that agent's workspace", async () => {
    await using ctx = await world([
      { calls: [{ name: "task", arguments: { agent: "helper", description: "d", prompt: "p", mode: "handoff" } }] },
      ...Array.from({ length: 4 }, () => ({ text: "Done." })),
    ])
    const helper = await ctx.admin.client.agent.create({ name: "helper", prompt: PUBLISHED, mode: "all" })
    const router = await ctx.admin.client.agent.create({ name: "router", prompt: "ROUTER", subagents: [helper.id] })
    const client = ctx.other.client
    const sessionID = (await client.session.create({ agentID: router.id })).id
    await finish(ctx, client, await client.run.create({ sessionID, task: TASK }))
    const runAs = ctx.other.account.id

    expect((await admit(ctx, runAs, { sessionID, task: TASK })).start.agentID).toBe(helper.id)
    await expect(admit(ctx, runAs, { sessionID, task: TASK, agentID: router.id })).rejects.toMatchObject({
      name: "ConflictError",
      message: expect.stringContaining("uses agent"),
    })

    const settings = await ctx.admin.client.settings.get()
    await ctx.admin.client.settings.update({ ...settings, workspaces: { enforce: true } })
    const finance = await ctx.admin.client.workspace.create({ name: "Finance", slug: "finance" })
    await ctx.app.workspaces.place("agent", helper.id, finance.id)
    await expect(admit(ctx, runAs, { sessionID, task: TASK })).rejects.toMatchObject(notFound)
  })

  test("keeps the session's pinned version", async () => {
    await using ctx = await world()
    const agentID = ctx.agents.plain.id
    const client = ctx.other.client
    const sessionID = (await client.session.create({ agentID })).id
    await finish(ctx, client, await client.run.create({ sessionID, task: TASK }))
    await ctx.admin.client.agent.saveDraft(agentID, { ...plain.published, prompt: "VERSION-TWO" })
    await ctx.admin.client.agent.publish(agentID)
    const runAs = ctx.other.account.id

    await expect(admit(ctx, runAs, { sessionID, task: TASK, version: 2 })).rejects.toMatchObject({
      name: "SelectorConflictError",
    })
    const admitted = await admit(ctx, runAs, { sessionID, task: TASK })
    expect(admitted.agent?.target).toMatchObject({ kind: "version", version: 1 })
  })

  test("an agent API key may still not name a session", async () => {
    await using ctx = await world()
    const agentID = ctx.agents.plain.id
    const key = await ctx.key(agentID)
    const sessionID = (await ctx.admin.client.session.create({ agentID })).id
    await refuses(ctx, () => key.client.run.create({ sessionID, task: TASK }), forbidden("only start new runs"))
  })
})
