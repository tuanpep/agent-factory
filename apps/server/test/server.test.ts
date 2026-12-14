import { afterEach, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import type { Model } from "@xone/agent/model"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import type { Tool } from "@xone/agent/tool"
import { McpTools } from "@xone/agent/tool/mcp"
import { Client } from "@xone/contracts/client"
import type { Event } from "@xone/contracts/event"
import { Assistant } from "@xone/assistant/assistant"

import { Server } from "../src/server"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((stop) => stop()))
})

/** The real server on a free port, driven by the real client, with a scripted model. */
async function setup(script: ScriptedModel.Reply[], tools: Tool.Info[] = [], model?: Model.Info) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-server-"))
  await Bun.write(path.join(directory, "xone.json"), "{}")
  const config = await Config.load({ directory, env: { OPENAI_API_KEY: "sk-test" } })
  const assistant = Assistant.create(config, {
    model: model ?? ScriptedModel.create(script).model,
    store: Store.memory(),
    tools,
  })
  const server = Server.listen(assistant, { port: 0 })
  cleanup.push(
    () => server.stop(true),
    () => rm(directory, { recursive: true, force: true }),
  )
  return { assistant, config, url: server.url.origin, client: Client.create({ baseUrl: server.url.origin }) }
}

const writeScript = () => [
  { text: "Writing.", calls: [{ name: "write_file", arguments: { filename: "r.md", content: "# hi" } }] },
  { text: "Done." },
]

/** Follows a run's events until `until` says stop, then closes the stream. */
async function follow(client: Client.Client, runID: string, after: number, until: (event: Event.Streamed) => boolean) {
  const seen: Event.Streamed[] = []
  const controller = new AbortController()
  await client.run
    .events(runID, {
      after,
      signal: controller.signal,
      onEvent(event) {
        seen.push(event)
        if (until(event)) controller.abort()
      },
    })
    .catch((cause: unknown) => {
      if (!controller.signal.aborted) throw cause
    })
  return seen
}

test("health lists the model and tools", async () => {
  const ctx = await setup([])
  expect(await ctx.client.health()).toMatchObject({ ok: true, model: "scripted" })
})

test("a run starts at once, streams, and a permission reply lets the write happen", async () => {
  const ctx = await setup(writeScript())
  const run = await ctx.client.run.create({ task: "write a report" })
  expect(run.status).toBe("running")

  const events: Event.Streamed[] = []
  await ctx.client.run.events(run.id, {
    onEvent(event) {
      events.push(event)
      if (event.type === "permission.asked") void ctx.client.permission.reply(event.request.id, "once")
    },
  })
  expect(events.at(-1)).toMatchObject({ type: "run.finished", status: "completed", answer: "Done." })
  expect(await Bun.file(`${ctx.config.workspaceDir}/r.md`).text()).toBe("# hi")
  expect(await ctx.client.run.get(run.id)).toMatchObject({ status: "completed", steps: 2 })
  expect((await ctx.client.run.list()).map((item) => item.id)).toEqual([run.id])
})

test("always with remember saves a rule that can be listed and forgotten", async () => {
  const ctx = await setup([...writeScript(), ...writeScript()])
  const run = await ctx.client.run.create({ task: "write" })
  await follow(ctx.client, run.id, 0, (event) => {
    if (event.type === "permission.asked") void ctx.client.permission.reply(event.request.id, "always", undefined, true)
    return event.type === "run.finished"
  })
  const rules = await ctx.client.permission.rules()
  expect(rules).toMatchObject([{ tool: "write_file", pattern: "r.md", action: "allow" }])

  // A later run is not asked again.
  const again = await ctx.client.run.create({ task: "write" })
  const events = await follow(ctx.client, again.id, 0, (event) => event.type === "run.finished")
  expect(events.some((event) => event.type === "permission.asked")).toBe(false)

  await ctx.client.permission.forget(rules[0]!.id)
  expect(await ctx.client.permission.rules()).toEqual([])
  await expect(ctx.client.permission.forget(rules[0]!.id)).rejects.toMatchObject({ status: 404 })
})

