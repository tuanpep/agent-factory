/**
 * AGE-29: one messaging channel, driven as a sandbox: signed events in over the real route, and a real local HTTP
 * server that takes, looks up and refuses messages. Every case runs on the memory and the PostgreSQL stores.
 */
import { afterEach, describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import type { Model } from "@xone/agent/model"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { PostgresStore } from "@xone/agent/store/postgres"
import { AgentStore } from "@xone/builder/agent-store"
import { Artifacts } from "@xone/builder/artifacts"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { HttpChannel } from "@xone/builder/channel/http"
import { ChannelStore } from "@xone/builder/channel-store"
import { PostgresChannelStore } from "@xone/builder/channel-store/postgres"
import { Channels } from "@xone/builder/channels"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { RegistryStore } from "@xone/builder/registry-store"
import { SecretStore } from "@xone/builder/secret-store"
import { ToolboxStore } from "@xone/builder/toolbox-store"
import { TriggerSignature } from "@xone/builder/trigger-signature"
import { AgentSpec } from "@xone/contracts/agent-spec"
import { Channel } from "@xone/contracts/channel"
import { Client } from "@xone/contracts/client"
import { Id } from "@xone/contracts/id"
import { Toolbox } from "@xone/contracts/toolbox"

import { tmpDatabase, url as postgres } from "../../../packages/agent/test/lib/postgres"
import { Server } from "../src/server"
import { adminSession, userSession } from "./lib/client"

if (!postgres) console.log("Skipping the PostgreSQL channel tests: XONE_TEST_DATABASE_URL is not set")

const TOOL = "tickets_create_ticket"
const INBOUND = "inbound-signing-key-used-by-the-sandbox-only"
const OUTBOUND = "outbound-signing-key-used-by-the-sandbox-only"
const CHAT = "https://chat.example.test"
const MINUTE = 60_000

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  // Newest first: the server stops before its database goes.
  for (const stop of cleanup.splice(0).reverse()) await stop()
})

const adapters = {
  memory: async () => ({ runs: Store.memory(), channels: ChannelStore.memory() }),
  postgres: async () => {
    const database = await tmpDatabase()
    const runs = await PostgresStore.open(database.url)
    const channels = await PostgresChannelStore.open(database.url)
    cleanup.push(
      () => database[Symbol.asyncDispose](),
      () => Promise.all([runs.close(), channels.close()]),
    )
    return { runs, channels }
  },
}

/** Counts ticket writes. */
function ticketService() {
  const writes: unknown[] = []
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      writes.push(await request.json())
      return Response.json({ id: "TICKET-1" })
    },
  })
  cleanup.push(() => server.stop(true))
  return { url: `http://127.0.0.1:${server.port}`, writes }
}

/**
 * The channel's side. `ok` takes a message once per key; `silent` takes it and never answers; `down` takes nothing and
 * fails every request.
 */
function sandbox() {
  const messages: Channel.Message[] = []
  const requests: string[] = []
  const release = Promise.withResolvers<void>()
  const state = { mode: "ok" as "ok" | "silent" | "down" }
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const url = new URL(request.url)
      const body = await request.text()
      const signed = request.method === "POST" ? body : decodeURIComponent(url.pathname.split("/").at(-1)!)
      const timestamp = request.headers.get(Channel.TIMESTAMP_HEADER) ?? ""
      const signature = request.headers.get(Channel.SIGNATURE_HEADER) ?? ""
      if (!TriggerSignature.verify(OUTBOUND, timestamp, signed, signature)) return new Response(null, { status: 401 })
      requests.push(request.method)
      if (state.mode === "down") return new Response(null, { status: 503 })
      if (request.method === "GET") {
        const found = messages.find((message) => message.key === signed)
        return found
          ? Response.json({ key: found.key, reference: `ref-${messages.indexOf(found)}` })
          : new Response(null, { status: 404 })
      }
      const message = Channel.Message.parse(JSON.parse(body))
      if (!messages.some((entry) => entry.key === message.key)) messages.push(message)
      if (state.mode === "silent") await release.promise
      return Response.json({ key: message.key, reference: `ref-${messages.length - 1}` })
    },
  })
  cleanup.push(() => {
    release.resolve()
    server.stop(true)
  })
  const posts = () => requests.filter((method) => method === "POST").length
  return { url: `http://127.0.0.1:${server.port}/messages`, messages, requests, posts, state }
}

