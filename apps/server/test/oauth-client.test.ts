import { describe, expect, spyOn, test } from "bun:test"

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
import { OAuthClient as Contract } from "@xone/contracts/oauth-client"
import { Id } from "@xone/contracts/id"
import { Settings } from "@xone/contracts/settings"
import { HttpRequest } from "@xone/tools/http-request"

import { OAuth } from "../src/auth/oauth"
import { OAuthClient } from "../src/auth/oauth-client"
import { Server } from "../src/server"
import { adminSession, userSession } from "./lib/client"

const CLIENT = "https://app.example.test/oauth/client.json"
const RETURN = "http://127.0.0.1/callback"
const PERSON = "usr_person"

const DOCUMENT = { client_id: CLIENT, client_name: "Example app", redirect_uris: [RETURN] }

interface Answer {
  status?: number
  headers?: Record<string, string>
  body?: string
  delayMs?: number
}

const json = (document: object, headers: Record<string, string> = {}): Answer => ({
  headers: { "content-type": "application/json", ...headers },
  body: JSON.stringify(document),
})

function settingsWith(signIn: object = { enabled: true, allowedHosts: ["app.example.test"] }) {
  return Settings.Info.parse({
    mcpServer: { signIn },
    egress: { approvedInternalHosts: ["127.0.0.1", "localhost", "10.0.0.1", "169.254.169.254", "::1"] },
  })
}

/** A real server holds the document. Only the address is swapped: the transport and its limits are the real ones. */
function setup(first: Answer = json(DOCUMENT)) {
  const state = { answer: first, hits: 0, settings: settingsWith(), time: Date.parse("2026-01-01T00:00:00Z") }
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch() {
      state.hits++
      const answer = state.answer
      if (answer.delayMs) await Bun.sleep(answer.delayMs)
      return new Response(answer.body, { status: answer.status ?? 200, headers: answer.headers })
    },
  })
  const identity = IdentityStore.memory()
  const sent: HttpRequest.RequestInput[] = []
  const clients = OAuthClient.create({
    identity,
    settings: () => state.settings,
    now: () => state.time,
    send: (input) => {
      sent.push(input)
      return HttpRequest.send({
        ...input,
        url: new URL(`http://127.0.0.1:${server.port}${input.url.pathname}`),
        policy: { approvedInternalHosts: ["127.0.0.1"] },
        timeoutMs: 200,
      })
    },
  })
  const resolve = (clientID = CLIENT, userID = PERSON) => clients.resolve(clientID, userID)
  return {
    state,
    identity,
    clients,
    sent,
    resolve,
    [Symbol.asyncDispose]: async () => void (await server.stop(true)),
  }
}

