import { expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentSpec } from "@xone/contracts/agent-spec"
import type { Auth } from "@xone/contracts/auth"
import { Id } from "@xone/contracts/id"
import { Settings } from "@xone/contracts/settings"
import { Toolbox } from "@xone/contracts/toolbox"

import { AgentStore } from "../src/agent-store"
import { Builder } from "../src/builder"
import { ConnectionStore } from "../src/connection-store"
import { FileStore } from "../src/file-store"
import { RegistryStore } from "../src/registry-store"
import { SecretBox } from "../src/secret-box"
import { SecretStore } from "../src/secret-store"
import { ToolboxStore } from "../src/toolbox-store"

const admin: Auth.Actor = {
  id: "usr_00000000-0000-7000-8000-000000000001",
  email: "admin@test.local",
  name: "Admin",
  role: "admin",
}
const alice: Auth.Actor = {
  id: "usr_00000000-0000-7000-8000-000000000002",
  email: "alice@test.local",
  name: "Alice",
  role: "contributor",
}
const bob: Auth.Actor = {
  id: "usr_00000000-0000-7000-8000-000000000003",
  email: "bob@test.local",
  name: "Bob",
  role: "contributor",
}
const charlieID = "usr_00000000-0000-7000-8000-000000000004"

function keyring(): SecretBox.Keyring {
  return { active: "k1", keys: { k1: Buffer.alloc(32, 9).toString("base64") } }
}

/** An attended run waits for a missing personal connection. This answers like a person who will not connect one. */
function declineConnections(builder: Builder.Info) {
  builder.engine.subscribeAll((event) => {
    if (event.type === "connection.required") builder.engine.connection.reply(event.request.id, "rejected")
  })
}

function getOrderOperation(overrides: object = {}) {
  return {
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
    response: { select: ["id", "token"], maxBytes: 2000 },
    risk: "read",
    ...overrides,
  }
}

function serve() {
  const seen: { auth: string | null; url: string }[] = []
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      seen.push({ auth: request.headers.get("authorization"), url: request.url })
      const url = new URL(request.url)
      if (url.pathname.startsWith("/orders/")) {
        const id = decodeURIComponent(url.pathname.slice("/orders/".length))
        return Response.json({
          id,
          token: request.headers.get("authorization") ?? url.searchParams.get("api_key"),
        })
      }
      return new Response("ok")
    },
  })
  return { server, seen, url: `http://127.0.0.1:${server.port}` }
}

function toolboxInput(baseUrl: string, scheme: Toolbox.AuthScheme, overrides: object = {}): Toolbox.Input {
  const host = new URL(baseUrl).host
  const hostname = new URL(baseUrl).hostname
  const transport = new URL(baseUrl).protocol === "http:" ? "http" : "https"
  const parsedScheme = Toolbox.AuthScheme.parse({ ...scheme, hosts: [host], scheme: transport })
  return Toolbox.Input.parse({
    name: "orders",
    description: "Read orders.",
    category: "travel",
    prefix: "orders",
    enabled: true,
    auth: [parsedScheme],
    sources: [
      {
        type: "api",
        id: "orders-api",
        name: "Orders API",
        baseUrl,
        credentials: [],
        allowHosts: [hostname],
        limits: { rateLimitPerMinute: 0, timeoutMs: 5000 },
        operations: [getOrderOperation()],
      },
    ],
    ...overrides,
  })
}

function connectionRecord(
  toolboxID: string,
  scheme: Toolbox.AuthScheme,
  overrides: Partial<ConnectionStore.Record> = {},
): ConnectionStore.Record {
  const id = overrides.id ?? Id.create("connection")
  const now = "2026-12-19T00:00:00.000Z"
  const fingerprint: ConnectionStore.Record["fingerprint"] = {
    toolboxID,
    authSchemeID: scheme.id,
    type: scheme.type,
    hosts: scheme.hosts,
    scheme: scheme.scheme,
    flow: scheme.type === "oauth2" ? scheme.flow : null,
    authorizationUrl: scheme.type === "oauth2" ? (scheme.authorizationUrl ?? null) : null,
    tokenUrl: scheme.type === "oauth2" ? scheme.tokenUrl : null,
    scopes: scheme.type === "oauth2" ? scheme.scopes : [],
    clientRegistrationID: null,
  }
  return {
    id,
    toolboxID,
    authSchemeID: scheme.id,
    scope: "shared",
    status: "authorized",
    ownerID: null,
    secretOwnerID: null,
    envFallback: false,
    secret: "ORDERS_TOKEN",
    clientID: null,
    sealed: { clientSecret: null, accessToken: null, refreshToken: null },
    scopes: [],
    tokenExpiresAt: null,
    fingerprint,
    disabled: false,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  }
}

async function setup(
  options: {
    script?: ScriptedModel.Reply[]
    env?: Record<string, string>
    allowEnv?: string[]
    connections?: ConnectionStore.Store
    secretStore?: SecretStore.Store
    toolboxes?: ToolboxStore.Store
    runs?: Store.Store
    isAdminOwner?: (userID: string) => boolean
  } = {},
) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-toolbox-connections-"))
  const config = await Config.load({ directory })
  const registry = RegistryStore.memory()
  await registry.setSettings(
    Settings.Info.parse({
      permission: { "*": "allow" },
      registry: { allowEnv: options.allowEnv ?? [] },
      egress: { approvedInternalHosts: ["127.0.0.1"] },
    }),
    (await registry.state()).settings.revision,
  )
  const runs = options.runs ?? Store.memory()
  const connections = options.connections ?? ConnectionStore.memory()
  const secretStore = options.secretStore ?? SecretStore.memory()
  const toolboxes = options.toolboxes ?? ToolboxStore.memory()
  const scripted = ScriptedModel.create(options.script ?? [])
  const builder = await Builder.create(config, {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry,
    files: FileStore.memory(),
    toolboxes,
    connections,
    runs,
    env: options.env ?? {},
    secretStore,
    secretKeyring: keyring(),
    ...(options.isAdminOwner ? { isAdminOwner: options.isAdminOwner } : {}),
    native: { workspaceDir: path.join(directory, "workspace") },
    model: scripted.model,
  })
  return {
    builder,
    runs,
    connections,
    secretStore,
    toolboxes,
    requests: scripted.requests,
    async [Symbol.asyncDispose]() {
      await builder.close()
      await rm(directory, { recursive: true, force: true })
    },
  }
}