/** `ticket 7` files a ticket with that amount, which asks for approval; anything else is answered. */
function model(): Model.Info {
  return {
    id: "by-task",
    async generate(request, ...rest) {
      const last = request.messages.at(-1)
      const task = String(request.messages.findLast((message) => message.role === "user")?.content)
      const amount = /ticket (\d+)/.exec(task)?.[1]
      const reply: ScriptedModel.Reply =
        last?.role === "tool"
          ? { text: "Done." }
          : amount !== undefined && request.tools?.some((tool) => tool.name === TOOL)
            ? { calls: [{ name: TOOL, arguments: { amount: Number(amount) } }] }
            : { text: `You said: ${task}` }
      return ScriptedModel.create([reply]).model.generate(request, ...rest)
    },
  }
}

interface Options {
  approvals?: Channel.Approvals
  /** Wraps the channel store, to stop this process at a chosen write. */
  wrap?: (store: ChannelStore.Store) => ChannelStore.Store
}

async function setup(adapter: keyof typeof adapters, options: Options = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-channel-"))
  const config = await Config.load({ directory })
  const files = FileStore.memory()
  const identity = IdentityStore.memory()
  const stores = await adapters[adapter]()
  const channelStore = options.wrap?.(stores.channels) ?? stores.channels
  const application = await Server.compose(config, {
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    secretStore: SecretStore.memory(),
    secretKeyring: { active: "k1", keys: { k1: Buffer.alloc(32, 7).toString("base64") } },
    toolboxes: ToolboxStore.memory(),
    identity,
    files,
    artifacts: Artifacts.create({ store: ArtifactStore.memory(), files, writes: false }),
    runs: stores.runs,
    channelStore,
    publicUrl: CHAT,
    model: model(),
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
  const bob = await userSession(url, identity, { email: "bob@example.test" })
  const tickets = ticketService()
  const channel = sandbox()

  const toolbox = await admin.client.toolbox.create(
    Toolbox.Input.parse({
      name: "tickets",
      prefix: "tickets",
      sources: [
        {
          type: "api",
          id: "tickets-api",
          name: "Tickets API",
          baseUrl: tickets.url,
          allowHosts: ["127.0.0.1"],
          limits: { timeoutMs: 500, maxRequestBytes: 4096, maxResponseBytes: 2000, rateLimitPerMinute: 0 },
          operations: [
            {
              name: "create_ticket",
              description: "Create one ticket.",
              method: "POST",
              path: "/tickets",
              fixed: { query: {} },
              parameters: {
                type: "object",
                additionalProperties: false,
                required: ["amount"],
                properties: { amount: { type: "number" } },
              },
              response: { select: ["id"], maxBytes: 2000 },
              risk: "write",
            },
          ],
        },
      ],
    }),
  )
  const published = await admin.client.toolbox.publish(toolbox.id, {})
  await app.settings.update({ ...app.settings.get(), permission: { [TOOL]: "ask" } })
  const agent = await admin.client.agent.create(
    AgentSpec.Input.parse({
      name: "clerk",
      description: "Files tickets.",
      prompt: "You file tickets.",
      tools: [{ toolbox: toolbox.id, version: published.publishedVersion! }],
    }),
  )
  const binding = await admin.client.channel.create({
    name: "Support",
    agentID: agent.id,
    workspaceID: "W1",
    outboundURL: channel.url,
    inboundSecret: INBOUND,
    outboundSecret: OUTBOUND,
    approvals: options.approvals ?? "actions",
  })
  await admin.client.channel.addSender(binding.id, { senderID: "U-alice", userID: alice.account.id })
  await admin.client.channel.addSender(binding.id, { senderID: "U-bob", userID: bob.account.id })

  /** Another process over the same stores, whose clock a test moves past backoffs, leases and expiries. */
  const clock = { offset: 0 }
  const worker = () =>
    Channels.create({
      store: channelStore,
      builder: app,
      port: HttpChannel.create({ approvedInternalHosts: () => ["127.0.0.1"], timeoutMs: 200 }),
      box: application.secretBox,
      audit: application.audit,
      rateLimit: application.rateLimit,
      actor: async (userID) => {
        const account = await identity.user(userID)
        return account && !account.disabled
          ? { id: account.id as never, email: account.email, name: account.name, role: account.role }
          : undefined
      },
      chatURL: CHAT,
      now: () => Date.now() + clock.offset,
    })
  const work = worker()

  /** A signed event as the channel sends it. */
  async function post(
    event: object,
    signing: { secret?: string; age?: number; channelID?: string; body?: string } = {},
  ) {
    const body = JSON.stringify(event)
    const timestamp = String(Math.floor((Date.now() - (signing.age ?? 0)) / 1000))
    const response = await fetch(`${url}/api/channels/${signing.channelID ?? binding.id}/events`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        [Channel.TIMESTAMP_HEADER]: timestamp,
        [Channel.SIGNATURE_HEADER]: TriggerSignature.sign(signing.secret ?? INBOUND, timestamp, body),
      },
      body: signing.body ?? body,
    })
    return { status: response.status, ...((await response.json()) as { status?: string }), http: response.status }
  }
  const message = (eventID: string, text: string, extra: object = {}) => ({
    type: "message",
    eventID,
    workspaceID: "W1",
    threadID: "T1",
    senderID: "U-alice",
    text,
    ...extra,
  })
  const action = (eventID: string, actionID: string, extra: object = {}) => ({
    type: "action",
    eventID,
    workspaceID: "W1",
    threadID: "T1",
    senderID: "U-alice",
    actionID,
    ...extra,
  })

  /** Ticks until the channel holds `count` messages. */
  async function received(count: number, using = work) {
    for (let attempt = 0; attempt < 300; attempt++) {
      await using.tick()
      if (channel.messages.length >= count) return channel.messages
      await Bun.sleep(10)
    }
    throw new Error(`The channel got ${channel.messages.length} of ${count} messages`)
  }

  /** Alice asks for a ticket and the channel is told an approval is pending. */
  async function pending(eventID = "E1") {
    expect((await post(message(eventID, "ticket 7"))).status).toBe("accepted")
    const [asked] = await received(1)
    const [wait] = await alice.client.wait.list()
    const actionID = (intent: Channel.Intent) => asked!.actions!.find((entry) => entry.intent === intent)!.id
    return { asked: asked!, wait: wait!, actionID }
  }

  const sessionOf = async (client: Client.Client) => (await client.run.list())[0]!.sessionID!

  return {
    ...{ url, app, application, admin, alice, bob, tickets, channel, binding, agent, stores, channelStore },
    ...{ clock, work, worker, post, message, action, received, pending, sessionOf },
  }
}