async function started() {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-oauth-client-"))
  const identity = IdentityStore.memory()
  const files = FileStore.memory()
  const application = await Server.compose(await Config.load({ directory }), {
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
  const admin = await adminSession(server.url.origin, identity)
  const member = await userSession(server.url.origin, identity, { email: "member@example.test" })
  return {
    admin,
    member,
    [Symbol.asyncDispose]: async () => {
      await server.stop(true)
      await application.builder.close()
      await rm(directory, { recursive: true, force: true })
    },
  }
}

test("sign-in is off by default and then accepts only listed hosts", () => {
  expect(Settings.Info.parse({}).mcpServer.signIn).toEqual({ enabled: false, clients: "listed", allowedHosts: [] })
  const hosts = (value: string) => Settings.Info.safeParse({ mcpServer: { signIn: { allowedHosts: [value] } } }).success
  expect(hosts("App.Example.Test")).toBe(true)
  for (const wrong of ["*.example.test", "https://example.test", "example.test:443", "example.test/a", ""])
    expect(hosts(wrong)).toBe(false)
})

describe("client documents", () => {
  test("a published document names the client, fetched with no internal approvals", async () => {
    await using ctx = setup()
    expect(await ctx.resolve()).toEqual({ client: { id: CLIENT, name: "Example app", redirectURIs: [RETURN] } })
    expect(ctx.sent).toEqual([
      expect.objectContaining({ timeoutMs: 5000, maxBytes: 10 * 1024, maxRedirects: 0, retries: 0 }),
    ])
    expect(ctx.sent[0]!.policy).toBeUndefined()
    expect(await ctx.clients.accepted(CLIENT)).toBe(true)
  })

  test("nothing is fetched while sign-in is off or the host is not listed", async () => {
    await using ctx = setup()
    ctx.state.settings = settingsWith({ allowedHosts: ["app.example.test"] })
    expect(await ctx.resolve()).toEqual({ error: "Signing in apps is turned off." })
    expect(await ctx.clients.accepted(CLIENT)).toBe(false)
    ctx.state.settings = settingsWith({ enabled: true, allowedHosts: ["example.test"] })
    expect(await ctx.resolve()).toHaveProperty("error", expect.stringContaining("not accepted"))
    expect(await ctx.clients.accepted(CLIENT)).toBe(false)
    expect(ctx.sent).toEqual([])
    ctx.state.settings = settingsWith({ enabled: true, clients: "any" })
    expect(await ctx.resolve()).toHaveProperty("client")
  })

  test("only a canonical https address with a path is a client ID", async () => {
    await using ctx = setup()
    ctx.state.settings = settingsWith({ enabled: true, clients: "any" })
    for (const clientID of [
      "http://app.example.test/client.json",
      "https://app.example.test",
      "https://app.example.test/",
      "https://user@app.example.test/client.json",
      "https://app.example.test/client.json?a=1",
      "https://app.example.test/client.json?",
      "https://app.example.test/client.json#a",
      "https://app.example.test/a/../client.json",
      "https://app.example.test/a/%2e%2e/client.json",
      "https://APP.example.test/client.json",
      "https://app.example.test:443/client.json",
      "my-client",
    ]) {
      expect(await ctx.resolve(clientID)).toHaveProperty("error", expect.stringContaining("Unknown client"))
      expect(await ctx.clients.accepted(clientID)).toBe(false)
    }
    expect(ctx.sent).toEqual([])
  })

  test.each<[string, Answer, string]>([
    ["another ID", json({ ...DOCUMENT, client_id: `${CLIENT}x` }), "client_id is not the address"],
    ["too large", json({ ...DOCUMENT, padding: "x".repeat(10 * 1024) }), "larger than 10 KB"],
    ["not JSON", { headers: { "content-type": "application/json" }, body: "{" }, "not a JSON object"],
    ["a JSON list", json([]), "not a JSON object"],
    ["another type", { headers: { "content-type": "text/html" }, body: JSON.stringify(DOCUMENT) }, "served as JSON"],
    ["no name", json({ ...DOCUMENT, client_name: "\u202e\u0007" }), "client_name is missing or invalid"],
    ["no addresses", json({ ...DOCUMENT, redirect_uris: [] }), "redirect_uris is missing or invalid"],
    ["a custom scheme", json({ ...DOCUMENT, redirect_uris: ["myapp://done"] }), "redirect_uris is missing or invalid"],
    ["key authentication", json({ ...DOCUMENT, token_endpoint_auth_method: "private_key_jwt" }), "key or secret"],
    ["not there", { status: 404 }, "status 404"],
    ["no content", { status: 204 }, "status 204"],
    ["a redirect", { status: 302, headers: { location: "https://app.example.test/other.json" } }, "redirects"],
    ["too slow", { ...json(DOCUMENT), delayMs: 1000 }, "did not answer within"],
  ])("refuses a document with %s", async (_name, answer, reason) => {
    await using ctx = setup(answer)
    const resolved = await ctx.resolve()
    expect(resolved).toEqual({ error: expect.stringContaining(reason) })
    expect(ctx.state.hits).toBe(1)
  })

  test("cuts the name and removes characters that could disguise it", async () => {
    await using ctx = setup(json({ ...DOCUMENT, client_name: ` \u202eA\u0000pp${"😀".repeat(100)}` }))
    expect(await ctx.resolve()).toHaveProperty("client.name", `App${"😀".repeat(77)}`)
  })

  test("keeps a document for as long as the response allows, within limits", async () => {
    await using ctx = setup()
    const changed = { ...DOCUMENT, client_name: "Changed" }
    for (const [headers, seconds] of [
      [{ "cache-control": "max-age=1" }, 5 * 60],
      [{ "cache-control": "no-store" }, 5 * 60],
      [{}, 5 * 60],
      [{ "cache-control": "public, max-age=3600" }, 3600],
      [{ "cache-control": "max-age=999999" }, 24 * 60 * 60],
    ] as [Record<string, string>, number][]) {
      ctx.state.time += 25 * 60 * 60 * 1000
      ctx.state.answer = json(DOCUMENT, headers)
      expect(await ctx.resolve()).toHaveProperty("client.name", "Example app")
      ctx.state.answer = json(changed)
      ctx.state.time += seconds * 1000 - 1
      expect(await ctx.resolve()).toHaveProperty("client.name", "Example app")
      ctx.state.time += 1
      expect(await ctx.resolve()).toHaveProperty("client.name", "Changed")
    }
  })

  test("keeps a failure for one minute only", async () => {
    await using ctx = setup({ status: 500 })
    expect(await ctx.resolve()).toHaveProperty("error")
    ctx.state.answer = json(DOCUMENT)
    ctx.state.time += 59_999
    expect(await ctx.resolve()).toHaveProperty("error")
    expect(ctx.state.hits).toBe(1)
    ctx.state.time += 1
    expect(await ctx.resolve()).toHaveProperty("client")
  })

  test("limits the fetches one person can cause", async () => {
    await using ctx = setup()
    ctx.state.settings = settingsWith({ enabled: true, clients: "any" })
    const other = (at: number) => `https://app.example.test/${at}.json`
    for (let at = 0; at < OAuthClient.MAX_FETCHES; at++) await ctx.resolve(other(at))
    expect(await ctx.resolve()).toHaveProperty("error", expect.stringContaining("Too many"))
    expect(ctx.state.hits).toBe(OAuthClient.MAX_FETCHES)
    expect(await ctx.resolve(CLIENT, "usr_other")).toHaveProperty("client")
    ctx.state.time += OAuthClient.FETCH_WINDOW_MS
    expect(await ctx.resolve(other(99))).toHaveProperty("error", expect.stringContaining("client_id"))
  })
})

describe("internal addresses", () => {
  const settings = () => settingsWith({ enabled: true, clients: "any" })

  test.each([
    "https://127.0.0.1/client.json",
    "https://localhost/client.json",
    "https://10.0.0.1/client.json",
    "https://192.168.1.1/client.json",
    "https://169.254.169.254/client.json",
    "https://[::1]/client.json",
    "https://[fe80::1]/client.json",
    "https://[::ffff:127.0.0.1]/client.json".replace("127.0.0.1", "7f00:1"),
  ])("never fetches %s, even when the operator approved it for tools", async (clientID) => {
    const clients = OAuthClient.create({ identity: IdentityStore.memory(), settings })
    expect(await clients.resolve(clientID, PERSON)).toEqual({
      error: "The client document cannot be used: its host does not resolve to a public address.",
    })
  })

  test("connects only to the address it checked when the name changes afterwards", async () => {
    let hits = 0
    using server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response(String(++hits)) })
    // DNS is the one thing a test cannot run for real: a public answer first, then one on this computer.
    const answers = ["203.0.113.5", "127.0.0.1"]
    const state = { time: 0 }
    const lookup = spyOn(await import("node:dns/promises"), "lookup").mockImplementation((async () => [
      { address: answers.shift() ?? "127.0.0.1", family: 4 },
    ]) as never)
    const clients = OAuthClient.create({
      identity: IdentityStore.memory(),
      settings,
      now: () => state.time,
      send: (input) => HttpRequest.send({ ...input, timeoutMs: 200 }),
    })
    const clientID = `https://rebind.example.test:${server.port}/client.json`
    try {
      expect(await clients.resolve(clientID, PERSON)).toHaveProperty("error")
      expect(lookup).toHaveBeenCalledTimes(1)
      expect(hits).toBe(0)
      state.time += OAuthClient.FAILURE_CACHE_MS
      expect(await clients.resolve(clientID, PERSON)).toHaveProperty("error", expect.stringContaining("public address"))
    } finally {
      lookup.mockRestore()
    }
  })
})

