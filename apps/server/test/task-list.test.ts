/** AGE-80: a person reads, edits and clears a session's task list over HTTP, beside the agent that keeps it. */
import { afterEach, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import type { Model } from "@xone/agent/model"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentStore } from "@xone/builder/agent-store"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { Artifacts } from "@xone/builder/artifacts"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { RegistryStore } from "@xone/builder/registry-store"
import { SecretStore } from "@xone/builder/secret-store"
import { AgentSpec } from "@xone/contracts/agent-spec"
import { Client } from "@xone/contracts/client"
import type { TaskList } from "@xone/contracts/task-list"

import { Server } from "../src/server"
import { adminSession, tokenFor, userSession } from "./lib/client"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  for (const stop of cleanup.splice(0).reverse()) await stop()
})

async function setup(script: ScriptedModel.Reply[] = []) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-task-list-"))
  const identity = IdentityStore.memory()
  const files = FileStore.memory()
  const scripted = ScriptedModel.create(script)
  /** Run before the model answers, one per call, to act while a run is between two steps. */
  const before: (() => Promise<unknown>)[] = []
  const model: Model.Info = {
    id: scripted.model.id,
    generate: async (request) => {
      await before.shift()?.()
      return scripted.model.generate(request)
    },
    stream: async (request, onDelta) => {
      await before.shift()?.()
      return scripted.model.stream!(request, onDelta)
    },
  }
  const application = await Server.compose(await Config.load({ directory }), {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    secretStore: SecretStore.memory(),
    secretKeyring: { active: "k1", keys: { k1: Buffer.alloc(32, 7).toString("base64") } },
    identity,
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
    runs: Store.memory(),
    model,
  })
  const server = Server.listen(application, { port: 0 })
  cleanup.push(
    () => server.stop(true),
    () => application.builder.close(),
    () => rm(directory, { recursive: true, force: true }),
  )
  const url = server.url.origin
  const admin = await adminSession(url, identity)
  const owner = await userSession(url, identity, { email: "owner@example.test" })
  const other = await userSession(url, identity, { email: "other@example.test" })
  const guard = async (action: "redact" | "block", regex: string) =>
    (
      await admin.client.registry.create({
        kind: "guardrail",
        name: action,
        spec: { type: "pattern", action, regex: [regex] },
      })
    ).id
  const agent = await admin.client.agent.create(
    AgentSpec.Input.parse({
      name: "worker",
      prompt: "Work.",
      tools: [],
      taskList: true,
      guardrails: [await guard("redact", "CODE-[0-9]+"), await guard("block", "forbidden")],
    }),
  )
  const session = await owner.client.session.create({ agentID: agent.id })
  const run = async (task: string) => {
    const started = await owner.client.run.create({ task, sessionID: session.id })
    await owner.client.run.events(started.id, { onEvent: () => {} })
    return owner.client.run.get(started.id)
  }
  return { url, admin, owner, other, agent, session, scripted, before, run }
}

const update = (objective: string) => ({
  calls: [{ name: "update_tasks", arguments: { objective, items: [{ text: "Draft", status: "doing" }] } }],
})
const items: TaskList.Item[] = [{ text: "Review", status: "open" }]
const notice = (request: Model.Request) =>
  request.messages
    .flatMap((message) => (message.role === "system" && message.taskList ? [message.taskList] : []))
    .at(-1)

test("a person reads, edits and clears the list, and a follow-up continues from it", async () => {
  const ctx = await setup([update("Ship it"), { text: "Saved." }, { text: "Going on." }])
  const sessions = ctx.owner.client.session
  expect(await sessions.tasks(ctx.session.id)).toEqual({
    revision: 0,
    objective: "",
    items: [],
    by: "person",
    tainted: false,
  })

  await ctx.run("start")
  const agents = await sessions.tasks(ctx.session.id)
  expect(agents).toMatchObject({ revision: 1, objective: "Ship it", by: "agent" })

  const edited = await sessions.saveTasks(ctx.session.id, { revision: 1, objective: "Ship Friday", items })
  expect(edited).toEqual({ revision: 2, objective: "Ship Friday", items, by: "person", tainted: false })

  await ctx.run("go on")
  expect(notice(ctx.scripted.requests[2]!)).toEqual({ revision: 2, objective: "Ship Friday", items })

  const cleared = await sessions.saveTasks(ctx.session.id, { revision: 2, objective: "", items: [] })
  expect(cleared).toMatchObject({ revision: 3, objective: "", items: [], by: "person" })
  expect(await sessions.tasks(ctx.session.id)).toEqual(cleared)
})

