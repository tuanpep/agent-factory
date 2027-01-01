/**
 * AGE-12: an approval covers exactly one call. Every "no call" case counts the requests a real local HTTP server got.
 */
import { afterEach, describe, expect, spyOn, test } from "bun:test"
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
import type { Permission } from "@xone/contracts/permission"
import { Toolbox } from "@xone/contracts/toolbox"

import { Server } from "../src/server"
import { adminSession, userSession } from "./lib/client"

/** Synthetic. `MARK` is the part no surface may show, even as a fragment. */
const SECRET = "synthetic-AGE12-canary-000111222"
const MARK = "canary-000"
const TOOL = "tickets_create_ticket"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  for (const stop of cleanup.splice(0).reverse()) await stop()
})

type Asked = Event.Of<"permission.asked">

/** A real HTTP service that records every request it gets. */
function service(hostname = "127.0.0.1") {
  const requests: { method: string; path: string; body: unknown; authorization: string | null }[] = []
  const server = Bun.serve({
    port: 0,
    hostname,
    async fetch(request) {
      requests.push({
        method: request.method,
        path: new URL(request.url).pathname,
        body: request.method === "POST" ? await request.json() : null,
        authorization: request.headers.get("authorization"),
      })
      return Response.json({ id: "TICKET-0001" })
    },
  })
  cleanup.push(() => server.stop(true))
  return { url: `http://${hostname}:${server.port}`, host: `${hostname}:${server.port}`, requests }
}

const ticket = (args: object = { queue: "finance", amount: 42 }): ScriptedModel.Reply => ({
  calls: [{ name: TOOL, arguments: args }],
})

