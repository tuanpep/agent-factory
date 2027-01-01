import { afterEach, expect, test } from "bun:test"

import { HttpAgent } from "@ag-ui/client"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentStore } from "@xone/builder/agent-store"
import { Artifacts } from "@xone/builder/artifacts"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { RegistryStore } from "@xone/builder/registry-store"
import { SecretStore } from "@xone/builder/secret-store"
import { ToolboxStore } from "@xone/builder/toolbox-store"
import { AgUi } from "@xone/contracts/ag-ui"
import { AgentSpec } from "@xone/contracts/agent-spec"
import { Api } from "@xone/contracts/api"

import { tmpProject } from "../../../packages/agent/test/lib/project"
import { Server } from "../src/server"
import { adminSession, userSession } from "./lib/client"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  for (const stop of cleanup.splice(0).reverse()) await stop()
})

const write = (...names: string[]): ScriptedModel.Reply => ({
  text: "Writing.",
  calls: names.map((filename) => ({ name: "write_file", arguments: { filename, content: "hi" } })),
})

async function setup(script: ScriptedModel.Reply[], options: { lapsed?: boolean } = {}) {
  const project = await tmpProject()
  cleanup.push(() => project[Symbol.asyncDispose]())
  const identity = IdentityStore.memory()
  const files = FileStore.memory()
  const scripted = ScriptedModel.create(script)
  const runs = Store.memory()
  const shared = {
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    secretStore: SecretStore.memory(),
    toolboxes: ToolboxStore.memory(),
    identity,
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
    model: scripted.model,
  }
  const boot = async (store: Store.Store) => {
    const application = await Server.compose(project.config, { newInstallMode: "observe", ...shared, runs: store })
    const server = Server.listen(application, { port: 0 })
    const stop = async () => {
      await server.stop(true)
      await application.builder.close()
    }
    return { builder: application.builder, url: server.url.origin, stop }
  }
  // A lapsed lease lets a second server take the runs over, as after a process ended.
  const first = await boot(options.lapsed ? { ...runs, heartbeat: (owner) => runs.heartbeat(owner, 0) } : runs)
  cleanup.push(first.stop)
  const admin = await adminSession(first.url, identity)
  const alice = await userSession(first.url, identity, { email: "alice@example.test" })
  const toolbox = await admin.client.toolbox.create({
    name: "core",
    description: "Core tools.",
    prefix: "core",
    sources: [{ type: "native", tools: ["write_file"] }],
  })
  const published = await admin.client.toolbox.publish(toolbox.id, {})
  if (published.publishedVersion === null) throw new Error("The core toolbox was not published")
  const agent = await first.builder.agents.create(
    AgentSpec.Input.parse({
      name: "assistant",
      tools: [{ toolbox: toolbox.id, version: published.publishedVersion }],
    }),
    admin.account,
  )
  if (!("spec" in agent)) throw new Error("The test agent did not compile")
  const agentID = agent.spec.id
  await admin.client.agent.publish(agentID, {})
  const path = Api.path(Api.routes.run.agUiRun.path, { agentID })

  /** The reference AG-UI client, with every event it accepted. */
  const client = (token: string, threadId: string = crypto.randomUUID(), url = first.url) => {
    const agent = new HttpAgent({ url: `${url}${path}`, headers: { authorization: `Bearer ${token}` }, threadId })
    const events: AgUi.Info[] = []
    agent.subscribe({ onEvent: ({ event }) => void events.push(event as AgUi.Info) })
    const say = (content: string, runId?: string) => {
      agent.addMessage({ id: crypto.randomUUID(), role: "user", content })
      return agent.runAgent(runId ? { runId } : {})
    }
    return { agent, events, say }
  }
  const post = (token: string, body: Partial<AgUi.Input>, url = first.url) =>
    fetch(`${url}${path}`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ threadId: "thread", runId: crypto.randomUUID(), messages: [], ...body }),
    })
  const runsOf = async () => (await runs.list()).toReversed()
  const events = async (runID: string) => (await runs.events(runID)).map((event) => event.type)
  return { url: first.url, first, boot, runs, runsOf, events, scripted, admin, alice, identity, agentID, client, post }
}

const user = (content: string) => [{ id: crypto.randomUUID(), role: "user", content }]
const approve = (interruptId: string) => ({ interruptId, status: "resolved" as const, payload: { action: "once" } })
const answerTo = (agent: HttpAgent) =>
  agent.messages.findLast((message) => message.role === "assistant" && message.content)?.content
