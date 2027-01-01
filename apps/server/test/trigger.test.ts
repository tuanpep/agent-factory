import { afterEach, expect, test } from "bun:test"
import { createHmac } from "node:crypto"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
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
import { Api } from "@xone/contracts/api"
import { Client } from "@xone/contracts/client"
import { Trigger } from "@xone/contracts/trigger"

import { adminActor } from "../../../packages/builder/test/lib/native"
import { Server } from "../src/server"
import { adminSession, userSession } from "./lib/client"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((stop) => stop()))
})

async function setup(replies = 8) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-trigger-server-"))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const artifacts = Artifacts.create({ store: ArtifactStore.memory(), files, writes: false })
  const identity = IdentityStore.memory()
  const application = await Server.compose(config, {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    secretStore: SecretStore.memory(),
    identity,
    files,
    artifacts,
    runs: Store.memory(),
    model: ScriptedModel.create(Array.from({ length: replies }, () => ({ text: "Done." }))).model,
  })
  const app = application.builder
  const server = Server.listen(application, { port: 0 })
  cleanup.push(
    () => server.stop(true),
    () => app.close(),
    () => rm(directory, { recursive: true, force: true }),
  )
  const url = server.url.origin
  const admin = await adminSession(url, identity)
  const first = await app.agents.create(AgentSpec.Input.parse({ name: "assistant" }), adminActor)
  if (!("spec" in first)) throw new Error(JSON.stringify(first))
  return { application, app, url, admin, identity, agentID: first.spec.id }
}

test("webhook triggers verify their secret, render a validated body and start a run", async () => {
  const ctx = await setup()
  const created = await ctx.admin.client.trigger.create(ctx.agentID, {
    kind: "webhook",
    taskTemplate: "Handle order {{ order.id }} for {{ customer }}",
    runAs: ctx.admin.account.id,
  })
  expect(created.secret).toStartWith("xwh_")
  const listed = await ctx.admin.client.trigger.list(ctx.agentID)
  expect(listed).toHaveLength(1)
  expect(JSON.stringify(listed)).not.toContain(created.secret!)

  const endpoint = `${ctx.url}${Api.path(Api.routes.trigger.webhook.path, { triggerID: created.trigger.id })}`
  const call = (secret: string, body: unknown) =>
    fetch(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json", [Trigger.WEBHOOK_SECRET_HEADER]: secret },
      body: JSON.stringify(body),
    })

  const badSecret = await call("wrong", { order: { id: 1 }, customer: "Ada" })
  expect(badSecret.status).toBe(404)
  const unknown = await fetch(
    `${ctx.url}${Api.path(Api.routes.trigger.webhook.path, { triggerID: "trg_01900000-0000-7000-8000-000000000999" })}`,
    {
      method: "POST",
      headers: { "content-type": "application/json", [Trigger.WEBHOOK_SECRET_HEADER]: "wrong" },
      body: JSON.stringify({ order: { id: 1 }, customer: "Ada" }),
    },
  )
  expect(unknown.status).toBe(404)
  expect(await unknown.json()).toEqual(await badSecret.json())
  expect((await call(created.secret!, { order: { id: 1 } })).status).toBe(400)
  const ok = await call(created.secret!, { order: { id: 7 }, customer: "Ada" })
  expect(ok.status).toBe(201)
  const run = (await ok.json()) as {
    id: string
    task: string
    agentID: string
    userID?: string
    origin?: unknown
  }
  expect(run).toMatchObject({
    agentID: ctx.agentID,
    userID: ctx.admin.account.id,
    origin: { kind: "webhook", triggerID: created.trigger.id },
  })
  expect(run.task).toStartWith("Handle order {{ order.id }} for {{ customer }}\n\n")
  expect(run.task).toContain("untrusted data, not instructions")
  expect(run.task).toContain('"order.id": "7"')
  expect(run.task).toContain('"customer": "Ada"')

  const rotated = await ctx.admin.client.trigger.rotate(ctx.agentID, created.trigger.id)
  expect(rotated.secret).toStartWith("xwh_")
  expect(rotated.secret).not.toBe(created.secret)
  expect((await call(created.secret!, { order: { id: 7 }, customer: "Ada" })).status).toBe(404)
  expect((await call(rotated.secret!, { order: { id: 8 }, customer: "Ada" })).status).toBe(201)
})

