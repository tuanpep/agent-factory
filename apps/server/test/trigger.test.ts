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
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { RegistryStore } from "@xone/builder/registry-store"
import { SecretStore } from "@xone/builder/secret-store"
import { AgentSpec } from "@xone/contracts/agent-spec"
import { Api } from "@xone/contracts/api"
import { Client } from "@xone/contracts/client"
import { Trigger } from "@xone/contracts/trigger"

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
  const first = await app.agents.create(AgentSpec.Input.parse({ name: "assistant" }))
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

  expect((await call("wrong", { order: { id: 1 }, customer: "Ada" })).status).toBe(401)
  expect((await call(created.secret!, { order: { id: 1 } })).status).toBe(400)
  const ok = await call(created.secret!, { order: { id: 7 }, customer: "Ada" })
  expect(ok.status).toBe(201)
  const run = (await ok.json()) as { id: string; task: string; agentID: string; userID?: string }
  expect(run).toMatchObject({
    task: "Handle order 7 for Ada",
    agentID: ctx.agentID,
    userID: ctx.admin.account.id,
  })

  const rotated = await ctx.admin.client.trigger.rotate(ctx.agentID, created.trigger.id)
  expect(rotated.secret).toStartWith("xwh_")
  expect(rotated.secret).not.toBe(created.secret)
  expect((await call(created.secret!, { order: { id: 7 }, customer: "Ada" })).status).toBe(401)
  expect((await call(rotated.secret!, { order: { id: 8 }, customer: "Ada" })).status).toBe(201)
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
  })
  expect((await ctx.application.builder.triggers.runDue(now)).started).toEqual([])
})

test("agent API keys only start runs of their agent and stop working when revoked", async () => {
  const ctx = await setup()
  const other = await ctx.app.agents.create(AgentSpec.Input.parse({ name: "other" }))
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
  expect(run).toMatchObject({ agentID: ctx.agentID, userID: ctx.admin.account.id })
  await expect(keyed.run.create({ task: "Wrong agent", agentID: other.spec.id })).rejects.toMatchObject({
    status: 403,
  })
  await expect(keyed.run.list()).rejects.toMatchObject({ status: 403 })
  await expect(keyed.agent.list()).rejects.toMatchObject({ status: 403 })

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
  expect(await contributor.client.trigger.list(ctx.agentID)).toEqual([])
})