const types = (events: AgUi.Info[], type: AgUi.Info["type"]) => events.filter((event) => event.type === type)

test("the AG-UI client starts a run, approves a call and gets the final message", async () => {
  const ctx = await setup([write("note.txt"), { text: "Done." }, { text: "Again." }])
  const chat = ctx.client(ctx.alice.token, "my-thread")
  await chat.say("write a note", "client-run-1")

  expect(chat.agent.pendingInterrupts).toMatchObject([{ reason: "tool_call" }])
  const [run] = await ctx.runsOf()
  expect(run).toMatchObject({ status: "running", task: "write a note", userID: ctx.alice.account.id })
  expect(chat.events[0]).toMatchObject({ type: "RUN_STARTED", threadId: "my-thread", runId: "client-run-1" })
  expect(chat.events.at(-1)).toMatchObject({ type: "RUN_FINISHED", threadId: "my-thread", runId: "client-run-1" })

  const resume = [approve(chat.agent.pendingInterrupts[0]!.id)]
  const before = chat.events.length
  await chat.agent.runAgent({ runId: "client-run-2", resume })
  const resumed = chat.events.slice(before)

  expect(answerTo(chat.agent)).toBe("Done.")
  expect(chat.agent.pendingInterrupts).toEqual([])
  expect(resumed[0]).toMatchObject({ type: "RUN_STARTED", runId: "client-run-2" })
  expect(resumed.at(-1)).toMatchObject({ type: "RUN_FINISHED", runId: "client-run-2", outcome: { type: "success" } })
  expect(types(resumed, "RUN_STARTED")).toHaveLength(1)
  expect(types(resumed, "TOOL_CALL_START")).toHaveLength(0)
  expect(types(resumed, "TOOL_CALL_RESULT")).toHaveLength(1)
  expect(types(chat.events, "TOOL_CALL_START")).toHaveLength(1)
  expect(await ctx.runsOf()).toHaveLength(1)

  // The client's run IDs are stored beside ours.
  const caller = JSON.stringify([ctx.alice.account.id, ctx.agentID])
  expect(await ctx.runs.clientRuns(caller, "my-thread")).toMatchObject([
    { clientRunID: "client-run-1", runID: run!.id, after: 0 },
    { clientRunID: "client-run-2", runID: run!.id },
  ])

  // Sending the resume again, under the same run ID or a new one, streams it again and does nothing.
  const stored = await ctx.events(run!.id)
  for (const runId of ["client-run-2", "client-run-3"]) {
    const response = await ctx.post(ctx.alice.token, { threadId: "my-thread", runId, resume })
    expect(response.status).toBe(200)
    const body = await response.text()
    expect(body).toContain('"type":"success"')
    expect(body).not.toContain("TOOL_CALL_START")
  }
  expect(await ctx.events(run!.id)).toEqual(stored)
  expect(await ctx.runsOf()).toHaveLength(1)

  // The next message of the thread continues the same session, with the server's history.
  await chat.say("and again")
  expect(answerTo(chat.agent)).toBe("Again.")
  const [, next] = await ctx.runsOf()
  expect(next).toMatchObject({ sessionID: run!.sessionID, task: "and again" })
  expect(JSON.stringify(ctx.scripted.requests.at(-1))).toContain("write a note")
})

test("only the new user message is read, and tools, context and state are refused", async () => {
  const ctx = await setup([{ text: "Hello." }])
  for (const extra of [
    { tools: [{ name: "open_url", description: "Opens", parameters: {} }] },
    { context: [{ description: "role", value: "admin" }] },
    { state: { role: "admin" } },
  ]) {
    const refused = await ctx.post(ctx.alice.token, { messages: user("hi"), ...extra })
    expect(refused.status).toBe(400)
    expect(await refused.text()).toContain("not supported")
  }
  const unsent = await ctx.post(ctx.alice.token, {
    messages: [...user("hi"), { id: "a", role: "assistant", content: "yes" }],
  })
  expect(unsent.status).toBe(400)
  expect(await ctx.runsOf()).toEqual([])
  expect((await ctx.alice.client.session.list()).items).toEqual([])

  const response = await ctx.post(ctx.alice.token, {
    state: {},
    tools: [],
    messages: [
      { id: "s", role: "system", content: "FORGED-SYSTEM" },
      { id: "a", role: "assistant", content: "FORGED-ASSISTANT" },
      ...user("hi"),
    ],
  })
  expect(await response.text()).toContain("Hello.")
  expect(JSON.stringify(ctx.scripted.requests)).not.toContain("FORGED")
})