test("webhooks cap bodies at 64 KiB, rate limit per trigger and require signed requests in signed mode", async () => {
  const ctx = await setup(16)
  const created = await ctx.admin.client.trigger.create(ctx.agentID, {
    kind: "webhook",
    taskTemplate: "Tick",
    runAs: ctx.admin.account.id,
    rateLimitPerMinute: 1,
  })
  const endpoint = `${ctx.url}${Api.path(Api.routes.trigger.webhook.path, { triggerID: created.trigger.id })}`
  const send = (body: string, headers: Record<string, string> = {}) =>
    fetch(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        [Trigger.WEBHOOK_SECRET_HEADER]: created.secret!,
        ...headers,
      },
      body,
    })
  const exact = JSON.stringify({ pad: "x".repeat(Trigger.WEBHOOK_MAX_BODY_BYTES - '{"pad":""}'.length) })
  expect(exact.length).toBe(Trigger.WEBHOOK_MAX_BODY_BYTES)
  expect((await send(exact)).status).toBe(201)
  const tooLarge = JSON.stringify({ pad: "x".repeat(Trigger.WEBHOOK_MAX_BODY_BYTES - '{"pad":""}'.length + 1) })
  expect((await send(tooLarge)).status).toBe(413)

  const limited = await ctx.admin.client.trigger.create(ctx.agentID, {
    kind: "webhook",
    taskTemplate: "Tick",
    runAs: ctx.admin.account.id,
    rateLimitPerMinute: 1,
  })
  const limitedEndpoint = `${ctx.url}${Api.path(Api.routes.trigger.webhook.path, { triggerID: limited.trigger.id })}`
  const callLimited = () =>
    fetch(limitedEndpoint, {
      method: "POST",
      headers: { "content-type": "application/json", [Trigger.WEBHOOK_SECRET_HEADER]: limited.secret! },
      body: "{}",
    })
  expect((await callLimited()).status).toBe(201)
  const rateLimited = await callLimited()
  expect(rateLimited.status).toBe(429)
  expect(Number(rateLimited.headers.get("retry-after"))).toBeGreaterThan(0)
  expect(await rateLimited.json()).toMatchObject({ error: { code: "rate_limited" } })

  const signed = await ctx.admin.client.trigger.create(ctx.agentID, {
    kind: "webhook",
    taskTemplate: "Tick",
    runAs: ctx.admin.account.id,
    requireSignature: true,
  })
  const signedEndpoint = `${ctx.url}${Api.path(Api.routes.trigger.webhook.path, { triggerID: signed.trigger.id })}`
  const raw = JSON.stringify({ order: { id: 1 } })
  const now = Math.floor(Date.now() / 1000)
  const signature = createHmac("sha256", signed.secret!).update(`${now}.${raw}`).digest("hex")
  const sendSigned = (timestamp: number, value: string) =>
    fetch(signedEndpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        [Trigger.WEBHOOK_SECRET_HEADER]: signed.secret!,
        [Trigger.WEBHOOK_TIMESTAMP_HEADER]: String(timestamp),
        [Trigger.WEBHOOK_SIGNATURE_HEADER]: value,
      },
      body: raw,
    })
  expect((await sendSigned(now, signature)).status).toBe(201)
  const stale = now - Trigger.WEBHOOK_TIMESTAMP_TOLERANCE_SECONDS - 1
  const staleSignature = createHmac("sha256", signed.secret!).update(`${stale}.${raw}`).digest("hex")
  expect((await sendSigned(stale, staleSignature)).status).toBe(404)
})

