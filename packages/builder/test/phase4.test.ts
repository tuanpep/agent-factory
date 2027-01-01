import { describe, expect, test } from "bun:test"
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

import { tmpDatabase } from "../../agent/test/lib/postgres"
import { Access } from "../src/access"
import { AgentStore } from "../src/agent-store"
import { AuditReport } from "../src/audit"
import { Builder } from "../src/builder"
import { FileStore } from "../src/file-store"
import { IdentityStore } from "../src/identity-store"
import { PostgresIdentityStore } from "../src/identity-store/postgres"
import { RegistryStore } from "../src/registry-store"
import { SecretBox } from "../src/secret-box"
import { SecretStore } from "../src/secret-store"
import { PostgresSecretStore } from "../src/secret-store/postgres"
import { Secrets } from "../src/secrets"
import { ToolboxStore } from "../src/toolbox-store"

const admin: Auth.Actor = {
  id: "usr_00000000-0000-7000-8000-000000000001",
  email: "admin@example.com",
  name: "Admin",
  role: "admin",
}
const contributorA: Auth.Actor = {
  id: "usr_00000000-0000-7000-8000-000000000002",
  email: "a@example.com",
  name: "Ada",
  role: "contributor",
}
const contributorB: Auth.Actor = {
  id: "usr_00000000-0000-7000-8000-000000000003",
  email: "b@example.com",
  name: "Ben",
  role: "contributor",
}

function keyring(active = "k1"): SecretBox.Keyring {
  const k1 = Buffer.alloc(32, 1).toString("base64")
  const k2 = Buffer.alloc(32, 2).toString("base64")
  return { active, keys: active === "k1" ? { k1 } : { k1, k2 } }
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
    response: { select: ["id", "auth"], maxBytes: 2000 },
    risk: "read",
    ...overrides,
  }
}

function toolboxInput(baseUrl: string, overrides: object = {}, operations: object[] = [getOrderOperation()]) {
  const host = new URL(baseUrl).hostname
  const scheme = new URL(baseUrl).protocol === "http:" ? "http" : "https"
  return Toolbox.Input.parse({
    name: "orders",
    description: "Read orders.",
    category: "travel",
    prefix: "orders",
    enabled: true,
    sources: [
      {
        type: "api",
        id: "orders-api",
        name: "Orders API",
        baseUrl,
        credentials: [{ secret: "ORDERS_TOKEN", header: "Authorization", prefix: "Bearer ", host, scheme }],
        allowHosts: [host],
        limits: { rateLimitPerMinute: 0, timeoutMs: 5000 },
        operations,
      },
    ],
    ...overrides,
  })
}

function serve() {
  const seen: (string | null)[] = []
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const auth = request.headers.get("authorization")
      seen.push(auth)
      const url = new URL(request.url)
      const id = decodeURIComponent(url.pathname.slice("/orders/".length))
      return Response.json({ id, auth })
    },
  })
  return {
    url: `http://127.0.0.1:${server.port}`,
    seen,
    [Symbol.asyncDispose]: () => server.stop(true),
  }
}

async function setup(
  options: {
    env?: Record<string, string>
    allowEnv?: string[]
    secretKeyring?: SecretBox.Keyring
    secretStore?: SecretStore.Store
    toolboxes?: ToolboxStore.Store
    runs?: Store.Store
    script?: ScriptedModel.Reply[]
    userName?: (userID: string | null) => string | null
    isAdminOwner?: (userID: string) => boolean
  } = {},
) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-phase4-"))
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
  const secretStore = options.secretStore ?? SecretStore.memory()
  const toolboxes = options.toolboxes ?? ToolboxStore.memory()
  const scripted = ScriptedModel.create(options.script ?? [])
  const builder = await Builder.create(config, {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry,
    files: FileStore.memory(),
    toolboxes,
    runs,
    env: options.env ?? {},
    secretStore,
    ...(options.secretKeyring ? { secretKeyring: options.secretKeyring } : {}),
    ...(options.userName ? { userName: options.userName } : {}),
    ...(options.isAdminOwner ? { isAdminOwner: options.isAdminOwner } : {}),
    native: { workspaceDir: path.join(directory, "workspace") },
    model: scripted.model,
  })
  return {
    builder,
    config,
    scripted,
    runs,
    secretStore,
    toolboxes,
    async [Symbol.asyncDispose]() {
      await builder.close()
      await rm(directory, { recursive: true, force: true })
    },
  }
}

async function saved(builder: Builder.Info, input: Toolbox.Input, actor: Auth.Actor) {
  const result = await builder.toolboxes.create(input, actor)
  if (!("detail" in result)) throw new Error(JSON.stringify(result))
  return result.detail
}

describe("secret box and scoped resolution", () => {
  test("AES-256-GCM round trips, binds owner and name, and validates keys", async () => {
    const box = await SecretBox.create(keyring("k1"))
    expect(box.keyID).toBe("k1")
    const sealed = await box.seal(contributorA.id, "ORDERS_TOKEN", "plaintext-value", "user-secret")
    expect(sealed).toMatchObject({ keyID: "k1", alg: "AES-256-GCM;v=2" })
    expect(JSON.stringify(sealed)).not.toContain("plaintext-value")
    expect(await box.open(contributorA.id, "ORDERS_TOKEN", sealed, "user-secret")).toBe("plaintext-value")
    await expect(box.open(contributorB.id, "ORDERS_TOKEN", sealed, "user-secret")).rejects.toThrow(
      "could not be decrypted",
    )
    await expect(box.open(contributorA.id, "OTHER_TOKEN", sealed, "user-secret")).rejects.toThrow(
      "could not be decrypted",
    )
    const bytes = Buffer.from(sealed.ciphertext, "base64")
    bytes[0] = (bytes[0] ?? 0) ^ 1
    await expect(
      box.open(contributorA.id, "ORDERS_TOKEN", { ...sealed, ciphertext: bytes.toString("base64") }, "user-secret"),
    ).rejects.toThrow("could not be decrypted")
    const rotated = await SecretBox.create(keyring("k2"))
    expect(await rotated.open(contributorA.id, "ORDERS_TOKEN", sealed, "user-secret")).toBe("plaintext-value")
    expect((await rotated.seal(contributorA.id, "ORDERS_TOKEN", "next", "user-secret")).keyID).toBe("k2")
    await expect(SecretBox.create({ active: "missing", keys: { k1: keyring().keys.k1! } })).rejects.toThrow(
      "active key",
    )
    await expect(
      SecretBox.create({ active: "k1", keys: { k1: Buffer.alloc(31, 1).toString("base64") } }),
    ).rejects.toThrow("32 bytes")
  })

  test("scoped resolution prefers user secrets, refuses env fallback for contributors, and scopes redaction values", () => {
    const scoped = Secrets.scoped(
      Secrets.fromEnv({ ENV_TOKEN: "environment-token", UNRELATED: "not-referenced" }, () => [
        "ENV_TOKEN",
        "ENV_TOKEN",
      ]),
      {
        get: (ownerID, name) =>
          ownerID === contributorA.id && name === "ENV_TOKEN" ? { value: "user-token" } : undefined,
        valuesFor: (ownerID) => (ownerID === contributorA.id ? ["user-token", "db-other-secret"] : []),
      },
    )
    expect(scoped.resolve(contributorA.id, "ENV_TOKEN", false)).toBe("user-token")
    expect(scoped.resolve(contributorA.id, "ENV_TOKEN", true)).toBe("user-token")
    expect(scoped.resolve(contributorB.id, "ENV_TOKEN", true)).toBe("environment-token")
    expect(() => scoped.resolve(contributorB.id, "ENV_TOKEN", false)).toThrow("not set for this toolbox owner")
    expect(scoped.has(contributorA.id, "ENV_TOKEN", false)).toBe(true)
    expect(scoped.has(contributorB.id, "ENV_TOKEN", false)).toBe(false)
    expect(scoped.has(contributorB.id, "ENV_TOKEN", true)).toBe(true)
    expect(scoped.values()).toEqual(["environment-token"])
    expect(scoped.valuesFor(contributorA.id)).toEqual(["environment-token", "db-other-secret", "user-token"])
    expect(scoped.valuesFor(contributorB.id)).toEqual(["environment-token"])
  })
})

