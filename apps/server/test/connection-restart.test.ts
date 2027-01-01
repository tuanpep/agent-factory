import { afterEach, expect, test } from "bun:test"
import path from "node:path"

import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { PostgresToolboxStore } from "@xone/builder/toolbox-store/postgres"
import { Id } from "@xone/contracts/id"
import { Toolbox } from "@xone/contracts/toolbox"

import { tmpDatabase, url } from "../../../packages/agent/test/lib/postgres"
import { tmpProject } from "../../../packages/agent/test/lib/project"
import { ADMIN, tokenFor } from "./lib/client"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((stop) => stop()))
})

function ordersApi() {
  const seen: (string | null)[] = []
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      seen.push(request.headers.get("authorization"))
      return Response.json({ id: "1" })
    },
  })
  cleanup.push(() => server.stop(true))
  return { url: `http://127.0.0.1:${server.port}`, host: `127.0.0.1:${server.port}`, seen }
}

function source(baseUrl: string, credentials: object[] = []) {
  return {
    type: "api",
    id: "api",
    name: "API",
    baseUrl,
    credentials,
    allowHosts: ["127.0.0.1"],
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
  }
}

/** The real server process, as deployed: `main.ts` picks the stores, so nothing smaller can show what it keeps. */
async function boot(directory: string, databaseUrl: string, keyring: string) {
  const child = Bun.spawn([process.execPath, path.join(import.meta.dir, "../src/main.ts")], {
    cwd: directory,
    env: {
      ...process.env,
      XONE_DATABASE_URL: databaseUrl,
      XONE_HOST: "127.0.0.1",
      XONE_PORT: "0",
      XONE_COOKIE_SECURE: "false",
      XONE_BOOTSTRAP_ADMIN_EMAIL: ADMIN.email,
      XONE_BOOTSTRAP_ADMIN_PASSWORD: ADMIN.password,
      XONE_SECRET_KEYS: keyring,
      XONE_SECRET_KEY_ACTIVE: "k1",
      LEGACY_TOKEN: "legacy-environment-token",
    },
    stdout: "pipe",
    stderr: "inherit",
  })
  const stop = async () => {
    child.kill()
    await child.exited
  }
  cleanup.push(stop)
  const decoder = new TextDecoder()
  let output = ""
  for await (const chunk of child.stdout) {
    output += decoder.decode(chunk, { stream: true })
    const origin = /xone server on (http:\/\/[^\s/]+)/.exec(output)?.[1]
    if (!origin) continue
    const token = await tokenFor(origin, ADMIN.email, ADMIN.password)
    const request = async (method: string, route: string, body?: unknown) => {
      const response = await fetch(`${origin}${route}`, {
        method,
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
      const text = await response.text()
      if (!response.ok) throw new Error(`${method} ${route}: ${response.status} ${text}`)
      return text ? JSON.parse(text) : undefined
    }
    return { request, stop }
  }
  throw new Error(`The server stopped before listening: ${output}`)
}

const call = { operation: "get", arguments: {}, confirm: false }

test.skipIf(!url)(
  "connections survive a server restart, encrypted, and migrated credentials work",
  async () => {
    await using database = await tmpDatabase()
    await using project = await tmpProject()
    const api = ordersApi()
    const sql = Database.open(database.url)
    cleanup.push(() => sql.close())

    // A toolbox from before auth schemes: the startup migration turns its credential into a stored connection.
    await Migrations.applyAll(sql, [{ scope: "toolbox", steps: PostgresToolboxStore.migration.steps.slice(0, 3) }])
    const legacyID = Id.create("toolbox")
    const credential = {
      secret: "LEGACY_TOKEN",
      header: "Authorization",
      prefix: "Bearer ",
      host: api.host,
      scheme: "http",
    }
    const spec = Toolbox.Spec.parse({ name: "legacy", prefix: "legacy", sources: [source(api.url, [credential])] })
    await sql`INSERT INTO toolbox (id, name, enabled, draft_version, published_version, owner_id, env_fallback)
      VALUES (${legacyID}, 'legacy', true, 1, 1, null, true)`
    await sql`INSERT INTO toolbox_version (id, version, spec, hash, status, owner_id, env_fallback)
      VALUES (${legacyID}, 1, ${JSON.stringify(spec)}::text::json, ${"a".repeat(64)}, 'published', null, true)`

    const keyring = `k1:${Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64")}`
    const first = await boot(project.directory, database.url, keyring)
    const settings = await first.request("GET", "/api/settings")
    // Observing lets the one admin publish directly; what this test is about is the restart.
    await first.request("PUT", "/api/settings", {
      ...settings,
      governance: { mode: "observe" },
      egress: { approvedInternalHosts: ["127.0.0.1"] },
    })
    await first.request("PUT", "/api/secrets/ORDERS_TOKEN", { value: "stored-orders-token" })
    const toolbox = await first.request("POST", "/api/toolboxes", {
      name: "orders",
      description: "Read orders.",
      category: "travel",
      prefix: "orders",
      auth: [{ id: "orders_auth", type: "bearer", hosts: [api.host], scheme: "http" }],
      sources: [source(api.url)],
    })
    const login = await first.request("POST", "/api/toolboxes", {
      name: "login",
      description: "Read orders.",
      category: "travel",
      prefix: "login",
      auth: [
        {
          id: "login_auth",
          type: "oauth2",
          flow: "authorizationCode",
          authorizationUrl: "https://127.0.0.1/authorize",
          tokenUrl: "https://127.0.0.1/token",
          scopes: [],
          hosts: [api.host],
          scheme: "http",
        },
      ],
      sources: [source(api.url)],
    })
    await first.request("POST", `/api/toolboxes/${toolbox.id}/publish`, {})
    await first.request("POST", `/api/toolboxes/${login.id}/publish`, {})
    const created = await first.request("POST", "/api/connections", {
      toolboxID: toolbox.id,
      authSchemeID: "orders_auth",
      scope: "shared",
      secret: "ORDERS_TOKEN",
    })
    const client = await first.request("POST", "/api/connections", {
      toolboxID: login.id,
      authSchemeID: "login_auth",
      scope: "shared",
      clientID: "client",
      clientSecret: "stored-client-secret",
    })
    await first.stop()

    const second = await boot(project.directory, database.url, keyring)
    const ids = (await second.request("GET", "/api/connections")).map((item: { id: string }) => item.id)
    expect(ids).toContain(created.id)
    expect(ids).toContain(client.id)
    for (const [id, sent] of [
      [toolbox.id, "Bearer stored-orders-token"],
      [legacyID, "Bearer legacy-environment-token"],
    ]) {
      expect(await second.request("POST", `/api/toolboxes/${id}/test`, call)).toMatchObject({ passed: true })
      expect(api.seen.at(-1)).toBe(sent!)
    }
    const rows = await sql`SELECT row_to_json(c)::text AS row, client_secret_ciphertext IS NOT NULL AS sealed
      FROM toolbox_connection c WHERE id = ${client.id}`
    expect(rows[0].sealed).toBe(true)
    expect(rows[0].row).not.toContain("stored-client-secret")
  },
  60000,
)