async function saved(builder: Builder.Info, input: Toolbox.Input, actor: Auth.Actor = admin): Promise<Toolbox.Detail> {
  const result = await builder.toolboxes.create(input, actor)
  if (!("detail" in result)) throw new Error(JSON.stringify(result))
  return result.detail
}

async function published(
  builder: Builder.Info,
  input: Toolbox.Input,
  actor: Auth.Actor = admin,
): Promise<{ id: string; version: number; detail: Toolbox.Detail }> {
  const detail = await saved(builder, input, actor)
  if (actor.role === "admin") {
    const result = await builder.toolboxes.publish(detail.id, {}, actor)
    if (!result || !("detail" in result)) throw new Error(JSON.stringify(result))
    return { id: detail.id, version: result.detail.publishedVersion!, detail: result.detail }
  }
  throw new Error("Use the review flow for contributor toolboxes")
}

async function agentWithAuth(
  builder: Builder.Info,
  toolboxID: string,
  version: number,
  auth?: Record<string, AgentSpec.AuthMode>,
  name = "assistant",
  operation = "get_order",
) {
  const agent = await builder.agents.create(
    AgentSpec.Input.parse({
      name,
      prompt: "Read orders.",
      tools: [
        {
          toolbox: toolboxID,
          version,
          tools: [operation],
          ...(auth ? { auth } : {}),
        },
      ],
    }),
    admin,
  )
  if (!("spec" in agent)) throw new Error(JSON.stringify(agent))
  return agent.spec
}

test("shared connections resolve the org secret and per-user connections resolve the run starter's connection", async () => {
  const api = serve()
  const sharedSecret = "shared-org-orders-secret"
  const aliceSecret = "alice-personal-orders-secret"
  const bobSecret = "bob-personal-orders-secret"
  await using ctx = await setup({
    script: [
      { calls: [{ name: "orders_get_order", arguments: { id: "1" } }] },
      { text: "Shared done." },
      { calls: [{ name: "orders_get_order", arguments: { id: "2" } }] },
      { text: `Alice done ${aliceSecret}.` },
      { calls: [{ name: "orders_get_order", arguments: { id: "3" } }] },
      { text: "Bob done." },
      { calls: [{ name: "orders_get_order", arguments: { id: "4" } }] },
      { text: "No user done." },
      { calls: [{ name: "orders_get_order", arguments: { id: "5" } }] },
      { text: "Allow shared done." },
      { calls: [{ name: "orders_get_order", arguments: { id: "6" } }] },
      { text: "Unknown user done." },
    ],
  })
  try {
    const scheme: Toolbox.AuthScheme = {
      id: "orders_auth",
      type: "bearer",
      hosts: [new URL(api.url).host],
      scheme: "http",
    }
    const box = await published(ctx.builder, toolboxInput(api.url, scheme))
    await ctx.builder.secrets.put(admin.id, "SHARED_TOKEN", sharedSecret)
    await ctx.builder.secrets.put(alice.id, "ALICE_TOKEN", aliceSecret)
    await ctx.builder.secrets.put(bob.id, "BOB_TOKEN", bobSecret)
    await ctx.connections.create(
      connectionRecord(box.id, scheme, {
        secretOwnerID: admin.id,
        secret: "SHARED_TOKEN",
      }),
    )
    await ctx.connections.create(
      connectionRecord(box.id, scheme, {
        scope: "personal",
        ownerID: alice.id,
        secretOwnerID: alice.id,
        secret: "ALICE_TOKEN",
      }),
    )
    await ctx.connections.create(
      connectionRecord(box.id, scheme, {
        scope: "personal",
        ownerID: bob.id,
        secretOwnerID: bob.id,
        secret: "BOB_TOKEN",
      }),
    )

    const sharedAgent = await agentWithAuth(ctx.builder, box.id, box.version, undefined, "shared-reader")
    const perUserAgent = await agentWithAuth(
      ctx.builder,
      box.id,
      box.version,
      { orders_auth: "per-user" },
      "personal-reader",
    )
    const allowSharedAgent = await agentWithAuth(
      ctx.builder,
      box.id,
      box.version,
      { orders_auth: { mode: "per-user", allowShared: true } },
      "allow-shared-reader",
    )

    // Unset auth mode defaults to the shared org connection, regardless of the run's user.
    const sharedRun = await ctx.builder.engine.run({
      task: "shared order",
      agentID: sharedAgent.id,
      userID: bob.id,
    })
    expect(sharedRun.status).toBe("completed")
    expect(api.seen.at(-1)?.auth).toBe(`Bearer ${sharedSecret}`)

    const aliceRun = await ctx.builder.engine.run({
      task: `alice ${aliceSecret}`,
      agentID: perUserAgent.id,
      userID: alice.id,
    })
    expect(aliceRun.status).toBe("completed")
    expect(api.seen.at(-1)?.auth).toBe(`Bearer ${aliceSecret}`)
    const aliceStored = await ctx.builder.engine.store.get(aliceRun.runID)
    const aliceEvents = await ctx.builder.engine.store.events(aliceRun.runID)
    const aliceMessages = await ctx.builder.engine.store.messages(aliceRun.runID)
    expect(aliceStored?.answer).toContain("***")
    expect(aliceStored?.answer).not.toContain(aliceSecret)
    expect(JSON.stringify({ stored: aliceStored, events: aliceEvents, messages: aliceMessages })).not.toContain(
      aliceSecret,
    )
    expect(JSON.stringify(aliceEvents)).not.toContain(sharedSecret)

    const bobRun = await ctx.builder.engine.run({
      task: "bob order",
      agentID: perUserAgent.id,
      userID: bob.id,
    })
    expect(bobRun.status).toBe("completed")
    expect(api.seen.at(-1)?.auth).toBe(`Bearer ${bobSecret}`)
    const bobEvents = await ctx.builder.engine.store.events(bobRun.runID)
    expect(JSON.stringify(bobEvents)).not.toContain(bobSecret)
    expect(JSON.stringify(bobEvents)).not.toContain(aliceSecret)

    // A per-user scheme without a signed-in user or personal connection fails instead of using the org connection.
    const noUserRun = await ctx.builder.engine.run({ task: "no user", agentID: perUserAgent.id })
    expect(noUserRun.status).toBe("completed")
    const noUserTool = (await ctx.builder.engine.store.events(noUserRun.runID)).find(
      (event) => event.type === "tool.finished",
    )
    expect(noUserTool).toMatchObject({ isError: true })
    expect(noUserTool?.type === "tool.finished" && noUserTool.output).toContain("signed-in user")

    // allowShared does not silently switch an interactive run to the org connection: it asks for a personal one.
    declineConnections(ctx.builder)
    const unknownRun = await ctx.builder.engine.run({
      task: "unknown user",
      agentID: allowSharedAgent.id,
      userID: charlieID,
    })
    expect(unknownRun.status).toBe("completed")
    const unknownTool = (await ctx.builder.engine.store.events(unknownRun.runID)).find(
      (event) => event.type === "tool.finished",
    )
    expect(unknownTool).toMatchObject({ isError: true })
    expect(unknownTool?.type === "tool.finished" && unknownTool.output).toContain("account is not connected")
    expect(api.seen).toHaveLength(3)

    // allowShared falls back to the org connection for a non-interactive run.
    const fallbackRun = await ctx.builder.engine.run({
      task: "fallback order",
      agentID: allowSharedAgent.id,
    })
    expect(fallbackRun.status).toBe("completed")
    expect(api.seen.at(-1)?.auth).toBe(`Bearer ${sharedSecret}`)
  } finally {
    api.server.stop(true)
  }
})