async function waitFor<T>(read: () => Promise<T | undefined | false>): Promise<T> {
  for (let attempt = 0; attempt < 500; attempt++) {
    const found = await read()
    if (found) return found
    await Bun.sleep(10)
  }
  throw new Error("Timed out")
}

for (const adapter of Object.keys(adapters) as (keyof typeof adapters)[]) {
  describe.skipIf(adapter === "postgres" && !postgres)(`messaging channel (${adapter})`, () => {
    test("duplicate inbound events produce one run, and the thread continues one Chat session", async () => {
      const ctx = await setup(adapter)

      const together = await Promise.all([1, 2, 3].map(() => ctx.post(ctx.message("E1", "hello"))))
      expect(together.map((entry) => entry.status).toSorted()).toEqual(["accepted", "duplicate", "duplicate"])
      await ctx.received(1)
      expect((await ctx.post(ctx.message("E1", "hello"))).status).toBe("duplicate")
      // The same event ID for something else starts nothing either.
      expect((await ctx.post(ctx.message("E1", "other words"))).status).toBe("ignored")
      expect(await ctx.alice.client.run.list()).toHaveLength(1)

      await ctx.post(ctx.message("E2", "again"))
      const messages = await ctx.received(2)
      const sessionID = await ctx.sessionOf(ctx.alice.client)
      expect(await ctx.alice.client.run.list()).toHaveLength(2)
      expect(new Set((await ctx.alice.client.run.list()).map((run) => run.sessionID))).toEqual(new Set([sessionID]))
      expect((await ctx.alice.client.session.list()).items).toHaveLength(1)
      expect(messages.map((entry) => [entry.threadID, entry.text, entry.link])).toEqual([
        ["T1", "You said: hello", `${CHAT}/?chat=${sessionID}`],
        ["T1", "You said: again", `${CHAT}/?chat=${sessionID}`],
      ])
      await ctx.work.tick()
      expect(ctx.channel.posts()).toBe(2)
    })

    test("a process that stops between storing the run and recording it starts no second run", async () => {
      let fail = true
      const ctx = await setup(adapter, {
        wrap: (store) => ({
          ...store,
          saveEvent: async (event) => {
            if (event.state === "dispatched" && fail) {
              fail = false
              throw new Error("the process stopped here")
            }
            await store.saveEvent(event)
          },
        }),
      })

      expect((await ctx.post(ctx.message("E1", "hello"))).status).toBe("accepted")
      expect(fail).toBe(false)
      expect((await ctx.post(ctx.message("E1", "hello"))).status).toBe("duplicate")
      await ctx.received(1)

      expect(await ctx.alice.client.run.list()).toHaveLength(1)
      expect(ctx.channel.messages.map((entry) => entry.text)).toEqual(["You said: hello"])
    })

    test("forged and stale requests are refused before anything is stored", async () => {
      const ctx = await setup(adapter)
      const event = ctx.message("E1", "hello")

      expect((await ctx.post(event, { secret: "x".repeat(40) })).http).toBe(404)
      expect((await ctx.post(event, { age: 10 * MINUTE })).http).toBe(404)
      expect((await ctx.post(event, { age: -10 * MINUTE })).http).toBe(404)
      expect((await ctx.post(event, { body: JSON.stringify({ ...event, text: "ticket 1" }) })).http).toBe(404)
      expect((await ctx.post(event, { channelID: Id.create("channel") })).http).toBe(404)
      expect(await ctx.channelStore.event({ bindingID: ctx.binding.id, workspaceID: "W1", eventID: "E1" })).toBe(
        undefined,
      )
      expect((await ctx.post({ ...event, workspaceID: "W2" })).status).toBe("ignored")

      // The event ID was not used up by any of them.
      expect((await ctx.post(event)).status).toBe("accepted")
      await ctx.received(1)
      expect(await ctx.alice.client.run.list()).toHaveLength(1)
    })

    test("an unmapped sender gets nothing, and neither does another user in someone's thread", async () => {
      const ctx = await setup(adapter)

      const stranger = ctx.message("E1", "hello", { senderID: "U-eve" })
      expect((await ctx.post(stranger)).status).toBe("ignored")
      await ctx.work.tick()
      expect(await ctx.admin.client.run.list()).toHaveLength(0)
      expect(ctx.channel.requests).toEqual([])
      // Mapping the sender later does not revive the message.
      await ctx.admin.client.channel.addSender(ctx.binding.id, { senderID: "U-eve", userID: ctx.bob.account.id })
      expect((await ctx.post(stranger)).status).toBe("ignored")

      await ctx.post(ctx.message("E2", "mine"))
      await ctx.received(1)
      expect((await ctx.post(ctx.message("E3", "me too", { senderID: "U-bob" }))).status).toBe("ignored")
      await ctx.work.tick()
      expect(await ctx.admin.client.run.list()).toHaveLength(1)
      expect(ctx.channel.messages).toHaveLength(1)
    })

    test("only the bound sender, thread and request can use an action, once", async () => {
      const ctx = await setup(adapter)
      const { asked, wait, actionID } = await ctx.pending()
      expect(asked.actions!.map((entry) => entry.intent)).toEqual(["once", "reject"])
      expect(asked.text).toContain('"amount":7')
      expect(wait).toMatchObject({ kind: "approval", status: "pending" })
      const once = actionID("once")
      const other = await ctx.admin.client.channel.create({
        name: "Other",
        agentID: ctx.agent.id,
        workspaceID: "W1",
        outboundURL: ctx.channel.url,
        inboundSecret: INBOUND,
        outboundSecret: OUTBOUND,
      })
      await ctx.admin.client.channel.addSender(other.id, { senderID: "U-alice", userID: ctx.alice.account.id })

      const refused = [
        await ctx.post(ctx.action("A1", once, { senderID: "U-bob" })),
        await ctx.post(ctx.action("A2", once, { senderID: "U-eve" })),
        await ctx.post(ctx.action("A3", once, { threadID: "T2" })),
        await ctx.post(ctx.action("A4", once, { workspaceID: "W2" })),
        await ctx.post(ctx.action("A5", Id.create("channelAction"))),
        await ctx.post(ctx.action("A6", once), { channelID: other.id }),
      ]
      expect(refused.map((entry) => entry.status)).toEqual(Array(6).fill("ignored"))
      expect((await ctx.post(ctx.action("A7", once), { secret: "y".repeat(40) })).http).toBe(404)
      expect((await ctx.post(ctx.action("A8", once), { age: 10 * MINUTE })).http).toBe(404)
      // The request is as it was, and Chat still shows it to its user.
      expect(await ctx.alice.client.wait.list()).toEqual([wait])
      expect(ctx.tickets.writes).toEqual([])

      expect((await ctx.post(ctx.action("A9", once))).status).toBe("accepted")
      await ctx.received(2)
      expect((await ctx.alice.client.wait.get(wait.id)).decision).toMatchObject({
        action: "once",
        by: ctx.alice.account.id,
      })
      expect((await ctx.post(ctx.action("A9", once))).status).toBe("duplicate")
      expect((await ctx.post(ctx.action("A10", once))).status).toBe("ignored")
      expect((await ctx.post(ctx.action("A11", actionID("reject")))).status).toBe("ignored")
      expect(ctx.tickets.writes).toEqual([{ amount: 7 }])
      expect(ctx.channel.messages[1]!.text).toBe("Done.")
    })

    test("an expired action, a removed mapping and a disabled user resolve nothing", async () => {
      const ctx = await setup(adapter)
      const { wait, actionID } = await ctx.pending()
      const act = async (eventID: string) => {
        const body = JSON.stringify(ctx.action(eventID, actionID("once")))
        const timestamp = String(Math.floor((Date.now() + ctx.clock.offset) / 1000))
        const signature = TriggerSignature.sign(INBOUND, timestamp, body)
        return ctx.work.receive(ctx.binding.id, { timestamp, signature, rawBody: body })
      }

      ctx.clock.offset = 16 * MINUTE
      expect(await act("A1")).toEqual({ status: "ignored" })
      ctx.clock.offset = 0
      await ctx.admin.client.channel.removeSender(ctx.binding.id, "U-alice")
      expect(await act("A2")).toEqual({ status: "ignored" })
      await ctx.admin.client.channel.addSender(ctx.binding.id, { senderID: "U-alice", userID: ctx.bob.account.id })
      expect(await act("A3")).toEqual({ status: "ignored" })

      expect(await ctx.alice.client.wait.list()).toEqual([wait])
      expect(ctx.tickets.writes).toEqual([])
    })

    test("a binding without actions answers with a Chat link and never approves", async () => {
      const ctx = await setup(adapter, { approvals: "link" })
      await ctx.post(ctx.message("E1", "ticket 7"))
      const [asked] = await ctx.received(1)
      const sessionID = await ctx.sessionOf(ctx.alice.client)
      expect(asked!.actions).toBeUndefined()
      expect(asked!.link).toBe(`${CHAT}/?chat=${sessionID}`)
      expect(asked!.text).not.toContain("amount")
      // A "yes" typed into the thread is a message for later, not an approval.
      await ctx.post(ctx.message("E2", "yes, approve it"))
      ctx.clock.offset = MINUTE
      await ctx.work.tick()
      const [wait] = await ctx.alice.client.wait.list()
      expect(wait).toMatchObject({ status: "pending" })
      expect(ctx.tickets.writes).toEqual([])
      expect(await ctx.alice.client.run.list()).toHaveLength(1)

      await ctx.alice.client.wait.reply(wait!.id, { action: "once" })
      // The held message then runs in the same conversation.
      const messages = await ctx.received(3)
      expect(messages.slice(1).map((entry) => entry.text)).toEqual(["Done.", "You said: yes, approve it"])
      expect(ctx.tickets.writes).toEqual([{ amount: 7 }])
    })

    test("a delivery the channel took without acknowledging is looked up, not sent again", async () => {
      const ctx = await setup(adapter)
      ctx.channel.state.mode = "silent"
      await ctx.post(ctx.message("E1", "hello"))
      await ctx.received(1)
      const [unsure] = await ctx.channelStore.deliveries(ctx.binding.id)
      expect(unsure).toMatchObject({ state: "unconfirmed", attempts: 1 })

      ctx.channel.state.mode = "ok"
      ctx.clock.offset = MINUTE
      await ctx.work.tick()

      expect(ctx.channel.requests).toEqual(["POST", "GET"])
      expect((await ctx.channelStore.deliveries(ctx.binding.id))[0]).toMatchObject({
        state: "delivered",
        reference: "ref-0",
      })
    })

    test("a process that stops before recording the acknowledgement looks the delivery up first", async () => {
      let fail = true
      const ctx = await setup(adapter, {
        wrap: (store) => ({
          ...store,
          saveDelivery: async (delivery) => {
            if (delivery.state === "delivered" && fail) {
              fail = false
              throw new Error("the process stopped here")
            }
            return store.saveDelivery(delivery)
          },
        }),
      })
      await ctx.post(ctx.message("E1", "hello"))
      await ctx.received(1)
      expect((await ctx.channelStore.deliveries(ctx.binding.id))[0]).toMatchObject({ state: "sending" })
      // While the first sender may still be alive, nobody else touches it.
      await ctx.worker().tick()
      expect(ctx.channel.requests).toEqual(["POST"])

      ctx.clock.offset = MINUTE
      await ctx.worker().tick()

      expect(ctx.channel.requests).toEqual(["POST", "GET"])
      expect((await ctx.channelStore.deliveries(ctx.binding.id))[0]).toMatchObject({ state: "delivered" })
    })

    test("an outage during an approval keeps the wait, and the reply is sent once when the channel is back", async () => {
      const ctx = await setup(adapter)
      ctx.channel.state.mode = "down"
      await ctx.post(ctx.message("E1", "ticket 7"))
      await waitFor(async () => (await ctx.alice.client.wait.list()).length > 0)
      const [wait] = await ctx.alice.client.wait.list()
      for (const minutes of [0, 1, 7]) {
        ctx.clock.offset = minutes * MINUTE
        await ctx.work.tick()
      }
      expect(ctx.channel.messages).toEqual([])
      // Nothing is sent again while the channel cannot say what it holds.
      expect(ctx.channel.requests).toEqual(["POST", "GET", "GET"])
      expect(await ctx.alice.client.wait.list()).toEqual([wait!])
      expect(ctx.tickets.writes).toEqual([])

      ctx.channel.state.mode = "ok"
      ctx.clock.offset = 14 * MINUTE
      const [asked] = await ctx.received(1)
      expect(ctx.channel.requests.slice(3)).toEqual(["GET", "POST"])
      expect((await ctx.post(ctx.action("A1", asked!.actions![0]!.id))).status).toBe("accepted")
      await ctx.received(2)
      expect(ctx.tickets.writes).toEqual([{ amount: 7 }])
    })

    test("disabling the binding stops traffic while Chat resumes the original session", async () => {
      const ctx = await setup(adapter)
      const { wait, actionID } = await ctx.pending()
      const sessionID = await ctx.sessionOf(ctx.alice.client)

      expect((await ctx.admin.client.channel.disable(ctx.binding.id)).disabledAt).not.toBeNull()
      expect((await ctx.post(ctx.message("E2", "hello"))).http).toBe(404)
      expect((await ctx.post(ctx.action("A1", actionID("once")))).http).toBe(404)
      expect(await ctx.alice.client.wait.list()).toEqual([wait])

      await ctx.alice.client.wait.reply(wait.id, { action: "once" })
      await waitFor(async () => (await ctx.alice.client.run.list())[0]!.status === "completed")
      const followUp = await ctx.alice.client.run.create({ sessionID, task: "and now?" })
      await waitFor(async () => (await ctx.alice.client.run.get(followUp.id)).status === "completed")
      ctx.clock.offset = MINUTE
      await ctx.work.tick()

      expect(ctx.tickets.writes).toEqual([{ amount: 7 }])
      expect(ctx.channel.messages).toHaveLength(1)
      expect((await ctx.alice.client.session.get(sessionID)).runs).toHaveLength(2)
    })

    test("only admins manage channels, and no response, record or export carries a signing secret", async () => {
      const ctx = await setup(adapter)
      await ctx.pending()
      const forbidden = (promise: Promise<unknown>) =>
        promise.then(
          () => 200,
          (cause: unknown) => (cause instanceof Client.Error ? cause.status : Promise.reject(cause)),
        )
      expect(await forbidden(ctx.alice.client.channel.list())).toBe(403)
      expect(
        await forbidden(
          ctx.alice.client.channel.addSender(ctx.binding.id, { senderID: "U-x", userID: ctx.alice.account.id }),
        ),
      ).toBe(403)

      const shown = JSON.stringify([
        ctx.binding,
        await ctx.admin.client.channel.list(),
        await ctx.admin.client.channel.senders(ctx.binding.id),
        await ctx.admin.client.audit.config(),
        await ctx.channelStore.binding(ctx.binding.id),
        await ctx.channelStore.deliveries(ctx.binding.id),
        ctx.channel.messages,
      ])
      expect(shown).not.toContain(INBOUND)
      expect(shown).not.toContain(OUTBOUND)
      expect(shown).toContain("config.channel.sender_added")
    })
  })
}
