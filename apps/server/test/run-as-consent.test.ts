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

import { adminActor } from "../../../packages/builder/test/lib/native"
import { Server } from "../src/server"
import { adminSession, userSession } from "./lib/client"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((stop) => stop()))
})

async function setup(replies = 12) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-run-as-"))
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

async function request(url: string, method: string, pathname: string, token: string, body?: unknown) {
  return fetch(`${url}${pathname}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      authorization: `Bearer ${token}`,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

async function serviceAccount(url: string, adminToken: string, name: string) {
  const response = await request(url, "POST", "/api/service-accounts", adminToken, { name })
  const body = (await response.json()) as { id: string; email: string; service?: boolean; name: string }
  return { response, body }
}

test("triggers require self, an explicit run-as grant or a service account and re-check it when starting", async () => {
  const ctx = await setup()
  const alice = await userSession(ctx.url, ctx.identity, { email: "alice@example.test", role: "contributor" })

  await expect(
    ctx.admin.client.trigger.create(ctx.agentID, {
      kind: "webhook",
      taskTemplate: "Handle {{ order.id }}",
      runAs: alice.account.id,
    }),
  ).rejects.toMatchObject({
    status: 400,
    fields: [{ path: ["runAs"], message: expect.any(String) }],
  })

  const granted = await request(ctx.url, "POST", "/api/run-as-grants", alice.token, {
    granteeID: ctx.admin.account.id,
  })
  expect(granted.status).toBe(201)
  expect(await granted.json()).toMatchObject({
    userID: alice.account.id,
    granteeID: ctx.admin.account.id,
    createdAt: expect.any(String),
  })

  const created = await ctx.admin.client.trigger.create(ctx.agentID, {
    kind: "webhook",
    taskTemplate: "Handle an order",
    runAs: alice.account.id,
  })
  const endpoint = `${ctx.url}${Api.path(Api.routes.trigger.webhook.path, { triggerID: created.trigger.id })}`
  const call = (secret: string) =>
    fetch(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json", [Trigger.WEBHOOK_SECRET_HEADER]: secret },
      body: "{}",
    })
  const started = await call(created.secret!)
  expect(started.status).toBe(201)
  expect(await started.json()).toMatchObject({ userID: alice.account.id })

  const revokedGrant = await request(ctx.url, "DELETE", `/api/run-as-grants/${ctx.admin.account.id}`, alice.token)
  expect(revokedGrant.status).toBe(204)
  expect((await call(created.secret!)).status).toBe(400)

  const service = await serviceAccount(ctx.url, ctx.admin.token, "Billing Bot")
  expect(service.response.status).toBe(201)
  expect(service.body).toMatchObject({ name: "Billing Bot", service: true })
  const serviceTrigger = await ctx.admin.client.trigger.create(ctx.agentID, {
    kind: "webhook",
    taskTemplate: "Service work",
    runAs: service.body.id,
  })
  const serviceCall = await fetch(
    `${ctx.url}${Api.path(Api.routes.trigger.webhook.path, { triggerID: serviceTrigger.trigger.id })}`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        [Trigger.WEBHOOK_SECRET_HEADER]: serviceTrigger.secret!,
      },
      body: "{}",
    },
  )
  expect(serviceCall.status).toBe(201)
  expect(await serviceCall.json()).toMatchObject({ userID: service.body.id })

  const login = await fetch(`${ctx.url}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ctx.url },
    body: JSON.stringify({ email: service.body.email, password: "service-password-123" }),
  })
  expect(login.status).toBe(401)
  await expect(ctx.admin.client.user.resetLink(service.body.id)).rejects.toMatchObject({ status: 400 })
})

test("agent keys get a run-as identity, optional expiry and read access only to their own runs", async () => {
  const ctx = await setup()
  const alice = await userSession(ctx.url, ctx.identity, { email: "alice@example.test", role: "contributor" })
  const service = await serviceAccount(ctx.url, ctx.admin.token, "CI Bot")

  await expect(
    ctx.admin.client.agentKey.create(ctx.agentID, { name: "Alice", runAs: alice.account.id }),
  ).rejects.toMatchObject({
    status: 400,
    fields: [{ path: ["runAs"], message: expect.any(String) }],
  })

  const created = await ctx.admin.client.agentKey.create(ctx.agentID, {
    name: "CI",
    runAs: service.body.id,
    expiresInDays: 1,
  })
  expect(created.info).toMatchObject({
    agentID: ctx.agentID,
    name: "CI",
    runAs: service.body.id,
    createdBy: ctx.admin.account.id,
    expiresAt: expect.any(String),
  })
  const selfKey = await ctx.admin.client.agentKey.create(ctx.agentID, { name: "Self" })
  expect(selfKey.info).toMatchObject({ runAs: ctx.admin.account.id, expiresAt: null })

  const keyed = Client.create({ baseUrl: ctx.url, token: created.key })
  const own = await keyed.run.create({ task: "From the key" })
  expect(own).toMatchObject({
    agentID: ctx.agentID,
    userID: service.body.id,
    origin: { kind: "agent_key", keyID: created.info.id },
  })
  const other = await ctx.admin.client.run.create({ task: "From the admin" })

  expect((await keyed.run.list()).items.map((run) => run.id)).toEqual([own.id])
  expect((await keyed.run.get(own.id)).id).toBe(own.id)
  await expect(keyed.run.get(other.id)).rejects.toMatchObject({ status: 404 })
  expect(await keyed.run.artifacts(own.id)).toEqual([])
  await expect(keyed.run.cancel(own.id)).rejects.toMatchObject({ status: 403 })
  await expect(keyed.agent.list()).rejects.toMatchObject({ status: 403 })

  const granted = await request(ctx.url, "POST", "/api/run-as-grants", alice.token, {
    granteeID: ctx.admin.account.id,
  })
  expect(granted.status).toBe(201)
  const aliceKey = await ctx.admin.client.agentKey.create(ctx.agentID, {
    name: "Alice",
    runAs: alice.account.id,
  })
  const keyedAlice = Client.create({ baseUrl: ctx.url, token: aliceKey.key })
  expect(await keyedAlice.run.create({ task: "For Alice" })).toMatchObject({ userID: alice.account.id })
})