test("disabled, unauthorized and mismatched connections fail closed and oauth tokens resolve from sealed values", async () => {
  const api = serve()
  const accessToken = "oauth-access-token-value"
  await using ctx = await setup({
    script: [
      { calls: [{ name: "orders_get_order", arguments: { id: "1" } }] },
      { text: "OAuth done." },
      { calls: [{ name: "orders_get_order", arguments: { id: "2" } }] },
      { text: "Disabled done." },
      { calls: [{ name: "orders_get_order", arguments: { id: "3" } }] },
      { text: "Unauthorized done." },
      { calls: [{ name: "orders_get_order", arguments: { id: "4" } }] },
      { text: "Mismatch done." },
    ],
  })
  try {
    const scheme: Toolbox.AuthScheme = {
      id: "orders_oauth",
      type: "oauth2",
      flow: "clientCredentials",
      tokenUrl: "https://auth.example.com/token",
      scopes: [],
      hosts: [new URL(api.url).host],
      scheme: "http",
    }
    const box = await published(ctx.builder, toolboxInput(api.url, scheme))
    expect(
      await ctx.builder.agents.create(
        AgentSpec.Input.parse({
          name: "bad-oauth-reader",
          tools: [{ toolbox: box.id, version: box.version, auth: { orders_oauth: "per-user" } }],
        }),
        admin,
      ),
    ).toMatchObject({
      errors: [{ path: ["tools", 0, "toolbox"], message: expect.stringContaining("client credentials") }],
    })
    const agent = await agentWithAuth(ctx.builder, box.id, box.version, undefined, "oauth-reader")
    const base = connectionRecord(box.id, scheme, { secret: null })
    const boxSecret = await SecretBox.create(keyring())
    const sealedAccess = await ConnectionStore.seal(boxSecret, base, "accessToken", accessToken)

    const disabled = connectionRecord(box.id, scheme, {
      id: Id.create("connection"),
      secret: null,
      sealed: { clientSecret: null, accessToken: sealedAccess, refreshToken: null },
      disabled: true,
    })
    await ctx.connections.create(disabled)
    const disabledRun = await ctx.builder.engine.run({ task: "disabled", agentID: agent.id })
    const disabledEvent = (await ctx.builder.engine.store.events(disabledRun.runID)).find(
      (event) => event.type === "tool.finished",
    )
    expect(disabledEvent).toMatchObject({ isError: true })
    expect(disabledEvent?.type === "tool.finished" && disabledEvent.output).toContain("disabled")
    await ctx.connections.remove(disabled.id)

    const unauthorized = connectionRecord(box.id, scheme, {
      id: Id.create("connection"),
      secret: null,
      status: "needs_authorization",
      sealed: { clientSecret: null, accessToken: sealedAccess, refreshToken: null },
    })
    await ctx.connections.create(unauthorized)
    const unauthorizedRun = await ctx.builder.engine.run({ task: "unauthorized", agentID: agent.id })
    const unauthorizedEvent = (await ctx.builder.engine.store.events(unauthorizedRun.runID)).find(
      (event) => event.type === "tool.finished",
    )
    expect(unauthorizedEvent).toMatchObject({ isError: true })
    expect(unauthorizedEvent?.type === "tool.finished" && unauthorizedEvent.output).toContain("needs authorization")
    await ctx.connections.remove(unauthorized.id)

    const mismatch = connectionRecord(box.id, scheme, {
      id: Id.create("connection"),
      secret: null,
      sealed: { clientSecret: null, accessToken: sealedAccess, refreshToken: null },
      fingerprint: { ...base.fingerprint, scopes: ["extra"] },
    })
    await ctx.connections.create(mismatch)
    const mismatchRun = await ctx.builder.engine.run({ task: "mismatch", agentID: agent.id })
    const mismatchEvent = (await ctx.builder.engine.store.events(mismatchRun.runID)).find(
      (event) => event.type === "tool.finished",
    )
    expect(mismatchEvent).toMatchObject({ isError: true })
    expect(mismatchEvent?.type === "tool.finished" && mismatchEvent.output).toContain("authorize it again")
    await ctx.connections.remove(mismatch.id)

    const authorized = connectionRecord(box.id, scheme, {
      id: base.id,
      secret: null,
      sealed: { clientSecret: null, accessToken: sealedAccess, refreshToken: null },
    })
    await ctx.connections.create(authorized)
    const authorizedRun = await ctx.builder.engine.run({ task: "oauth", agentID: agent.id })
    expect(authorizedRun.status).toBe("completed")
    expect(api.seen.at(-1)?.auth).toBe(`Bearer ${accessToken}`)
    const authorizedEvents = await ctx.builder.engine.store.events(authorizedRun.runID)
    expect(JSON.stringify(authorizedEvents)).not.toContain(accessToken)
  } finally {
    api.server.stop(true)
  }
})