test("a rejection with a message reaches the permission.replied event", async () => {
  const ctx = await setup(writeScript())
  const run = await ctx.client.run.create({ task: "write a report" })
  const events: Event.Streamed[] = []
  await ctx.client.run.events(run.id, {
    onEvent(event) {
      events.push(event)
      if (event.type === "permission.asked") {
        void ctx.client.permission.reply(event.request.id, "reject", "write it to notes.md instead")
      }
    },
  })
  expect(events.find((event) => event.type === "permission.replied")).toMatchObject({
    reply: "reject",
    message: "write it to notes.md instead",
  })
  expect(await Bun.file(`${ctx.config.workspaceDir}/r.md`).exists()).toBe(false)
})

test("closing the page does not stop the run; reconnecting resumes where it left off", async () => {
  const ctx = await setup(writeScript())
  const run = await ctx.client.run.create({ task: "write" })

  // First visit: leave as soon as the agent asks for permission.
  const first = await follow(ctx.client, run.id, 0, (event) => event.type === "permission.asked")
  const asked = first.at(-1) as Event.Of<"permission.asked">
  expect(await ctx.client.permission.list()).toHaveLength(1)

  // The run is still waiting. Answer, then come back from the last seq seen.
  await ctx.client.permission.reply(asked.request.id, "once")
  const rest = await follow(ctx.client, run.id, asked.seq, (event) => event.type === "run.finished")
  expect(rest[0]).toMatchObject({ seq: asked.seq + 1 })
  expect(rest.at(-1)).toMatchObject({ type: "run.finished", status: "completed" })
})

test("cancel stops a run that is waiting for permission", async () => {
  const ctx = await setup(writeScript())
  const run = await ctx.client.run.create({ task: "write" })
  await follow(ctx.client, run.id, 0, (event) => event.type === "permission.asked")
  await ctx.client.run.cancel(run.id)
  const replay = await follow(ctx.client, run.id, 0, (event) => event.type === "run.finished")
  expect(replay.at(-1)).toMatchObject({ type: "run.finished", status: "aborted" })
  expect(await Bun.file(`${ctx.config.workspaceDir}/r.md`).exists()).toBe(false)
})

test("bad input and unknown IDs get typed errors", async () => {
  const ctx = await setup([])
  await expect(ctx.client.run.create({ task: " " })).rejects.toMatchObject({ status: 400 })
  await expect(ctx.client.run.get("run_missing")).rejects.toMatchObject({ status: 404 })
  await expect(ctx.client.run.cancel("run_missing")).rejects.toMatchObject({ status: 404 })
  await expect(ctx.client.permission.reply("per_missing", "once")).rejects.toMatchObject({ status: 404 })
})

test("lists the agents clients may choose", async () => {
  const ctx = await setup([])
  const agents = await ctx.client.agent.list()
  expect(agents.map((agent) => agent.name)).toEqual(["assistant"])
  expect(agents[0]).toMatchObject({ mode: "primary", model: "scripted" })
  expect(agents[0]!.tools).toContain("write_file")
})

test("a run records the agent it ran, and an unknown agent is a 400", async () => {
  const ctx = await setup([{ text: "Done." }])
  const run = await ctx.client.run.create({ task: "hi", agent: "assistant" })
  expect(run).toMatchObject({ agent: "assistant", parentRunID: null })
  const response = await fetch(`${ctx.url}/api/runs`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ task: "hi", agent: "nobody" }),
  })
  expect(response.status).toBe(400)
  expect(await response.json()).toMatchObject({ error: { code: "bad_request" } })
})

test("extra tools from the app join the pool of agents that use every tool", async () => {
  const connection = await McpTools.connect("echo", {
    command: process.execPath,
    args: [path.join(import.meta.dir, "../../../packages/agent/test/fixtures/echo-server.ts")],
  })
  cleanup.push(() => connection.close())
  const ctx = await setup([], connection.tools)
  const agents = await ctx.client.agent.list()
  expect(agents[0]!.tools).toContain("echo_echo")
})

