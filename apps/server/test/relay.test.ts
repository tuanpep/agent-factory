/**
 * AGE-146: the Slack and Teams relays between a local stand-in for each platform, taking the documented request
 * shapes, and a real server. No call leaves this machine.
 */
import { afterEach, describe, expect, test } from "bun:test"
import { createHmac } from "node:crypto"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentStore } from "@xone/builder/agent-store"
import { Artifacts } from "@xone/builder/artifacts"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { ChannelStore } from "@xone/builder/channel-store"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { RegistryStore } from "@xone/builder/registry-store"
import { SecretStore } from "@xone/builder/secret-store"
import { ToolboxStore } from "@xone/builder/toolbox-store"
import { AgentSpec } from "@xone/contracts/agent-spec"

import { Relay } from "../src/relay/relay"
import { SlackRelay } from "../src/relay/slack"
import { TeamsRelay } from "../src/relay/teams"
import { Server } from "../src/server"
import { adminSession, userSession } from "./lib/client"

const INBOUND = "inbound-signing-key-used-by-the-sandbox-only"
const OUTBOUND = "outbound-signing-key-used-by-the-sandbox-only"
const SIGNING = "slack-signing-secret-of-the-sandbox"
const APP_ID = "11111111-app"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  for (const stop of cleanup.splice(0).reverse()) await stop()
})

/** A platform's API: records what it was posted. */
function platformAPI(answer: (url: URL, request: Request) => Promise<Response> | Response) {
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: (request) => answer(new URL(request.url), request),
  })
  cleanup.push(() => server.stop(true))
  return `http://127.0.0.1:${server.port}`
}

async function setup(input: {
  platform: "slack" | "teams"
  workspaceID: string
  senderID: string
  relay: () => Relay.Platform
}) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-relay-"))
  const files = FileStore.memory()
  const identity = IdentityStore.memory()
  const application = await Server.compose(await Config.load({ directory }), {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    secretStore: SecretStore.memory(),
    secretKeyring: { active: "k1", keys: { k1: Buffer.alloc(32, 7).toString("base64") } },
    toolboxes: ToolboxStore.memory(),
    identity,
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: false }),
    runs: Store.memory(),
    channelStore: ChannelStore.memory(),
    publicUrl: "https://chat.example.test",
    model: {
      id: "echo",
      generate: (request, ...rest) => {
        const task = String(request.messages.findLast((message) => message.role === "user")?.content)
        return ScriptedModel.create([{ text: `You said: ${task}` }]).model.generate(request, ...rest)
      },
    },
  })
  const app = application.builder
  await app.settings.update({ ...app.settings.get(), egress: { approvedInternalHosts: ["127.0.0.1"] } })
  const server = Server.listen(application, { port: 0 })
  cleanup.push(
    () => rm(directory, { recursive: true, force: true }),
    () => app.close(),
    () => server.stop(true),
  )
  const url = server.url.origin
  const admin = await adminSession(url, identity)
  const alice = await userSession(url, identity, { email: "alice@example.test" })
  const agent = await admin.client.agent.create(
    AgentSpec.Input.parse({ name: "helper", description: "Helps.", prompt: "Help." }),
  )

  let relay: ReturnType<typeof Relay.create> | undefined
  const front = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (request) => relay!.fetch(request) })
  cleanup.push(() => front.stop(true))
  const relayURL = `http://127.0.0.1:${front.port}`

  const binding = {
    name: input.platform,
    agentID: agent.id,
    workspaceID: input.workspaceID,
    platform: input.platform,
    outboundURL: `${relayURL}/messages`,
    inboundSecret: INBOUND,
    outboundSecret: OUTBOUND,
  }
  const host = input.platform === "slack" ? "slack.com" : "smba.trafficmanager.net"
  const approve = (approved: boolean) =>
    app.settings.update({
      ...app.settings.get(),
      processing: { ...app.settings.get().processing, services: [{ host, location: "US", approved }] },
    })
  const connect = async () => {
    await approve(true)
    const created = await admin.client.channel.create(binding)
    await admin.client.channel.addSender(created.id, { senderID: input.senderID, userID: alice.account.id })
    relay = Relay.create({
      platform: input.relay(),
      serverURL: url,
      channelID: created.id,
      workspaceID: input.workspaceID,
      inboundSecret: INBOUND,
      outboundSecret: OUTBOUND,
      state: path.join(directory, "relay.sqlite"),
    })
    cleanup.push(relay.close)
    return created
  }

  /** Lets the server prepare and send what it owes, until `done`. */
  const settle = async (done: () => boolean) => {
    for (let attempt = 0; attempt < 200 && !done(); attempt++) {
      await application.channels.tick()
      await Bun.sleep(10)
    }
  }

  return { app, admin, alice, binding, approve, connect, relayURL, settle, application }
}