test("contributors keep own-secret and admin-only env fallback rules; tests, records, notes, events and exports redact resolved values", async () => {
  const api = serve()
  const envToken = "env-admin-orders-secret"
  const contributorSecret = "contributor-orders-secret"
  const sharedSecret = "shared-redaction-secret"
  await using ctx = await setup({
    env: { ORDERS_TOKEN: envToken, SHARED_TOKEN: sharedSecret },
    isAdminOwner: (userID) => userID === admin.id,
    script: [
      { calls: [{ name: "orders_get_order", arguments: { id: "1" } }] },
      { text: `Run answer ${sharedSecret}.` },
      { calls: [{ name: "alice-orders_get_order", arguments: { id: "2" } }] },
      { text: `Alice answer ${contributorSecret}.` },
      { calls: [{ name: "leak-orders_leak", arguments: { id: "7" } }] },
      { text: `Leak answer ${sharedSecret}.` },
    ],
  })
  try {
    const scheme: Toolbox.AuthScheme = {
      id: "orders_auth",
      type: "bearer",
      hosts: [new URL(api.url).host],
      scheme: "http",
    }
    // Admin owns a legacy-style fallback connection; its secret comes from the environment.
    const adminBox = await published(ctx.builder, toolboxInput(api.url, scheme))
    await ctx.connections.create(
      connectionRecord(adminBox.id, scheme, {
        secretOwnerID: admin.id,
        envFallback: true,
        secret: "ORDERS_TOKEN",
      }),
    )
    const adminAgent = await agentWithAuth(ctx.builder, adminBox.id, adminBox.version, undefined, "admin-reader")
    const adminRun = await ctx.builder.engine.run({ task: "admin order", agentID: adminAgent.id })
    expect(adminRun.status).toBe("completed")
    expect(api.seen.at(-1)?.auth).toBe(`Bearer ${envToken}`)
    const adminEvents = await ctx.builder.engine.store.events(adminRun.runID)
    expect(JSON.stringify(adminEvents)).not.toContain(envToken)

    // A contributor's toolbox never falls back to env, even if the connection record says it may.
    await ctx.builder.secrets.put(alice.id, "ORDERS_TOKEN", contributorSecret)
    const aliceInput = toolboxInput(api.url, scheme, {
      name: "alice-orders",
      prefix: "alice-orders",
      description: `Uses ${contributorSecret}.`,
    })
    const aliceDetail = await saved(ctx.builder, aliceInput, alice)
    await ctx.connections.create(
      connectionRecord(aliceDetail.id, scheme, {
        secretOwnerID: alice.id,
        envFallback: true,
        secret: "ORDERS_TOKEN",
      }),
    )
    const submitted = await ctx.builder.toolboxes.submit(
      aliceDetail.id,
      { expectedDraftVersion: 1, note: `Review ${contributorSecret}` },
      alice,
    )
    if (!submitted || !("review" in submitted)) throw new Error(JSON.stringify(submitted))
    const approved = await ctx.builder.toolboxes.approve(
      aliceDetail.id,
      submitted.review.id,
      { expectedDraftVersion: 1, note: `Approved ${contributorSecret}` },
      admin,
    )
    if (!approved || !("detail" in approved)) throw new Error(JSON.stringify(approved))
    expect(approved.detail.publishedVersion).toBe(2)
    expect(JSON.stringify(submitted)).not.toContain(contributorSecret)
    expect(JSON.stringify(approved)).not.toContain(contributorSecret)

    const aliceAgent = await agentWithAuth(ctx.builder, aliceDetail.id, 2, undefined, "alice-reader")
    const aliceRun = await ctx.builder.engine.run({
      task: `contributor ${contributorSecret}`,
      agentID: aliceAgent.id,
      userID: alice.id,
    })
    expect(aliceRun.status).toBe("completed")
    expect(api.seen.at(-1)?.auth).toBe(`Bearer ${contributorSecret}`)
    const aliceEvents = await ctx.builder.engine.store.events(aliceRun.runID)
    expect(JSON.stringify(aliceEvents)).not.toContain(contributorSecret)
    expect(api.seen.at(-1)?.auth).not.toBe(`Bearer ${envToken}`)

    // A shared connection secret is redacted from test results, records, notes, catalog and audit exports.
    const leakOperation = getOrderOperation({
      name: "leak",
      description: `Leak ${sharedSecret}.`,
      response: { select: ["id", "token"], maxBytes: 2000 },
    })
    const leakInput = toolboxInput(api.url, scheme, {
      name: "leak-orders",
      prefix: "leak-orders",
      description: `Read with ${sharedSecret}.`,
      sources: [
        {
          type: "api",
          id: "orders-api",
          name: "Orders API",
          baseUrl: api.url,
          credentials: [],
          allowHosts: [new URL(api.url).hostname],
          limits: { rateLimitPerMinute: 0, timeoutMs: 5000 },
          operations: [leakOperation],
        },
      ],
    })
    await ctx.builder.secrets.put(admin.id, "SHARED_TOKEN", sharedSecret)
    const leakDetail = await saved(ctx.builder, leakInput)
    await ctx.connections.create(
      connectionRecord(leakDetail.id, scheme, {
        secretOwnerID: admin.id,
        secret: "SHARED_TOKEN",
      }),
    )
    const tested = await ctx.builder.toolboxes.test(
      leakDetail.id,
      { operation: "leak", arguments: { id: "7" }, confirm: false },
      admin,
    )
    expect(tested).toMatchObject({ passed: true })
    expect(JSON.stringify(tested)).not.toContain(sharedSecret)
    expect(JSON.stringify(ctx.builder.toolboxes.get(leakDetail.id))).not.toContain(sharedSecret)
    expect(JSON.stringify(ctx.builder.toolboxes.validate(leakDetail.id))).not.toContain(sharedSecret)
    const publishedLeak = await ctx.builder.toolboxes.publish(leakDetail.id, { note: `Note ${sharedSecret}` }, admin)
    if (!publishedLeak || !("detail" in publishedLeak)) throw new Error(JSON.stringify(publishedLeak))
    expect(JSON.stringify(publishedLeak)).not.toContain(sharedSecret)
    const version = ctx.builder.toolboxes.version(leakDetail.id, publishedLeak.detail.publishedVersion!)!
    expect(JSON.stringify(version)).not.toContain(sharedSecret)
    expect(JSON.stringify(ctx.builder.catalogTools())).not.toContain(sharedSecret)

    const leakAgent = await agentWithAuth(
      ctx.builder,
      leakDetail.id,
      publishedLeak.detail.publishedVersion!,
      undefined,
      "leak-reader",
      "leak",
    )
    const leakRun = await ctx.builder.engine.run({ task: "leak", agentID: leakAgent.id })
    expect(leakRun.status).toBe("completed")
    const leakEvents = await ctx.builder.engine.store.events(leakRun.runID)
    expect(JSON.stringify(leakEvents)).not.toContain(sharedSecret)

    // Audit export redacts the pinned toolbox's connection value even from raw stored events.
    await ctx.runs.append(leakRun.runID, {
      type: "tool.finished",
      step: 1,
      callID: `call-${sharedSecret}`,
      tool: "leak_orders_leak",
      output: "ok",
      isError: false,
      durationMs: 1,
      pin: {
        toolboxID: leakDetail.id,
        toolboxVersion: publishedLeak.detail.publishedVersion!,
        sourceID: "orders-api",
        toolName: "leak_orders_leak",
        definitionHash: "a".repeat(64),
      },
      resources: [sharedSecret],
      approval: "allowed",
    })
    const exported = await ctx.builder.auditToolboxCalls({ toolboxID: leakDetail.id })
    expect(JSON.stringify(exported)).not.toContain(sharedSecret)
    expect(exported.items.some((item) => item.callID.includes("***"))).toBe(true)

    // Env fallback stops when the admin owner is demoted.
    let adminOwner = true
    await using demotedCtx = await setup({
      env: { ORDERS_TOKEN: envToken },
      isAdminOwner: (userID) => (userID === admin.id ? adminOwner : false),
      connections: ctx.connections,
    })
    const demotedBox = await published(
      demotedCtx.builder,
      toolboxInput(api.url, scheme, { name: "demoted", prefix: "demoted" }),
    )
    adminOwner = false
    await demotedCtx.connections.create(
      connectionRecord(demotedBox.id, scheme, {
        secretOwnerID: admin.id,
        envFallback: true,
        secret: "ORDERS_TOKEN",
      }),
    )
    const demoted = await demotedCtx.builder.toolboxes.test(
      demotedBox.id,
      { operation: "get_order", arguments: { id: "1" }, confirm: false },
      admin,
    )
    expect(demoted).toMatchObject({ passed: false })
    expect(JSON.stringify(demoted)).not.toContain(envToken)
  } finally {
    api.server.stop(true)
  }
})

