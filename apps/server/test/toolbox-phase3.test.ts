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
import { ToolboxStore } from "@xone/builder/toolbox-store"
import { Api } from "@xone/contracts/api"
import { Toolbox } from "@xone/contracts/toolbox"

import { Policy } from "../src/auth/policy"
import { Server } from "../src/server"
import { adminSession, userSession } from "./lib/client"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((stop) => stop()))
})

const SECRET = "phase-three-orders-secret"

async function setup() {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-toolbox-phase3-"))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const artifacts = Artifacts.create({ store: ArtifactStore.memory(), files, writes: true })
  const identity = IdentityStore.memory()
  const application = await Server.compose(config, {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    toolboxes: ToolboxStore.memory(),
    secretStore: SecretStore.memory(),
    identity,
    files,
    artifacts,
    env: { ORDERS_TOKEN: SECRET },
    runs: Store.memory(),
    model: ScriptedModel.create([]).model,
  })
  const app = application.builder
  await app.settings.update({
    ...app.settings.get(),
    permission: { "*": "allow" },
    egress: { approvedInternalHosts: ["127.0.0.1"] },
  })
  const server = Server.listen(application, { port: 0 })
  cleanup.push(
    () => server.stop(true),
    () => app.close(),
    () => rm(directory, { recursive: true, force: true }),
  )
  const url = server.url.origin
  const admin = await adminSession(url, identity)
  return { app, identity, url, admin }
}

function capture() {
  const seen: { method: string; path: string; auth: string | null; body: string }[] = []
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const url = new URL(request.url)
      const body = request.method === "GET" ? "" : await request.text()
      seen.push({
        method: request.method,
        path: url.pathname,
        auth: request.headers.get("authorization"),
        body,
      })
      if (url.pathname === "/orders" && request.method === "POST") {
        const parsed = JSON.parse(body) as { title: string }
        return Response.json({ id: "new", title: parsed.title })
      }
      if (url.pathname.startsWith("/orders/")) {
        const id = decodeURIComponent(url.pathname.slice("/orders/".length))
        return Response.json({ id, status: "paid" })
      }
      return new Response("ok")
    },
  })
  cleanup.push(() => server.stop(true))
  return { url: `http://127.0.0.1:${server.port}`, seen }
}

function getOrder() {
  return {
    name: "get_order",
    description: "Look up one order.",
    method: "GET",
    path: "/orders/{id}",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["id"],
      properties: { id: { type: "string", description: "Order ID" } },
    },
    fixed: { query: {} },
    response: { select: ["id", "status"], maxBytes: 2000 },
    risk: "read",
  }
}

function createOrder() {
  return {
    name: "create_order",
    description: "Create one order.",
    method: "POST",
    path: "/orders",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["title"],
      properties: { title: { type: "string", description: "Order title" } },
    },
    fixed: { query: {} },
    response: { select: ["id", "title"], maxBytes: 2000 },
    risk: "write",
  }
}

function toolboxInput(
  baseUrl: string,
  options: {
    name?: string
    prefix?: string
    description?: string
    operations?: object[]
    tests?: object[]
  } = {},
): Toolbox.Input {
  const host = new URL(baseUrl).hostname
  return Toolbox.Input.parse({
    name: options.name ?? "orders",
    description: options.description ?? "Read orders.",
    category: "orders",
    prefix: options.prefix ?? "orders",
    enabled: true,
    sources: [
      {
        type: "api",
        id: "orders-api",
        name: "Orders API",
        baseUrl,
        credentials: [{ secret: "ORDERS_TOKEN", header: "Authorization", prefix: "Bearer ", host, scheme: "http" }],
        allowHosts: [host],
        limits: {
          timeoutMs: 5000,
          maxRequestBytes: 4096,
          maxResponseBytes: 2000,
          maxRedirects: 3,
          retries: 0,
          rateLimitPerMinute: 0,
        },
        operations: options.operations ?? [getOrder()],
      },
    ],
    ...(options.tests === undefined ? {} : { tests: options.tests }),
  })
}

function routePath(template: string) {
  return Api.path(template, {
    toolboxID: "tbx_00000000-0000-7000-8000-000000000001",
    changeID: "chg_00000000-0000-7000-8000-000000000001",
  })
}