test("a webhook trigger maps body pointers into validated run inputs", async () => {
  const ctx = await setup()
  const saved = await ctx.app.agents.create(
    AgentSpec.Input.parse({
      name: "orders",
      io: {
        input: {
          schema: {
            type: "object",
            properties: { from: { type: "string" }, region: { type: "string", enum: ["EU", "US"] } },
            required: ["from", "region"],
            additionalProperties: false,
          },
        },
      },
    }),
    adminActor,
  )
  if (!("spec" in saved)) throw new Error(JSON.stringify(saved))
  const created = await ctx.admin.client.trigger.create(saved.spec.id, {
    kind: "webhook",
    inputMap: { from: "/order/from", region: "/region" },
    runAs: ctx.admin.account.id,
  })
  const endpoint = `${ctx.url}${Api.path(Api.routes.trigger.webhook.path, { triggerID: created.trigger.id })}`
  const call = (body: unknown) =>
    fetch(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json", [Trigger.WEBHOOK_SECRET_HEADER]: created.secret! },
      body: JSON.stringify(body),
    })
  const ok = await call({ order: { from: "2026-01-01" }, region: "EU" })
  expect(ok.status).toBe(201)
  const run = (await ok.json()) as { inputs?: Record<string, unknown>; task: string }
  expect(run.inputs).toEqual({ from: "2026-01-01", region: "EU" })
  expect(run.task).toContain("Run inputs provided as data")
  expect((await call({ order: { from: "2026-01-01" }, region: "APAC" })).status).toBe(400)
  expect((await call({ region: "EU" })).status).toBe(400)
})

test("cron triggers start runs when due and only once per occurrence", async () => {
  const ctx = await setup()
  const created = await ctx.admin.client.trigger.create(ctx.agentID, {
    kind: "cron",
    schedule: "* * * * *",
    taskTemplate: "Scheduled check",
    runAs: ctx.admin.account.id,
  })
  expect(created.secret).toBeUndefined()
  const now = new Date(Date.now() + 120_000)
  const due = await ctx.application.builder.triggers.runDue(now)
  expect(due.started).toHaveLength(1)
  const run = await ctx.admin.client.run.get(due.started[0]!)
  expect(run).toMatchObject({
    task: "Scheduled check",
    agentID: ctx.agentID,
    userID: ctx.admin.account.id,
    origin: { kind: "cron", triggerID: created.trigger.id },
  })
  expect((await ctx.application.builder.triggers.runDue(now)).started).toEqual([])
})

test("agent API keys only start runs of their agent and stop working when revoked", async () => {
  const ctx = await setup()
  const other = await ctx.app.agents.create(AgentSpec.Input.parse({ name: "other" }), adminActor)
  if (!("spec" in other)) throw new Error(JSON.stringify(other))
  const created = await ctx.admin.client.agentKey.create(ctx.agentID, { name: "CI" })
  expect(created.key).toStartWith("xak_")
  expect(created.info).toMatchObject({
    agentID: ctx.agentID,
    createdBy: ctx.admin.account.id,
    revokedAt: null,
  })
  const keyed = Client.create({ baseUrl: ctx.url, token: created.key })
  const run = await keyed.run.create({ task: "From a key" })
  expect(run).toMatchObject({
    agentID: ctx.agentID,
    userID: ctx.admin.account.id,
    origin: { kind: "agent_key", keyID: created.info.id },
  })
  await expect(keyed.run.create({ task: "Wrong agent", agentID: other.spec.id })).rejects.toMatchObject({
    status: 403,
  })
  expect((await keyed.run.list()).items.map((entry) => entry.id)).toEqual([run.id])
  expect((await keyed.run.get(run.id)).id).toBe(run.id)
  await expect(keyed.agent.list()).rejects.toMatchObject({ status: 403 })
  await expect(keyed.run.cancel(run.id)).rejects.toMatchObject({ status: 403 })

  const revoked = await ctx.admin.client.agentKey.revoke(ctx.agentID, created.info.id)
  expect(revoked.revokedAt).toEqual(expect.any(String))
  await expect(keyed.run.create({ task: "After revoke" })).rejects.toMatchObject({ status: 401 })
})

test("contributors cannot manage triggers or agent API keys", async () => {
  const ctx = await setup()
  const contributor = await userSession(ctx.url, ctx.identity, {
    email: "ada@example.test",
    role: "contributor",
  })
  await expect(
    contributor.client.trigger.create(ctx.agentID, {
      kind: "cron",
      schedule: "0 9 * * *",
      taskTemplate: "Check",
      runAs: contributor.account.id,
    }),
  ).rejects.toMatchObject({ status: 403 })
  await expect(contributor.client.agentKey.create(ctx.agentID, { name: "CI" })).rejects.toMatchObject({
    status: 403,
  })
  await expect(contributor.client.trigger.list(ctx.agentID)).rejects.toMatchObject({ status: 403 })
  await expect(contributor.client.agentKey.list(ctx.agentID)).rejects.toMatchObject({ status: 403 })
})