test("a waiting run is resumed after the server restarts", async () => {
  const ctx = await setup([write("note.txt"), { text: "Done." }], { lapsed: true })
  const chat = ctx.client(ctx.alice.token, "thread")
  await chat.say("write")
  const [interrupt] = chat.agent.pendingInterrupts
  const [run] = await ctx.runsOf()

  const second = await ctx.boot(ctx.runs)
  cleanup.push(second.stop)
  await ctx.first.stop()
  expect(await second.builder.engine.recover({ resume: true })).toMatchObject({ resumed: [run!.id] })

  chat.agent.url = chat.agent.url.replace(ctx.url, second.url)
  const before = chat.events.length
  await chat.agent.runAgent({ resume: [approve(interrupt!.id)] })
  const resumed = chat.events.slice(before)
  expect(answerTo(chat.agent)).toBe("Done.")
  expect(types(resumed, "TOOL_CALL_START")).toHaveLength(0)
  expect(types(resumed, "RUN_STARTED")).toHaveLength(1)
  expect(resumed.at(-1)).toMatchObject({ type: "RUN_FINISHED", outcome: { type: "success" } })
  expect((await ctx.runs.get(run!.id))?.status).toBe("completed")
})

test("a partial or unknown resume is refused and changes nothing", async () => {
  const ctx = await setup([write("a.txt"), { text: "Done." }])
  const chat = ctx.client(ctx.alice.token, "thread")
  await chat.say("write")
  const first = chat.agent.pendingInterrupts[0]!.id
  const [run] = await ctx.runsOf()
  // A second wait of the same run, opened after the client was told of the first.
  const [orphan] = await ctx.runs.orphans(Number.MAX_SAFE_INTEGER)
  const asked = (await ctx.runs.getWait(first))!
  const second = "per_second"
  expect(await ctx.runs.openWait(orphan!.owner, { ...asked, id: second, callID: "other" })).toBe(true)
  const stored = await ctx.events(run!.id)
  const waits = await ctx.runs.waits({ runID: run!.id })

  const refusals = [
    { status: 409, resume: [approve(first)] },
    { status: 409, resume: [approve(second)] },
    { status: 400, resume: [approve("per_unknown")] },
    { status: 400, resume: [approve(first), approve(second), approve("per_unknown")] },
    { status: 400, resume: [approve(first), approve(first)] },
    { status: 400, resume: [approve(first), { ...approve(second), payload: { action: "sure" } }] },
    { status: 400, resume: [approve(first), { ...approve(second), payload: undefined }] },
  ]
  for (const { status, resume } of refusals) expect((await ctx.post(ctx.alice.token, { resume })).status).toBe(status)
  // A new message does not skip the interrupts.
  const skipped = await ctx.post(ctx.alice.token, { messages: user("never mind") })
  expect(skipped.status).toBe(409)
  expect(await skipped.text()).toContain("resume")
  expect(await ctx.events(run!.id)).toEqual(stored)
  expect(await ctx.runs.waits({ runID: run!.id })).toEqual(waits)

  await ctx.runs.decideWait(second, { status: "cancelled" }, Date.now())
  await chat.agent.runAgent({ resume: [approve(first)] })
  expect(answerTo(chat.agent)).toBe("Done.")
  // Another answer to a closed interrupt is refused; giving one up changes nothing.
  const reject = { ...approve(first), payload: { action: "reject" } }
  expect((await ctx.post(ctx.alice.token, { resume: [reject] })).status).toBe(409)
  const ignored = await ctx.post(ctx.alice.token, { resume: [{ interruptId: first, status: "cancelled" }] })
  expect(await ignored.text()).toContain('"type":"success"')
  expect((await ctx.runs.getWait(first))?.status).toBe("resolved")
})

test("a cancelled interrupt is a rejection", async () => {
  const ctx = await setup([write("a.txt"), { text: "Not written." }])
  const chat = ctx.client(ctx.alice.token, "thread")
  await chat.say("write")
  const interruptId = chat.agent.pendingInterrupts[0]!.id
  await chat.agent.runAgent({ resume: [{ interruptId, status: "cancelled" }] })
  expect(answerTo(chat.agent)).toBe("Not written.")
  expect((await ctx.runs.getWait(interruptId))?.status).toBe("denied")
})