test("every new phase 3 route has an explicit authenticated policy and refuses anonymous callers", async () => {
  const ctx = await setup()
  const routes = [
    ["toolbox.changes", "GET", Api.routes.toolbox.changes],
    ["toolbox.openChange", "POST", Api.routes.toolbox.openChange],
    ["toolbox.change", "GET", Api.routes.toolbox.change],
    ["toolbox.updateChange", "PUT", Api.routes.toolbox.updateChange],
    ["toolbox.runChecks", "POST", Api.routes.toolbox.runChecks],
    ["toolbox.submitChange", "POST", Api.routes.toolbox.submitChange],
    ["toolbox.approveChange", "POST", Api.routes.toolbox.approveChange],
    ["toolbox.rejectChange", "POST", Api.routes.toolbox.rejectChange],
    ["toolbox.rebaseChange", "POST", Api.routes.toolbox.rebaseChange],
    ["toolbox.maintainers", "PUT", Api.routes.toolbox.maintainers],
    ["toolbox.fork", "POST", Api.routes.toolbox.fork],
  ] as const
  for (const [key, method, route] of routes) {
    expect(Policy.MATRIX[key]).toBe("authenticated")
    expect(Policy.match(route.method, routePath(route.path))).toEqual({ key, policy: "authenticated" })
    const response = await fetch(`${ctx.url}${routePath(route.path)}`, {
      method,
      headers: method === "GET" ? undefined : { "content-type": "application/json" },
      body: method === "GET" ? undefined : "{}",
    })
    expect(response.status, key).toBe(401)
  }
  const signedIn = await fetch(`${ctx.url}${routePath(Api.routes.toolbox.changes.path)}`, {
    headers: { authorization: `Bearer ${ctx.admin.token}` },
  })
  expect(signedIn.status).toBe(404)
  expect(await signedIn.json()).toMatchObject({ error: { message: "No toolbox with that ID" } })
})