describe("per-user secrets and env fallback", () => {
  test("write-only metadata, encrypted storage, per-owner isolation and no plaintext fallback", async () => {
    const envToken = "environment-orders-token"
    const api = serve()
    const secretStore = SecretStore.memory()
    await using ctx = await setup({
      env: { ORDERS_TOKEN: envToken },
      secretKeyring: keyring(),
      secretStore,
      userName: (id) =>
        id === contributorA.id ? contributorA.name : id === contributorB.id ? contributorB.name : null,
    })
    try {
      const input = toolboxInput(api.url)
      const withoutSecret = await saved(ctx.builder, input, contributorA)
      const refused = await ctx.builder.toolboxes.test(
        withoutSecret.id,
        { operation: "get_order", arguments: { id: "1" }, confirm: false },
        contributorA,
      )
      expect(refused).toMatchObject({ passed: false })
      expect(JSON.stringify(refused)).toContain("not set for this toolbox owner")
      expect(JSON.stringify(refused)).not.toContain(envToken)
      expect(api.seen).toEqual([])

      const put = await ctx.builder.secrets.put(contributorA.id, "ORDERS_TOKEN", "user-orders-secret")
      expect(put).toMatchObject({ secret: { name: "ORDERS_TOKEN", updatedAt: expect.any(String) } })
      expect(JSON.stringify(put)).not.toContain("user-orders-secret")
      expect(await ctx.builder.secrets.list(contributorA.id)).toEqual([
        { name: "ORDERS_TOKEN", updatedAt: expect.any(String), revision: 1 },
      ])
      expect(JSON.stringify(await ctx.builder.secrets.list(contributorA.id))).not.toContain("user-orders-secret")
      expect(JSON.stringify(await secretStore.all())).not.toContain("user-orders-secret")
      expect((await secretStore.all())[0]?.sealed.ciphertext).toBeTruthy()

      const accepted = await ctx.builder.toolboxes.test(
        withoutSecret.id,
        { operation: "get_order", arguments: { id: "7" }, confirm: false },
        contributorA,
      )
      expect(accepted).toMatchObject({ passed: true })
      expect(api.seen.at(-1)).toBe("Bearer user-orders-secret")
      expect(JSON.stringify(accepted)).not.toContain("user-orders-secret")
      expect(JSON.stringify(accepted)).toContain("***")
      const record = ctx.builder.toolboxes.version(withoutSecret.id, 1)!
      expect(JSON.stringify(record)).not.toContain("user-orders-secret")
      expect(JSON.stringify(ctx.builder.toolboxes.get(withoutSecret.id))).not.toContain("user-orders-secret")
      expect(withoutSecret.ownerName).toBe("Ada")

      // Another contributor neither sees nor can use the first contributor's secret, and cannot fall back to env.
      expect(await ctx.builder.secrets.list(contributorB.id)).toEqual([])
      const other = await saved(ctx.builder, toolboxInput(api.url, { name: "other", prefix: "other" }), contributorB)
      const isolated = await ctx.builder.toolboxes.test(
        other.id,
        { operation: "get_order", arguments: { id: "8" }, confirm: false },
        contributorB,
      )
      expect(isolated).toMatchObject({ passed: false })
      expect(JSON.stringify(isolated)).not.toContain(envToken)
      expect(api.seen).toHaveLength(1)

      // Admin-owned toolboxes may fall back to env for the same credential name.
      const adminBox = await saved(
        ctx.builder,
        toolboxInput(api.url, { name: "admin-orders", prefix: "admin-orders" }),
        admin,
      )
      const adminTested = await ctx.builder.toolboxes.test(
        adminBox.id,
        { operation: "get_order", arguments: { id: "9" }, confirm: false },
        admin,
      )
      expect(adminTested).toMatchObject({ passed: true })
      expect(api.seen.at(-1)).toBe(`Bearer ${envToken}`)
      expect(JSON.stringify(adminTested)).not.toContain(envToken)

      expect(await ctx.builder.secrets.remove(contributorA.id, "ORDERS_TOKEN")).toBe(true)
      expect(await ctx.builder.secrets.remove(contributorA.id, "ORDERS_TOKEN")).toBe(false)
      const afterRemove = await ctx.builder.toolboxes.test(
        withoutSecret.id,
        { operation: "get_order", arguments: { id: "10" }, confirm: false },
        contributorA,
      )
      expect(afterRemove).toMatchObject({ passed: false })
    } finally {
      api[Symbol.asyncDispose]()
    }
  })

  test("without a keyring secret writes fail clearly while env-backed admin toolboxes keep working", async () => {
    const envToken = "env-token-kept"
    const api = serve()
    await using ctx = await setup({ env: { ORDERS_TOKEN: envToken } })
    try {
      const refused = await ctx.builder.secrets.put(contributorA.id, "ORDERS_TOKEN", "valid-secret-value")
      expect(refused).toMatchObject({ errors: [{ path: ["value"], message: expect.stringContaining("keyring") }] })
      expect(await ctx.builder.secrets.list(contributorA.id)).toEqual([])
      const invalid = await ctx.builder.secrets.put(contributorA.id, "bad-name", "valid-secret-value")
      expect(invalid).toMatchObject({ errors: [{ path: ["name"] }] })
      const created = await saved(ctx.builder, toolboxInput(api.url), admin)
      const tested = await ctx.builder.toolboxes.test(
        created.id,
        { operation: "get_order", arguments: { id: "1" }, confirm: false },
        admin,
      )
      expect(tested).toMatchObject({ passed: true })
      expect(api.seen.at(-1)).toBe(`Bearer ${envToken}`)
    } finally {
      api[Symbol.asyncDispose]()
    }
  })
})

