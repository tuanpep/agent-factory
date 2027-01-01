import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client"
import { TasksClientExtension } from "@modelcontextprotocol/client/ext/tasks"
import { afterEach, describe, expect, test } from "bun:test"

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
import { AgentSpec } from "@xone/contracts/agent-spec"

import { tmpProject } from "../../../packages/agent/test/lib/project"
import { Server } from "../src/server"
import { Telemetry } from "../src/telemetry"
import { TraceContext } from "../src/trace-context"
import { adminSession } from "./lib/client"
import { enableMcp } from "./lib/mcp"

const TRACE = "4bf92f3577b34da6a3ce929d0e0e4736"
const SPAN = "00f067aa0ba902b7"
const HEADER = `00-${TRACE}-${SPAN}-01`

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  for (const stop of cleanup.splice(0).reverse()) await stop()
})

describe("traceparent", () => {
  test.each([HEADER, `00-${TRACE}-${SPAN}-00`, `01-${TRACE}-${SPAN}-01`, `cc-${TRACE}-${SPAN}-01-more-fields`])(
    "reads %s",
    (header) => {
      expect(TraceContext.parse(header)).toEqual({ traceId: TRACE, spanId: SPAN })
    },
  )

  test.each([
    undefined,
    "",
    "nonsense",
    `ff-${TRACE}-${SPAN}-01`,
    `00-${TRACE}-${SPAN}-01-extra`,
    `00-${TRACE}-${SPAN}`,
    `00-${TRACE.toUpperCase()}-${SPAN}-01`,
    `00-${"0".repeat(32)}-${SPAN}-01`,
    `00-${TRACE}-${"0".repeat(16)}-01`,
    `00-${TRACE.slice(1)}-${SPAN}-01`,
    `00-${TRACE}-${SPAN}-1`,
    `01-${TRACE}-${SPAN}-01more`,
    `${HEADER}, ${HEADER}`,
  ])("ignores %j", (header) => {
    expect(TraceContext.parse(header)).toBeUndefined()
  })
})

interface Span {
  traceId: string
  spanId: string
  parentSpanId?: string
  name: string
  links?: { traceId: string; spanId: string }[]
}

const spansOf = (exports: { body: string }[]) =>
  exports.flatMap((entry) =>
    (JSON.parse(entry.body) as { resourceSpans: { scopeSpans: { spans: Span[] }[] }[] }).resourceSpans.flatMap(
      (resource) => resource.scopeSpans.flatMap((scope) => scope.spans),
    ),
  )

/** Answers every request the same way. */
const answering: Model.Info = {
  id: "scripted",
  generate: (request, ...rest) => ScriptedModel.create([{ text: "One." }]).model.generate(request, ...rest),
}

/** The first process takes one step, so there is a checkpoint, and then hangs. */
function hanging() {
  const stuck = Promise.withResolvers<void>()
  // One step that waits for no one, so there is a checkpoint to take over from.
  const first = ScriptedModel.create([{ calls: [{ name: "no_such_tool", arguments: {} }] }])
  let calls = 0
  const model: Model.Info = {
    id: "scripted",
    generate: (request, ...rest) =>
      calls++ ? (stuck.resolve(), new Promise<never>(() => {})) : first.model.generate(request, ...rest),
  }
  return { model, stuck: stuck.promise }
}