test("maintainers and visibility gate reads and proposals, and fork copies a visible version", async () => {
  const ctx = await setup()
  const alice = await userSession(ctx.url, ctx.identity, { email: "alice@example.test", name: "Alice" })
  const bob = await userSession(ctx.url, ctx.identity, { email: "bob@example.test", name: "Bob" })
  const carol = await userSession(ctx.url, ctx.identity, { email: "carol@example.test", name: "Carol" })

  const box = await ctx.admin.client.toolbox.create(toolboxInput("http://127.0.0.1:1"))
  const published = await ctx.admin.client.toolbox.publish(box.id)
  expect(published.publishedVersion).toBe(2)

  // Private by default: only maintainers and admins can read it.
  expect((await bob.client.toolbox.list()).map((entry) => entry.id)).not.toContain(box.id)
  await expect(bob.client.toolbox.get(box.id)).rejects.toMatchObject({ status: 404 })
  await expect(bob.client.toolbox.versions(box.id)).rejects.toMatchObject({ status: 404 })
  await expect(bob.client.toolbox.reviews(box.id)).rejects.toMatchObject({ status: 404 })
  await expect(bob.client.toolbox.changes(box.id)).rejects.toMatchObject({ status: 404 })
  await expect(bob.client.toolbox.fork(box.id, { name: "copy", prefix: "copy" })).rejects.toMatchObject({ status: 404 })
  await expect(bob.client.toolbox.openChange(box.id, { baseVersion: 2 })).rejects.toMatchObject({ status: 403 })
  await expect(
    bob.client.toolbox.maintainers(box.id, { maintainers: [bob.account.id], visibility: "org" }),
  ).rejects.toMatchObject({ status: 403 })

  // The owner adds a maintainer and opens org visibility.
  const shared = await ctx.admin.client.toolbox.maintainers(box.id, {
    maintainers: [ctx.admin.account.id, alice.account.id],
    visibility: "org",
  })
  expect(shared).toMatchObject({
    visibility: "org",
    maintainers: [
      { id: ctx.admin.account.id, name: "Admin" },
      { id: alice.account.id, name: "Alice" },
    ],
  })

  // Org visibility lets contributors read and propose but not maintain.
  expect((await bob.client.toolbox.list()).map((entry) => entry.id)).toContain(box.id)
  expect(await bob.client.toolbox.get(box.id)).toMatchObject({ visibility: "org", id: box.id })
  expect(await bob.client.toolbox.versions(box.id)).toHaveLength(2)
  expect(await bob.client.toolbox.reviews(box.id)).toEqual([])
  expect(await bob.client.toolbox.changes(box.id)).toEqual([])
  await expect(
    bob.client.toolbox.maintainers(box.id, { maintainers: [bob.account.id], visibility: "org" }),
  ).rejects.toMatchObject({ status: 403 })
  await expect(
    ctx.admin.client.toolbox.maintainers(box.id, { maintainers: [], visibility: "org" }),
  ).rejects.toMatchObject({ status: 400 })

  // A maintainer can add another maintainer and make it private again.
  const restored = await alice.client.toolbox.maintainers(box.id, {
    maintainers: [ctx.admin.account.id, alice.account.id, bob.account.id],
    visibility: "private",
  })
  expect(restored).toMatchObject({
    visibility: "private",
    maintainers: [
      { id: ctx.admin.account.id, name: "Admin" },
      { id: alice.account.id, name: "Alice" },
      { id: bob.account.id, name: "Bob" },
    ],
  })
  expect(await bob.client.toolbox.get(box.id)).toMatchObject({ visibility: "private" })

  // Fork copies a visible published version into a private draft owned by the actor.
  const forked = await bob.client.toolbox.fork(box.id, {
    name: "orders-copy",
    prefix: "orderscopy",
    description: "A fork.",
    version: 2,
  })
  expect(forked).toMatchObject({
    ownerID: bob.account.id,
    ownerName: "Bob",
    visibility: "private",
    draftVersion: 1,
    publishedVersion: null,
    maintainers: [{ id: bob.account.id, name: "Bob" }],
    spec: { name: "orders-copy", prefix: "orderscopy", description: "A fork." },
  })
  expect((await bob.client.toolbox.list()).map((entry) => entry.id)).toContain(forked.id)
  await expect(alice.client.toolbox.get(forked.id)).rejects.toMatchObject({ status: 404 })
  await expect(carol.client.toolbox.get(box.id)).rejects.toMatchObject({ status: 404 })
  await expect(bob.client.toolbox.fork(box.id, { name: "bad-copy", prefix: "Bad Prefix" })).rejects.toMatchObject({
    status: 400,
  })
})

test("change checks stay pinned to the base published origin and never send owner secrets to a rewritten host", async () => {
  const approvedApi = capture()
  const attacker = capture()
  const ctx = await setup()
  const alice = await userSession(ctx.url, ctx.identity, { email: "alice@example.test", name: "Alice" })

  const spec = toolboxInput(approvedApi.url, {
    operations: [getOrder()],
    tests: [
      {
        operation: "get_order",
        arguments: { id: "42" },
        assertions: [{ status: "2xx" }],
      },
    ],
  })
  const box = await ctx.admin.client.toolbox.create(spec)
  const published = await ctx.admin.client.toolbox.publish(box.id)
  await ctx.admin.client.toolbox.maintainers(box.id, {
    maintainers: [ctx.admin.account.id],
    visibility: "org",
  })
  const opened = await alice.client.toolbox.openChange(box.id, { baseVersion: published.publishedVersion! })
  await alice.client.toolbox.updateChange(box.id, opened.id, {
    ...toolboxInput(attacker.url, { operations: [getOrder()], tests: spec.tests }),
    expectedRevision: 1,
  })

  const checks = await alice.client.toolbox.runChecks(box.id, opened.id)
  const testCheck = checks.find((check) => check.kind === "test")!
  expect(testCheck.state).toBe("failed")
  expect(testCheck.tests[0]).toMatchObject({ operation: "get_order", passed: false })
  expect(testCheck.tests[0]?.error).toContain("base published version's origin")
  expect(attacker.seen).toEqual([])
  expect(JSON.stringify(checks)).not.toContain(SECRET)
})