describe("toolbox ownership and review workflow", () => {
  test("ownership rejects other contributors and direct publish requires admin own/legacy", async () => {
    const api = serve()
    await using ctx = await setup({
      env: { ORDERS_TOKEN: "env-secret" },
      secretKeyring: keyring(),
    })
    try {
      const input = toolboxInput(api.url)
      const created = await saved(ctx.builder, input, contributorA)
      expect(created).toMatchObject({ ownerID: contributorA.id, ownerName: null, reviewState: null, review: null })
      const updated = await ctx.builder.toolboxes.update(
        created.id,
        { ...input, expectedDraftVersion: 1 },
        contributorA,
      )
      expect(updated).toHaveProperty("detail")
      await expect(ctx.builder.toolboxes.update(created.id, input, contributorB)).rejects.toBeInstanceOf(
        Access.ForbiddenError,
      )
      await expect(
        ctx.builder.toolboxes.test(
          created.id,
          { operation: "get_order", arguments: { id: "1" }, confirm: false },
          contributorB,
        ),
      ).rejects.toBeInstanceOf(Access.ForbiddenError)
      await expect(
        ctx.builder.toolboxes.import(created.id, { document: { openapi: "3.0.3" } }, contributorB),
      ).rejects.toBeInstanceOf(Access.ForbiddenError)
      await expect(ctx.builder.toolboxes.remove(created.id, contributorB)).rejects.toBeInstanceOf(Access.ForbiddenError)
      await expect(ctx.builder.toolboxes.publish(created.id, {}, contributorA)).rejects.toBeInstanceOf(
        Access.ForbiddenError,
      )
      await expect(ctx.builder.toolboxes.rollback(created.id, { version: 1 }, contributorA)).rejects.toBeInstanceOf(
        Access.ForbiddenError,
      )
      const blocked = await ctx.builder.toolboxes.publish(created.id, {}, admin)
      expect(blocked).toMatchObject({
        errors: [{ path: ["review"], message: expect.stringContaining("Submit this toolbox") }],
      })
      // Admin edits preserve ownership and contributor restrictions.
      const adminEdit = await ctx.builder.toolboxes.update(created.id, input, admin)
      expect(adminEdit).toMatchObject({ detail: { ownerID: contributorA.id } })

      // Admin's own toolbox can publish directly and admin can roll back.
      const own = await saved(ctx.builder, toolboxInput(api.url, { name: "own", prefix: "own" }), admin)
      const published = await ctx.builder.toolboxes.publish(own.id, { note: "direct" }, admin)
      expect(published).toMatchObject({ detail: { publishedVersion: 2, ownerID: admin.id } })
      const rolled = await ctx.builder.toolboxes.rollback(own.id, { version: 2 }, admin)
      expect(rolled).toMatchObject({ detail: { publishedVersion: 3 } })
    } finally {
      api[Symbol.asyncDispose]()
    }
  })

  test("admin rollback of a contributor-owned published toolbox is refused and publishes nothing", async () => {
    const api = serve()
    await using ctx = await setup({ secretKeyring: keyring() })
    try {
      await ctx.builder.secrets.put(contributorA.id, "ORDERS_TOKEN", "contributor-secret")
      const created = await saved(ctx.builder, toolboxInput(api.url), contributorA)
      const submitted = await ctx.builder.toolboxes.submit(
        created.id,
        { expectedDraftVersion: 1, expectedPublishedVersion: null },
        contributorA,
      )
      if (!submitted || !("review" in submitted)) throw new Error(JSON.stringify(submitted))
      const approved = await ctx.builder.toolboxes.approve(
        created.id,
        submitted.review.id,
        { expectedDraftVersion: 1, expectedPublishedVersion: null },
        admin,
      )
      if (!approved || !("detail" in approved)) throw new Error(JSON.stringify(approved))
      expect(approved.detail.publishedVersion).toBe(2)
      const refused = await ctx.builder.toolboxes.rollback(created.id, { version: 2 }, admin)
      expect(refused).toEqual({
        errors: [
          {
            path: ["review"],
            message:
              "Only an admin acting on a legacy or own toolbox may roll back; contributor-owned toolboxes require review",
          },
        ],
      })
      expect(ctx.builder.toolboxes.get(created.id)?.publishedVersion).toBe(2)
      expect(ctx.builder.toolboxes.versions(created.id)!.map((entry) => entry.version)).toEqual([1, 2])
    } finally {
      api[Symbol.asyncDispose]()
    }
  })

  test("submit, reject, supersede, approve missing secret, immutable publish, queue and conflicts", async () => {
    const envToken = "env-note-secret"
    const api = serve()
    const toolboxes = ToolboxStore.memory()
    await using ctx = await setup({
      env: { ORDERS_TOKEN: envToken },
      secretKeyring: keyring(),
      toolboxes,
      script: [{ calls: [{ name: "orders_get_order", arguments: { id: "5" } }] }, { text: "Done." }],
      userName: (id) => (id === contributorA.id ? contributorA.name : id === admin.id ? admin.name : null),
    })
    try {
      const input = toolboxInput(api.url)
      const created = await saved(ctx.builder, input, contributorA)
      const submitted = await ctx.builder.toolboxes.submit(
        created.id,
        { expectedDraftVersion: 1, expectedPublishedVersion: null, note: "Please review" },
        contributorA,
      )
      if (!submitted || !("review" in submitted)) throw new Error(JSON.stringify(submitted))
      const pending = submitted.review
      expect(pending).toMatchObject({
        toolboxID: created.id,
        version: 1,
        hash: created.draftHash,
        submitterID: contributorA.id,
        submitterName: contributorA.name,
        state: "pending",
        note: "Please review",
        reviewerID: null,
        publishedVersion: null,
        decidedAt: null,
      })
      expect(ctx.builder.toolboxes.reviews(created.id)).toHaveLength(1)
      expect(ctx.builder.toolboxes.get(created.id)).toMatchObject({ reviewState: "pending", review: pending })
      expect(ctx.builder.toolboxes.list().find((entry) => entry.id === created.id)).toMatchObject({
        ownerID: contributorA.id,
        ownerName: contributorA.name,
        reviewState: "pending",
      })
      await expect(ctx.builder.toolboxes.reviewQueue({}, contributorA)).rejects.toBeInstanceOf(Access.ForbiddenError)
      expect(await ctx.builder.toolboxes.reviewQueue({ state: "pending" }, admin)).toEqual([pending])
      await expect(
        ctx.builder.toolboxes.submit(created.id, { expectedDraftVersion: 2 }, contributorB),
      ).rejects.toBeInstanceOf(Access.ForbiddenError)

      const conflict = await ctx.builder.toolboxes.submit(created.id, { expectedDraftVersion: 9 }, contributorA)
      expect(conflict).toMatchObject({ conflict: { fields: [{ path: ["expectedDraftVersion"] }] } })

      // Approval is blocked until the contributor's own credential exists; env never falls back for contributors.
      const missing = await ctx.builder.toolboxes.approve(
        created.id,
        pending.id,
        { expectedDraftVersion: 1, expectedPublishedVersion: null },
        admin,
      )
      expect(missing).toMatchObject({
        errors: [{ path: ["sources", 0, "credentials", 0, "secret"], message: expect.stringContaining("not set") }],
      })
      await expect(
        ctx.builder.toolboxes.approve(created.id, pending.id, { expectedDraftVersion: 1 }, contributorA),
      ).rejects.toBeInstanceOf(Access.ForbiddenError)
      await expect(
        ctx.builder.toolboxes.reject(created.id, pending.id, { expectedDraftVersion: 1 }, contributorA),
      ).rejects.toBeInstanceOf(Access.ForbiddenError)

      await ctx.builder.secrets.put(contributorA.id, "ORDERS_TOKEN", "contributor-secret")
      const staleLookup = await ctx.builder.toolboxes.approve(
        created.id,
        pending.id,
        { expectedDraftVersion: 1, expectedPublishedVersion: 7 },
        admin,
      )
      expect(staleLookup).toMatchObject({ conflict: { fields: [{ path: ["expectedPublishedVersion"] }] } })

      const approved = await ctx.builder.toolboxes.approve(
        created.id,
        pending.id,
        { expectedDraftVersion: 1, expectedPublishedVersion: null, note: "Approved" },
        admin,
      )
      if (!approved || !("detail" in approved)) throw new Error(JSON.stringify(approved))
      expect(approved.detail).toMatchObject({
        draftVersion: 1,
        publishedVersion: 2,
        reviewState: "approved",
        ownerID: contributorA.id,
      })
      expect(approved.detail.review).toMatchObject({
        id: pending.id,
        state: "approved",
        publishedVersion: 2,
        reviewerID: admin.id,
        reviewerName: admin.name,
        decisionNote: "Approved",
        decidedAt: expect.any(String),
      })
      const submittedSpec = approved.detail.spec
      const publishedVersion = ctx.builder.toolboxes.version(created.id, 2)!
      expect(publishedVersion).toMatchObject({ status: "published", note: "Approved" })
      expect(publishedVersion.spec).toEqual(submittedSpec)
      const stored = await toolboxes.load()
      expect(stored.heads.find((entry) => entry.id === created.id)).toMatchObject({
        ownerID: contributorA.id,
        envFallback: false,
      })
      expect(stored.versions.find((entry) => entry.id === created.id && entry.version === 2)).toMatchObject({
        ownerID: contributorA.id,
        envFallback: false,
      })
      expect(stored.reviews.find((entry) => entry.id === pending.id)).toMatchObject({
        state: "approved",
        publishedVersion: 2,
      })

      // Published version resolution uses the owner's contributor secret, not the environment fallback.
      const agent = await ctx.builder.agents.create(
        AgentSpec.Input.parse({
          name: "reader",
          tools: [{ toolbox: created.id, version: 2, tools: ["get_order"] }],
        }),
        admin,
      )
      if (!("spec" in agent)) throw new Error(JSON.stringify(agent))
      const run = await ctx.builder.engine.run({ task: "read", agentID: agent.spec.id })
      expect(run.status).toBe("completed")
      expect(api.seen.at(-1)).toBe("Bearer contributor-secret")
      const events = await ctx.builder.engine.store.events(run.runID)
      expect(JSON.stringify(events)).not.toContain("contributor-secret")

      // Updating the draft leaves the published version immutable and supersedes a pending review.
      const changed = toolboxInput(api.url, { description: "Updated draft." })
      const updated = await ctx.builder.toolboxes.update(created.id, changed, contributorA)
      expect(updated).toMatchObject({ detail: { draftVersion: 3, publishedVersion: 2 } })
      expect(ctx.builder.toolboxes.version(created.id, 2)!.spec).toEqual(submittedSpec)
      const second = await ctx.builder.toolboxes.submit(
        created.id,
        { expectedDraftVersion: 3, note: "Again" },
        contributorA,
      )
      if (!second || !("review" in second)) throw new Error(JSON.stringify(second))
      const third = await ctx.builder.toolboxes.update(
        created.id,
        toolboxInput(api.url, { description: "Third draft." }),
        contributorA,
      )
      expect(third).toMatchObject({ detail: { draftVersion: 4 } })
      expect(ctx.builder.toolboxes.reviews(created.id)!.find((entry) => entry.id === second.review.id)).toMatchObject({
        state: "superseded",
        decidedAt: expect.any(String),
      })
      const staleApprove = await ctx.builder.toolboxes.approve(
        created.id,
        second.review.id,
        { expectedDraftVersion: 4 },
        admin,
      )
      expect(staleApprove).toMatchObject({ errors: [{ path: ["state"] }] })

      const thirdReview = await ctx.builder.toolboxes.submit(created.id, { expectedDraftVersion: 4 }, contributorA)
      if (!thirdReview || !("review" in thirdReview)) throw new Error(JSON.stringify(thirdReview))
      const rejected = await ctx.builder.toolboxes.reject(
        created.id,
        thirdReview.review.id,
        { expectedDraftVersion: 4, note: "Not ready" },
        admin,
      )
      if (!rejected || !("review" in rejected)) throw new Error(JSON.stringify(rejected))
      expect(rejected).toMatchObject({
        review: {
          state: "rejected",
          reviewerID: admin.id,
          decisionNote: "Not ready",
          decidedAt: expect.any(String),
        },
      })
      expect(
        await ctx.builder.toolboxes.reject(created.id, thirdReview.review.id, { expectedDraftVersion: 4 }, admin),
      ).toMatchObject({ errors: [{ path: ["state"] }] })
      const queue = await ctx.builder.toolboxes.reviewQueue({}, admin)
      expect(queue.map((entry) => entry.id)).toEqual([thirdReview.review.id, second.review.id, pending.id])
      expect(await ctx.builder.toolboxes.reviewQueue({ state: "rejected" }, admin)).toEqual([rejected.review])
    } finally {
      api[Symbol.asyncDispose]()
    }
  })
})