async function setup(options: { model?: Model.Info; runs?: (store: Store.Store) => Store.Store } = {}) {
  const project = await tmpProject()
  cleanup.push(() => project[Symbol.asyncDispose]())
  const identity = IdentityStore.memory()
  const files = FileStore.memory()
  const requests: Model.Request[] = []
  const inner = options.model ?? answering
  const model: Model.Info = {
    id: inner.id,
    generate: (request, ...rest) => {
      requests.push({ ...request, messages: structuredClone(request.messages), signal: undefined })
      return inner.generate(request, ...rest)
    },
  }
  const runs = Store.memory()
  const shared = {
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    secretStore: SecretStore.memory(),
    identity,
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: false }),
  }
  const application = await Server.compose(project.config, {
    newInstallMode: "observe",
    ...shared,
    runs: options.runs?.(runs) ?? runs,
    model,
  })
  await enableMcp(application.builder)
  const exports: { headers: Headers; body: string }[] = []
  const collector = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      exports.push({ headers: request.headers, body: await request.text() })
      return Response.json({})
    },
  })
  const telemetry = Telemetry.start(application.builder.engine, { endpoint: `${collector.url.origin}/v1/traces` })
  const server = Server.listen(application, { port: 0 })
  cleanup.push(
    () => collector.stop(true),
    () => application.builder.close(),
    () => telemetry.close(),
    () => server.stop(true),
  )
  const admin = await adminSession(server.url.origin, identity)
  const agent = await application.builder.agents.create(
    AgentSpec.Input.parse({ name: "assistant", description: "Helps." }),
    admin.account,
  )
  if (!("spec" in agent)) throw new Error("The test agent did not compile")
  const agentID = agent.spec.id
  await admin.client.agent.publish(agentID)
  const settings = await admin.client.settings.get()
  await admin.client.settings.update({ ...settings, a2aServer: { enabled: true } })

  /** The run spans exported for a run, once it has ended. */
  async function rootOf(id: string, flush = () => telemetry.flush()) {
    await admin.client.run.events(id, { onEvent: () => {} })
    await flush()
    return spansOf(exports).find(
      (span) => span.name === "invoke_agent" && span.traceId === id.slice(4).replaceAll("-", ""),
    )!
  }

  /** The caller spans recorded on a run's `run.started`. */
  async function linkOf(id: string) {
    await admin.client.run.events(id, { onEvent: () => {} })
    const events = await application.builder.engine.store.events(id)
    return events.flatMap((event) => (event.type === "run.started" ? [event.traceLink] : []))
  }

  /** Starts a task over A2A and answers with its run ID. */
  async function a2a(headers: Record<string, string>, token = admin.token) {
    const response = await fetch(`${server.url.origin}/api/a2a/${agentID}`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        "a2a-version": "1.0",
        ...headers,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "SendMessage",
        params: {
          message: { messageId: crypto.randomUUID(), role: "ROLE_USER", parts: [{ text: "hi" }] },
          configuration: { returnImmediately: true },
        },
      }),
    })
    const answer = (await response.json()) as { result: { task: { id: string } } }
    return answer.result.task.id
  }

  /** A second server process on the same stored data, with its own telemetry. */
  async function replica() {
    const other = await Server.compose(project.config, { newInstallMode: "observe", ...shared, runs, model: answering })
    const exporter = Telemetry.start(other.builder.engine, { endpoint: `${collector.url.origin}/v1/traces` })
    cleanup.push(
      () => other.builder.close(),
      () => exporter.close(),
    )
    return { engine: other.builder.engine, flush: () => exporter.flush() }
  }

  /** Starts a run with these headers and answers with the run span exported for it. */
  async function run(headers: Record<string, string>) {
    const response = await fetch(`${server.url.origin}/api/runs`, {
      method: "POST",
      headers: { authorization: `Bearer ${admin.token}`, "content-type": "application/json", ...headers },
      body: JSON.stringify({ task: "hi", agentID }),
    })
    expect(response.status).toBe(201)
    const { id } = (await response.json()) as { id: string }
    return { id, root: await rootOf(id) }
  }

  return {
    run,
    a2a,
    linkOf,
    rootOf,
    replica,
    exports,
    requests,
    admin,
    agentID,
    builder: application.builder,
    url: `${server.url.origin}/api/mcp`,
  }
}

test("the run span links the caller's span and keeps the run's own trace", async () => {
  const ctx = await setup()
  const { root } = await ctx.run({ traceparent: HEADER, tracestate: "vendor=secret-state" })

  expect(root.links).toEqual([{ traceId: TRACE, spanId: SPAN }])
  expect(root.parentSpanId).toBeUndefined()
  expect(root.traceId).not.toBe(TRACE)
  for (const sent of ctx.exports) {
    expect(sent.headers.get("traceparent")).toBeNull()
    expect(sent.body).not.toContain("secret-state")
  }
  expect(JSON.stringify(ctx.requests)).not.toContain(TRACE)
})

test("an invalid traceparent starts the run without a link", async () => {
  const ctx = await setup()
  const { root } = await ctx.run({ traceparent: `00-${"0".repeat(32)}-${SPAN}-01` })
  expect(root.links).toBeUndefined()
})

const LINK = { traceId: TRACE, spanId: SPAN }
const OTHER = `00-${TRACE}-b7ad6b7169203331-01`
const BAD = `00-${"0".repeat(32)}-${SPAN}-01`

type Ctx = Awaited<ReturnType<typeof setup>>

/** What a caller sends, and the link it must leave. */
const callers: [string, { header?: string; meta?: unknown }, typeof LINK | undefined][] = [
  ["the header", { header: HEADER }, LINK],
  ["_meta over the header", { meta: HEADER, header: OTHER }, LINK],
  ["the header when _meta is invalid", { meta: 42, header: HEADER }, LINK],
  ["nothing", {}, undefined],
  ["invalid values", { meta: BAD, header: "nonsense" }, undefined],
]

const metaOf = (meta: unknown) => (meta === undefined ? {} : { _meta: { traceparent: meta } })
const headerOf = (header: string | undefined): Record<string, string> => (header ? { traceparent: header } : {})

/** One MCP session of revision 2025-06-18, spoken by hand so each request carries its own header. */
async function session(ctx: Ctx, token: string, query = "") {
  const headers: Record<string, string> = {
    authorization: `Bearer ${token}`,
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
  }
  const rpc = async (method: string, params: object, extra: Record<string, string> = {}) => {
    const response = await fetch(`${ctx.url}${query}`, {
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
    const data = text.startsWith("{")
      ? [text]
      : text.split("\n").flatMap((line) => line.match(/^data: (.+)/)?.[1] ?? [])
    return data.length ? JSON.parse(data.at(-1)!).result : undefined
  }
  await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } })
  await rpc("notifications/initialized", {})
  return rpc
}