test("return addresses are https or this computer, where only the port may differ", () => {
  for (const good of [
    "https://app.example.test/cb",
    "http://127.0.0.1:1/cb",
    "http://[::1]/cb",
    "http://localhost?a=1",
  ])
    expect(Contract.RedirectUri.safeParse(good).success).toBe(true)
  for (const bad of [
    "http://app.example.test/cb",
    "http://localhost.example.test/cb",
    "http://localhost@example.test/cb",
    "http://127.1/cb",
    "https://user@app.example.test/cb",
    "https://app.example.test/cb#a",
    "https://*.example.test/cb",
    "myapp://cb",
    "javascript:alert(1)",
    " https://app.example.test/cb",
  ])
    expect(Contract.RedirectUri.safeParse(bad).success).toBe(false)

  const registered = ["http://127.0.0.1/cb", "https://app.example.test/cb"]
  for (const match of ["http://127.0.0.1:5123/cb", "http://127.0.0.1/cb", "https://app.example.test/cb"])
    expect(Contract.redirectMatches(registered, match)).toBe(true)
  for (const other of [
    "http://localhost:5123/cb",
    "http://127.0.0.1:5123/cb/",
    "http://127.0.0.1:5123/cb?a=1",
    "http://127.0.0.1:99999/cb",
    "https://app.example.test:444/cb",
  ])
    expect(Contract.redirectMatches(registered, other)).toBe(false)
})