describe("audit export", () => {
  test("maps stored toolbox tool.finished events, filters, limits and redacts with the pinned version's secrets", async () => {
    const secret = "audit-secret-value"
    const apiUrl = "https://api.example.com"
    await using ctx = await setup({ secretKeyring: keyring() })
    try {
      const put = await ctx.builder.secrets.put(contributorA.id, "ORDERS_TOKEN", secret)
      expect(put).toHaveProperty("secret")
      const box = await saved(ctx.builder, toolboxInput(apiUrl), contributorA)
      const submitted = await ctx.builder.toolboxes.submit(
        box.id,
        { expectedDraftVersion: 1, expectedPublishedVersion: null },
        contributorA,
      )
      if (!submitted || !("review" in submitted)) throw new Error(JSON.stringify(submitted))
      const approved = await ctx.builder.toolboxes.approve(
        box.id,
        submitted.review.id,
        { expectedDraftVersion: 1, expectedPublishedVersion: null },
        admin,
      )
      if (!approved || !("detail" in approved)) throw new Error(JSON.stringify(approved))
      expect(approved.detail.publishedVersion).toBe(2)
      const toolboxID = box.id
      const otherToolboxID = Id.create("toolbox")
      const run = await ctx.runs.create({
        id: "run_audit_1",
        task: `task ${secret}`,
        agentID: "agt_00000000-0000-7000-8000-000000000001",
        agent: "audit",
        model: "scripted",
        owner: "proc_audit",
      })
      const pin = {
        toolboxID,
        toolboxVersion: 2,
        sourceID: "orders-api",
        toolName: "orders_get_order",
        definitionHash: "a".repeat(64),
      }
      const ok = await ctx.runs.append(run.id, {
        type: "tool.finished",
        step: 1,
        callID: `call-${secret}`,
        tool: `orders_get_order_${secret}`,
        output: `output ${secret}`,
        isError: false,
        durationMs: 12,
        pin,
        resources: ["api.example.com", secret],
        approval: "allowed",
      })
      const failed = await ctx.runs.append(run.id, {
        type: "tool.finished",
        step: 2,
        callID: "call_error",
        tool: "orders_other",
        output: "failed",
        isError: true,
        durationMs: 3,
        pin: { ...pin, toolboxID: otherToolboxID, toolboxVersion: 1 },
      })
      await ctx.runs.append(run.id, {
        type: "tool.finished",
        step: 3,
        callID: "call_pack",
        tool: "read_file",
        output: "ok",
        isError: false,
        durationMs: 1,
      })

      const exported = await ctx.builder.auditToolboxCalls({})
      expect(exported.truncated).toBe(false)
      expect(exported.generatedAt).toEqual(expect.any(String))
      expect(exported.items).toHaveLength(2)
      expect(JSON.stringify(exported)).not.toContain(secret)
      const newest = exported.items.find((item) => item.seq === failed.seq)!
      expect(newest).toEqual({
        runID: run.id,
        seq: failed.seq,
        time: failed.time,
        callID: "call_error",
        tool: "orders_other",
        toolboxID: otherToolboxID,
        toolboxVersion: 1,
        definitionHash: "a".repeat(64),
        targets: [],
        approval: "none",
        outcome: "error",
        durationMs: 3,
      })
      const older = exported.items.find((item) => item.seq === ok.seq)!
      expect(older).toEqual({
        runID: run.id,
        seq: ok.seq,
        time: ok.time,
        callID: "call-***",
        tool: "orders_get_order_***",
        toolboxID,
        toolboxVersion: 2,
        definitionHash: "a".repeat(64),
        targets: ["api.example.com", "***"],
        approval: "allowed",
        outcome: "ok",
        durationMs: 12,
      })
      expect(older).not.toHaveProperty("output")
      expect(older).not.toHaveProperty("task")
      expect(older).not.toHaveProperty("arguments")

      expect((await ctx.builder.auditToolboxCalls({ toolboxID })).items.map((item) => item.seq)).toEqual([ok.seq])
      const staticExport = await AuditReport.toolboxCalls(ctx.runs, { toolboxID }, [secret])
      expect(JSON.stringify(staticExport)).not.toContain(secret)
      expect(staticExport.items[0]?.callID).toBe("call-***")
      expect((await ctx.builder.auditToolboxCalls({ runID: run.id })).items).toHaveLength(2)
      const limited = await ctx.builder.auditToolboxCalls({ limit: 1 })
      expect(limited).toMatchObject({ truncated: true, items: [{ seq: failed.seq }] })
      expect((await ctx.builder.auditToolboxCalls({ runID: "run_missing" })).items).toEqual([])
      expect(
        (
          await ctx.builder.auditToolboxCalls({
            from: new Date(Date.parse(ok.time) - 1000).toISOString(),
            to: new Date(Date.parse(ok.time) + 1000).toISOString(),
          })
        ).items,
      ).toHaveLength(2)
      expect(
        (
          await ctx.builder.auditToolboxCalls({
            from: new Date(Date.parse(failed.time) + 60_000).toISOString(),
          })
        ).items,
      ).toEqual([])
    } finally {
      // cleanup by using scope
    }
  })
})