test("per-user connections require their own connection on every request and redact personal values from tests", async () => {
  const api = serve()
  const personalSecret = "personal-test-redaction-secret"
  await using ctx = await setup({
    script: [{ calls: [{ name: "orders_get_order", arguments: { id: "1" } }] }, { text: "Query done." }],
  })
  try {
    const scheme: Toolbox.AuthScheme = {
      id: "orders_key",
      type: "apiKey",
      in: "query",
      name: "api_key",
      hosts: [new URL(api.url).host],
      scheme: "http",
    }
    const detail = await saved(ctx.builder, toolboxInput(api.url, scheme))
    await ctx.builder.secrets.put(alice.id, "ALICE_KEY", personalSecret)
    await ctx.connections.create(
      connectionRecord(detail.id, scheme, {
        scope: "personal",
        ownerID: alice.id,
        secretOwnerID: alice.id,
        secret: "ALICE_KEY",
      }),
    )
    // Publish after the connection exists; the agent ref must point at a published version.
    const publishedBox = await ctx.builder.toolboxes.publish(detail.id, {}, admin)
    if (!publishedBox || !("detail" in publishedBox)) throw new Error(JSON.stringify(publishedBox))
    expect(publishedBox.detail.publishedVersion).toBe(2)
    const agent = await agentWithAuth(ctx.builder, detail.id, 2, { orders_key: "per-user" }, "query-reader")
    expect(agent.tools).toHaveLength(1)
    const run = await ctx.builder.engine.run({
      task: "query order",
      agentID: agent.id,
      userID: alice.id,
    })
    expect(run.status).toBe("completed")
    expect(api.seen.at(-1)?.url).toContain(`api_key=${personalSecret}`)
    const events = await ctx.builder.engine.store.events(run.runID)
    expect(JSON.stringify(events)).not.toContain(personalSecret)
    // The toolbox test itself uses the shared path and has no shared connection, so it fails closed.
    const tested = await ctx.builder.toolboxes.test(
      detail.id,
      { operation: "get_order", arguments: { id: "1" }, confirm: false },
      admin,
    )
    expect(tested).toMatchObject({ passed: false })
  } finally {
    api.server.stop(true)
  }
})

