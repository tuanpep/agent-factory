import { afterEach, describe, expect, test } from "bun:test"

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

async function setup() {
  const project = await tmpProject()
  cleanup.push(() => project[Symbol.asyncDispose]())
  const identity = IdentityStore.memory()
  const files = FileStore.memory()
  const model = ScriptedModel.create([{ text: "One." }])
  const application = await Server.compose(project.config, {
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    secretStore: SecretStore.memory(),
    identity,
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: false }),
    runs: Store.memory(),
    model: model.model,
  })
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
  const agent = await application.builder.agents.create(AgentSpec.Input.parse({ name: "assistant" }), admin.account)
  if (!("spec" in agent)) throw new Error("The test agent did not compile")
  const agentID = agent.spec.id

  /** Starts a run with these headers and answers with the run span exported for it. */
  async function run(headers: Record<string, string>) {
    const response = await fetch(`${server.url.origin}/api/runs`, {
      method: "POST",
      headers: { authorization: `Bearer ${admin.token}`, "content-type": "application/json", ...headers },
      body: JSON.stringify({ task: "hi", agentID }),
    })
    expect(response.status).toBe(201)
    const { id } = (await response.json()) as { id: string }
    await admin.client.run.events(id, { onEvent: () => {} })
    await telemetry.flush()
    const spans = exports.flatMap((entry) =>
      (JSON.parse(entry.body) as { resourceSpans: { scopeSpans: { spans: Span[] }[] }[] }).resourceSpans.flatMap(
        (resource) => resource.scopeSpans.flatMap((scope) => scope.spans),
      ),
    )
    const root = spans.find((span) => span.name === "invoke_agent" && span.traceId === id.slice(4).replaceAll("-", ""))
    return { id, root: root! }
  }

  return { run, exports, model }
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
  expect(JSON.stringify(ctx.model.requests)).not.toContain(TRACE)
})

test("an invalid traceparent starts the run without a link", async () => {
  const ctx = await setup()
  const { root } = await ctx.run({ traceparent: `00-${"0".repeat(32)}-${SPAN}-01` })
  expect(root.links).toBeUndefined()
})
