/**
 * AGE-11: the calls Studio's test session makes, against a real server with the real client. The session is bound to
 * one saved draft revision; follow-ups, answers, cancel and reload are the public routes and nothing else.
 */
import { afterEach, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentStore } from "@xone/builder/agent-store"
import { Artifacts } from "@xone/builder/artifacts"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { ConnectionStore } from "@xone/builder/connection-store"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { RegistryStore } from "@xone/builder/registry-store"
import { SecretStore } from "@xone/builder/secret-store"
import { ToolboxStore } from "@xone/builder/toolbox-store"
import { AgentSpec } from "@xone/contracts/agent-spec"
import { Client } from "@xone/contracts/client"
import type { Event } from "@xone/contracts/event"
import { FollowUp } from "@xone/contracts/follow-up"
import { RunTimeline } from "@xone/contracts/run-timeline"
import { Toolbox } from "@xone/contracts/toolbox"

import { Server } from "../src/server"
import { adminSession, cookieJar, userSession } from "./lib/client"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  for (const stop of cleanup.splice(0).reverse()) await stop()
})

async function setup(script: ScriptedModel.Reply[]) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-draft-session-"))
  cleanup.push(() => rm(directory, { recursive: true, force: true }))
  const files = FileStore.memory()
  const identity = IdentityStore.memory()
  const scripted = ScriptedModel.create([...script, ...Array.from({ length: 5 }, () => ({ text: "Done." }))])
  const application = await Server.compose(await Config.load({ directory }), {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    secretStore: SecretStore.memory(),
    secretKeyring: { active: "k1", keys: { k1: Buffer.alloc(32, 9).toString("base64") } },
    connections: ConnectionStore.memory(),
    toolboxes: ToolboxStore.memory(),
    identity,
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
    runs: Store.memory(),
    model: scripted.model,
  })
  const app = application.builder
  await app.settings.update({ ...app.settings.get(), egress: { approvedInternalHosts: ["127.0.0.1"] } })
  const server = Server.listen(application, { port: 0 })
  const requests: string[] = []
  const api = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      requests.push(request.method)
      return Response.json({ ok: true })
    },
  })
  cleanup.push(async () => {
    server.stop(true)
    api.stop(true)
    await app.close()
  })
  const url = server.url.origin
  const admin = await adminSession(url, identity)
  const account = await userSession(url, identity, { email: "builder@example.test" })
  // Studio calls with the browser's session cookie, which is what makes its runs attended ones.
  const jar = cookieJar(url)
  await jar.request("/api/auth/login", {
    body: { email: account.account.email, password: account.password },
    origin: url,
  })
  const browser = ((input: RequestInfo | URL, init: RequestInit = {}) => {
    const headers = new Headers(init.headers)
    headers.set("cookie", jar.header())
    headers.set("origin", url)
    return fetch(input, { ...init, headers })
  }) as typeof fetch
  const builder = { account: account.account, client: Client.create({ baseUrl: url, fetch: browser }), fetch: browser }
  const host = `127.0.0.1:${api.port}`
  const box = await admin.client.toolbox.create(
    Toolbox.Input.parse({
      name: "tickets",
      prefix: "tickets",
      auth: [{ id: "service", type: "bearer", hosts: [host], scheme: "http" }],
      sources: [
        {
          type: "api",
          baseUrl: `http://${host}`,
          operations: [
            {
              name: "create_ticket",
              description: "Create one ticket.",
              method: "POST",
              path: "/tickets",
              parameters: { type: "object", additionalProperties: false, properties: {} },
              risk: "write",
            },
          ],
        },
      ],
    }),
  )
  const version = (await admin.client.toolbox.publish(box.id, {})).publishedVersion!
  await admin.client.toolbox.maintainers(box.id, {
    maintainers: [admin.account.id as never],
    visibility: "org",
  })
  const spec = AgentSpec.Input.parse({
    name: "desk",
    prompt: "Help.",
    tools: [{ toolbox: box.id, version }],
  })
  const agent = await admin.client.agent.create(spec)
  await admin.client.agent.maintainers(agent.id, { maintainers: [builder.account.id as never] })
  const revision = (await builder.client.agent.draft(agent.id)).revision

  const connect = async () => {
    await admin.client.secret.put("TICKET_TOKEN", { value: "synthetic-token-value" })
    await app.connections.create(
      { toolboxID: box.id as never, authSchemeID: "service", scope: "shared", secret: "TICKET_TOKEN" },
      { id: admin.account.id as never, email: admin.account.email, name: admin.account.name, role: "admin" },
    )
  }
  const session = await builder.client.session.create({ agentID: agent.id, title: "Draft test" })
  const start = (task: string, extra: { attachments?: string[] } = {}) =>
    builder.client.run.create({
      sessionID: session.id,
      agentID: agent.id,
      draft: true,
      expectedDraftRevision: revision,
      task,
      ...extra,
    })
  /** Follows a run until an event matches, then stops listening. */
  const until = async (runID: string, match: (event: Event.Info) => boolean) => {
    const seen: Event.Info[] = []
    const found = new AbortController()
    await builder.client.run
      .events(runID, {
        signal: found.signal,
        onEvent(event) {
          if (!("seq" in event)) return
          seen.push(event)
          if (match(event)) found.abort()
        },
      })
      .catch((cause: unknown) => {
        if (!found.signal.aborted) throw cause
      })
    return seen
  }
  const finished = (runID: string) => until(runID, (event) => event.type === "run.finished")
  return { app, admin, builder, agent, spec, session, revision, scripted, requests, connect, start, until, finished }
}

