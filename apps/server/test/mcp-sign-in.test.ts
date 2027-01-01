import { afterEach, describe, expect, setSystemTime, test } from "bun:test"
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
import { AgentSpec } from "@xone/contracts/agent-spec"
import type { OAuthSignIn } from "@xone/contracts/oauth-sign-in"

import { OAuth } from "../src/auth/oauth"
import { Server } from "../src/server"
import { adminSession, cookieJar, seedUser } from "./lib/client"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  setSystemTime()
  for (const stop of cleanup.splice(0).reverse()) await stop()
})

const ORIGIN = "https://studio.example.test"
const RESOURCE = `${ORIGIN}/api/mcp`
const RETURN = "http://127.0.0.1:4567/callback"

/** A real server with sign-in turned on, an app an admin added, a person, and one agent to call. */
async function setup(options: { origin?: string | null } = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-mcp-sign-in-"))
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
    model: ScriptedModel.create([{ text: "First." }, { text: "Second." }, { text: "Third." }]).model,
    env: origin === null ? {} : { XONE_PUBLIC_ORIGIN: origin },
  })
  const app = application.builder
  const server = Server.listen(application, { port: 0 })
  cleanup.push(
    () => rm(directory, { recursive: true, force: true }),
    () => app.close(),
    () => server.stop(true),
  )
  await app.settings.update({
    ...app.settings.current(),
    mcpServer: { enabled: true, signIn: { enabled: true, clients: "listed", allowedHosts: [] } },
  })
  const url = server.url.origin
  const admin = await adminSession(url, identity)
  const registered = await admin.client.oauthClient.create({
    name: "Desk app",
    redirectURIs: ["http://127.0.0.1/callback"],
  })
  await app.agents.create(AgentSpec.Input.parse({ name: "runner", description: "Runs tasks." }))
  const { account, password } = await seedUser(identity, { email: "person@example.test", role: "admin" })
  return { app, url, identity, admin, account, password, clientID: registered.id }
}

type Ctx = Awaited<ReturnType<typeof setup>>

/** What an MCP client keeps for one server: it starts with the endpoint's address and its client ID only. */
function installation(ctx: Ctx, address: string, mode: "legacy" | "auto") {
  const saved: {
    authorization?: URL
    verifier?: string
    tokens?: Awaited<ReturnType<OAuthClientProvider["tokens"]>>
    discovery?: unknown
  } = {}
  /** Every address the client was sent to the browser with. */
  const browser: URL[] = []
  const provider: OAuthClientProvider = {
    redirectUrl: RETURN,
    clientMetadata: { client_name: "Desk app", redirect_uris: [RETURN] },
    clientInformation: () => ({ client_id: ctx.clientID }),
    state: () => "state-1",
    tokens: () => saved.tokens,
    saveTokens: (tokens) => void (saved.tokens = tokens),
    saveCodeVerifier: (verifier) => void (saved.verifier = verifier),
    codeVerifier: () => saved.verifier!,
    discoveryState: () => saved.discovery as ReturnType<NonNullable<OAuthClientProvider["discoveryState"]>>,
    saveDiscoveryState: (state) => void (saved.discovery = state),
    invalidateCredentials: (scope) => {
      if (scope === "all" || scope === "tokens") delete saved.tokens
      if (scope === "all" || scope === "discovery") delete saved.discovery
    },
    redirectToAuthorization: (target) => {
      saved.authorization = target
      browser.push(target)
    },
  }
  /** The client only ever sees the Studio host, which forwards its paths to the server. */
  const viaStudio = async (input: string | URL, init?: RequestInit) => {
    const target = new URL(input)
    expect(target.origin).toBe(new URL(address).origin)
    return fetch(`${ctx.url}${target.pathname}${target.search}`, init)
  }
  const open = () => {
    const transport = new StreamableHTTPClientTransport(new URL(address), { authProvider: provider, fetch: viaStudio })
    const client = new Client({ name: "test", version: "1" }, { versionNegotiation: { mode } })
    cleanup.push(() => client.close())
    return { client, transport, connect: () => client.connect(transport) }
  }
  return { saved, browser, open }
}

/** What the browser does: the person signs in as usual, sees who is asking, and allows it. */
async function consent(ctx: Ctx, authorization: URL) {
  const jar = cookieJar(ctx.url)
  await jar.request("/api/auth/login", {
    body: { email: ctx.account.email, password: ctx.password },
    origin: ctx.url,
  })
  const asked = await jar.request("/api/oauth/requests", {
    body: { query: authorization.search.slice(1) },
    origin: ctx.url,
  })
  const request = (await asked.json()) as OAuthSignIn.RequestResult
  if (request.status !== "consent") throw new Error(`Expected consent, got ${request.errorDescription}`)
  expect(request.client.name).toBe("Desk app")
  expect(request.account.email).toBe(ctx.account.email)
  const decided = await jar.request(`/api/oauth/requests/${request.requestID}/decision`, {
    body: { approve: true },
    origin: ctx.url,
  })
  const { redirectTo } = (await decided.json()) as OAuthSignIn.DecisionResult
  return { jar, answer: new URL(redirectTo).searchParams }
}

const ask = async (client: Client) => {
  const result = await client.callTool({ name: "ask_runner", arguments: { task: "go" } })
  expect(result.isError).toBeFalsy()
  return result.structuredContent as { runID: string; answer: string }
}

