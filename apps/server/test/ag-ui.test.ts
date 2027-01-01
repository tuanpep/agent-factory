import { afterEach, expect, test } from "bun:test"

import { EventSchemas } from "@ag-ui/core/schemas"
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
import { AgUi } from "@xone/contracts/ag-ui"
import type { Event } from "@xone/contracts/event"
import type { Wait } from "@xone/contracts/wait"
import { AgentSpec } from "@xone/contracts/agent-spec"

import { tmpProject } from "../../../packages/agent/test/lib/project"
import { Server } from "../src/server"
import { adminSession, userSession } from "./lib/client"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((stop) => stop()))
})

async function setup(script: ScriptedModel.Reply[], model?: Model.Info) {
  const project = await tmpProject()
  cleanup.push(() => project[Symbol.asyncDispose]())
  const identity = IdentityStore.memory()
  const files = FileStore.memory()
  const application = await Server.compose(project.config, {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    secretStore: SecretStore.memory(),
    identity,
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
    runs: Store.memory(),
    model: model ?? ScriptedModel.create(script).model,
  })
  const server = Server.listen(application, { port: 0 })
  cleanup.push(
    () => server.stop(true),
    () => application.builder.close(),
  )
  const admin = await adminSession(server.url.origin, identity)
  const toolbox = await admin.client.toolbox.create({
    name: "core",
    description: "Core tools.",
    prefix: "core",
    sources: [{ type: "native", tools: ["write_file"] }],
  })
  const published = await admin.client.toolbox.publish(toolbox.id, {})
  if (published.publishedVersion === null) throw new Error("The core toolbox was not published")
  const agent = await application.builder.agents.create(
    AgentSpec.Input.parse({
      name: "assistant",
      tools: [{ toolbox: toolbox.id, version: published.publishedVersion }],
    }),
    admin.account,
  )
  if (!("spec" in agent)) throw new Error("The test agent did not compile")
  return { url: server.url.origin, identity, client: admin.client, token: admin.token, agentID: agent.spec.id }
}

test("Chat's AG-UI stream starts with RUN_STARTED and carries the native facts", async () => {
  const ctx = await setup([{ text: "Hello." }])
  const run = await ctx.client.run.create({ task: "hi", agentID: ctx.agentID })
  const frames: AgUi.Frame[] = []
  await ctx.client.run.agUi(run.id, { onEvent: (frame) => frames.push(frame) })
  expect(frames[0]?.event).toMatchObject({ type: "RUN_STARTED", runId: run.id, protocolVersion: "1.0" })
  expect(AgUi.facts(frames.map((frame) => frame.event)).at(-1)).toMatchObject({
    type: "run.finished",
    status: "completed",
  })
  expect(frames.at(-1)?.event.type).toBe("RUN_FINISHED")
  expect(frames.filter((frame) => frame.seq !== undefined).map((frame) => frame.seq)).toEqual(
    frames.filter((frame) => frame.seq !== undefined).map((_, index) => index + 1),
  )
})