describe("secret scoping and redaction regressions", () => {
  test("rejects short, whitespace-only and control-character secret values", async () => {
    await using ctx = await setup({ secretKeyring: keyring() })
    const short = await ctx.builder.secrets.put(contributorA.id, "ORDERS_TOKEN", "a")
    expect(short).toMatchObject({
      errors: [{ path: ["value"], message: expect.stringContaining("8 characters") }],
    })
    const blank = await ctx.builder.secrets.put(contributorA.id, "ORDERS_TOKEN", "        ")
    expect(blank).toMatchObject({
      errors: [{ path: ["value"], message: expect.stringContaining("whitespace") }],
    })
    const control = await ctx.builder.secrets.put(contributorA.id, "ORDERS_TOKEN", "valid\nvalue")
    expect(control).toMatchObject({
      errors: [{ path: ["value"], message: expect.stringContaining("control") }],
    })
    expect(await ctx.builder.secrets.list(contributorA.id)).toEqual([])
  })

  test("a contributor secret never poisons another user's toolboxes, object keys or run writes", async () => {
    const secretValue = "definitionHash"
    const api = serve()
    await using ctx = await setup({
      env: { ORDERS_TOKEN: "env-orders-token" },
      secretKeyring: keyring(),
    })
    try {
      await ctx.builder.secrets.put(contributorA.id, "ORDERS_TOKEN", secretValue)
      const aBox = await saved(
        ctx.builder,
        toolboxInput(api.url, {}, [
          getOrderOperation({
            description: `Mentions ${secretValue}.`,
            parameters: {
              type: "object",
              additionalProperties: false,
              required: ["id"],
              properties: { id: { type: "string" }, [secretValue]: { type: "string" } },
            },
          }),
        ]),
        contributorA,
      )
      const aSource = aBox.spec.sources[0]!
      if (aSource.type !== "api") throw new Error("Expected an API source")
      expect(aSource.operations[0]!.description).toContain("***")
      expect(aSource.operations[0]!.description).not.toContain(secretValue)
      const aParameters = JSON.parse(JSON.stringify(aSource.operations[0]!.parameters)) as {
        properties?: Record<string, unknown>
      }
      expect(aParameters.properties).toHaveProperty(secretValue)
      expect(aParameters.properties?.[secretValue]).toEqual({ type: "string" })

      const bInput = toolboxInput(api.url, { name: "other", prefix: "other", description: `Reads ${secretValue}.` }, [
        getOrderOperation({
          description: `Keeps ${secretValue}.`,
          parameters: {
            type: "object",
            additionalProperties: false,
            required: ["id"],
            properties: { id: { type: "string" }, [secretValue]: { type: "string", description: secretValue } },
          },
        }),
      ])
      const bBox = await saved(ctx.builder, bInput, contributorB)
      expect(bBox.spec.description).toBe(`Reads ${secretValue}.`)
      const bSource = bBox.spec.sources[0]!
      if (bSource.type !== "api") throw new Error("Expected an API source")
      expect(bSource.operations[0]!.description).toBe(`Keeps ${secretValue}.`)
      expect(JSON.stringify(bBox.spec)).not.toContain("***")
      const bParameters = JSON.parse(JSON.stringify(bSource.operations[0]!.parameters)) as {
        properties?: Record<string, unknown>
      }
      expect(bParameters.properties).toEqual({
        id: { type: "string" },
        [secretValue]: { type: "string", description: secretValue },
      })
      const bUpdated = await ctx.builder.toolboxes.update(
        bBox.id,
        { ...bInput, description: `Updates ${secretValue}.`, expectedDraftVersion: 1 },
        contributorB,
      )
      if (!bUpdated || !("detail" in bUpdated)) throw new Error(JSON.stringify(bUpdated))
      expect(bUpdated.detail.spec.description).toBe(`Updates ${secretValue}.`)

      await ctx.builder.engine.store.create({
        id: "run_poison_check",
        task: `Include ${secretValue}`,
        agentID: "agt_00000000-0000-7000-8000-000000000001",
        agent: "other",
        model: "scripted",
        owner: "proc_test",
      })
      const storedRun = await ctx.builder.engine.store.get("run_poison_check")
      expect(storedRun?.task).toBe(`Include ${secretValue}`)
      await ctx.builder.engine.store.append("run_poison_check", {
        type: "tool.finished",
        step: 1,
        callID: `call_${secretValue}`,
        tool: `tool_${secretValue}`,
        output: `output ${secretValue}`,
        isError: false,
        durationMs: 1,
      })
      const events = await ctx.builder.engine.store.events("run_poison_check")
      expect(JSON.stringify(events)).toContain(secretValue)
      expect(JSON.stringify(events)).not.toContain("***")
    } finally {
      api[Symbol.asyncDispose]()
    }
  })

  test("run redaction follows the pinned toolbox versions, not every user's secrets", async () => {
    const secretValue = "contributor-run-secret"
    const api = serve()
    await using ctx = await setup({
      env: { ORDERS_TOKEN: "env-run-token-value" },
      secretKeyring: keyring(),
      script: [{ text: `Pinned answer ${secretValue}.` }, { text: `Plain answer ${secretValue}.` }],
    })
    try {
      await ctx.builder.secrets.put(contributorA.id, "ORDERS_TOKEN", secretValue)
      const box = await saved(ctx.builder, toolboxInput(api.url), contributorA)
      const submitted = await ctx.builder.toolboxes.submit(
        box.id,
        { expectedDraftVersion: 1, expectedPublishedVersion: null },
        contributorA,
      )
      if (!submitted || !("review" in submitted)) throw new Error(JSON.stringify(submitted))
      const approved = await ctx.builder.toolboxes.approve(
        box.id,
        submitted.review.id,
        { expectedDraftVersion: 1, expectedPublishedVersion: null },
        admin,
      )
      if (!approved || !("detail" in approved)) throw new Error(JSON.stringify(approved))
      expect(approved.detail.publishedVersion).toBe(2)

      const pinned = await ctx.builder.agents.create(
        AgentSpec.Input.parse({
          name: "pinned",
          tools: [{ toolbox: box.id, version: 2, tools: ["get_order"] }],
        }),
        admin,
      )
      if (!("spec" in pinned)) throw new Error(JSON.stringify(pinned))
      const plain = await ctx.builder.agents.create(
        AgentSpec.Input.parse({ name: "plain", prompt: "Help.", tools: [] }),
        admin,
      )
      if (!("spec" in plain)) throw new Error(JSON.stringify(plain))

      const pinnedDeltas: string[] = []
      let unsubscribe = ctx.builder.engine.subscribeAll((event) => {
        if (event.type === "text.delta") pinnedDeltas.push(event.delta)
      })
      const pinnedRun = await ctx.builder.engine.run({ task: `Task ${secretValue}`, agentID: pinned.spec.id })
      unsubscribe()
      expect(pinnedRun.status).toBe("completed")
      const pinnedStored = await ctx.builder.engine.store.get(pinnedRun.runID)
      expect(pinnedStored?.task).toContain("***")
      expect(pinnedStored?.task).not.toContain(secretValue)
      const pinnedEvents = await ctx.builder.engine.store.events(pinnedRun.runID)
      expect(JSON.stringify(pinnedEvents)).not.toContain(secretValue)
      const pinnedText = pinnedDeltas.join("")
      expect(pinnedText).toContain("***")
      expect(pinnedText).not.toContain(secretValue)

      const plainDeltas: string[] = []
      unsubscribe = ctx.builder.engine.subscribeAll((event) => {
        if (event.type === "text.delta") plainDeltas.push(event.delta)
      })
      const plainRun = await ctx.builder.engine.run({ task: `Plain ${secretValue}`, agentID: plain.spec.id })
      unsubscribe()
      expect(plainRun.status).toBe("completed")
      const plainStored = await ctx.builder.engine.store.get(plainRun.runID)
      expect(plainStored?.task).toBe(`Plain ${secretValue}`)
      const plainEvents = await ctx.builder.engine.store.events(plainRun.runID)
      expect(JSON.stringify(plainEvents)).toContain(secretValue)
      const plainText = plainDeltas.join("")
      expect(plainText).toContain(secretValue)
      expect(plainText).not.toContain("***")
    } finally {
      api[Symbol.asyncDispose]()
    }
  })

  test("contributor env secret references neither resolve nor redact environment values", async () => {
    const envToken = "env-oracle-secret"
    const api = serve()
    await using ctx = await setup({ env: { ORDERS_TOKEN: envToken } })
    try {
      const created = await saved(
        ctx.builder,
        toolboxInput(api.url, { description: `Uses ${envToken}.` }),
        contributorA,
      )
      expect(created.spec.description).toContain(envToken)
      expect(created.spec.description).not.toContain("***")
      const tested = await ctx.builder.toolboxes.test(
        created.id,
        { operation: "get_order", arguments: { id: "1" }, confirm: false },
        contributorA,
      )
      expect(tested).toMatchObject({ passed: false })
      expect(JSON.stringify(tested)).toContain("not set for this toolbox owner")
      expect(api.seen).toEqual([])

      const adminBox = await saved(
        ctx.builder,
        toolboxInput(api.url, { name: "admin-orders", prefix: "admin-orders" }),
        admin,
      )
      const adminTested = await ctx.builder.toolboxes.test(
        adminBox.id,
        { operation: "get_order", arguments: { id: "2" }, confirm: false },
        admin,
      )
      expect(adminTested).toMatchObject({ passed: true })
      expect(api.seen.at(-1)).toBe(`Bearer ${envToken}`)
      expect(JSON.stringify(adminTested)).not.toContain(envToken)
    } finally {
      api[Symbol.asyncDispose]()
    }
  })

  test("demoted admin toolboxes stop resolving and redacting environment secrets", async () => {
    const envToken = "env-demoted-secret"
    const api = serve()
    let adminOwner = true
    await using ctx = await setup({
      env: { ORDERS_TOKEN: envToken },
      isAdminOwner: (userID) => (userID === admin.id ? adminOwner : false),
    })
    try {
      const box = await saved(ctx.builder, toolboxInput(api.url), admin)
      expect(box.ownerID).toBe(admin.id)
      const allowed = await ctx.builder.toolboxes.test(
        box.id,
        { operation: "get_order", arguments: { id: "1" }, confirm: false },
        admin,
      )
      expect(allowed).toMatchObject({ passed: true })
      expect(api.seen.at(-1)).toBe(`Bearer ${envToken}`)

      adminOwner = false
      const refused = await ctx.builder.toolboxes.test(
        box.id,
        { operation: "get_order", arguments: { id: "2" }, confirm: false },
        admin,
      )
      expect(refused).toMatchObject({ passed: false })
      expect(JSON.stringify(refused)).toContain("not set for this toolbox owner")
      expect(JSON.stringify(refused)).not.toContain(envToken)
      expect(api.seen).toHaveLength(1)

      await ctx.builder.engine.store.create({
        id: "run_demoted_admin",
        task: `Keep ${envToken}`,
        agentID: "agt_00000000-0000-7000-8000-000000000001",
        agent: "plain",
        model: "scripted",
        owner: "proc_test",
      })
      expect((await ctx.builder.engine.store.get("run_demoted_admin"))?.task).toBe(`Keep ${envToken}`)
    } finally {
      api[Symbol.asyncDispose]()
    }
  })
})