describe.each(["legacy", "auto"] as const)("MCP client mode %s", (mode) => {
  test("signs in, calls a tool, renews, is removed, and signs in again", async () => {
    const ctx = await setup()
    const desk = installation(ctx, RESOURCE, mode)
    const signIn = async () => {
      const refused = desk.open()
      await expect(refused.connect()).rejects.toThrow(UnauthorizedError)
      const browser = await consent(ctx, desk.saved.authorization!)
      await refused.transport.finishAuth(browser.answer)
      const connected = desk.open()
      await connected.connect()
      return { ...connected, jar: browser.jar }
    }

    const first = await signIn()
    expect((await first.client.listTools()).tools.map((tool) => tool.name)).toEqual(["ask_runner"])
    const before = await ask(first.client)
    expect(before.answer).toBe("First.")
    const issued = desk.saved.tokens!
    expect(issued.access_token).toStartWith(OAuth.ACCESS_PREFIX)

    // The access token expires while the client is in use.
    // The client renews the token by itself: no browser, and the same sign-in and session.
    const start = Date.now()
    setSystemTime(new Date(start + 40 * 60 * 1000))
    await first.client.listTools()
    expect(desk.saved.tokens!.access_token).toBe(issued.access_token)
    setSystemTime(new Date(start + 61 * 60 * 1000))
    const after = await ask(first.client)
    expect(after.answer).toBe("Second.")
    expect(desk.saved.tokens!.access_token).not.toBe(issued.access_token)
    expect(desk.saved.tokens!.refresh_token).not.toBe(issued.refresh_token)
    expect(desk.browser).toHaveLength(1)
    const grantOf = async (runID: string) => {
      const origin = (await ctx.app.engine.store.get(runID))?.origin
      return origin?.kind === "mcp" ? origin.grantID : undefined
    }
    const grantID = await grantOf(before.runID)
    expect(grantID).toBeDefined()
    expect(await grantOf(after.runID)).toBe(grantID!)

    // The person removes the app. Neither token works, so the client has to ask them again.
    const jar = cookieJar(ctx.url)
    await jar.request("/api/auth/login", {
      body: { email: ctx.account.email, password: ctx.password },
      origin: ctx.url,
    })
    const listed = (await (await jar.request("/api/oauth/grants")).json()) as OAuthSignIn.Grant[]
    expect(listed.map((grant) => grant.id as string)).toEqual([grantID!])
    const removed = await jar.request(`/api/oauth/grants/${grantID}`, { method: "DELETE", origin: ctx.url })
    expect(removed.status).toBe(204)
    await expect(first.client.callTool({ name: "ask_runner", arguments: { task: "go" } })).rejects.toThrow(
      UnauthorizedError,
    )
    expect(desk.saved.tokens).toBeUndefined()
    expect(desk.browser).toHaveLength(2)

    const again = await signIn()
    const last = await ask(again.client)
    expect(last.answer).toBe("Third.")
    expect(await grantOf(last.runID)).not.toBe(grantID!)
    expect((await (await again.jar.request("/api/oauth/grants")).json()) as OAuthSignIn.Grant[]).toHaveLength(1)
  })
})

// The metadata and challenges without a public origin are covered in oauth-discovery.test.ts.
test("without XONE_PUBLIC_ORIGIN a client cannot sign a person in, and a personal token works as before", async () => {
  const ctx = await setup({ origin: null })
  const desk = installation(ctx, `${ctx.url}/api/mcp`, "legacy")
  await expect(desk.open().connect()).rejects.toThrow(UnauthorizedError)
  expect(desk.saved.tokens).toBeUndefined()
  // Finding no metadata, the SDK guesses `/authorize`. Nothing is there, and there is no consent to give.
  expect(desk.browser.map((target) => target.pathname)).toEqual(["/authorize"])
  expect((await fetch(desk.browser[0]!)).status).toBe(404)
  const jar = cookieJar(ctx.url)
  await jar.request("/api/auth/login", {
    body: { email: ctx.account.email, password: ctx.password },
    origin: ctx.url,
  })
  const asked = await jar.request("/api/oauth/requests", {
    body: { query: desk.browser[0]!.search.slice(1) },
    origin: ctx.url,
  })
  expect(asked.status).toBe(404)

  const client = new Client({ name: "test", version: "1" })
  cleanup.push(() => client.close())
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${ctx.url}/api/mcp`), {
      requestInit: { headers: { authorization: `Bearer ${ctx.admin.token}` } },
    }),
  )
  expect((await ask(client)).answer).toBe("First.")
})

test("a connected app continues only the conversations it started", async () => {
  const ctx = await setup()
  const desk = installation(ctx, `${RESOURCE}?session=true`, "auto")
  const refused = desk.open()
  await expect(refused.connect()).rejects.toThrow(UnauthorizedError)
  await refused.transport.finishAuth((await consent(ctx, desk.saved.authorization!)).answer)
  const connected = desk.open()
  await connected.connect()
  const call = async (sessionID?: string) => {
    const result = await connected.client.callTool({ name: "ask_runner", arguments: { task: "go", sessionID } })
    expect(result.isError).toBeFalsy()
    return result.structuredContent as { sessionID: string }
  }

  // The person's own conversation, started outside the app.
  const own = await ctx.app.engine.createSession({ agentID: ctx.app.agents.list()[0]!.spec.id }, ctx.account.id)

  const first = await call(own.id)
  expect(first.sessionID).not.toBe(own.id)
  expect(await ctx.app.engine.sessionRuns(own.id)).toEqual([])
  expect((await call(first.sessionID)).sessionID).toBe(first.sessionID)
})
