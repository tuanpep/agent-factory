import { afterEach, expect, test } from "bun:test"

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
  const interrupt = first.find((frame) => frame.event.type === "RUN_FINISHED")?.event
  expect(interrupt).toMatchObject({ type: "RUN_FINISHED", outcome: { type: "interrupt" } })
  expect((await ctx.client.run.get(run.id)).status).toBe("running")
  const asked = AgUi.facts(first.map((frame) => frame.event)).find((event) => event.type === "permission.asked")
  if (asked?.type !== "permission.asked") throw new Error("The run did not ask")
  await ctx.client.permission.reply(asked.request.id, "once")
  const after = first.findLast((frame) => frame.seq !== undefined)?.seq ?? 0
  const rest: AgUi.Frame[] = []
  await ctx.client.run.agUi(run.id, { after, onEvent: (frame) => rest.push(frame) })
  expect(AgUi.facts(rest.map((frame) => frame.event)).some((event) => event.type === "permission.replied")).toBe(true)
  expect((await ctx.client.run.get(run.id)).status).toBe("completed")
  expect(rest.at(-1)?.event.type).toBe("RUN_FINISHED")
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