test("an admin-added client signs in without any fetch, until it is removed or sign-in is off", async () => {
  await using ctx = setup()
  ctx.state.settings = settingsWith({ enabled: true })
  const record = {
    id: Id.create("oauthClient"),
    name: "Desk app",
    redirectURIs: [RETURN],
    createdAt: new Date().toISOString(),
  }
  await ctx.identity.createOAuthClient(record)
  const resolved = await ctx.resolve(record.id)
  expect(resolved).toEqual({ client: { id: record.id, name: "Desk app", redirectURIs: [RETURN] } })

  const user = Id.create("user")
  const now = new Date().toISOString()
  await ctx.identity.createUser({
    id: user,
    email: "person@example.test",
    name: "Person",
    role: "contributor",
    passwordHash: "",
    disabled: false,
    createdAt: now,
    updatedAt: now,
  })
  const codeVerifier = "v".repeat(43)
  const redirectURI = "http://127.0.0.1:4567/callback"
  expect(Contract.redirectMatches(record.redirectURIs, redirectURI)).toBe(true)
  const approve = () =>
    OAuth.issueCode(ctx.identity, {
      userID: user,
      clientID: record.id,
      clientName: record.name,
      redirectURI,
      codeChallenge: new Bun.CryptoHasher("sha256").update(codeVerifier).digest("base64url"),
      resource: "https://studio.example.test/api/mcp",
      approvals: false,
    })
  const exchange = async () =>
    OAuth.exchange(
      ctx.identity,
      { code: await approve(), clientID: record.id, redirectURI, codeVerifier },
      ctx.clients.accepted,
    )
  const first = (await exchange())!
  const renew = (refreshToken: string) =>
    OAuth.refresh(ctx.identity, { refreshToken, clientID: record.id }, ctx.clients.accepted)

  ctx.state.settings = settingsWith({ enabled: false })
  expect(await renew(first.refreshToken)).toBeUndefined()
  expect(await exchange()).toBeUndefined()
  ctx.state.settings = settingsWith({ enabled: true })
  const second = (await renew(first.refreshToken))!
  expect(second).toBeDefined()

  await ctx.identity.deleteOAuthClient(record.id)
  expect(await renew(second.refreshToken)).toBeUndefined()
  expect(await exchange()).toBeUndefined()
  expect(await ctx.resolve(record.id)).toEqual({ error: "Unknown client." })
  expect(ctx.sent).toEqual([])
})

test("removing a host stops its clients from renewing", async () => {
  await using ctx = setup()
  const user = Id.create("user")
  const now = new Date().toISOString()
  await ctx.identity.createUser({
    id: user,
    email: "person@example.test",
    name: "Person",
    role: "contributor",
    passwordHash: "",
    disabled: false,
    createdAt: now,
    updatedAt: now,
  })
  const codeVerifier = "v".repeat(43)
  const code = await OAuth.issueCode(ctx.identity, {
    userID: user,
    clientID: CLIENT,
    clientName: "Example app",
    redirectURI: RETURN,
    codeChallenge: new Bun.CryptoHasher("sha256").update(codeVerifier).digest("base64url"),
    resource: "https://studio.example.test/api/mcp",
    approvals: false,
  })
  const first = (await OAuth.exchange(
    ctx.identity,
    { code, clientID: CLIENT, redirectURI: RETURN, codeVerifier },
    ctx.clients.accepted,
  ))!
  ctx.state.settings = settingsWith({ enabled: true })
  const input = { refreshToken: first.refreshToken, clientID: CLIENT }
  expect(await OAuth.refresh(ctx.identity, input, ctx.clients.accepted)).toBeUndefined()
  expect(ctx.sent).toEqual([])
})

test("only an admin adds, lists and removes clients", async () => {
  await using ctx = await started()
  const input = { name: "Desk app", redirectURIs: [RETURN] }
  await expect(ctx.member.client.oauthClient.create(input)).rejects.toMatchObject({ status: 403 })
  await expect(ctx.member.client.oauthClient.list()).rejects.toMatchObject({ status: 403 })
  await expect(
    ctx.admin.client.oauthClient.create({ ...input, redirectURIs: ["http://app.example.test/cb"] }),
  ).rejects.toMatchObject({ status: 400 })
  const client = await ctx.admin.client.oauthClient.create(input)
  expect(client.id).toStartWith("ocl_")
  expect(await ctx.admin.client.oauthClient.list()).toEqual([client])
  await expect(ctx.member.client.oauthClient.remove(client.id)).rejects.toMatchObject({ status: 403 })
  await ctx.admin.client.oauthClient.remove(client.id)
  await expect(ctx.admin.client.oauthClient.remove(client.id)).rejects.toMatchObject({ status: 404 })
  expect(await ctx.admin.client.oauthClient.list()).toEqual([])
})