/** A 2026-07-28 client, whose requests all carry this header. */
async function stateless(ctx: Ctx, token: string, header: string | undefined, tasks?: TasksClientExtension) {
  const client = new Client(
    { name: "test", version: "1" },
    {
      versionNegotiation: { mode: "auto" },
      capabilities: {},
      ...(tasks ? { extensions: [tasks] } : {}),
    },
  )
  await client.connect(
    new StreamableHTTPClientTransport(new URL(ctx.url), {
      requestInit: { headers: { authorization: `Bearer ${token}`, ...headerOf(header) } },
    }),
  )
  cleanup.push(() => client.close())
  return client
}

const call = (meta: unknown) => ({ name: "ask_assistant", arguments: { task: "hi" }, ...metaOf(meta) })

test("an A2A task links the caller's span from the header, ignoring an invalid one", async () => {
  const ctx = await setup()
  expect(await ctx.linkOf(await ctx.a2a({ traceparent: HEADER }))).toEqual([LINK])
  expect(await ctx.linkOf(await ctx.a2a({ traceparent: BAD }))).toEqual([undefined])
  expect(await ctx.linkOf(await ctx.a2a({}))).toEqual([undefined])
})

describe.each(callers)("an MCP caller sending %s", (_, sent, link) => {
  test("on a session call, with and without a task", async () => {
    const ctx = await setup()
    for (const query of ["", "?session=true"]) {
      const rpc = await session(ctx, ctx.admin.token, query)
      const result = await rpc("tools/call", call(sent.meta), headerOf(sent.header))
      expect(result.structuredContent.status).toBe("completed")
      expect(await ctx.linkOf(result.structuredContent.runID)).toEqual([link])
    }
    const rpc = await session(ctx, ctx.admin.token)
    const created = await rpc("tools/call", { ...call(sent.meta), task: {} }, headerOf(sent.header))
    expect(await ctx.linkOf(created.task.taskId)).toEqual([link])
  })

  test("on a stateless call", async () => {
    const ctx = await setup()
    const client = await stateless(ctx, ctx.admin.token, sent.header)
    const result = await client.callTool(call(sent.meta))
    const { runID } = result.structuredContent as { runID: string }
    expect(await ctx.linkOf(runID)).toEqual([link])
  })

  test("on a stateless task", async () => {
    const ctx = await setup()
    const tasks = new TasksClientExtension()
    await stateless(ctx, ctx.admin.token, sent.header, tasks)
    const outcome = await tasks.callTool(call(sent.meta))
    if (!("task" in outcome)) throw new Error("No task was created")
    await tasks.waitFor(outcome.task.taskId)
    const { items } = await ctx.admin.client.run.list()
    expect(items).toHaveLength(1)
    expect(await ctx.linkOf(items[0]!.id)).toEqual([link])
  })

  test("on a bound agent key's call", async () => {
    const ctx = await setup()
    const key = await ctx.admin.client.agentKey.create(ctx.agentID, { name: "Bound" })
    await ctx.admin.client.integration.create(ctx.agentID, {
      name: "orchestrator",
      caller: { kind: "agent_key", keyID: key.info.id },
      version: 1,
    })
    const rpc = await session(ctx, key.key)
    const client = await stateless(ctx, key.key, sent.header)
    const [tool] = (await rpc("tools/list", {})).tools as { name: string }[]
    const bound = (requestID: string) => ({
      name: tool!.name,
      arguments: { task: "hi", requestID },
      ...metaOf(sent.meta),
    })
    const first = await rpc("tools/call", bound("one"), headerOf(sent.header))
    const second = await client.callTool(bound("two"))
    for (const result of [first, second]) {
      const { runID } = result.structuredContent as { runID: string }
      expect(await ctx.linkOf(runID)).toEqual([link])
    }
  })
})

test("a run recovered by a second engine exports its span with the link", async () => {
  const { model, stuck } = hanging()
  let dead = false
  const ctx = await setup({
    model,
    // The first process stops renewing its lease and, once dead, hears nothing more about the run.
    runs: (store) => ({
      ...store,
      heartbeat: (owner) => store.heartbeat(owner, 0),
      watch: (listener) => store.watch((signal) => void (dead || listener(signal))),
      events: (runID, after) => (dead ? Promise.resolve([]) : store.events(runID, after)),
    }),
  })
  const other = await ctx.replica()
  const id = await ctx.a2a({ traceparent: HEADER })
  await stuck
  dead = true

  expect(await other.engine.recover({ resume: true })).toMatchObject({ resumed: [id] })
  const ended = Promise.withResolvers<void>()
  const stop = await other.engine.subscribe(id, 0, (event) => {
    if (event.type === "run.finished") ended.resolve()
  })
  await ended.promise
  stop()
  await other.flush()
  expect(spansOf(ctx.exports).find((span) => span.name === "invoke_agent")?.links).toEqual([LINK])
})
