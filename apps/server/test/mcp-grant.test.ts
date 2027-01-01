import { afterEach, describe, expect, setSystemTime, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Client, StreamableHTTPClientTransport, type ElicitResult } from "@modelcontextprotocol/client"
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
import type { Settings } from "@xone/contracts/settings"

import { OAuth } from "../src/auth/oauth"
import { Policy } from "../src/auth/policy"
import { Server } from "../src/server"
import { adminSession, seedUser } from "./lib/client"
import { enableMcp } from "./lib/mcp"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  setSystemTime()
  for (const stop of cleanup.splice(0).reverse()) await stop()
})

const ORIGIN = "https://studio.example.test"
const CLIENT = "https://app.example.test/client.json"
const RETURN = "http://127.0.0.1:4567/callback"

/** The real server with a person who signed an app in, and an agent that can write files and ask questions. */
async function setup(script: ScriptedModel.Reply[] = [], options: { approvals?: boolean; origin?: string } = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-mcp-grant-"))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const identity = IdentityStore.memory()
  const scripted = ScriptedModel.create(script)
  const registry = RegistryStore.memory()
  const application = await Server.compose(config, {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry,
    secretStore: SecretStore.memory(),
    identity,
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: true }),
    runs: Store.memory(),
    model: scripted.model,
    env: { XONE_PUBLIC_ORIGIN: options.origin ?? ORIGIN },
  })
  const app = application.builder
  await enableMcp(app)
  // Written to the store only, the way another server process changes settings: this one is never told.
  const configure = async (change: Partial<Settings.Info["mcpServer"]["signIn"]>, enabled = true) => {
    const { value, revision } = (await registry.state()).settings
    const signIn = { ...value.mcpServer.signIn, ...change }
    await registry.setSettings({ ...value, mcpServer: { enabled, signIn } }, revision)
  }
  await configure({ enabled: true, allowedHosts: [new URL(CLIENT).hostname] })
  const server = Server.listen(application, { port: 0, grantCheckMs: 20 })
  cleanup.push(
    () => rm(directory, { recursive: true, force: true }),
    () => app.close(),
    () => server.stop(true),
  )
  const admin = await adminSession(server.url.origin, identity)
  const toolbox = await admin.client.toolbox.create({
    name: "core",
    description: "Core tools.",
    prefix: "core",
    sources: [{ type: "native", tools: ["write_file"] }],
  })
  const { publishedVersion } = await admin.client.toolbox.publish(toolbox.id, {})
  await app.agents.create(
    AgentSpec.Input.parse({
      name: "runner",
      description: "Runs tasks.",
      tools: [{ toolbox: toolbox.id, version: publishedVersion }],
    }),
  )
  const { account } = await seedUser(identity, { email: "person@example.test", role: "admin" })
  const signIn = async (resource = `${ORIGIN}/api/mcp`, userID = account.id, clientID = CLIENT) => {
    const codeVerifier = "v".repeat(43)
    const code = await OAuth.issueCode(identity, {
      userID,
      clientID,
      clientName: "App",
      redirectURI: RETURN,
      codeChallenge: new Bun.CryptoHasher("sha256").update(codeVerifier).digest("base64url"),
      resource,
      approvals: options.approvals ?? false,
    })
    return (await OAuth.exchange(identity, { code, clientID, redirectURI: RETURN, codeVerifier }, async () => true))!
  }
  return { app, url: server.url.origin, identity, admin, account, requests: scripted.requests, signIn, configure }
}

type Ctx = Awaited<ReturnType<typeof setup>>

const INITIALIZE = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } },
}

function send(ctx: Ctx, token: string, options: { method?: string; path?: string; session?: string; body?: object }) {
  return fetch(`${ctx.url}${options.path ?? "/api/mcp"}`, {
    method: options.method ?? "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...(options.session ? { "mcp-session-id": options.session } : {}),
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  })
}