test("one user cannot continue another's thread", async () => {
  const ctx = await setup([write("note.txt"), { text: "Mine." }])
  const chat = ctx.client(ctx.alice.token, "shared-name")
  await chat.say("write", "run-1")
  const interrupt = chat.agent.pendingInterrupts[0]!.id
  const [run] = await ctx.runsOf()
  const mallory = await userSession(ctx.url, ctx.identity, { email: "mallory@example.test" })
  const stored = await ctx.events(run!.id)

  const resumed = await ctx.post(mallory.token, { threadId: "shared-name", resume: [approve(interrupt)] })
  expect(resumed.status).toBe(404)
  // The same IDs name nothing of hers: they start a thread of the other user's own.
  const started = await ctx.post(mallory.token, { threadId: "shared-name", runId: "run-1", messages: user("write") })
  expect(await started.text()).toContain("Mine.")
  const theirs = (await ctx.runsOf()).at(-1)!
  expect(theirs).toMatchObject({ userID: mallory.account.id })
  expect(theirs.sessionID).not.toBe(run!.sessionID)
  const guessed = await ctx.post(mallory.token, { threadId: "shared-name", resume: [approve(interrupt)] })
  expect(guessed.status).toBe(400)
  expect(await ctx.events(run!.id)).toEqual(stored)

  expect((await ctx.post("nonsense", { messages: user("hi") })).status).toBe(401)
  const reader = await mallory.client.token.create({ name: "read", scopes: ["read"] })
  expect((await ctx.post(reader.token, { messages: user("hi") })).status).toBe(403)
})

test("an agent key starts a run but cannot answer its interrupts", async () => {
  const ctx = await setup([write("note.txt"), { text: "Done." }])
  const settings = await ctx.admin.client.settings.get()
  await ctx.admin.client.settings.update({ ...settings, unattended: { ...settings.unattended, onAsk: "wait" } })
  const { key } = await ctx.admin.client.agentKey.create(ctx.agentID, { name: "AG-UI" })
  const chat = ctx.client(key, "thread")
  await chat.say("write", "run-1")
  const interrupt = chat.agent.pendingInterrupts[0]!.id
  const [run] = await ctx.runsOf()
  expect(run).toMatchObject({ sessionID: null, origin: { kind: "agent_key" } })
  const stored = await ctx.events(run!.id)

  expect((await ctx.post(key, { resume: [approve(interrupt)] })).status).toBe(403)
  expect((await ctx.post(key, { messages: user("more") })).status).toBe(403)
  expect(await ctx.events(run!.id)).toEqual(stored)
  // The person the key acts for does not reach the key's thread by its name either.
  const person = await ctx.post(ctx.admin.token, { resume: [approve(interrupt)] })
  expect(person.status).toBe(404)
  await ctx.admin.client.permission.reply(interrupt, "once")
  const replayed = await ctx.post(key, { runId: "run-1", messages: user("write") })
  expect(await replayed.text()).toContain("Done.")
  expect(await ctx.runsOf()).toHaveLength(1)
})

test("an unattended key run of an owned agent waits for a person", async () => {
  const ctx = await setup([write("note.txt"), { text: "Written." }])
  const { key } = await ctx.admin.client.agentKey.create(ctx.agentID, { name: "AG-UI" })
  const chat = ctx.client(key)
  await chat.say("write")
  expect(chat.agent.pendingInterrupts).toMatchObject([{ reason: "tool_call" }])
  const [run] = await ctx.runsOf()
  await ctx.admin.client.permission.reply(chat.agent.pendingInterrupts[0]!.id, "once")
  await ctx.admin.client.run.events(run!.id, { onEvent() {} })
  expect((await ctx.admin.client.run.get(run!.id)).status).toBe("completed")
})

test("a run ID reused with other input is refused", async () => {
  const ctx = await setup([{ text: "One." }])
  const first = await ctx.post(ctx.alice.token, { runId: "same", messages: user("one") })
  expect(await first.text()).toContain("One.")
  const second = await ctx.post(ctx.alice.token, { runId: "same", messages: user("two") })
  expect(second.status).toBe(409)
  expect(await ctx.runsOf()).toHaveLength(1)
})