test("contributor toolbox tests resolve only their own personal connection while an admin test may use the shared connection", async () => {
  const api = serve()
  const sharedSecret = "shared-test-connection-secret"
  const aliceSecret = "alice-test-connection-secret"
  await using ctx = await setup()
  try {
    const scheme: Toolbox.AuthScheme = {
      id: "orders_auth",
      type: "bearer",
      hosts: [new URL(api.url).host],
      scheme: "http",
    }
    const detail = await saved(ctx.builder, toolboxInput(api.url, scheme), alice)
    await ctx.builder.secrets.put(admin.id, "SHARED_TEST_TOKEN", sharedSecret)
    await ctx.builder.secrets.put(alice.id, "ALICE_TEST_TOKEN", aliceSecret)
    await ctx.connections.create(
      connectionRecord(detail.id, scheme, {
        secretOwnerID: admin.id,
        secret: "SHARED_TEST_TOKEN",
      }),
    )
    await ctx.connections.create(
      connectionRecord(detail.id, scheme, {
        scope: "personal",
        ownerID: alice.id,
        secretOwnerID: alice.id,
        secret: "ALICE_TEST_TOKEN",
      }),
    )

    const byAlice = await ctx.builder.toolboxes.test(
      detail.id,
      { operation: "get_order", arguments: { id: "1" }, confirm: false },
      alice,
    )
    expect(byAlice).toMatchObject({ passed: true })
    expect(api.seen.at(-1)?.auth).toBe(`Bearer ${aliceSecret}`)
    expect(JSON.stringify(byAlice)).not.toContain(aliceSecret)
    expect(JSON.stringify(byAlice)).not.toContain(sharedSecret)

    const byAdmin = await ctx.builder.toolboxes.test(
      detail.id,
      { operation: "get_order", arguments: { id: "2" }, confirm: false },
      admin,
    )
    expect(byAdmin).toMatchObject({ passed: true })
    expect(api.seen.at(-1)?.auth).toBe(`Bearer ${sharedSecret}`)
    expect(JSON.stringify(byAdmin)).not.toContain(sharedSecret)
  } finally {
    api.server.stop(true)
  }
})

test("personal connections fail closed when their secret belongs to another user", async () => {
  const api = serve()
  const adminSecret = "admin-private-orders-secret"
  await using ctx = await setup({
    script: [{ calls: [{ name: "orders_get_order", arguments: { id: "1" } }] }, { text: "Done." }],
  })
  try {
    const scheme: Toolbox.AuthScheme = {
      id: "orders_auth",
      type: "bearer",
      hosts: [new URL(api.url).host],
      scheme: "http",
    }
    const detail = await saved(ctx.builder, toolboxInput(api.url, scheme), alice)
    const submitted = await ctx.builder.toolboxes.submit(detail.id, { expectedDraftVersion: 1 }, alice)
    if (!submitted || !("review" in submitted)) throw new Error(JSON.stringify(submitted))
    const approved = await ctx.builder.toolboxes.approve(
      detail.id,
      submitted.review.id,
      { expectedDraftVersion: 1 },
      admin,
    )
    if (!approved || !("detail" in approved)) throw new Error(JSON.stringify(approved))
    const version = approved.detail.publishedVersion!
    await ctx.builder.secrets.put(admin.id, "ADMIN_PRIVATE", adminSecret)
    await ctx.connections.create(
      connectionRecord(detail.id, scheme, {
        scope: "personal",
        ownerID: alice.id,
        secretOwnerID: admin.id,
        secret: "ADMIN_PRIVATE",
      }),
    )
    const agent = await agentWithAuth(
      ctx.builder,
      detail.id,
      version,
      { orders_auth: "per-user" },
      "mismatched-personal",
    )
    declineConnections(ctx.builder)
    const run = await ctx.builder.engine.run({ task: "mismatch", agentID: agent.id, userID: alice.id })
    expect(run.status).toBe("completed")
    const events = await ctx.builder.engine.store.events(run.runID)
    const tool = events.find((event) => event.type === "tool.finished")
    expect(tool).toMatchObject({ isError: true })
    expect(events.map((event) => event.type)).toContain("connection.required")
    expect(tool?.type === "tool.finished" && tool.output).toContain("account is not connected")
    expect(api.seen).toHaveLength(0)
    expect(JSON.stringify(events)).not.toContain(adminSecret)

    const tested = await ctx.builder.toolboxes.test(
      detail.id,
      { operation: "get_order", arguments: { id: "2" }, confirm: false },
      alice,
    )
    expect(tested).toMatchObject({ passed: false })
    expect(JSON.stringify(tested)).not.toContain(adminSecret)
    expect(api.seen).toHaveLength(0)
  } finally {
    api.server.stop(true)
  }
})