const databaseURL = process.env.XONE_TEST_DATABASE_URL
if (!databaseURL) {
  console.log("Skipping the PostgreSQL identity and secret store tests: XONE_TEST_DATABASE_URL is not set")
}

type IdentityAdapter = [string, boolean, () => Promise<{ store: IdentityStore.Store; dispose: () => Promise<void> }>]

const identityAdapters: IdentityAdapter[] = [
  [
    "memory",
    false,
    async () => {
      const store = IdentityStore.memory()
      return { store, dispose: () => store.close() }
    },
  ],
  [
    "postgres",
    !databaseURL,
    async () => {
      const database = await tmpDatabase()
      const store = await PostgresIdentityStore.open(database.url)
      return {
        store,
        dispose: async () => {
          await store.close()
          await database[Symbol.asyncDispose]()
        },
      }
    },
  ],
]

identityAdapters.forEach(([name, skip, open]) => {
  describe.skipIf(skip)(`identity store: ${name}`, () => {
    test("keeps accounts and sessions, finds emails case-insensitively and expires sessions", async () => {
      const { store, dispose } = await open()
      try {
        const createdAt = "2026-01-01T00:00:00.000Z"
        const account = {
          id: Id.create("user"),
          email: "Mixed@Example.com",
          name: "Mixed Case",
          role: "contributor" as const,
          passwordHash: "hash-1",
          disabled: false,
          createdAt,
          updatedAt: createdAt,
        }
        await store.createUser(account)
        expect(await store.user(account.id)).toEqual(account)
        expect(await store.userByEmail("mixed@example.COM")).toEqual(account)
        expect(await store.userByEmail("missing@example.com")).toBeUndefined()
        const updated = {
          ...account,
          name: "Renamed",
          role: "admin" as const,
          disabled: true,
          passwordHash: "hash-2",
          updatedAt: "2026-01-02T00:00:00.000Z",
        }
        await store.updateUser(updated)
        expect(await store.user(account.id)).toEqual(updated)
        await store.updateUser({ ...updated, region: "eu" })
        expect(await store.user(account.id)).toEqual({ ...updated, region: "eu" })
        await store.updateUser(updated)
        expect(await store.user(account.id)).toEqual(updated)
        expect(await store.listUsers()).toEqual([updated])
        const live = {
          tokenHash: "hash-live",
          userID: account.id,
          expiresAt: "2026-02-01T00:00:00.000Z",
          createdAt,
          lastSeenAt: createdAt,
          idleExpiresAt: "2026-02-01T00:00:00.000Z",
          ip: "203.0.113.5",
          userAgent: "TestBrowser/1.0",
        }
        const expired = {
          tokenHash: "hash-expired",
          userID: account.id,
          expiresAt: "2025-01-01T00:00:00.000Z",
          createdAt,
          lastSeenAt: createdAt,
          idleExpiresAt: "2025-01-01T00:00:00.000Z",
          ip: null,
          userAgent: null,
        }
        await store.createSession(live)
        await store.createSession(expired)
        expect(await store.session("hash-live")).toEqual(live)
        await store.deleteExpiredSessions("2026-01-15T00:00:00.000Z")
        expect(await store.session("hash-expired")).toBeUndefined()
        expect(await store.session("hash-live")).toEqual(live)
        await store.deleteSessionsForUser(account.id)
        expect(await store.session("hash-live")).toBeUndefined()
        await store.createSession(live)
        expect(await store.deleteSession("hash-live")).toBe(true)
        expect(await store.deleteSession("hash-live")).toBe(false)
        await store.createSession(live)
        const revoked = { ...updated, name: "Revoked", updatedAt: "2026-01-03T00:00:00.000Z" }
        await store.updateUserAndRevokeSessions(revoked)
        expect(await store.user(account.id)).toEqual(revoked)
        expect(await store.session("hash-live")).toBeUndefined()
      } finally {
        await dispose()
      }
    })

    test("keeps session metadata, lists per user, touches and deletes only the owner's session", async () => {
      const { store, dispose } = await open()
      try {
        const createdAt = "2026-01-01T00:00:00.000Z"
        const userA = {
          id: Id.create("user"),
          email: "a@example.com",
          name: "A",
          role: "contributor" as const,
          passwordHash: "hash-a",
          disabled: false,
          createdAt,
          updatedAt: createdAt,
        }
        const userB = {
          id: Id.create("user"),
          email: "b@example.com",
          name: "B",
          role: "contributor" as const,
          passwordHash: "hash-b",
          disabled: false,
          createdAt,
          updatedAt: createdAt,
        }
        await store.createUser(userA)
        await store.createUser(userB)
        const longAgent = "U".repeat(300)
        const first = {
          tokenHash: "hash-a1",
          userID: userA.id,
          expiresAt: "2026-02-01T00:00:00.000Z",
          createdAt,
          lastSeenAt: createdAt,
          idleExpiresAt: "2026-01-02T00:00:00.000Z",
          ip: "203.0.113.5",
          userAgent: longAgent,
        }
        const second = {
          ...first,
          tokenHash: "hash-a2",
          createdAt: "2026-01-01T00:00:01.000Z",
          lastSeenAt: "2026-01-01T00:00:01.000Z",
          idleExpiresAt: "2026-01-02T00:00:01.000Z",
          ip: null,
          userAgent: null,
        }
        const other = {
          ...first,
          tokenHash: "hash-b1",
          userID: userB.id,
          idleExpiresAt: "2026-02-01T00:00:00.000Z",
        }
        await store.createSession(first)
        await store.createSession(second)
        await store.createSession(other)
        const stored = await store.session("hash-a1")
        expect(stored).toEqual({ ...first, userAgent: "U".repeat(256) })
        expect(stored?.lastSeenAt).toBe(createdAt)
        expect(stored?.ip).toBe("203.0.113.5")
        expect(await store.listSessionsForUser(userA.id)).toEqual([{ ...first, userAgent: "U".repeat(256) }, second])
        expect(await store.listSessionsForUser(userB.id)).toEqual([{ ...other, userAgent: "U".repeat(256) }])

        const touchedAt = "2026-01-01T12:00:00.000Z"
        const touchedIdle = "2026-01-02T12:00:00.000Z"
        expect(await store.touchSession("hash-a1", touchedAt, touchedIdle)).toBe(true)
        expect(await store.touchSession("missing", touchedAt, touchedIdle)).toBe(false)
        const touched = await store.session("hash-a1")
        expect(touched).toMatchObject({ lastSeenAt: touchedAt, idleExpiresAt: touchedIdle, expiresAt: first.expiresAt })
        expect((await store.session("hash-a2"))?.lastSeenAt).toBe(second.lastSeenAt)

        expect(await store.deleteSessionForUser(userB.id, "hash-a1")).toBe(false)
        expect(await store.session("hash-a1")).toBeDefined()
        expect(await store.deleteSessionForUser(userA.id, "hash-a1")).toBe(true)
        expect(await store.session("hash-a1")).toBeUndefined()
        expect(await store.deleteSessionForUser(userA.id, "hash-a1")).toBe(false)

        // A session past its idle expiry is removed even when its absolute expiry is still in the future.
        await store.deleteExpiredSessions("2026-01-03T00:00:00.000Z")
        expect(await store.session("hash-a2")).toBeUndefined()
        expect(await store.session("hash-b1")).toBeDefined()
      } finally {
        await dispose()
      }
    })
  })
})

