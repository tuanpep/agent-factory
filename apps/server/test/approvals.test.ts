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
import { Api } from "@xone/contracts/api"
import { Toolbox } from "@xone/contracts/toolbox"

import { Policy } from "../src/auth/policy"
import { Server } from "../src/server"
import { adminSession, userSession } from "./lib/client"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((stop) => stop()))
})

function toolboxInput(name: string, prefix: string): Toolbox.Input {
  return Toolbox.Input.parse({
    name,
    description: "Read orders.",
    category: "common",
    prefix,
    enabled: true,
    sources: [
      {
        type: "api",
        id: "orders-api",
        name: "Orders API",
        baseUrl: "http://127.0.0.1:1",
        credentials: [],
        allowHosts: ["127.0.0.1"],
        limits: {
          timeoutMs: 5000,
          maxRequestBytes: 4096,
          maxResponseBytes: 2000,
          maxRedirects: 3,
          retries: 0,
          rateLimitPerMinute: 0,
        },
        operations: [
          {
            name: "get_order",
            description: "Look up one order.",
            method: "GET",
            path: "/orders/{id}",
            parameters: {
              type: "object",
              additionalProperties: false,
              required: ["id"],
              properties: { id: { type: "string" } },
            },
            fixed: { query: {} },
            response: { select: ["id"], maxBytes: 2000 },
            risk: "read",
          },
        ],
      },
    ],
  })
}

async function setup() {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-approvals-"))
  const config = await Config.load({ directory })
  const identity = IdentityStore.memory()
  const files = FileStore.memory()
  const application = await Server.compose(config, {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    secretStore: SecretStore.memory(),
    identity,
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
    runs: Store.memory(),
    model: ScriptedModel.create([]).model,
  })
  const server = Server.listen(application, { port: 0 })
  cleanup.push(
    () => server.stop(true),
    () => application.builder.close(),
    () => rm(directory, { recursive: true, force: true }),
  )
  const url = server.url.origin
  const admin = await adminSession(url, identity)
  return { identity, url, admin }
}

test("approval routes are authenticated and anonymous callers are refused", async () => {
  const ctx = await setup()
  const routes = [
    ["approval.list", Api.routes.approval.list],
    ["approval.get", Api.routes.approval.get],
    ["approval.approve", Api.routes.approval.approve],
    ["approval.reject", Api.routes.approval.reject],
  ] as const
  for (const [key, route] of routes) {
    expect(Policy.MATRIX[key]).toBe("authenticated")
    const sample = Api.path(route.path, { approvalID: "tbr_00000000-0000-7000-8000-000000000001" })
    expect(Policy.match(route.method, sample)).toEqual({ key, policy: "authenticated" })
    const response = await fetch(`${ctx.url}${sample}`, {
      method: route.method,
      headers: route.method === "GET" ? undefined : { "content-type": "application/json" },
      body: route.method === "GET" ? undefined : "{}",
    })
    expect(response.status, key).toBe(401)
  }
})

test("the queue and the old route decide the same review, and a non-admin approver can decide", async () => {
  const ctx = await setup()
  const alice = await userSession(ctx.url, ctx.identity, { email: "alice@example.test", name: "Alice" })
  const pat = await userSession(ctx.url, ctx.identity, { email: "pat@example.test", name: "Pat" })
  await expect(alice.client.approval.list()).rejects.toMatchObject({ status: 403 })

  const first = await alice.client.toolbox.create(toolboxInput("orders", "orders"))
  const reviewA = await alice.client.toolbox.submit(first.id, { expectedDraftVersion: first.draftVersion })
  const second = await alice.client.toolbox.create(toolboxInput("invoices", "invoices"))
  const reviewB = await alice.client.toolbox.submit(second.id, { expectedDraftVersion: second.draftVersion })

  const listed = await ctx.admin.client.approval.list({ state: "pending" })
  expect(listed.map((item) => item.id).toSorted()).toEqual([reviewA.id, reviewB.id].toSorted())
  expect(new Set(listed.map((item) => item.id)).size).toBe(2)

  const viaQueue = await ctx.admin.client.approval.approve(reviewA.id, { note: "Ship it" })
  expect(viaQueue).toMatchObject({ id: reviewA.id, state: "approved", decisionNote: "Ship it" })
  expect((await alice.client.toolbox.reviews(first.id)).find((record) => record.id === reviewA.id)).toMatchObject({
    state: "approved",
    decisionNote: "Ship it",
  })

  await ctx.admin.client.user.update(pat.account.id, { approver: true })
  expect((await pat.client.auth.me()).approver).toBe(true)
  const viaApprover = await pat.client.approval.approve(reviewB.id, { note: "Ship it" })
  expect(viaApprover).toMatchObject({ id: reviewB.id, state: "approved", decisionNote: "Ship it" })
  await expect(pat.client.user.list()).rejects.toMatchObject({ status: 403 })
  await expect(pat.client.review.queue()).rejects.toMatchObject({ status: 403 })

  const third = await alice.client.toolbox.create(toolboxInput("shipments", "shipments"))
  const reviewC = await alice.client.toolbox.submit(third.id, { expectedDraftVersion: third.draftVersion })
  const viaOld = await ctx.admin.client.toolbox.approve(third.id, reviewC.id, {
    expectedDraftVersion: reviewC.version,
    note: "Ship it",
  })
  expect(viaOld.publishedVersion).toBeGreaterThan(1)
  expect(await ctx.admin.client.approval.get(reviewC.id)).toMatchObject({
    state: "approved",
    decisionNote: "Ship it",
  })
})

test("two people deciding at once produce one decision", async () => {
  const ctx = await setup()
  const alice = await userSession(ctx.url, ctx.identity, { email: "alice@example.test", name: "Alice" })
  const pat = await userSession(ctx.url, ctx.identity, { email: "pat@example.test", name: "Pat" })
  await ctx.admin.client.user.update(pat.account.id, { approver: true })
  const draft = await alice.client.toolbox.create(toolboxInput("orders", "orders"))
  const review = await alice.client.toolbox.submit(draft.id, { expectedDraftVersion: draft.draftVersion })
  const results = await Promise.allSettled([
    ctx.admin.client.approval.approve(review.id, {}),
    pat.client.approval.approve(review.id, {}),
  ])
  expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1)
  expect(results.filter((result) => result.status === "rejected")).toHaveLength(1)
  expect(await ctx.admin.client.approval.get(review.id)).toMatchObject({ state: "approved" })
})