async function setup(
  script: ScriptedModel.Reply[],
  options: { permission?: Record<string, unknown>; guardrail?: object } = {},
) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-approval-"))
  cleanup.push(() => rm(directory, { recursive: true, force: true }))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const identity = IdentityStore.memory()
  const scripted = ScriptedModel.create([...script, { text: "Done." }])
  const application = await Server.compose(config, {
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
  const settings = (permission: Record<string, unknown>) =>
    app.settings.update({
      ...app.settings.get(),
      permission: permission as never,
      egress: { approvedInternalHosts: ["127.0.0.1"] },
    })
  await settings(options.permission ?? {})
  const server = Server.listen(application, { port: 0 })
  cleanup.push(async () => {
    server.stop(true)
    await app.close()
  })
  const url = server.url.origin
  const api = service()
  const admin = await adminSession(url, identity)
  const user = await userSession(url, identity, { email: "requester@example.test" })
  await app.secrets.put(admin.account.id, "TICKET_TOKEN", SECRET)

  const box = await admin.client.toolbox.create(
    Toolbox.Input.parse({
      name: "tickets",
      description: "Synthetic ticket service.",
      prefix: "tickets",
      auth: [{ id: "service", type: "bearer", hosts: [api.host], scheme: "http" }],
      sources: [
        {
          type: "api",
          id: "tickets-api",
          name: "Tickets API",
          baseUrl: api.url,
          allowHosts: ["127.0.0.1"],
          limits: { rateLimitPerMinute: 0, timeoutMs: 2000 },
          operations: [
            {
              name: "create_ticket",
              description: "Create one ticket.",
              method: "POST",
              path: "/queues/{queue}/tickets",
              parameters: {
                type: "object",
                additionalProperties: false,
                required: ["queue", "amount"],
                properties: { queue: { type: "string" }, amount: { type: "number" }, note: { type: "string" } },
              },
              fixed: { query: {} },
              response: { select: ["id"], maxBytes: 2000 },
              risk: "write",
            },
          ],
        },
      ],
    }),
  )
  const published = await admin.client.toolbox.publish(box.id, {})
  /** The connection routes have no typed client. */
  async function manage(method: string, route: string, body: object) {
    const response = await fetch(`${url}${route}`, {
      method,
      headers: { authorization: `Bearer ${admin.token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    })
    if (!response.ok) throw new Error(`${method} ${route}: ${response.status} ${await response.text()}`)
    return (await response.json()) as { id: string }
  }
  const connection = await manage("POST", "/api/connections", {
    toolboxID: box.id,
    authSchemeID: "service",
    scope: "shared",
    secret: "TICKET_TOKEN",
  })
  const disableConnection = () => manage("PATCH", `/api/connections/${connection.id}`, { disabled: true })
  const core = await admin.client.toolbox.create(
    Toolbox.Input.parse({ name: "web", prefix: "web", sources: [{ type: "native", tools: ["http_fetch"] }] }),
  )
  const coreVersion = await admin.client.toolbox.publish(core.id, {})
  const guardrail = options.guardrail
    ? await admin.client.registry.create({ kind: "guardrail", name: "guard", spec: options.guardrail as never })
    : undefined
  const agent = await admin.client.agent.create(
    AgentSpec.Input.parse({
      name: "ticketer",
      prompt: "File tickets.",
      tools: [
        { toolbox: box.id, version: published.publishedVersion! },
        { toolbox: core.id, version: coreVersion.publishedVersion! },
      ],
      ...(guardrail ? { guardrails: [guardrail.id] } : {}),
    }),
  )

  const events: Event.Info[] = []
  let ended = false
  const waiting = new Set<() => void>()

  async function launch() {
    const run = await user.client.run.create({ agentID: agent.id, task: "File the ticket." })
    const following = user.client.run.events(run.id, {
      onEvent(event) {
        if (!("seq" in event)) return
        events.push(event)
        if (event.type === "run.finished") ended = true
        for (const wake of waiting) wake()
      },
    })
    cleanup.push(async () => {
      app.engine.cancel(run.id)
      await following.catch(() => undefined)
    })
    return run
  }

  /** The `count`th approval request, or a failure when the run ends without it. */
  async function asked(count = 1): Promise<Asked> {
    while (true) {
      const found = events.filter((event): event is Asked => event.type === "permission.asked")[count - 1]
      if (found) return found
      if (ended) throw new Error(`The run ended without approval request ${count}`)
      await next()
    }
  }

  async function finished() {
    while (!ended) await next()
    return events
  }

  function next() {
    return new Promise<void>((resolve) => {
      const wake = () => {
        waiting.delete(wake)
        resolve()
      }
      waiting.add(wake)
    })
  }

  const reply = (request: Permission.Request, value: Permission.Reply = "once", edit?: object | string) =>
    user.client.permission.reply(
      request.id,
      value,
      undefined,
      undefined,
      edit === undefined ? undefined : { arguments: typeof edit === "string" ? edit : JSON.stringify(edit) },
    )

  return {
    url,
    app,
    api,
    admin,
    user,
    agent,
    connection,
    disableConnection,
    settings,
    events,
    launch,
    asked,
    finished,
    reply,
    requests: scripted.requests,
  }
}

const results = (events: Event.Info[]) =>
  events.filter((event): event is Event.Of<"tool.finished"> => event.type === "tool.finished")

describe("an exact approval", () => {
  test("an approved unchanged write runs once", async () => {
    const ctx = await setup([ticket()])
    await ctx.launch()
    const first = await ctx.asked()
    expect(ctx.api.requests).toEqual([])
    await ctx.reply(first.request)
    await expect(ctx.reply(first.request)).rejects.toMatchObject({ status: 404 })
    await ctx.finished()
    expect(ctx.api.requests.map((request) => request.body)).toEqual([{ amount: 42 }])
  })

  test("an edit that leaves the parsed arguments unchanged is an ordinary approval", async () => {
    const ctx = await setup([ticket()])
    await ctx.launch()
    const first = await ctx.asked()
    await ctx.reply(first.request, "once", '{ "amount": 42.0, "queue": "finance" }')
    await ctx.finished()
    expect(ctx.api.requests).toHaveLength(1)
    expect(ctx.events.filter((event) => event.type === "permission.asked")).toHaveLength(1)
    expect(ctx.events.find((event) => event.type === "permission.replied")).not.toHaveProperty("edit")
  })

  test("editing 42 to 43 needs a new approval, and replaying the old one does nothing", async () => {
    const ctx = await setup([ticket()])
    await ctx.launch()
    const first = await ctx.asked()
    await ctx.reply(first.request, "once", { queue: "finance", amount: 43 })

    const second = await ctx.asked(2)
    expect(second.request.id).not.toBe(first.request.id)
    expect(JSON.parse(second.request.arguments)).toEqual({ queue: "finance", amount: 43 })
    await expect(ctx.reply(first.request)).rejects.toMatchObject({ status: 404 })
    await expect(ctx.reply(first.request, "once", { queue: "finance", amount: 43 })).rejects.toMatchObject({
      status: 404,
    })
    expect(ctx.api.requests).toEqual([])

    await ctx.reply(second.request)
    await ctx.finished()
    expect(ctx.api.requests.map((request) => request.body)).toEqual([{ amount: 43 }])
    expect(results(ctx.events)).toEqual([expect.objectContaining({ approval: "allowed", isError: false })])
  })

  test("a changed destination needs a new approval, and rejecting it sends nothing", async () => {
    const ctx = await setup([ticket()])
    await ctx.launch()
    await ctx.reply((await ctx.asked()).request, "once", { queue: "payroll", amount: 42 })
    const second = await ctx.asked(2)
    expect(JSON.parse(second.request.arguments)).toMatchObject({ queue: "payroll" })
    await ctx.reply(second.request, "reject")
    await ctx.finished()
    expect(ctx.api.requests).toEqual([])
  })

  test("`always` on an edit saves no rule and grants nothing", async () => {
    const ctx = await setup([ticket()])
    await ctx.launch()
    const first = await ctx.asked()
    await ctx.user.client.permission.reply(first.request.id, "always", undefined, true, {
      arguments: JSON.stringify({ queue: "finance", amount: 43 }),
    })
    const second = await ctx.asked(2)
    expect(await ctx.user.client.permission.rules()).toEqual([])
    await ctx.reply(second.request, "reject")
    await ctx.finished()
    expect(ctx.api.requests).toEqual([])
  })

  test("an edit is asked about even where a rule would allow the edited call", async () => {
    const other = service()
    const ctx = await setup([{ calls: [{ name: "http_fetch", arguments: { url: "http://example.invalid/a" } }] }], {
      permission: { http_fetch: { "*": "allow", "example.invalid": "ask" } },
    })
    await ctx.launch()
    await ctx.reply((await ctx.asked()).request, "once", { url: `${other.url}/b` })
    const second = await ctx.asked(2)
    expect(other.requests).toEqual([])
    await ctx.reply(second.request)
    await ctx.finished()
    expect(other.requests.map((request) => request.path)).toEqual(["/b"])
  })
})

describe("an edit passes every check again", () => {
  test("a host the rules deny gets no request", async () => {
    const other = service()
    const ctx = await setup([{ calls: [{ name: "http_fetch", arguments: { url: "http://example.invalid/a" } }] }], {
      permission: { http_fetch: { "*": "ask", "127.0.0.1": "deny" } },
    })
    await ctx.launch()
    await ctx.reply((await ctx.asked()).request, "once", { url: `${other.url}/b` })
    await ctx.finished()
    expect(other.requests).toEqual([])
    expect(results(ctx.events)).toEqual([expect.objectContaining({ approval: "denied", isError: true })])
  })

  test("a host egress forbids gets no request, even once approved", async () => {
    // Loopback, but not the address the operator approved.
    const other = service("127.0.0.2")
    const ctx = await setup([{ calls: [{ name: "http_fetch", arguments: { url: "http://example.invalid/a" } }] }], {
      permission: { http_fetch: "ask" },
    })
    await ctx.launch()
    await ctx.reply((await ctx.asked()).request, "once", { url: `${other.url}/b` })
    await ctx.reply((await ctx.asked(2)).request)
    await ctx.finished()
    expect(other.requests).toEqual([])
    expect(results(ctx.events)).toEqual([expect.objectContaining({ isError: true })])
  })

  for (const [name, edit] of [
    ["not JSON", "{amount"],
    ["a wrong type", { queue: "finance", amount: "forty-three" }],
    ["a missing field", { amount: 43 }],
    ["an unknown field", { queue: "finance", amount: 42, extra: true }],
  ] as const) {
    test(`an invalid edit (${name}) gets no request`, async () => {
      const ctx = await setup([ticket()])
      await ctx.launch()
      await ctx.reply((await ctx.asked()).request, "once", edit)
      await ctx.finished()
      expect(ctx.api.requests).toEqual([])
      expect(results(ctx.events)).toEqual([expect.objectContaining({ isError: true })])
    })
  }

  test("an edit a tool.input guard blocks gets no request and is not recorded", async () => {
    const ctx = await setup([ticket()], {
      guardrail: {
        type: "pattern",
        words: ["forbidden-note"],
        action: "block",
        stages: ["tool.input"],
        onError: "block",
      },
    })
    await ctx.launch()
    await ctx.reply((await ctx.asked()).request, "once", { queue: "finance", amount: 42, note: "forbidden-note" })
    await ctx.finished()
    expect(ctx.api.requests).toEqual([])
    expect(ctx.events.some((event) => event.type === "guardrail.tripped")).toBe(true)
    expect(JSON.stringify(ctx.events)).not.toContain("forbidden-note")
  })
})

describe("authority is checked again before the call", () => {
  test("a rule that now denies the tool stops an approved call", async () => {
    const ctx = await setup([ticket()])
    await ctx.launch()
    const first = await ctx.asked()
    await ctx.settings({ [TOOL]: "deny" })
    await ctx.reply(first.request)
    await ctx.finished()
    expect(ctx.api.requests).toEqual([])
    expect(results(ctx.events)).toEqual([expect.objectContaining({ approval: "denied", isError: true })])
  })

  test("a disabled user's approved call is not sent", async () => {
    const ctx = await setup([ticket()])
    await ctx.launch()
    const first = await ctx.asked()
    await ctx.admin.client.user.update(ctx.user.account.id, { disabled: true })
    await ctx.admin.client.permission.reply(first.request.id, "once")
    await waitForRun(ctx, first.runID)
    expect(ctx.api.requests).toEqual([])
  })

  test("a deleted agent's approved call is not sent", async () => {
    const ctx = await setup([ticket()])
    await ctx.launch()
    const first = await ctx.asked()
    await ctx.admin.client.agent.remove(ctx.agent.id)
    await ctx.reply(first.request)
    await ctx.finished()
    expect(ctx.api.requests).toEqual([])
  })

  test("a revoked API key's run sends nothing, even once approved", async () => {
    const ctx = await setup([ticket()])
    await ctx.app.settings.update({
      ...ctx.app.settings.get(),
      unattended: { ...ctx.app.settings.get().unattended, onAsk: "wait" },
    })
    const created = await ctx.admin.client.agentKey.create(ctx.agent.id, { name: "ci" })
    const keyed = Client.create({ baseUrl: ctx.url, token: created.key })
    const run = await keyed.run.create({ task: "File the ticket." })
    let pending = await ctx.admin.client.permission.list()
    while (!pending.length) {
      await Bun.sleep(5)
      pending = await ctx.admin.client.permission.list()
    }
    await ctx.admin.client.agentKey.revoke(ctx.agent.id, created.info.id)
    await ctx.admin.client.permission.reply(pending[0]!.id, "once")
    await waitForRun(ctx, run.id)
    expect(ctx.api.requests).toEqual([])
  })

  test("a disabled connection gets no request", async () => {
    const ctx = await setup([ticket()])
    await ctx.launch()
    const first = await ctx.asked()
    await ctx.disableConnection()
    await ctx.reply(first.request)
    await ctx.finished()
    expect(ctx.api.requests).toEqual([])
  })
})

describe("what is stored and shown", () => {
  test("the operation is named before the call, without the original arguments", async () => {
    const ctx = await setup([ticket()])
    await ctx.launch()
    const first = await ctx.asked()
    const called = ctx.events.find((event) => event.type === "tool.called")
    expect(called).toMatchObject({
      effect: "unsafe",
      resources: ["127.0.0.1"],
      pin: { toolName: TOOL },
      connections: [{ authSchemeID: "service", scope: "shared", connectionID: ctx.connection.id }],
    })
    expect(first.request).toMatchObject({
      effect: "unsafe",
      attempt: 1,
      connections: [{ connectionID: ctx.connection.id }],
    })
    await ctx.reply(first.request, "reject")
  })

  test("a known secret is hidden everywhere and the approved call still gets it", async () => {
    const logs: string[] = []
    const spies = (["log", "warn", "error", "info", "debug"] as const).map((level) =>
      spyOn(console, level).mockImplementation((...parts: unknown[]) => void logs.push(Bun.inspect(parts))),
    )
    cleanup.push(() => spies.forEach((spy) => spy.mockRestore()))
    const ctx = await setup([ticket({ queue: "finance", amount: 42, note: SECRET })])
    await ctx.launch()
    const first = await ctx.asked()
    const listed = await ctx.user.client.permission.list()
    expect(JSON.stringify(listed)).not.toContain(MARK)
    expect(first.request.arguments).toContain("***")

    // An editor sends back what it was shown, with one other field changed.
    await ctx.reply(first.request, "once", { ...JSON.parse(first.request.arguments), amount: 43 })
    const second = await ctx.asked(2)
    expect(JSON.stringify(await ctx.user.client.permission.list())).not.toContain(MARK)
    await ctx.reply(second.request)
    await ctx.finished()

    expect(ctx.api.requests.map((request) => request.body)).toEqual([{ amount: 43, note: SECRET }])
    expect(JSON.stringify(ctx.events)).not.toContain(MARK)
    expect(logs.join("\n")).not.toContain(MARK)
  })

  test("a secret typed into an edit is not recorded, also when the edit is refused", async () => {
    const ctx = await setup([ticket()])
    await ctx.launch()
    await ctx.reply((await ctx.asked()).request, "once", `{"queue": "finance", "amount": "${SECRET}"}`)
    await ctx.finished()
    expect(ctx.api.requests).toEqual([])
    expect(JSON.stringify(ctx.events)).not.toContain(MARK)
  })
})

/** A disabled user can no longer read events, so wait on the stored run. */
async function waitForRun(ctx: Awaited<ReturnType<typeof setup>>, runID: string) {
  while ((await ctx.app.engine.store.get(runID))?.status === "running") await Bun.sleep(5)
}