type SecretAdapter = [string, boolean, () => Promise<{ store: SecretStore.Store; dispose: () => Promise<void> }>]

const secretAdapters: SecretAdapter[] = [
  [
    "memory",
    false,
    async () => {
      const store = SecretStore.memory()
      return { store, dispose: () => store.close() }
    },
  ],
  [
    "postgres",
    !databaseURL,
    async () => {
      const database = await tmpDatabase()
      const store = await PostgresSecretStore.open(database.url)
      return {
        store,
        dispose: async () => {
          await store.close()
          await database[Symbol.asyncDispose]()
        },
      }
    },
  ],
]

secretAdapters.forEach(([name, skip, open]) => {
  describe.skipIf(skip)(`secret store: ${name}`, () => {
    test("keeps only sealed records per owner and name", async () => {
      const { store, dispose } = await open()
      try {
        const box = await SecretBox.create(keyring())
        const sealed = await box.seal(contributorA.id, "ORDERS_TOKEN", "plaintext-value", "user-secret")
        const createdAt = "2026-01-01T00:00:00.000Z"
        const record = {
          ownerID: contributorA.id,
          name: "ORDERS_TOKEN",
          sealed,
          createdAt,
          updatedAt: createdAt,
        }
        const created = await store.create(record)
        expect(await store.get(contributorA.id, "ORDERS_TOKEN")).toEqual(record)
        expect(await store.list(contributorA.id)).toEqual([record])
        expect(await store.list(contributorB.id)).toEqual([])
        expect(await store.all()).toEqual([record])
        expect(JSON.stringify(await store.all())).not.toContain("plaintext-value")
        const other = await box.seal(contributorB.id, "ORDERS_TOKEN", "other-plaintext", "user-secret")
        await store.create({
          ownerID: contributorB.id,
          name: "ORDERS_TOKEN",
          sealed: other,
          createdAt,
          updatedAt: createdAt,
        })
        expect(await store.all()).toHaveLength(2)
        const nextSealed = await box.seal(contributorA.id, "ORDERS_TOKEN", "updated-plaintext", "user-secret")
        await store.update({ ...record, sealed: nextSealed, updatedAt: "2026-01-02T00:00:00.000Z" }, created.revision)
        const updated = (await store.get(contributorA.id, "ORDERS_TOKEN"))!
        expect(updated.sealed).toEqual(nextSealed)
        await expect(
          store.update({ ...record, sealed: nextSealed, updatedAt: "2026-01-03T00:00:00.000Z" }, created.revision),
        ).rejects.toMatchObject({ name: "ConfigConflict", current: { value: updated, revision: 2 } })
        expect(await store.remove(contributorA.id, "ORDERS_TOKEN")).toBe(true)
        expect(await store.remove(contributorA.id, "ORDERS_TOKEN")).toBe(false)
        expect(await store.get(contributorA.id, "ORDERS_TOKEN")).toBeUndefined()
        expect(await store.list(contributorB.id)).toHaveLength(1)
      } finally {
        await dispose()
      }
    })
  })
})