test("a save against an old revision answers 409 with the current list", async () => {
  const ctx = await setup()
  const sessions = ctx.owner.client.session
  const first = await sessions.saveTasks(ctx.session.id, { revision: 0, objective: "One", items })
  await expect(sessions.saveTasks(ctx.session.id, { revision: 0, objective: "Two", items })).rejects.toMatchObject({
    status: 409,
    current: first,
  })
  expect(await sessions.tasks(ctx.session.id)).toEqual(first)
})

test("an agent that saw an older list does not overwrite a person's edit", async () => {
  const ctx = await setup([update("First"), { text: "Saved." }, update("Stale"), { text: "Noted." }])
  await ctx.run("start")
  const edit = () => ctx.owner.client.session.saveTasks(ctx.session.id, { revision: 1, objective: "Mine", items })
  // The person saves while the model is writing its call: it was shown revision 1.
  ctx.before.push(edit)

  await ctx.run("go on")

  expect(await ctx.owner.client.session.tasks(ctx.session.id)).toMatchObject({
    revision: 2,
    objective: "Mine",
    by: "person",
  })
  expect(notice(ctx.scripted.requests[3]!)).toMatchObject({ revision: 2, objective: "Mine" })
})

test("only the owner or an admin reaches a list, and nobody else learns the session exists", async () => {
  const ctx = await setup()
  const body = { revision: 0, objective: "Theirs", items }
  const unknown = "ses_00000000-0000-7000-8000-000000000000"
  const refused = async (sessionID: string) => [
    await ctx.other.client.session.tasks(sessionID).catch((cause) => [cause.status, cause.message]),
    await ctx.other.client.session.saveTasks(sessionID, body).catch((cause) => [cause.status, cause.message]),
  ]
  expect(await refused(ctx.session.id)).toEqual(await refused(unknown))
  expect((await refused(ctx.session.id)).map((answer) => (answer as unknown[])[0])).toEqual([404, 404])

  const readOnly = Client.create({
    baseUrl: ctx.url,
    token: await tokenFor(ctx.url, ctx.owner.account.email, ctx.owner.password, ["read"]),
  })
  await expect(readOnly.session.saveTasks(ctx.session.id, body)).rejects.toMatchObject({ status: 403 })
  await expect(Client.create({ baseUrl: ctx.url }).session.tasks(ctx.session.id)).rejects.toMatchObject({
    status: 401,
  })
  expect((await ctx.owner.client.session.tasks(ctx.session.id)).revision).toBe(0)

  expect((await ctx.admin.client.session.saveTasks(ctx.session.id, body)).revision).toBe(1)
})

test("an edit passes the input guards, secret redaction and the size limits", async () => {
  const ctx = await setup()
  const sessions = ctx.owner.client.session
  await ctx.owner.client.secret.put("MY_TOKEN", { value: "synthetic-token-value" })

  const saved = await sessions.saveTasks(ctx.session.id, {
    revision: 0,
    objective: "Use CODE-123",
    items: [{ text: "Send synthetic-token-value", status: "open" }],
  })
  expect(JSON.stringify(saved)).not.toContain("CODE-123")
  expect(JSON.stringify(saved)).not.toContain("synthetic-token-value")

  const save = (objective: string, extra: TaskList.Item[] = []) =>
    sessions.saveTasks(ctx.session.id, { revision: 1, objective, items: extra })
  await expect(save("forbidden")).rejects.toMatchObject({ status: 400 })
  await expect(save("x".repeat(1001))).rejects.toMatchObject({ status: 400 })
  await expect(
    save(
      "",
      Array.from({ length: 51 }, () => items[0]!),
    ),
  ).rejects.toMatchObject({ status: 400 })
  expect(await sessions.tasks(ctx.session.id)).toEqual(saved)
})
