import { afterEach, describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import {
  Client,
  StreamableHTTPClientTransport,
  UnauthorizedError,
  type OAuthClientProvider,
} from "@modelcontextprotocol/client"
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
import type { OAuthSignIn } from "@xone/contracts/oauth-sign-in"

import { OAuth } from "../src/auth/oauth"
import { Server } from "../src/server"
import { adminSession, cookieJar, seedUser } from "./lib/client"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  for (const stop of cleanup.splice(0).reverse()) await stop()
})

const ORIGIN = "https://studio.example.test"
const RESOURCE = `${ORIGIN}/api/mcp`
const METADATA = `${ORIGIN}/.well-known/oauth-protected-resource/api/mcp`
const RETURN = "http://127.0.0.1:4567/callback"
const PATHS = [
  "/.well-known/oauth-protected-resource/api/mcp",
  "/.well-known/oauth-protected-resource",
  "/.well-known/oauth-authorization-server",
]
const FORGED = {
  host: "localhost:9999",
  "x-forwarded-host": "evil.example",
  "x-forwarded-proto": "http",
  forwarded: "host=evil.example;proto=http",
}

async function setup(options: { origin?: string | null; signIn?: boolean; endpoint?: boolean } = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-oauth-discovery-"))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const identity = IdentityStore.memory()
  const origin = options.origin === undefined ? ORIGIN : options.origin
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
    env: origin === null ? {} : { XONE_PUBLIC_ORIGIN: origin },
  })
  const server = Server.listen(application, { port: 0 })
  cleanup.push(
    () => rm(directory, { recursive: true, force: true }),
    () => application.builder.close(),
    () => server.stop(true),
  )
  const settings = application.builder.settings
  await settings.update({
    ...settings.current(),
    mcpServer: {
      ...settings.current().mcpServer,
      enabled: options.endpoint ?? true,
      signIn: { enabled: options.signIn ?? true, clients: "listed", allowedHosts: [] },
    },
  })
  const url = server.url.origin
  const admin = await adminSession(url, identity)
  const get = (route: string, headers: Record<string, string> = {}) => fetch(`${url}${route}`, { headers })
  const mcp = (token?: string, headers: Record<string, string> = {}) =>
    fetch(`${url}/api/mcp`, {
      method: "POST",
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...headers,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } },
      }),
    })
  const readToken = async () => (await admin.client.token.create({ name: "reader", scopes: ["read"] })).token
  return { url, identity, admin, get, mcp, readToken }
}

describe("metadata", () => {
  test("describes the MCP endpoint at its own path and at the root", async () => {
    const ctx = await setup()
    for (const route of PATHS.slice(0, 2)) {
      const response = await ctx.get(route)
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({
        resource: RESOURCE,
        authorization_servers: [ORIGIN],
        scopes_supported: ["mcp"],
        bearer_methods_supported: ["header"],
        resource_name: "Yellow Duck",
      })
    }
  })

  test("describes the authorization server", async () => {
    const ctx = await setup()
    const response = await ctx.get("/.well-known/oauth-authorization-server")
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      issuer: ORIGIN,
      authorization_endpoint: `${ORIGIN}/oauth/authorize`,
      token_endpoint: `${ORIGIN}/api/oauth/token`,
      revocation_endpoint: `${ORIGIN}/api/oauth/revoke`,
      scopes_supported: ["mcp"],
      response_types_supported: ["code"],
      response_modes_supported: ["query"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      revocation_endpoint_auth_methods_supported: ["none"],
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
    })
  })

  test("does not change with a forged Host or forwarded header, and a refused Host gets none", async () => {
    const ctx = await setup()
    for (const route of PATHS) {
      const plain = await (await ctx.get(route)).text()
      expect(await (await ctx.get(route, FORGED)).text()).toBe(plain)
      expect((await ctx.get(route, { host: "evil.example" })).status).toBe(403)
    }
    expect((await ctx.mcp(undefined, FORGED)).headers.get("www-authenticate")).toBe(
      `Bearer resource_metadata="${METADATA}", scope="mcp"`,
    )
  })
})