const ticket: ScriptedModel.Reply = { calls: [{ name: "tickets_create_ticket", arguments: {} }] }

test("a session tests one saved revision: an upload that fails and is retried, then a save made elsewhere", async () => {
  const ctx = await setup([])
  const { client } = ctx.builder
  await expect(client.session.upload(ctx.session.id, new Blob([]), "orders.csv")).rejects.toMatchObject({
    status: 400,
  })
  const file = await client.session.upload(ctx.session.id, new Blob(["a,b\n"], { type: "text/csv" }), "orders.csv")
  const first = await ctx.start("Read it.", { attachments: [file.id] })
  await ctx.finished(first.id)
  expect(first.snapshot?.target).toMatchObject({ kind: "draft", revision: ctx.revision })

  await ctx.admin.client.agent.saveDraft(ctx.agent.id, { ...ctx.spec, prompt: "Changed elsewhere." })
  await expect(ctx.start("Again.")).rejects.toMatchObject({
    status: 409,
    fields: [{ path: ["expectedDraftRevision"] }],
  })

  const reloaded = await client.session.get(ctx.session.id)
  expect(reloaded.runs.map((run) => run.id)).toEqual([first.id])
  expect(reloaded.runs[0]!.snapshot?.target).toMatchObject({ revision: ctx.revision })
  expect(ctx.scripted.requests).toHaveLength(1)
})

test("while a run waits: a question, then a denial, with plain text queued and files held back", async () => {
  const ctx = await setup([{ calls: [{ name: "ask_user", arguments: { question: "Proceed?" } }] }, ticket])
  await ctx.connect()
  const { client } = ctx.builder
  const run = await ctx.start("File a ticket.")
  const asked = (await ctx.until(run.id, (event) => event.type === "input.requested")).at(-1)!
  if (asked.type !== "input.requested") throw new Error("No question")

  // The rule Studio applies matches what the server does: text joins the run, a file cannot.
  expect(FollowUp.route({ running: true })).toBe("queue")
  expect(FollowUp.route({ running: true, files: 1 })).toBe("wait")
  const file = await client.session.upload(ctx.session.id, new Blob(["x"]), "late.txt")
  await expect(ctx.start("With a file.", { attachments: [file.id] })).rejects.toMatchObject({ status: 400 })
  await client.run.input(run.id, { message: "Mark it urgent." })
  await client.run.input(run.id, { requestID: asked.request.id, answer: "Yes" })
  // The same answer again is a conflict the page has to read past, not a second answer.
  await expect(client.run.input(run.id, { requestID: asked.request.id, answer: "No" })).rejects.toBeInstanceOf(
    Client.Error,
  )

  const permission = (await ctx.until(run.id, (event) => event.type === "permission.asked")).at(-1)!
  if (permission.type !== "permission.asked") throw new Error("No approval")
  expect(ctx.requests).toEqual([])
  await client.permission.reply(permission.request.id, "reject", "Not now")
  await expect(client.permission.reply(permission.request.id, "once")).rejects.toMatchObject({ status: 404 })
  const events = await ctx.finished(run.id)

  expect(ctx.requests).toEqual([])
  expect(ctx.scripted.requests.some((request) => JSON.stringify(request.messages).includes("Mark it urgent."))).toBe(
    true,
  )
  // What the page folds from the stream agrees with what the API says about the run.
  const stored = await client.run.get(run.id)
  const view = RunTimeline.fold(run, events)
  expect(view.status).toBe(stored.status)
  expect(RunTimeline.answerText(view)).toBe(stored.answer)
})