/** An MCP client whose access token can be replaced while it is connected. */
async function connect(
  ctx: Ctx,
  mode: "legacy" | "auto",
  issued: OAuth.Tokens,
  answer?: (request: { message: string; schema: string }) => Promise<ElicitResult> | ElicitResult,
) {
  const state = { ...issued }
  const client = new Client(
    { name: "test", version: "1" },
    { versionNegotiation: { mode }, capabilities: answer ? { elicitation: { form: {} } } : {} },
  )
  if (answer)
    client.setRequestHandler("elicitation/create", async (request) =>
      answer({
        message: request.params.message,
        schema: JSON.stringify("requestedSchema" in request.params ? request.params.requestedSchema : {}),
      }),
    )
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${ctx.url}/api/mcp`), {
      fetch: (input, init) => {
        const headers = new Headers(init?.headers)
        headers.set("authorization", `Bearer ${state.accessToken}`)
        return fetch(input, { ...init, headers })
      },
    }),
  )
  cleanup.push(() => client.close())
  /** Renews the way a client does: later requests carry the new access token. */
  const renew = async () => {
    const next = await OAuth.refresh(
      ctx.identity,
      { refreshToken: state.refreshToken, clientID: CLIENT },
      async () => true,
    )
    if (!next) throw new Error("The renewal was refused")
    Object.assign(state, next)
  }
  return { client, renew }
}

test("an app token works on the MCP endpoint and nowhere else", async () => {
  const ctx = await setup()
  const { accessToken } = await ctx.signIn()
  expect((await send(ctx, accessToken, { body: INITIALIZE })).status).toBe(200)

  const others = Policy.all().filter((route) => !["mcp.post", "mcp.stream", "mcp.remove"].includes(route.key))
  expect(others.length).toBeGreaterThan(100)
  const answers = await Promise.all(
    others.map(async (route) => {
      const response = await send(ctx, accessToken, {
        method: route.method,
        path: route.path.replaceAll(/:[^/]+/g, "x"),
      })
      return [route.key, response.status]
    }),
  )
  // A directory route knows only the SCIM credential, so to it any other one is no sign-in at all.
  const directory = new Set(others.map((route) => route.key).filter((key) => Policy.MATRIX[key] === "directory"))
  expect(answers.filter(([key, status]) => status !== (directory.has(String(key)) ? 401 : 403))).toEqual([])
})

test("a token that does not count is refused with a challenge", async () => {
  const ctx = await setup()
  const { accessToken, refreshToken, grant } = await ctx.signIn()
  const refused = async (token: string) => {
    const response = await send(ctx, token, { body: INITIALIZE })
    return [response.status, response.headers.get("www-authenticate")]
  }
  const invalid = [401, 'Bearer error="invalid_token"']
  expect(await refused("xone_oat_unknown")).toEqual(invalid)
  expect(await refused((await ctx.signIn("https://other.example.test/api/mcp")).accessToken)).toEqual(invalid)
  expect((await refused(refreshToken))[0]).toBe(401)

  await ctx.identity.revokeOAuthGrant(grant.id, new Date().toISOString(), "person")
  expect(await refused(accessToken)).toEqual(invalid)

  const second = await ctx.signIn()
  await ctx.identity.updateUser({ ...ctx.account, disabled: true })
  expect(await refused(second.accessToken)).toEqual(invalid)
})

test("no app token is accepted without a trustworthy public origin", async () => {
  const ctx = await setup([], { origin: "http://studio.example.test" })
  const { accessToken } = await ctx.signIn("http://studio.example.test/api/mcp")
  expect((await send(ctx, accessToken, { body: INITIALIZE })).status).toBe(401)
})

test("an open stream closes soon after the app is removed", async () => {
  const ctx = await setup()
  const { accessToken, grant } = await ctx.signIn()
  const opened = await send(ctx, accessToken, { body: INITIALIZE })
  await opened.text()
  let closed = false
  // Bun sends the headers with the first byte, so even the response only arrives when the stream ends.
  const end = send(ctx, accessToken, { method: "GET", session: opened.headers.get("mcp-session-id")! }).then(
    async (response) => {
      expect(response.status).toBe(200)
      expect(await response.text()).toBe("")
      closed = true
    },
  )
  await Bun.sleep(100)
  expect(closed).toBe(false)
  await ctx.identity.revokeOAuthGrant(grant.id, new Date().toISOString(), "person")
  await end
  expect(closed).toBe(true)
})

test.each([
  ["signing in is turned off", (ctx: Ctx) => ctx.configure({ enabled: false })],
  ["the MCP endpoint is turned off", (ctx: Ctx) => ctx.configure({}, false)],
  ["the app's host is removed", (ctx: Ctx) => ctx.configure({ allowedHosts: [] })],
])("an access token ends on the next call when %s", async (_, change) => {
  const ctx = await setup()
  const { accessToken } = await ctx.signIn()
  const opened = await send(ctx, accessToken, { body: INITIALIZE })
  expect(opened.status).toBe(200)
  await opened.text()
  await change(ctx)
  const session = opened.headers.get("mcp-session-id")!
  for (const options of [
    { body: INITIALIZE },
    { session, body: { jsonrpc: "2.0", id: 2, method: "tools/list" } },
    { method: "GET", session },
    { method: "DELETE", session },
  ]) {
    const response = await send(ctx, accessToken, options)
    expect([response.status, response.headers.get("www-authenticate")]).toEqual([401, 'Bearer error="invalid_token"'])
  }
})

test("only listed hosts keep access once the setting is no longer any", async () => {
  const ctx = await setup()
  await ctx.configure({ clients: "any" })
  const stranger = await ctx.signIn(undefined, undefined, "https://other.example.test/client.json")
  const listed = await ctx.signIn()
  const status = async (token: string) => (await send(ctx, token, { body: INITIALIZE })).status
  expect(await status(stranger.accessToken)).toBe(200)
  await ctx.configure({ clients: "listed" })
  expect(await status(stranger.accessToken)).toBe(401)
  expect(await status(listed.accessToken)).toBe(200)
})

test("an access token ends on the next call when its admin-added client is removed", async () => {
  const ctx = await setup()
  const client = await ctx.admin.client.oauthClient.create({ name: "Desktop", redirectURIs: [RETURN] })
  const { accessToken } = await ctx.signIn(undefined, undefined, client.id)
  expect((await send(ctx, accessToken, { body: INITIALIZE })).status).toBe(200)
  await ctx.identity.deleteOAuthClient(client.id)
  expect((await send(ctx, accessToken, { body: INITIALIZE })).status).toBe(401)
})

test("an open stream closes soon after the app is no longer accepted", async () => {
  const ctx = await setup()
  const { accessToken } = await ctx.signIn()
  const opened = await send(ctx, accessToken, { body: INITIALIZE })
  await opened.text()
  let closed = false
  const end = send(ctx, accessToken, { method: "GET", session: opened.headers.get("mcp-session-id")! }).then(
    async (response) => {
      expect(await response.text()).toBe("")
      closed = true
    },
  )
  await Bun.sleep(100)
  expect(closed).toBe(false)
  await ctx.configure({ allowedHosts: [] })
  await end
  expect(closed).toBe(true)
})

test("another sign-in of the same person and app cannot use the session", async () => {
  const ctx = await setup()
  const opened = await send(ctx, (await ctx.signIn()).accessToken, { body: INITIALIZE })
  const session = opened.headers.get("mcp-session-id")!
  const other = await send(ctx, (await ctx.signIn()).accessToken, { session, body: { ...INITIALIZE, id: 2 } })
  expect(other.status).toBe(403)
})

describe.each(["legacy", "auto"] as const)("client mode %s", (mode) => {
  const write = (): ScriptedModel.Reply[] => [
    { calls: [{ name: "write_file", arguments: { filename: "report.md", content: "# hi" } }] },
    { text: "Finished." },
  ]
  const call = async (client: Client) => {
    const result = await client.callTool({ name: "ask_runner", arguments: { task: "go" } })
    return (result.structuredContent as { runID: string }).runID
  }
  const replied = async (ctx: Ctx, runID: string) =>
    (await ctx.app.engine.store.events(runID)).filter((event) => event.type === "permission.replied")

  test("the run records the app, and the grant its use", async () => {
    const ctx = await setup([{ text: "Done." }])
    const issued = await ctx.signIn()
    const runID = await call((await connect(ctx, mode, issued)).client)
    expect(await ctx.app.engine.store.get(runID)).toMatchObject({
      userID: ctx.account.id,
      origin: { kind: "mcp", grantID: issued.grant.id, clientID: CLIENT, canAnswer: false },
    })
    expect((await ctx.identity.oauthGrant(issued.grant.id))?.lastUsedAt).not.toBeNull()
  })

  test("the session and a waiting question survive a renewal", async () => {
    const ctx = await setup([
      { calls: [{ name: "ask_user", arguments: { question: "Proceed?", choices: ["yes", "no"] } }] },
      { text: "Proceeded." },
    ])
    const issued = await ctx.signIn()
    const connection = await connect(ctx, mode, issued, async () => {
      await connection.renew()
      return { action: "accept", content: { answer: "yes" } }
    })
    const runID = await call(connection.client)
    const events = await ctx.app.engine.store.events(runID)
    expect(events.find((event) => event.type === "input.replied")).toMatchObject({ answer: "yes" })
    expect((await connection.client.listTools()).tools.map((tool) => tool.name)).toEqual(["ask_runner"])
  })

  test("a client idle past its access token keeps working until its refresh token ends", async () => {
    const ctx = await setup([{ text: "First." }, { text: "Second." }, { text: "Third." }])
    const app = await connect(ctx, mode, await ctx.signIn())
    const call = async () =>
      (await app.client.callTool({ name: "ask_runner", arguments: { task: "go" } })).structuredContent
    expect(await call()).toMatchObject({ answer: "First." })

    const start = Date.now()
    setSystemTime(new Date(start + OAuth.ACCESS_MS + 60 * 1000))
    await app.renew()
    expect(await call()).toMatchObject({ answer: "Second." })

    // Just short of the longest a client can be away and still renew.
    setSystemTime(new Date(Date.now() + OAuth.REFRESH_MS - 60 * 1000))
    await app.renew()
    expect(await call()).toMatchObject({ answer: "Third." })
  })

  test("an app without permission is not asked and cannot approve", async () => {
    const ctx = await setup(write())
    const asked: string[] = []
    const { client } = await connect(ctx, mode, await ctx.signIn(), ({ message }) => {
      asked.push(message)
      return { action: "accept", content: { decision: "once" } }
    })
    expect(await replied(ctx, await call(client))).toMatchObject([{ reply: "reject" }])
    expect(asked).toEqual([])
  })

  test("an app with permission approves one call, and never always", async () => {
    const ctx = await setup([...write(), ...write()], { approvals: true })
    const schemas: string[] = []
    const decisions: ElicitResult[] = [
      { action: "accept", content: { decision: "always", remember: true } },
      { action: "accept", content: { decision: "once", remember: true } },
    ]
    const { client } = await connect(ctx, mode, await ctx.signIn(), ({ schema }) => {
      schemas.push(schema)
      return decisions.shift()!
    })
    expect(await replied(ctx, await call(client))).toMatchObject([{ reply: "reject" }])
    const [once] = await replied(ctx, await call(client))
    expect(once).toMatchObject({ reply: "once" })
    expect(once).not.toHaveProperty("remember")
    expect(schemas).toHaveLength(2)
    for (const schema of schemas) expect(schema).not.toMatch(/always|remember/)
  })
})

describe.each(["legacy", "auto"] as const)("files, client mode %s", (mode) => {
  const write = (content = "# hi"): ScriptedModel.Reply[] => [
    { calls: [{ name: "write_file", arguments: { filename: "report.md", content } }] },
    { text: "Finished." },
  ]
  const approving = { approvals: true }
  /** Runs the agent for an app with a new grant, which may approve the write, and gives the link to the file. */
  const run = async (ctx: Ctx, userID?: string) => {
    const issued = await ctx.signIn(undefined, userID)
    const connection = await connect(ctx, mode, issued, () => ({ action: "accept", content: { decision: "once" } }))
    const result = await connection.client.callTool({ name: "ask_runner", arguments: { task: "go" } })
    const link = result.content.find((part) => part.type === "resource_link")!
    return { ...connection, issued, link, runID: (result.structuredContent as { runID: string }).runID }
  }

  test("an app reads the files of its own runs", async () => {
    const ctx = await setup(write(), approving)
    const { client, renew, link, runID } = await run(ctx)
    expect(link.uri).toStartWith("xone://artifacts/")
    expect(link.description).toContain(`${ORIGIN}/api/runs/${runID}/artifacts/`)
    await renew()
    const { contents } = await client.readResource({ uri: link.uri })
    expect(contents).toEqual([{ uri: link.uri, mimeType: link.mimeType!, blob: btoa("# hi") }])
    expect((await client.listResources()).resources).toEqual([])
    expect((await client.listResourceTemplates()).resourceTemplates).toEqual([])
  })

  test("another grant and another person cannot read them", async () => {
    const ctx = await setup([...write(), ...write(), ...write()], approving)
    const { link } = await run(ctx)
    const other = await seedUser(ctx.identity, { email: "other@example.test", role: "admin" })
    for (const stranger of [await run(ctx), await run(ctx, other.account.id)]) {
      await expect(stranger.client.readResource({ uri: link.uri })).rejects.toThrow("Resource not found")
      expect((await stranger.client.readResource({ uri: stranger.link.uri })).contents).toHaveLength(1)
    }
  })

  test("an unknown file, the web address and a run no app started are all not found", async () => {
    const ctx = await setup([...write(), ...write()], approving)
    const { client, link, runID } = await run(ctx)
    // The same person's run of the same agent, started outside MCP.
    const { agentID } = (await ctx.app.engine.store.get(runID))!
    const started = await ctx.app.engine.start({ agentID, task: "go", userID: ctx.account.id })
    const ended = Promise.withResolvers<void>()
    const unsubscribe = await ctx.app.engine.subscribe(started.id, 0, (event) => {
      if (event.type === "permission.asked") ctx.app.engine.permission.reply(event.request.id, "once")
      if (event.type === "run.finished") ended.resolve()
    })
    await ended.promise
    unsubscribe()
    const [elsewhere] = await ctx.admin.client.run.artifacts(started.id)
    for (const uri of [
      "xone://artifacts/art_unknown",
      "xone://artifacts/",
      link.description!.split(" ").at(-1)!,
      `xone://artifacts/${elsewhere!.id}`,
    ])
      await expect(client.readResource({ uri })).rejects.toThrow("Resource not found")
  })

  test("a removed app can no longer read", async () => {
    const ctx = await setup(write(), approving)
    const { client, link, issued } = await run(ctx)
    await ctx.identity.revokeOAuthGrant(issued.grant.id, new Date().toISOString(), "person")
    await expect(client.readResource({ uri: link.uri })).rejects.toThrow()
  })

  test("a file over the limit is refused", async () => {
    const ctx = await setup(write("x".repeat(10 * 1024 * 1024 + 1)), approving)
    const { client, link } = await run(ctx)
    await expect(client.readResource({ uri: link.uri })).rejects.toThrow("larger than the 10 MiB")
  })

  test("a personal token keeps its web links and gets no resources", async () => {
    const ctx = await setup(write())
    const { token } = await ctx.admin.client.token.create({ name: "mcp", scopes: ["read", "write"] })
    const { client } = await connect(ctx, mode, { accessToken: token } as OAuth.Tokens)
    expect(client.getServerCapabilities()?.resources).toBeUndefined()
    await expect(client.readResource({ uri: "xone://artifacts/art_unknown" })).rejects.toThrow()
  })
})
