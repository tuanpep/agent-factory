import { afterEach, expect, spyOn, test } from "bun:test"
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
import { Toolbox } from "@xone/contracts/toolbox"

import { Server } from "../src/server"
import { adminSession, cookieJar, userSession } from "./lib/client"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  for (const stop of cleanup.splice(0)) await stop()
})

const newKey = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64")

async function setup(
  options: { keys?: Record<string, string>; active?: string; secretStore?: SecretStore.Store } = {},
) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-secret-lifecycle-"))
  const files = FileStore.memory()
  const identity = IdentityStore.memory()
  const secretStore = options.secretStore ?? SecretStore.memory()
  const application = await Server.compose(await Config.load({ directory }), {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    secretStore,
    secretKeyring: { active: options.active ?? "k1", keys: options.keys ?? { k1: newKey() } },
    identity,
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
    env: {},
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
  return { application, identity, secretStore, url, admin: await adminSession(url, identity) }
}

test("deleting a user deletes their stored secrets and records who did it", async () => {
  const ctx = await setup()
  const ada = await userSession(ctx.url, ctx.identity, { email: "ada@example.test" })
  await ada.client.secret.put("ORDERS_TOKEN", { value: "ada-private-value" })
  await ctx.admin.client.user.remove(ada.account.id)
  expect(await ctx.secretStore.list(ada.account.id)).toEqual([])
  await expect(ada.client.secret.put("ORDERS_TOKEN", { value: "written-too-late" })).rejects.toMatchObject({
    status: 401,
  })
  const deleted = await ctx.admin.client.audit.auth({ type: "user.deleted" })
  expect(deleted.items).toMatchObject([{ actor: ctx.admin.account.id, subject: ada.account.id, outcome: "ok" }])
  expect(JSON.stringify(deleted)).not.toContain("ada-private-value")
})

test("an admin whose secret a shared connection or published toolbox uses cannot be deleted", async () => {
  const ctx = await setup()
  const second = await userSession(ctx.url, ctx.identity, { email: "second@example.test", role: "admin" })
  const actor = {
    id: second.account.id,
    email: second.account.email,
    name: second.account.name,
    role: "admin" as const,
  }
  await second.client.secret.put("ORDERS_TOKEN", { value: "second-admin-orders" })
  const app = ctx.application.builder
  const created = await app.toolboxes.create(
    Toolbox.Input.parse({
      name: "orders",
      description: "Read orders.",
      category: "travel",
      prefix: "orders",
      enabled: true,
      auth: [{ id: "orders_key", type: "bearer", hosts: ["api.example.test"], scheme: "https" }],
      sources: [
        {
          type: "api",
          id: "api",
          name: "API",
          baseUrl: "https://api.example.test",
          credentials: [],
          allowHosts: ["api.example.test"],
          limits: { rateLimitPerMinute: 0, timeoutMs: 3000 },
          operations: [
            {
              name: "get",
              description: "Get.",
              method: "GET",
              path: "/orders",
              parameters: { type: "object", additionalProperties: false, properties: {} },
              fixed: { query: {} },
              response: { select: ["id"], maxBytes: 2000 },
              risk: "read",
            },
          ],
        },
      ],
    }),
    actor,
  )
  if (!("detail" in created)) throw new Error(JSON.stringify(created))
  const connection = await app.connections.create(
    { toolboxID: created.detail.id, authSchemeID: "orders_key", scope: "shared", secret: "ORDERS_TOKEN" },
    actor,
  )
  if (!("connection" in connection)) throw new Error(JSON.stringify(connection))

  const user = ctx.admin.client.user
  await expect(user.remove(second.account.id)).rejects.toMatchObject({
    status: 400,
    message: expect.stringContaining("shared connection"),
  })
  await user.update(second.account.id, { disabled: true })
  await expect(user.remove(second.account.id)).rejects.toMatchObject({ status: 400 })
  expect(await ctx.secretStore.list(second.account.id)).toHaveLength(1)

  await app.connections.remove(connection.connection.id, actor)
  await user.remove(second.account.id)
  expect(await ctx.secretStore.list(second.account.id)).toEqual([])
})

test("a sign-in provider keeps its admin's client secret, and that admin and secret cannot be removed", async () => {
  const ctx = await setup()
  const second = await userSession(ctx.url, ctx.identity, { email: "second@example.test", role: "admin" })
  await second.client.secret.put("OIDC_CLIENT_SECRET", { value: "second-admin-value" })
  const provider = {
    id: "acme",
    name: "Acme",
    issuer: "https://idp.example.test",
    clientID: "client",
    clientSecretRef: "OIDC_CLIENT_SECRET",
  }
  const save = async (client: typeof ctx.admin.client, entry: object = provider) =>
    (
      await client.settings.update({
        ...(await client.settings.get()),
        sso: { providers: [{ ...provider, ...entry }] },
      })
    ).sso.providers[0]?.clientSecretOwner
  expect(await save(second.client)).toBe(second.account.id)

  // Another admin, listed first, stores the same name and saves the settings again: the reference does not move.
  await ctx.admin.client.secret.put("OIDC_CLIENT_SECRET", { value: "first-admin-value" })
  expect(await save(ctx.admin.client)).toBe(second.account.id)
  expect(await ctx.application.resolveSecret("OIDC_CLIENT_SECRET", second.account.id)).toBe("second-admin-value")

  const refused = { status: 400, message: expect.stringContaining("sign-in provider 'Acme'") }
  await expect(second.client.secret.remove("OIDC_CLIENT_SECRET")).rejects.toMatchObject(refused)
  const user = ctx.admin.client.user
  await expect(user.update(second.account.id, { disabled: true })).rejects.toMatchObject(refused)
  await expect(user.update(second.account.id, { role: "contributor" })).rejects.toMatchObject(refused)
  await expect(user.remove(second.account.id)).rejects.toMatchObject(refused)

  expect(await save(ctx.admin.client, { clientSecretOwner: ctx.admin.account.id })).toBe(ctx.admin.account.id)
  await user.remove(second.account.id)
  expect(await ctx.application.resolveSecret("OIDC_CLIENT_SECRET", ctx.admin.account.id)).toBe("first-admin-value")
  // A pinned admin who no longer has the secret resolves to nothing, never to somebody else's.
  expect(await ctx.application.resolveSecret("OIDC_CLIENT_SECRET", second.account.id)).toBeUndefined()
})

test("re-wrapping over HTTP needs an admin, returns counts only and is audited", async () => {
  const [k1, k2] = [newKey(), newKey()]
  const secretStore = SecretStore.memory()
  const before = await setup({ keys: { k1 }, secretStore })
  const owner = before.admin.account.id
  await before.admin.client.secret.put("ORDERS_TOKEN", { value: "rotating-private-value" })

  const ctx = await setup({ keys: { k1, k2 }, active: "k2", secretStore })
  const status = await ctx.admin.client.keyring.status()
  expect(status).toMatchObject({ activeKeyID: "k2", remaining: 1 })
  const result = await ctx.admin.client.keyring.rewrap()
  expect(result).toMatchObject({ rewrapped: 1, failed: 0, remaining: 0 })
  for (const hidden of ["rotating-private-value", "ORDERS_TOKEN", owner, k1, k2])
    expect(JSON.stringify([status, result])).not.toContain(hidden)
  expect((await secretStore.get(owner, "ORDERS_TOKEN"))?.sealed.keyID).toBe("k2")
  const audit = await ctx.admin.client.audit.config({ type: "config.keyring.rewrapped" })
  expect(audit.items).toMatchObject([{ actor: ctx.admin.account.id, target: "k2", version: 1 }])

  const ada = await userSession(ctx.url, ctx.identity, { email: "ada@example.test" })
  await expect(ada.client.keyring.status()).rejects.toMatchObject({ status: 403 })
  await expect(ada.client.keyring.rewrap()).rejects.toMatchObject({ status: 403 })
  expect((await fetch(`${ctx.url}/api/keyring`)).status).toBe(401)
})

test("after the step-up window a shared connection needs a fresh sign-in and a personal one does not", async () => {
  const ctx = await setup()
  const jar = cookieJar(ctx.url)
  const signedIn = await jar.request("/api/auth/login", {
    body: { email: ctx.admin.account.email, password: ctx.admin.password },
    origin: ctx.url,
  })
  expect(signedIn.status).toBe(200)
  const now = Date.now()
  const clock = spyOn(Date, "now").mockImplementation(() => now + 11 * 60_000)
  cleanup.push(() => clock.mockRestore())
  const create = (scope: "shared" | "personal") =>
    jar.request("/api/connections", {
      body: {
        toolboxID: "tbx_00000000-0000-7000-8000-000000000001",
        authSchemeID: "key",
        scope,
        secret: "ORDERS_TOKEN",
      },
      origin: ctx.url,
    })
  const shared = await create("shared")
  expect(shared.status).toBe(401)
  expect(await shared.text()).toContain("reauth_required")
  const personal = await create("personal")
  expect(await personal.text()).not.toContain("reauth_required")
})

test("the request log leaves out queries", () => {
  const lines: unknown[][] = []
  const log = spyOn(console, "log").mockImplementation((...parts) => void lines.push(parts))
  cleanup.push(() => log.mockRestore())
  Server.logLine("<-- GET /api/auth/sso/callback?code=private-code&state=private-state")
  Server.logLine("--> GET /api/artifacts/a/content?token=private-token \u001b[32m200\u001b[0m 3ms")
  expect(lines.flat()).toEqual([
    "<-- GET /api/auth/sso/callback",
    "--> GET /api/artifacts/a/content \u001b[32m200\u001b[0m 3ms",
  ])
})