test("an interrupt ends the AG-UI stream and a reply resumes the same run", async () => {
  const ctx = await setup([
    { text: "Writing.", calls: [{ name: "write_file", arguments: { filename: "note.txt", content: "hi" } }] },
    { text: "Done." },
  ])
  const run = await ctx.client.run.create({ task: "write", agentID: ctx.agentID })
  const first: AgUi.Frame[] = []
  await ctx.client.run.agUi(run.id, { onEvent: (frame) => first.push(frame) })
  // Parsed before matching: Bun's `toMatchObject` writes the asymmetric matchers into what it matched.
  first.forEach((frame) => EventSchemas.parse(frame.event))
  const interrupt = first.find((frame) => frame.event.type === "RUN_FINISHED")?.event
  expect(interrupt).toMatchObject({
    type: "RUN_FINISHED",
    outcome: {
      type: "interrupt",
      interrupts: [
        {
          reason: "tool_call",
          expiresAt: expect.any(String),
          responseSchema: { properties: { action: { enum: ["once", "always", "reject"] } }, required: ["action"] },
        },
      ],
    },
  })
  expect(first.map((frame) => frame.event.type).slice(-3)).toEqual([
    "STATE_SNAPSHOT",
    "MESSAGES_SNAPSHOT",
    "RUN_FINISHED",
  ])
  expect((await ctx.client.run.get(run.id)).status).toBe("running")
  const asked = AgUi.facts(first.map((frame) => frame.event)).find((event) => event.type === "permission.asked")
  if (asked?.type !== "permission.asked") throw new Error("The run did not ask")
  await ctx.client.permission.reply(asked.request.id, "once")
  const after = first.findLast((frame) => frame.seq !== undefined)?.seq ?? 0
  const rest: AgUi.Frame[] = []
  await ctx.client.run.agUi(run.id, { after, onEvent: (frame) => rest.push(frame) })
  expect(AgUi.facts(rest.map((frame) => frame.event)).some((event) => event.type === "permission.replied")).toBe(true)
  expect((await ctx.client.run.get(run.id)).status).toBe("completed")
  expect(rest.at(-1)?.event).toMatchObject({ type: "RUN_FINISHED", outcome: { type: "success" } })
  // Once answered, a replay from the start no longer stops at the interrupt.
  const replay: AgUi.Frame[] = []
  await ctx.client.run.agUi(run.id, { onEvent: (frame) => replay.push(frame) })
  expect(replay.at(-1)?.event).toMatchObject({ type: "RUN_FINISHED", outcome: { type: "success" } })
  replay.forEach((frame) => EventSchemas.parse(frame.event))
})

test("a question is an input_required interrupt with the answer's schema", async () => {
  const ctx = await setup([
    { calls: [{ name: "ask_user", arguments: { question: "Which colour?", choices: ["red", "blue"] } }] },
    { text: "Done." },
  ])
  const run = await ctx.client.run.create({ task: "ask", agentID: ctx.agentID })
  const frames: AgUi.Frame[] = []
  await ctx.client.run.agUi(run.id, { onEvent: (frame) => frames.push(frame) })
  frames.forEach((frame) => EventSchemas.parse(frame.event))
  const asked = AgUi.facts(frames.map((frame) => frame.event)).find((event) => event.type === "input.requested")
  if (asked?.type !== "input.requested") throw new Error("The run did not ask")
  expect(frames.at(-1)?.event).toMatchObject({
    outcome: {
      type: "interrupt",
      interrupts: [
        {
          id: asked.request.id,
          reason: "input_required",
          message: "Which colour?",
          expiresAt: expect.any(String),
          responseSchema: {
            required: ["action", "data"],
            properties: { action: { enum: ["answer"] }, data: { required: ["answer"] } },
          },
        },
      ],
    },
  })
  await ctx.client.wait.reply(asked.request.id, { action: "answer", data: { answer: "red" } })
  const after = frames.findLast((frame) => frame.seq !== undefined)?.seq ?? 0
  await ctx.client.run.agUi(run.id, { after, onEvent: () => undefined })
  expect((await ctx.client.run.get(run.id)).status).toBe("completed")
})

const run = { id: "run_1", task: "write", agent: "assistant", model: "test", sessionID: null, parentRunID: null }
const base = { runID: run.id, time: "2026-12-29T00:00:00.000Z" }
const started: Event.Info = { ...base, seq: 1, type: "run.started", task: "write", agent: "assistant", model: "test" }

const called = (seq: number, callID: string): Event.Info => ({
  ...base,
  seq,
  type: "tool.called",
  step: 1,
  callID,
  tool: "lookup",
  arguments: "{}",
})

const connect = (seq: number, id: string, callID: string): Event.Info => ({
  ...base,
  seq,
  type: "connection.required",
  request: {
    id,
    runID: run.id,
    callID,
    tool: "lookup",
    toolboxID: "tbx_1" as never,
    toolbox: "Calendar",
    authSchemeID: "oauth",
    arguments: `{"hidden":"not for the interrupt"}`,
  },
})

const stored = (id: string, callID: string): Wait.Info => ({
  id,
  runID: run.id,
  step: 1,
  callID,
  attempt: 1,
  kind: "connection",
  tool: "lookup",
  request: {},
  schema: { type: "object", additionalProperties: false, properties: {} },
  actions: ["rejected"],
  expiresAt: "2026-12-29T01:00:00.000Z",
  createdAt: base.time,
  status: "pending",
})