test("late-known personal connection values are redacted from tool definitions, snapshots, catalog and agent tools", async () => {
  const api = serve()
  const personalSecret = "late-known-personal-secret"
  await using ctx = await setup({ script: [{ text: "No tool calls." }] })
  try {
    const scheme: Toolbox.AuthScheme = {
      id: "orders_auth",
      type: "bearer",
      hosts: [new URL(api.url).host],
      scheme: "http",
    }
    const detail = await saved(
      ctx.builder,
      toolboxInput(api.url, scheme, {
        name: "late-personal-leak",
        prefix: "late-personal-leak",
        description: `Uses ${personalSecret}.`,
        sources: [
          {
            type: "api",
            id: "orders-api",
            name: "Orders API",
            baseUrl: api.url,
            credentials: [],
            allowHosts: [new URL(api.url).hostname],
            limits: { rateLimitPerMinute: 0, timeoutMs: 5000 },
            operations: [getOrderOperation({ description: `Looks up ${personalSecret}.` })],
          },
        ],
      }),
    )
    await ctx.builder.secrets.put(admin.id, "LATE_PERSONAL", personalSecret)
    await ctx.connections.create(
      connectionRecord(detail.id, scheme, {
        scope: "personal",
        ownerID: admin.id,
        secretOwnerID: admin.id,
        secret: "LATE_PERSONAL",
      }),
    )
    const publishedLeak = await ctx.builder.toolboxes.publish(detail.id, {}, admin)
    if (!publishedLeak || !("detail" in publishedLeak)) throw new Error(JSON.stringify(publishedLeak))
    const version = publishedLeak.detail.publishedVersion!
    const state = await ctx.toolboxes.load()
    const snapshots = state.snapshots.filter((snapshot) => snapshot.toolboxID === detail.id)
    expect(snapshots.length).toBeGreaterThan(0)
    expect(JSON.stringify(snapshots)).not.toContain(personalSecret)
    expect(JSON.stringify(ctx.builder.toolboxes.validate(detail.id))).not.toContain(personalSecret)
    expect(JSON.stringify(ctx.builder.catalogTools())).not.toContain(personalSecret)

    const agent = await agentWithAuth(ctx.builder, detail.id, version, undefined, "late-personal-reader")
    const run = await ctx.builder.engine.run({ task: "hello", agentID: agent.id, userID: admin.id })
    expect(run.status).toBe("completed")
    expect(JSON.stringify(ctx.requests)).not.toContain(personalSecret)
  } finally {
    api.server.stop(true)
  }
})

test("connection writes through the injected store refresh redaction for toolbox reads", async () => {
  const api = serve()
  const createdSecret = "late-created-connection-secret"
  const updatedSecret = "late-updated-connection-secret"
  await using ctx = await setup()
  try {
    const scheme: Toolbox.AuthScheme = {
      id: "orders_auth",
      type: "bearer",
      hosts: [new URL(api.url).host],
      scheme: "http",
    }
    const boxInput = (name: string, secret: string) =>
      toolboxInput(api.url, scheme, {
        name,
        prefix: name,
        description: `Uses ${secret}.`,
        sources: [
          {
            type: "api",
            id: "orders-api",
            name: "Orders API",
            baseUrl: api.url,
            credentials: [],
            allowHosts: [new URL(api.url).hostname],
            limits: { rateLimitPerMinute: 0, timeoutMs: 5000 },
            operations: [getOrderOperation({ description: `Looks up ${secret}.` })],
          },
        ],
      })
    const createdDetail = await saved(ctx.builder, boxInput("late-created", createdSecret))
    const updatedDetail = await saved(ctx.builder, boxInput("late-updated", updatedSecret))
    const createdPublished = await ctx.builder.toolboxes.publish(createdDetail.id, {}, admin)
    if (!createdPublished || !("detail" in createdPublished)) throw new Error(JSON.stringify(createdPublished))
    const createdVersion = createdPublished.detail.publishedVersion!
    const updatedPublished = await ctx.builder.toolboxes.publish(updatedDetail.id, {}, admin)
    if (!updatedPublished || !("detail" in updatedPublished)) throw new Error(JSON.stringify(updatedPublished))
    const updatedVersion = updatedPublished.detail.publishedVersion!

    await ctx.builder.secrets.put(admin.id, "CREATED_TOKEN", createdSecret)
    await ctx.builder.secrets.put(admin.id, "UPDATED_TOKEN", updatedSecret)
    await ctx.connections.create(
      connectionRecord(createdDetail.id, scheme, {
        secretOwnerID: admin.id,
        secret: "CREATED_TOKEN",
      }),
    )
    const createdRead = JSON.stringify({
      detail: ctx.builder.toolboxes.get(createdDetail.id),
      list: ctx.builder.toolboxes.list(),
      validate: ctx.builder.toolboxes.validate(createdDetail.id),
      version: ctx.builder.toolboxes.version(createdDetail.id, createdVersion),
      catalog: ctx.builder.catalogTools(),
    })
    expect(createdRead).not.toContain(createdSecret)

    const updateEntry = await ctx.connections.create(
      connectionRecord(updatedDetail.id, scheme, {
        secretOwnerID: admin.id,
        secret: "MISSING_TOKEN",
      }),
    )
    await ctx.connections.update(
      { ...updateEntry.value, secret: "UPDATED_TOKEN", updatedAt: "2026-12-19T00:00:01.000Z" },
      updateEntry.revision,
    )
    const updatedRead = JSON.stringify({
      detail: ctx.builder.toolboxes.get(updatedDetail.id),
      list: ctx.builder.toolboxes.list(),
      validate: ctx.builder.toolboxes.validate(updatedDetail.id),
      version: ctx.builder.toolboxes.version(updatedDetail.id, updatedVersion),
      catalog: ctx.builder.catalogTools(),
    })
    expect(updatedRead).not.toContain(updatedSecret)
  } finally {
    api.server.stop(true)
  }
})

