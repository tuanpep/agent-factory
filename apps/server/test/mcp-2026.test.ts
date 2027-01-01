import { afterEach, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Client, StreamableHTTPClientTransport, type ElicitResult } from "@modelcontextprotocol/client"
import { TasksClientExtension } from "@modelcontextprotocol/client/ext/tasks"
import { Config } from "@xone/agent/config"
import { Model } from "@xone/agent/model"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { McpTools } from "@xone/agent/tool/mcp"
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
import { enableMcp } from "./lib/mcp"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  for (const stop of cleanup.splice(0).reverse()) await stop()
})

/** The real server with a scripted model and one agent that may ask the person a question. */
async function setup(script: ScriptedModel.Reply[] = [], model?: Model.Info) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-mcp-2026-"))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const identity = IdentityStore.memory()
  const application = await Server.compose(config, {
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
  const app = application.builder
  await enableMcp(app)
  const server = Server.listen(application, { port: 0 })
  cleanup.push(
    () => rm(directory, { recursive: true, force: true }),
    () => app.close(),
    () => server.stop(true),
  )
  const admin = await adminSession(server.url.origin, identity)
  const saved = await app.agents.create(AgentSpec.Input.parse({ name: "runner", description: "Runs tasks." }))
  if (!("spec" in saved)) throw new Error(JSON.stringify(saved))
  return { app, url: `${server.url.origin}/api/mcp`, token: admin.token }
}

type Ctx = Awaited<ReturnType<typeof setup>>

const authorization = (ctx: Ctx) => ({ authorization: `Bearer ${ctx.token}` })

async function connect(
  ctx: Ctx,
  options: { answer?: ElicitResult; tasks?: TasksClientExtension; query?: string } = {},
) {
  const client = new Client(
    { name: "test", version: "1" },
    {
      versionNegotiation: { mode: "auto" },
      capabilities: options.answer || options.tasks ? { elicitation: { form: {} } } : {},
      ...(options.tasks ? { extensions: [options.tasks] } : {}),
    },
  )
  const asked: string[] = []
  if (options.answer)
    client.setRequestHandler("elicitation/create", async (request) => {
      asked.push(request.params.message)
      return options.answer!
    })
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${ctx.url}${options.query ?? ""}`), {
      requestInit: { headers: authorization(ctx) },
    }),
  )
  cleanup.push(() => client.close())
  return { client, asked }
}

const question = (): ScriptedModel.Reply[] => [
  { calls: [{ name: "ask_user", arguments: { question: "Proceed?", choices: ["yes", "no"] } }] },
  { text: "Proceeded." },
]

const answered = async (ctx: Ctx, runID: string) =>
  (await ctx.app.engine.store.events(runID)).find((event) => event.type === "input.replied")

test("a 2026-07-28 client discovers the server, lists tools and runs an agent", async () => {
  const ctx = await setup([{ text: "Done." }])
  const { client } = await connect(ctx)
  expect(client.getNegotiatedProtocolVersion()).toBe("2026-07-28")
  const { tools } = await client.listTools()
  expect(tools.map((tool) => tool.name)).toEqual(["ask_runner"])
  expect(tools[0]).not.toHaveProperty("execution")
  const result = await client.callTool({ name: "ask_runner", arguments: { task: "go" } })
  expect(result.structuredContent).toMatchObject({ status: "completed", answer: "Done." })
})

test("our own client calls our endpoint over 2026-07-28", async () => {
  const ctx = await setup([{ text: "Done." }])
  const connection = await McpTools.connect("y", { url: ctx.url, headers: authorization(ctx) })
  cleanup.push(() => connection.close())
  const output = await connection.tools[0]!.execute({ task: "go" }, { runID: "r", callID: "c", step: 1 })
  expect(output).toContain("Done.")
})

test("a question comes back as input_required and the retry answers it", async () => {
  const ctx = await setup(question())
  const { client, asked } = await connect(ctx, { answer: { action: "accept", content: { answer: "yes" } } })
  const result = await client.callTool({ name: "ask_runner", arguments: { task: "ask" } })
  expect(asked).toEqual(["Proceed?"])
  expect(result.structuredContent).toMatchObject({ status: "completed", answer: "Proceeded." })
  const runID = (result.structuredContent as { runID: string }).runID
  expect(await answered(ctx, runID)).toMatchObject({ answer: "yes" })
})

test("a forged requestState is refused", async () => {
  const ctx = await setup()
  const response = await fetch(ctx.url, {
    method: "POST",
    headers: {
      ...authorization(ctx),
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2026-07-28",
      "mcp-method": "tools/call",
      "mcp-name": "ask_runner",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name: "ask_runner",
        arguments: { task: "go" },
        requestState: "v1.forged.state",
        _meta: {
          "io.modelcontextprotocol/protocolVersion": "2026-07-28",
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  })
  expect(await response.text()).toContain("Invalid or expired requestState")
})

test("with follow-up on, the returned sessionID continues the conversation", async () => {
  const ctx = await setup([{ text: "One." }, { text: "Two." }])
  const { client } = await connect(ctx, { query: "?session=true" })
  const { tools } = await client.listTools()
  expect(tools[0]!.inputSchema.properties).toHaveProperty("sessionID")
  const first = await client.callTool({ name: "ask_runner", arguments: { task: "one" } })
  const { sessionID } = first.structuredContent as { sessionID: string }
  expect(sessionID).toBeString()
  const second = await client.callTool({ name: "ask_runner", arguments: { task: "two", sessionID } })
  expect(second.structuredContent).toMatchObject({ sessionID, answer: "Two." })
  const unknown = await client.callTool({ name: "ask_runner", arguments: { task: "x", sessionID: "ses_none" } })
  expect(unknown.isError).toBe(true)
})

test("a task asks through tasks/update and delivers its result through tasks/get", async () => {
  const ctx = await setup(question())
  const tasks = new TasksClientExtension()
  await connect(ctx, { tasks })
  const outcome = await tasks.callTool({ name: "ask_runner", arguments: { task: "ask" } })
  if (outcome.kind !== "task") throw new Error("Expected a task")
  const done = await tasks.waitFor(outcome.task.taskId, {
    pollIntervalMs: 20,
    async onUpdate(task) {
      if (task.status !== "input_required") return
      const keys = Object.keys(task.inputRequests)
      await tasks.update(
        task.taskId,
        Object.fromEntries(keys.map((key) => [key, { action: "accept" as const, content: { answer: "no" } }])),
      )
    },
  })
  expect(done).toMatchObject({ status: "completed", result: { structuredContent: { answer: "Proceeded." } } })
  const runID = (done as unknown as { result: { structuredContent: { runID: string } } }).result.structuredContent.runID
  expect(await answered(ctx, runID)).toMatchObject({ answer: "no" })
})

test("tasks/cancel stops the run behind a task", async () => {
  const started = Promise.withResolvers<void>()
  const stopped = Promise.withResolvers<void>()
  const ctx = await setup([], {
    id: "scripted",
    generate: (request) => {
      started.resolve()
      return new Promise((_, reject) => {
        const abort = () => {
          stopped.resolve()
          reject(new Model.Error("aborted", "The request was cancelled"))
        }
        if (request.signal?.aborted) abort()
        else request.signal?.addEventListener("abort", abort, { once: true })
      })
    },
  })
  const tasks = new TasksClientExtension()
  await connect(ctx, { tasks })
  const outcome = await tasks.callTool({ name: "ask_runner", arguments: { task: "wait" } })
  if (outcome.kind !== "task") throw new Error("Expected a task")
  await started.promise
  await tasks.cancel(outcome.task.taskId)
  await stopped.promise
  expect(await tasks.get(outcome.task.taskId)).toMatchObject({ status: "cancelled" })
})