test("a session continues its history across runs and reports its runs", async () => {
  const scripted = ScriptedModel.create([{ text: "Four." }, { text: "Eight." }])
  const ctx = await setup([], [], scripted.model)
  const session = await ctx.client.session.create({})
  expect(session).toMatchObject({ agent: "assistant", title: "New session", lastRunID: null })

  const first = await ctx.client.run.create({ task: "What is 2+2?", sessionID: session.id })
  await follow(ctx.client, first.id, 0, (event) => event.type === "run.finished")
  const second = await ctx.client.run.create({ task: "Double it", sessionID: session.id })
  expect(second.sessionID).toBe(session.id)
  await follow(ctx.client, second.id, 0, (event) => event.type === "run.finished")

  const contents = scripted.requests[1]!.messages.map((message) => message.content)
  expect(contents.slice(-3)).toEqual(["What is 2+2?", "Four.", "Double it"])
  const detail = await ctx.client.session.get(session.id)
  expect(detail.session).toMatchObject({ title: "What is 2+2?", lastRunID: second.id })
  expect(detail.runs.map((run) => run.id)).toEqual([first.id, second.id])
  expect((await ctx.client.session.list()).map((item) => item.id)).toEqual([session.id])
})

test("session errors: unknown session is 404, agent mismatch and a running previous run are 400", async () => {
  const ctx = await setup(writeScript())
  await expect(ctx.client.session.get("session_missing")).rejects.toMatchObject({ status: 404 })
  await expect(ctx.client.run.create({ task: "hi", sessionID: "session_missing" })).rejects.toMatchObject({
    status: 404,
  })
  await expect(ctx.client.session.create({ agent: "nobody" })).rejects.toMatchObject({ status: 400 })

  const session = await ctx.client.session.create({})
  await expect(ctx.client.run.create({ task: "hi", sessionID: session.id, agent: "other" })).rejects.toMatchObject({
    status: 400,
  })
  // The first run waits for permission, so it is still running.
  const run = await ctx.client.run.create({ task: "write", sessionID: session.id })
  await follow(ctx.client, run.id, 0, (event) => event.type === "permission.asked")
  await expect(ctx.client.run.create({ task: "again", sessionID: session.id })).rejects.toMatchObject({
    status: 400,
    message: expect.stringContaining("wait for the previous run"),
  })
  await ctx.client.run.cancel(run.id)
})

test("live-only events are sent without an id line; stored ones keep theirs", async () => {
  const withStream = ScriptedModel.create([{ text: "Hi there." }])
  const gate = Promise.withResolvers<void>()
  const model = {
    ...withStream.model,
    stream: async (request: Model.Request, onDelta: (delta: string) => void) => {
      // Hold the model until the test is following the stream: live-only events are not replayed.
      await gate.promise
      const response = await withStream.model.generate(request)
      onDelta(response.message.content ?? "")
      return response
    },
  }
  const ctx = await setup([], [], model)
  const run = await ctx.client.run.create({ task: "hi" })
  const response = await fetch(`${ctx.url}/api/runs/${run.id}/events`)
  gate.resolve()
  const raw = await response.text()
  const frames = raw.split("\n\n").filter((frame) => frame.includes("event: event"))
  const delta = frames.find((frame) => frame.includes('"text.delta"'))
  expect(delta).toBeDefined()
  expect(delta).not.toContain("id:")
  expect(frames.filter((frame) => !frame.includes('"text.delta"')).every((frame) => frame.startsWith("id: "))).toBe(
    true,
  )
})

test("an unknown path is a typed 404", async () => {
  const { url } = await setup([])
  const response = await fetch(`${url}/api/nope`)
  expect(response.status).toBe(404)
  expect(await response.json()).toEqual({ error: { code: "not_found", message: "Not found" } })
})

test("every response carries a request id, and a caller's own id is kept", async () => {
  const { url } = await setup([])
  const first = await fetch(`${url}/api/health`)
  const second = await fetch(`${url}/api/health`)
  expect(first.headers.get("X-Request-Id")).toBeTruthy()
  expect(first.headers.get("X-Request-Id")).not.toBe(second.headers.get("X-Request-Id"))
  expect(first.headers.get("X-Content-Type-Options")).toBe("nosniff")
  const own = await fetch(`${url}/api/health`, { headers: { "X-Request-Id": "abc-123" } })
  expect(own.headers.get("X-Request-Id")).toBe("abc-123")
})

test("a body over the limit is rejected before the handler reads it", async () => {
  const { url } = await setup([])
  const response = await fetch(`${url}/api/runs`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt: "x".repeat(2 * 1024 * 1024) }),
  })
  expect(response.status).toBe(413)
  expect(await response.json()).toMatchObject({ error: { code: "bad_request" } })
})