test("change requests and checks resolve auth connections per actor and redact their secret values", async () => {
  const api = serve()
  const sharedSecret = "change-shared-connection-secret"
  const aliceSecret = "change-alice-personal-secret"
  await using ctx = await setup()
  try {
    const scheme: Toolbox.AuthScheme = {
      id: "orders_auth",
      type: "bearer",
      hosts: [new URL(api.url).host],
      scheme: "http",
    }
    const tests = [{ operation: "get_order", arguments: { id: "42" }, assertions: [{ status: "2xx" }] }]
    const boxInput = (description: string) => toolboxInput(api.url, scheme, { description, tests })
    const box = await published(ctx.builder, boxInput(`Uses ${sharedSecret}.`))
    await ctx.builder.toolboxes.maintainers(box.id, { maintainers: [admin.id, alice.id], visibility: "org" }, admin)
    await ctx.builder.secrets.put(admin.id, "SHARED_CHANGE", sharedSecret)
    await ctx.builder.secrets.put(alice.id, "ALICE_CHANGE", aliceSecret)
    await ctx.connections.create(connectionRecord(box.id, scheme, { secretOwnerID: admin.id, secret: "SHARED_CHANGE" }))
    await ctx.connections.create(
      connectionRecord(box.id, scheme, {
        scope: "personal",
        ownerID: alice.id,
        secretOwnerID: alice.id,
        secret: "ALICE_CHANGE",
      }),
    )
    const opened = await ctx.builder.toolboxes.openChange(
      box.id,
      {
        baseVersion: box.version,
        title: `Update ${sharedSecret}`,
        description: `Uses ${aliceSecret} and ${sharedSecret}`,
      },
      alice,
    )
    if (!opened || !("change" in opened)) throw new Error(JSON.stringify(opened))
    expect(JSON.stringify(opened)).not.toContain(sharedSecret)
    expect(JSON.stringify(opened)).not.toContain(aliceSecret)
    expect(JSON.stringify(ctx.builder.toolboxes.changes(box.id, {}, alice))).not.toContain(sharedSecret)
    expect(JSON.stringify(ctx.builder.toolboxes.changes(box.id, {}, admin))).not.toContain(aliceSecret)
    expect(JSON.stringify(ctx.builder.toolboxes.change(box.id, opened.change.id, admin))).not.toContain(aliceSecret)
    expect(JSON.stringify(ctx.builder.toolboxes.change(box.id, opened.change.id, alice))).not.toContain(sharedSecret)

    const updated = await ctx.builder.toolboxes.updateChange(
      box.id,
      opened.change.id,
      {
        ...boxInput(`Uses ${aliceSecret}.`),
        expectedRevision: 1,
        title: `Updated ${sharedSecret}`,
      },
      alice,
    )
    if (!updated || !("change" in updated)) throw new Error(JSON.stringify(updated))
    expect(JSON.stringify(updated)).not.toContain(sharedSecret)
    expect(JSON.stringify(updated)).not.toContain(aliceSecret)

    const aliceChecks = await ctx.builder.toolboxes.runChecks(box.id, opened.change.id, { confirm: false }, alice)
    if (!Array.isArray(aliceChecks)) throw new Error(JSON.stringify(aliceChecks))
    expect(aliceChecks.find((check) => check.kind === "test")).toMatchObject({ state: "passed" })
    expect(api.seen.at(-1)?.auth).toBe(`Bearer ${aliceSecret}`)
    expect(aliceChecks.find((check) => check.kind === "test")?.tests[0]?.result?.request?.headers.Authorization).toBe(
      "Bearer ${secret:orders_auth}",
    )
    expect(JSON.stringify(aliceChecks)).not.toContain(aliceSecret)
    expect(JSON.stringify(aliceChecks)).not.toContain(sharedSecret)

    const adminChecks = await ctx.builder.toolboxes.runChecks(box.id, opened.change.id, { confirm: false }, admin)
    if (!Array.isArray(adminChecks)) throw new Error(JSON.stringify(adminChecks))
    expect(adminChecks.find((check) => check.kind === "test")).toMatchObject({ state: "passed" })
    expect(api.seen.at(-1)?.auth).toBe(`Bearer ${sharedSecret}`)
    expect(JSON.stringify(adminChecks)).not.toContain(sharedSecret)

    const submitted = await ctx.builder.toolboxes.submitChange(
      box.id,
      opened.change.id,
      { expectedRevision: 2, note: `Review ${sharedSecret} ${aliceSecret}` },
      alice,
    )
    expect(JSON.stringify(submitted)).not.toContain(sharedSecret)
    expect(JSON.stringify(submitted)).not.toContain(aliceSecret)
    const approved = await ctx.builder.toolboxes.approveChange(
      box.id,
      opened.change.id,
      { expectedRevision: 2, note: `Approved ${sharedSecret}` },
      admin,
    )
    expect(JSON.stringify(approved)).not.toContain(sharedSecret)
    expect(JSON.stringify(approved)).not.toContain(aliceSecret)
  } finally {
    api.server.stop(true)
  }
})

test("a structured result holding a connection's token fails safely instead of being stored against its schema", async () => {
  const api = serve()
  const accessToken = "synthetic-connection-token-000"
  await using ctx = await setup({
    script: [
      { calls: [{ name: "orders_get_order", arguments: { id: "1" } }] },
      { calls: [{ name: "submit_result", arguments: { code: accessToken } }] },
    ],
  })
  try {
    const scheme: Toolbox.AuthScheme = {
      id: "orders_oauth",
      type: "oauth2",
      flow: "clientCredentials",
      tokenUrl: "https://auth.example.com/token",
      scopes: [],
      hosts: [new URL(api.url).host],
      scheme: "http",
    }
    const box = await published(ctx.builder, toolboxInput(api.url, scheme))
    const record = connectionRecord(box.id, scheme, { secret: null })
    const sealed = await ConnectionStore.seal(await SecretBox.create(keyring()), record, "accessToken", accessToken)
    await ctx.connections.create({
      ...record,
      sealed: { clientSecret: null, accessToken: sealed, refreshToken: null },
    })
    const agent = await ctx.builder.agents.create(
      AgentSpec.Input.parse({
        name: "code-reader",
        tools: [{ toolbox: box.id, version: box.version, tools: ["get_order"] }],
        io: {
          output: {
            schema: {
              type: "object",
              properties: { code: { type: "string", pattern: "^synthetic-" } },
              required: ["code"],
            },
          },
        },
      }),
      admin,
    )
    if (!("spec" in agent)) throw new Error(JSON.stringify(agent))

    const { runID } = await ctx.builder.engine.run({ task: "read the code", agentID: agent.spec.id })
    expect(api.seen.at(-1)?.auth).toBe(`Bearer ${accessToken}`)
    const run = await ctx.runs.get(runID)
    // Only the run itself knows this token, so the engine must be given it before it checks the result.
    expect(run).toMatchObject({ status: "failed", answer: expect.stringContaining("redacting it broke") })
    expect(run?.output).toBeUndefined()
    const stored = [run, await ctx.runs.events(runID), await ctx.runs.messages(runID)]
    expect(JSON.stringify(stored)).not.toContain(accessToken)
  } finally {
    api.server.stop(true)
  }
})