describe("challenges", () => {
  test("a 401 says where to sign in, and a token with too little access gets insufficient_scope", async () => {
    const ctx = await setup()
    const anonymous = await ctx.mcp()
    expect(anonymous.status).toBe(401)
    expect(anonymous.headers.get("www-authenticate")).toBe(`Bearer resource_metadata="${METADATA}", scope="mcp"`)
    for (const method of ["GET", "DELETE"])
      expect((await fetch(`${ctx.url}/api/mcp`, { method })).headers.get("www-authenticate")).toContain(METADATA)

    const invalid = await ctx.mcp(`${OAuth.ACCESS_PREFIX}nonsense`)
    expect(invalid.status).toBe(401)
    expect(invalid.headers.get("www-authenticate")).toBe(
      `Bearer error="invalid_token", resource_metadata="${METADATA}", scope="mcp"`,
    )

    const limited = await ctx.mcp(await ctx.readToken())
    expect(limited.status).toBe(403)
    expect(limited.headers.get("www-authenticate")).toBe(
      `Bearer error="insufficient_scope", resource_metadata="${METADATA}", scope="mcp"`,
    )
  })

  test("other routes keep their answers, and a personal token still works", async () => {
    const ctx = await setup()
    const anonymous = await ctx.get("/api/agents")
    expect(anonymous.status).toBe(401)
    expect(anonymous.headers.get("www-authenticate")).toBeNull()
    const limited = await fetch(`${ctx.url}/api/sessions`, {
      method: "POST",
      headers: { authorization: `Bearer ${await ctx.readToken()}` },
    })
    expect(limited.status).toBe(403)
    expect(limited.headers.get("www-authenticate")).toBeNull()
    expect((await ctx.mcp(ctx.admin.token)).status).toBe(200)
  })

  test.each([
    ["sign-in is off", { signIn: false }],
    ["the endpoint is off", { endpoint: false }],
    ["there is no public origin", { origin: null }],
    ["the public origin is plain HTTP", { origin: "http://studio.example.test" }],
  ])("announces nothing while %s", async (_, options) => {
    const ctx = await setup(options)
    for (const route of PATHS) expect((await ctx.get(route)).status).toBe(404)
    const anonymous = await ctx.mcp()
    expect(anonymous.status).toBe(401)
    expect(anonymous.headers.get("www-authenticate")).toBeNull()
    const invalid = await ctx.mcp(`${OAuth.ACCESS_PREFIX}nonsense`)
    expect(invalid.headers.get("www-authenticate")).toBe('Bearer error="invalid_token"')
    const limited = await ctx.mcp(await ctx.readToken())
    expect(limited.status).toBe(403)
    expect(limited.headers.get("www-authenticate")).toBeNull()
  })
})

test("the MCP client signs in starting from the endpoint address alone", async () => {
  const ctx = await setup()
  const registered = await ctx.admin.client.oauthClient.create({
    name: "Desk app",
    redirectURIs: ["http://127.0.0.1/callback"],
  })
  const { account, password } = await seedUser(ctx.identity, { email: "person@example.test" })

  // What a client sees is the Studio host. Studio forwards these paths to the server, and nothing else is reached.
  const requested: string[] = []
  const viaStudio = async (input: string | URL, init?: RequestInit) => {
    const target = new URL(input)
    expect(target.origin).toBe(ORIGIN)
    requested.push(target.pathname)
    return fetch(`${ctx.url}${target.pathname}${target.search}`, init)
  }

  const saved: { authorization?: URL; verifier?: string; tokens?: unknown; discovery?: unknown } = {}
  const provider: OAuthClientProvider = {
    redirectUrl: RETURN,
    clientMetadata: { client_name: "Desk app", redirect_uris: [RETURN] },
    clientInformation: () => ({ client_id: registered.id }),
    state: () => "state-1",
    tokens: () => saved.tokens as ReturnType<OAuthClientProvider["tokens"]>,
    saveTokens: (tokens) => void (saved.tokens = tokens),
    saveCodeVerifier: (verifier) => void (saved.verifier = verifier),
    codeVerifier: () => saved.verifier!,
    discoveryState: () => saved.discovery as ReturnType<NonNullable<OAuthClientProvider["discoveryState"]>>,
    saveDiscoveryState: (state) => void (saved.discovery = state),
    redirectToAuthorization: (target) => void (saved.authorization = target),
  }
  const connect = async () => {
    const transport = new StreamableHTTPClientTransport(new URL(RESOURCE), {
      authProvider: provider,
      fetch: viaStudio,
    })
    const client = new Client({ name: "test", version: "1" })
    cleanup.push(() => client.close())
    return { client, transport }
  }

  const first = await connect()
  await expect(first.client.connect(first.transport)).rejects.toThrow(UnauthorizedError)
  const authorization = saved.authorization!
  expect(`${authorization.origin}${authorization.pathname}`).toBe(`${ORIGIN}/oauth/authorize`)
  expect(authorization.searchParams.get("resource")).toBe(RESOURCE)
  expect(authorization.searchParams.get("scope")).toBe("mcp")
  expect(authorization.searchParams.get("code_challenge_method")).toBe("S256")
  expect(requested).toContain("/.well-known/oauth-protected-resource/api/mcp")
  expect(requested).toContain("/.well-known/oauth-authorization-server")

  // The consent page's two calls, made as the signed-in person.
  const jar = cookieJar(ctx.url)
  await jar.request("/api/auth/login", { body: { email: account.email, password }, origin: ctx.url })
  const asked = await jar.request("/api/oauth/requests", {
    body: { query: authorization.search.slice(1) },
    origin: ctx.url,
  })
  const request = (await asked.json()) as OAuthSignIn.RequestResult
  if (request.status !== "consent") throw new Error(`Expected consent, got ${request.errorDescription}`)
  const decided = await jar.request(`/api/oauth/requests/${request.requestID}/decision`, {
    body: { approve: true },
    origin: ctx.url,
  })
  const { redirectTo } = (await decided.json()) as OAuthSignIn.DecisionResult

  await first.transport.finishAuth(new URL(redirectTo).searchParams)
  const second = await connect()
  await second.client.connect(second.transport)
  expect((await second.client.listTools()).tools).toEqual([])
})