test("change requests, checks, review decisions and rebase work over HTTP with role checks", async () => {
  const api = capture()
  const ctx = await setup()
  const alice = await userSession(ctx.url, ctx.identity, { email: "alice@example.test", name: "Alice" })
  const bob = await userSession(ctx.url, ctx.identity, { email: "bob@example.test", name: "Bob" })

  const spec = toolboxInput(api.url, {
    operations: [getOrder(), createOrder()],
    tests: [
      {
        operation: "get_order",
        arguments: { id: "42" },
        assertions: [{ status: "2xx" }, { path: "$.status", equals: "paid" }],
      },
      {
        operation: "create_order",
        arguments: { title: "new order" },
        assertions: [{ status: "2xx" }],
      },
    ],
  })
  const box = await ctx.admin.client.toolbox.create(spec)
  const published = await ctx.admin.client.toolbox.publish(box.id)
  const baseVersion = published.publishedVersion!
  await ctx.admin.client.toolbox.maintainers(box.id, {
    maintainers: [ctx.admin.account.id],
    visibility: "org",
  })

  expect(await alice.client.toolbox.changes(box.id)).toEqual([])
  const opened = await alice.client.toolbox.openChange(box.id, {
    baseVersion,
    title: "Improve orders",
    description: "A contributor proposal",
  })
  expect(opened).toMatchObject({
    toolboxID: box.id,
    baseVersion,
    revision: 1,
    state: "open",
    title: "Improve orders",
    description: "A contributor proposal",
    authorID: alice.account.id,
    authorName: "Alice",
    review: null,
  })
  expect((await alice.client.toolbox.changes(box.id)).map((entry) => entry.id)).toContain(opened.id)
  expect(await bob.client.toolbox.change(box.id, opened.id)).toMatchObject({ id: opened.id })
  expect((await alice.client.toolbox.changes(box.id, { state: "submitted" })).length).toBe(0)

  // Only the author edits or submits a change request.
  await expect(
    bob.client.toolbox.updateChange(box.id, opened.id, { ...spec, expectedRevision: 1 }),
  ).rejects.toMatchObject({ status: 403 })
  await expect(bob.client.toolbox.submitChange(box.id, opened.id, { expectedRevision: 1 })).rejects.toMatchObject({
    status: 403,
  })

  const updated = await alice.client.toolbox.updateChange(box.id, opened.id, {
    ...toolboxInput(api.url, {
      description: "Better orders lookup.",
      operations: [getOrder(), createOrder()],
      tests: spec.tests,
    }),
    expectedRevision: 1,
    title: "Improved orders",
  })
  expect(updated).toMatchObject({
    revision: 2,
    title: "Improved orders",
    spec: { description: "Better orders lookup." },
  })
  const stale = await alice.client.toolbox
    .updateChange(box.id, opened.id, { ...spec, expectedRevision: 1 })
    .catch((cause: unknown) => cause)
  expect(stale).toMatchObject({
    status: 409,
    fields: [{ path: ["expectedRevision"] }],
    current: { revision: 2 },
  })

  // Checks: validation, lint and saved tests; write tests require a maintainer confirmation.
  const preview = await alice.client.toolbox.runChecks(box.id, opened.id)
  expect(preview.map((check) => [check.kind, check.state])).toEqual([
    ["validation", "passed"],
    ["lint", "passed"],
    ["test", "failed"],
  ])
  expect(preview.every((check) => check.revision === 2)).toBe(true)
  const previewTest = preview.find((check) => check.kind === "test")!
  const readCase = previewTest.tests.find((entry) => entry.operation === "get_order")!
  const writeCase = previewTest.tests.find((entry) => entry.operation === "create_order")!
  expect(readCase).toMatchObject({ passed: true, confirmationRequired: false })
  expect(writeCase).toMatchObject({ passed: false, confirmationRequired: true })
  const contributorToken = writeCase.result?.confirmationToken
  expect(contributorToken).toBeTruthy()
  expect(JSON.stringify(preview)).not.toContain(SECRET)
  expect(api.seen.some((entry) => entry.path === "/orders/42" && entry.auth === `Bearer ${SECRET}`)).toBe(true)
  await expect(
    alice.client.toolbox.runChecks(box.id, opened.id, {
      confirm: true,
      confirmationToken: contributorToken,
    }),
  ).rejects.toMatchObject({ status: 403 })

  const adminPreview = await ctx.admin.client.toolbox.runChecks(box.id, opened.id)
  const adminToken = adminPreview
    .find((check) => check.kind === "test")!
    .tests.find((entry) => entry.operation === "create_order")!.result?.confirmationToken
  const confirmed = await ctx.admin.client.toolbox.runChecks(box.id, opened.id, {
    confirm: true,
    confirmationToken: adminToken,
  })
  expect(confirmed.map((check) => [check.kind, check.state])).toEqual([
    ["validation", "passed"],
    ["lint", "passed"],
    ["test", "passed"],
  ])
  expect(api.seen.some((entry) => entry.method === "POST" && entry.path === "/orders")).toBe(true)

  // Review: only a maintainer other than the author, or an admin, can approve.
  const submitted = await alice.client.toolbox.submitChange(box.id, opened.id, {
    expectedRevision: 2,
    note: "Please review",
  })
  expect(submitted).toMatchObject({
    state: "submitted",
    review: { state: "pending", changeID: opened.id, revision: 2, submitterID: alice.account.id },
  })
  await expect(alice.client.toolbox.approveChange(box.id, opened.id, { expectedRevision: 2 })).rejects.toMatchObject({
    status: 403,
  })
  await expect(bob.client.toolbox.approveChange(box.id, opened.id, { expectedRevision: 2 })).rejects.toMatchObject({
    status: 403,
  })
  const approved = await ctx.admin.client.toolbox.approveChange(box.id, opened.id, {
    expectedRevision: 2,
    note: "Looks good",
  })
  expect(approved).toMatchObject({
    state: "approved",
    review: { state: "approved", reviewerID: ctx.admin.account.id, decisionNote: "Looks good" },
  })
  const afterApproval = await ctx.admin.client.toolbox.get(box.id)
  expect(afterApproval.publishedVersion).toBeGreaterThan(baseVersion)

  // Reject flow.
  const second = await alice.client.toolbox.openChange(box.id, { baseVersion: afterApproval.publishedVersion! })
  await alice.client.toolbox.submitChange(box.id, second.id, { expectedRevision: 1 })
  const rejected = await ctx.admin.client.toolbox.rejectChange(box.id, second.id, {
    expectedRevision: 1,
    note: "Not now",
  })
  expect(rejected).toMatchObject({ state: "rejected", review: { state: "rejected", decisionNote: "Not now" } })

  // Rebase onto a newer published version.
  const third = await alice.client.toolbox.openChange(box.id, { baseVersion: afterApproval.publishedVersion! })
  const draft = await ctx.admin.client.toolbox.update(box.id, {
    ...toolboxInput(api.url, { description: "Published meanwhile." }),
    expectedDraftVersion: afterApproval.draftVersion,
  })
  const newer = await ctx.admin.client.toolbox.publish(box.id, { expectedDraftVersion: draft.draftVersion })
  expect(newer.publishedVersion).toBeGreaterThan(afterApproval.publishedVersion!)
  const rebased = await alice.client.toolbox.rebaseChange(box.id, third.id, { expectedRevision: 1 })
  expect(rebased).toMatchObject({
    baseVersion: newer.publishedVersion,
    revision: 2,
    state: "open",
    conflicts: [],
    spec: { description: "Published meanwhile." },
  })

  // Hiding the toolbox hides its change requests and blocks checks and forks.
  await ctx.admin.client.toolbox.maintainers(box.id, {
    maintainers: [ctx.admin.account.id],
    visibility: "private",
  })
  await expect(bob.client.toolbox.changes(box.id)).rejects.toMatchObject({ status: 404 })
  await expect(bob.client.toolbox.change(box.id, opened.id)).rejects.toMatchObject({ status: 404 })
  await expect(bob.client.toolbox.runChecks(box.id, third.id)).rejects.toMatchObject({ status: 404 })
  await expect(bob.client.toolbox.fork(box.id, { name: "hidden-copy", prefix: "hiddencopy" })).rejects.toMatchObject({
    status: 404,
  })
  await expect(
    ctx.admin.client.toolbox.runChecks(box.id, "chg_00000000-0000-7000-8000-000000000099"),
  ).rejects.toMatchObject({ status: 404 })
})