function slackRequest(relayURL: string, body: string, type = "application/json", secret = SIGNING) {
  const timestamp = String(Math.floor(Date.now() / 1000))
  return fetch(`${relayURL}/platform`, {
    method: "POST",
    headers: {
      "content-type": type,
      "x-slack-request-timestamp": timestamp,
      "x-slack-signature": `v0=${createHmac("sha256", secret).update(`v0:${timestamp}:${body}`).digest("hex")}`,
    },
    body,
  })
}

const dm = (user: string, text: string, eventID: string, extra: object = {}) =>
  JSON.stringify({
    type: "event_callback",
    team_id: "T1",
    event_id: eventID,
    event: { type: "message", channel_type: "im", user, channel: "D1", text, ts: "1700000000.000100", ...extra },
  })

describe("Slack relay", () => {
  async function slack() {
    const posted: { channel: string; thread_ts: string; text: string; authorization: string }[] = []
    const api = platformAPI(async (_, request) => {
      posted.push({
        ...((await request.json()) as (typeof posted)[number]),
        authorization: request.headers.get("authorization")!,
      })
      return Response.json({ ok: true, ts: `1700000001.00000${posted.length}` })
    })
    const ctx = await setup({
      platform: "slack",
      workspaceID: "T1",
      senderID: "U1",
      relay: () => SlackRelay.create({ signingSecret: SIGNING, botToken: "xoxb-sandbox", apiURL: api }),
    })
    return { ...ctx, posted }
  }

  test("a connection needs its processing location approved, also after it was made", async () => {
    const ctx = await slack()
    await expect(ctx.admin.client.channel.create(ctx.binding)).rejects.toThrow()
    await ctx.connect()
    await ctx.approve(false)

    expect((await slackRequest(ctx.relayURL, dm("U1", "hello", "Ev1"))).status).toBe(200)
    await ctx.settle(() => false)
    expect(ctx.posted).toHaveLength(0)
    expect((await ctx.alice.client.run.list()).items).toHaveLength(0)
  })

  test("a matched person gets an answer in their thread; anyone else gets nothing", async () => {
    const ctx = await slack()
    await ctx.connect()

    expect((await slackRequest(ctx.relayURL, dm("U-stranger", "hello", "Ev1"))).status).toBe(200)
    await ctx.settle(() => false)
    expect(ctx.posted).toHaveLength(0)

    await slackRequest(ctx.relayURL, dm("U1", "hello <!channel>", "Ev2"))
    await ctx.settle(() => ctx.posted.length > 0)
    expect(ctx.posted).toHaveLength(1)
    expect(ctx.posted[0]).toMatchObject({
      channel: "D1",
      thread_ts: "1700000000.000100",
      authorization: "Bearer xoxb-sandbox",
    })
    expect(ctx.posted[0]!.text).toStartWith("You said: hello &lt;!channel&gt;\nhttps://chat.example.test/?chat=")

    // Slack delivers the same event again; nothing is answered twice.
    await slackRequest(ctx.relayURL, dm("U1", "hello <!channel>", "Ev2"))
    await ctx.settle(() => false)
    expect(ctx.posted).toHaveLength(1)
  })

  test("only signed direct messages are read", async () => {
    const ctx = await slack()
    await ctx.connect()
    expect((await slackRequest(ctx.relayURL, dm("U1", "hello", "Ev1"), "application/json", "wrong")).status).toBe(401)
    await slackRequest(ctx.relayURL, dm("U1", "in a shared channel", "Ev2", { channel_type: "channel" }))
    await slackRequest(ctx.relayURL, dm("U1", "from a bot", "Ev3", { bot_id: "B1" }))
    const challenge = await slackRequest(ctx.relayURL, JSON.stringify({ type: "url_verification", challenge: "abc" }))
    expect(await challenge.json()).toEqual({ challenge: "abc" })
    await ctx.settle(() => false)
    expect((await ctx.alice.client.run.list()).items).toHaveLength(0)
    // The outbound side is signed too.
    expect((await fetch(`${ctx.relayURL}/messages/anything`)).status).toBe(401)
  })

  test("disabling a person here stops their access through Slack", async () => {
    const ctx = await slack()
    await ctx.connect()
    await ctx.admin.client.user.update(ctx.alice.account.id, { disabled: true })
    await slackRequest(ctx.relayURL, dm("U1", "hello", "Ev1"))
    await ctx.settle(() => false)
    expect(ctx.posted).toHaveLength(0)
  })
})