const interrupts = (frames: AgUi.Frame[]) =>
  frames.flatMap(({ event }) =>
    event.type === "RUN_FINISHED" && event.outcome?.type === "interrupt" ? [event.outcome.interrupts] : [],
  )

/** Every event is inside an AG-UI run, and every run is ended before the next starts. */
function expectRuns(frames: AgUi.Frame[]) {
  let open = false
  for (const { event } of frames) {
    EventSchemas.parse(event)
    expect(open).toBe(event.type !== "RUN_STARTED")
    open = event.type !== "RUN_FINISHED" && event.type !== "RUN_ERROR"
  }
}

test("two waits open together are both reported, with the calls they stop", () => {
  const frames = AgUi.expand(
    run,
    [started, called(2, "a"), connect(3, "con_a", "a"), called(4, "b"), connect(5, "con_b", "b")],
    [stored("con_a", "a"), stored("con_b", "b")],
  )
  expectRuns(frames)
  expect(interrupts(frames).map((list) => list.map((item) => item.id))).toEqual([
    ["con_a"],
    ["con_a"],
    ["con_a", "con_b"],
  ])
  expect(interrupts(frames).at(-1)?.[1]).toMatchObject({
    reason: "yellowduck:connection",
    toolCallId: "b",
    expiresAt: "2026-12-29T01:00:00.000Z",
    responseSchema: { properties: { action: { enum: ["rejected"] } } },
  })
  expect(JSON.stringify(interrupts(frames))).not.toContain("not for the interrupt")
  const snapshot = frames.findLast((frame) => frame.event.type === "MESSAGES_SNAPSHOT")?.event
  expect(snapshot).toMatchObject({
    messages: [
      { role: "user", content: "write" },
      { role: "assistant", toolCalls: [{ id: "a" }, { id: "b", metadata: { yellowduck: { executedBy: "server" } } }] },
    ],
  })
})

test("answering one of two waits leaves the other interrupting, and a review asks for confirmation", () => {
  const frames = AgUi.expand(run, [
    started,
    connect(2, "con_a", "a"),
    {
      ...base,
      seq: 3,
      type: "wait.opened",
      requestID: "wait_1",
      callID: "b",
      kind: "review",
      prompt: "Send it?",
      actions: ["approve", "reject"],
      expiresAt: "2026-12-29T02:00:00.000Z",
    },
    { ...base, seq: 4, type: "connection.resolved", requestID: "con_a", callID: "a", outcome: "rejected" },
    { ...base, seq: 5, type: "wait.closed", requestID: "wait_1", callID: "b", status: "resolved" },
  ])
  expectRuns(frames.slice(0, -2))
  frames.forEach((frame) => EventSchemas.parse(frame.event))
  expect(interrupts(frames).at(-1)).toMatchObject([
    { id: "wait_1", reason: "confirmation", expiresAt: "2026-12-29T02:00:00.000Z" },
  ])
  expect(frames.slice(-2).map((frame) => frame.event.type)).toEqual(["RUN_STARTED", "CUSTOM"])
})

test("dropping the AG-UI stream leaves the run going, and another user cannot read it", async () => {
  const gate = Promise.withResolvers<void>()
  const scripted = ScriptedModel.create([{ text: "Later." }])
  const model: Model.Info = {
    id: scripted.model.id,
    generate: (request) => gate.promise.then(() => scripted.model.generate(request)),
  }
  const ctx = await setup([], model)
  const run = await ctx.client.run.create({ task: "wait", agentID: ctx.agentID })
  const stop = new AbortController()
  const following = ctx.client.run.agUi(run.id, { signal: stop.signal, onEvent: () => undefined })
  await Bun.sleep(20)
  stop.abort()
  await following.catch(() => undefined)
  expect((await ctx.client.run.get(run.id)).status).toBe("running")
  const other = await userSession(ctx.url, ctx.identity, { email: "other@example.test" })
  await expect(other.client.run.agUi(run.id, { onEvent: () => undefined })).rejects.toMatchObject({ status: 404 })
  const anonymous = await fetch(`${ctx.url}/api/runs/${run.id}/ag-ui`)
  expect(anonymous.status).toBe(401)
  gate.resolve()
  await ctx.client.run.agUi(run.id, { onEvent: () => undefined })
  expect((await ctx.client.run.get(run.id)).status).toBe("completed")
})
