/**
 * A call that needs an account the run's user has not connected waits with `connection.required`, and goes on when
 * that user saves their own connection. Real server, real client, a signed-in browser cookie, a local HTTP service.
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
import { ConnectFlow } from "@xone/contracts/connect-flow"
import type { Event } from "@xone/contracts/event"
import { Toolbox } from "@xone/contracts/toolbox"

import { Server } from "../src/server"
import { adminSession, cookieJar, userSession } from "./lib/client"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  for (const stop of cleanup.splice(0).reverse()) await stop()
})

const ticket: ScriptedModel.Reply = { calls: [{ name: "tickets_create_ticket", arguments: {} }] }
const CREDENTIAL = "synthetic-personal-token"
// `ConnectFlow` calls the page's own `fetch`, which `connect` stands in for.
const network = globalThis.fetch

async function setup() {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-connection-pause-"))
  cleanup.push(() => rm(directory, { recursive: true, force: true }))
  const files = FileStore.memory()
  const identity = IdentityStore.memory()
  const scripted = ScriptedModel.create([ticket, ...Array.from({ length: 5 }, () => ({ text: "Done." }))])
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
  const requests: (string | null)[] = []
  const api = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      requests.push(request.headers.get("authorization"))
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
  /** A person signed in as Chat and Studio are: the session cookie, which is what makes a run attended. */
  const person = async (email: string) => {
    const account = await userSession(url, identity, { email })
    const jar = cookieJar(url)
    await jar.request("/api/auth/login", { body: { email, password: account.password }, origin: url })
    const browser = ((input: RequestInfo | URL, init: RequestInit = {}) => {
      const headers = new Headers(init.headers)
      headers.set("cookie", jar.header())
      headers.set("origin", url)
      return network(new URL(String(input), url), { ...init, headers })
    }) as typeof fetch
    return { ...account, browser, client: Client.create({ baseUrl: url, fetch: browser }), token: account.client }
  }
  const alice = await person("alice@example.test")
  const bob = await person("bob@example.test")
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
  await admin.client.toolbox.maintainers(box.id, { maintainers: [admin.account.id as never], visibility: "org" })
  const agent = await admin.client.agent.create(
    AgentSpec.Input.parse({
      name: "desk",
      prompt: "Help.",
      tools: [{ toolbox: box.id, version, auth: { service: "per-user" } }],
    }),
  )
  await admin.client.agent.maintainers(agent.id, { maintainers: [alice.account.id as never] })
  const revision = (await alice.client.agent.draft(agent.id)).revision
  const start = async (client = alice.client) => {
    const session = await client.session.create({ agentID: agent.id, title: "Test" })
    return client.run.create({
      sessionID: session.id,
      agentID: agent.id,
      draft: true,
      expectedDraftRevision: revision,
      task: "File a ticket.",
    })
  }
  /** Follows a run until an event matches, then stops listening. */
  const until = async (runID: string, match: (event: Event.Info) => boolean) => {
    const seen: Event.Info[] = []
    const found = new AbortController()
    await alice.client.run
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
  /** Approves the write, then waits for the connect ask that follows. */
  const approveAndWait = async (runID: string) => {
    const permission = (await until(runID, (event) => event.type === "permission.asked")).at(-1)!
    if (permission.type !== "permission.asked") throw new Error("No approval")
    await alice.client.permission.reply(permission.request.id, "once")
    const asked = (await until(runID, (event) => event.type === "connection.required")).at(-1)!
    if (asked.type !== "connection.required") throw new Error("No connect ask")
    return asked.request
  }
  /** What the connect card of Chat and Studio does with a key: a per-user secret and a personal connection. */
  const connect = async (who: typeof alice, request: { toolboxID: string; authSchemeID: string }, value: string) => {
    globalThis.fetch = who.browser
    try {
      return await ConnectFlow.saveSecret(request as never, value)
    } finally {
      globalThis.fetch = network
    }
  }
  return { app, admin, alice, bob, box, requests, start, until, finished, approveAndWait, connect }
}

test("a missing personal connection pauses the approved write and sends it once after the person connects", async () => {
  const ctx = await setup()
  const run = await ctx.start()
  const request = await ctx.approveAndWait(run.id)
  expect(request).toMatchObject({
    toolboxID: ctx.box.id,
    toolbox: "tickets",
    authSchemeID: "service",
    tool: "tickets_create_ticket",
  })
  expect(ctx.requests).toEqual([])
  expect((await ctx.alice.client.run.writes(run.id)).map((write) => write.state)).toEqual(["requested"])

  // Another person saving their own connection answers nothing.
  await ctx.connect(ctx.bob, request, "synthetic-token-of-bob")
  expect(ctx.app.engine.connection.list(run.id)).toHaveLength(1)

  const connection = await ctx.connect(ctx.alice, request, CREDENTIAL)
  const events = await ctx.finished(run.id)

  expect(ctx.requests).toEqual([`Bearer ${CREDENTIAL}`])
  expect(events.filter((event) => event.type === "connection.required")).toHaveLength(1)
  expect(events.find((event) => event.type === "connection.resolved")).toMatchObject({
    outcome: "connected",
    connectionID: connection.id,
  })
  expect(events.find((event) => event.type === "tool.finished")).toMatchObject({ isError: false })
  expect((await ctx.alice.client.run.writes(run.id)).map((write) => write.state)).toEqual(["succeeded"])
  expect(JSON.stringify(events)).not.toContain(CREDENTIAL)
})

test("re-entering the key of an existing connection resumes the run", async () => {
  const ctx = await setup()
  const scheme = { toolboxID: ctx.box.id, authSchemeID: "service" }
  await ctx.connect(ctx.alice, scheme, CREDENTIAL)
  await ctx.alice.client.secret.remove(ConnectFlow.secretName(scheme as never))
  const run = await ctx.start()
  const request = await ctx.approveAndWait(run.id)

  await ctx.connect(ctx.alice, request, CREDENTIAL)
  await ctx.finished(run.id)

  expect(ctx.requests).toEqual([`Bearer ${CREDENTIAL}`])
})

test("cancelling a run that waits for a connection sends nothing and leaves no uncertain write", async () => {
  const ctx = await setup()
  const run = await ctx.start()
  await ctx.approveAndWait(run.id)

  await ctx.alice.client.run.cancel(run.id)
  const events = await ctx.finished(run.id)

  expect(ctx.requests).toEqual([])
  expect(events.find((event) => event.type === "connection.resolved")).toMatchObject({ outcome: "cancelled" })
  expect((await ctx.alice.client.run.writes(run.id)).map((write) => write.state)).toEqual(["not_sent"])
})

test("a run started with an API token rejects the connect ask at once", async () => {
  const ctx = await setup()
  const run = await ctx.start(ctx.alice.token)
  const permission = (await ctx.until(run.id, (event) => event.type === "permission.asked")).at(-1)!
  if (permission.type !== "permission.asked") throw new Error("No approval")
  await ctx.alice.client.permission.reply(permission.request.id, "once")
  const events = await ctx.finished(run.id)

  expect(events.find((event) => event.type === "connection.resolved")).toMatchObject({ outcome: "rejected" })
  expect(events.find((event) => event.type === "tool.finished")).toMatchObject({ isError: true })
  expect(ctx.requests).toEqual([])
  expect((await ctx.alice.client.run.writes(run.id)).map((write) => write.state)).toEqual(["not_sent"])
})