describe("Teams relay", () => {
  async function teams() {
    const pair = await crypto.subtle.generateKey(
      { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
      true,
      ["sign", "verify"],
    )
    const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey)
    const posted: { path: string; authorization: string; text: string }[] = []
    const api: string = platformAPI(async (url, request) => {
      if (url.pathname === "/openid") return Response.json({ jwks_uri: `${api}/keys` })
      if (url.pathname === "/keys") return Response.json({ keys: [{ ...jwk, kid: "k1", endorsements: ["msteams"] }] })
      if (url.pathname === "/token") return Response.json({ access_token: "sandbox-token", expires_in: 3600 })
      posted.push({
        path: url.pathname,
        authorization: request.headers.get("authorization")!,
        text: ((await request.json()) as { text: string }).text,
      })
      return Response.json({ id: `m${posted.length}` })
    })
    const ctx = await setup({
      platform: "teams",
      workspaceID: "tenant-1",
      senderID: "aad-alice",
      relay: () =>
        TeamsRelay.create({
          appID: APP_ID,
          appPassword: "sandbox",
          tenantID: "tenant-1",
          serviceOrigin: api,
          openIDURL: `${api}/openid`,
          tokenURL: `${api}/token`,
        }),
    })

    const activity = async (
      sender: string,
      text: string,
      options: { audience?: string; tenant?: string; conversationType?: string; serviceUrl?: string } = {},
    ) => {
      const serviceUrl = options.serviceUrl ?? `${api}/teams/`
      const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url")
      const signed = `${part({ alg: "RS256", kid: "k1" })}.${part({
        iss: "https://api.botframework.com",
        aud: options.audience ?? APP_ID,
        exp: Math.floor(Date.now() / 1000) + 600,
        serviceurl: serviceUrl,
      })}`
      const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", pair.privateKey, Buffer.from(signed))
      return fetch(`${ctx.relayURL}/platform`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${signed}.${Buffer.from(signature).toString("base64url")}`,
        },
        body: JSON.stringify({
          type: "message",
          id: crypto.randomUUID(),
          channelId: "msteams",
          serviceUrl,
          from: { aadObjectId: sender },
          conversation: {
            id: "a:1@unq.gbl.spaces",
            conversationType: options.conversationType ?? "personal",
            tenantId: options.tenant ?? "tenant-1",
          },
          text,
        }),
      })
    }
    return { ...ctx, posted, activity }
  }

  test("a matched person is answered; others, other tenants and group chats get nothing", async () => {
    const ctx = await teams()
    await ctx.connect()

    expect((await ctx.activity("aad-alice", "hi", { audience: "another-app" })).status).toBe(401)
    expect((await ctx.activity("aad-alice", "hi", { serviceUrl: "https://elsewhere.example/" })).status).toBe(401)
    await ctx.activity("aad-stranger", "hi")
    await ctx.activity("aad-alice", "hi", { tenant: "tenant-2" })
    await ctx.activity("aad-alice", "hi", { conversationType: "groupChat" })
    await ctx.settle(() => false)
    expect(ctx.posted).toHaveLength(0)

    expect((await ctx.activity("aad-alice", "hello")).status).toBe(200)
    await ctx.settle(() => ctx.posted.length > 0)
    expect(ctx.posted).toHaveLength(1)
    expect(ctx.posted[0]).toMatchObject({
      path: "/teams/v3/conversations/a%3A1%40unq.gbl.spaces/activities",
      authorization: "Bearer sandbox-token",
    })
    expect(ctx.posted[0]!.text).toStartWith("You said: hello\n")
  })
})
