import { describe, expect, test } from "bun:test"
import { createHmac } from "node:crypto"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentSpec } from "@xone/contracts/agent-spec"
import { Registry } from "@xone/contracts/registry"
import { Webhook } from "@xone/contracts/webhook"

import { AgentStore } from "../src/agent-store"
import { Builder } from "../src/builder"
import { FileStore } from "../src/file-store"
import { RegistryStore } from "../src/registry-store"
import { WebhookSignature } from "../src/webhook-signature"
import { Webhooks } from "../src/webhooks"
import { adminActor } from "./lib/native"

const item = (input: object) => Registry.Input.parse(input)
const spec = (input: object) => AgentSpec.Input.parse(input)

interface Received {
  method: string
  path: string
  headers: Record<string, string>
  rawBody: string
  payload: Webhook.Payload
}

async function setup(options: { secretName: string; secret: string; targets: (url: string) => Webhook.Target[] }) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-webhooks-"))
  const received: Received[] = []
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const rawBody = await request.text()
      received.push({
        method: request.method,
        path: new URL(request.url).pathname,
        headers: Object.fromEntries(request.headers.entries()),
        rawBody,
        payload: Webhook.Payload.parse(JSON.parse(rawBody)),
      })
      return Response.json({ ok: true })
    },
  })
  const builder = await Builder.create(await Config.load({ directory }), {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    files: FileStore.memory(),
    runs: Store.memory(),
    env: {},
    native: { workspaceDir: path.join(directory, "workspace") },
    model: ScriptedModel.create([]).model,
    webhookTimeoutMs: 2000,
    resolveSecret: (name) => (name === options.secretName ? options.secret : undefined),
  })
  const base = `${server.url.origin}`
  const settings = builder.settings.get()
  const saved = await builder.settings.update({
    ...settings,
    webhooks: { targets: options.targets(base) },
  })
  if ("errors" in saved || "conflict" in saved) throw new Error(JSON.stringify(saved))
  return {
    builder,
    received,
    server,
    async [Symbol.asyncDispose]() {
      await builder.close()
      server.stop(true)
      await rm(directory, { recursive: true, force: true })
    },
  }
}

function expectSigned(request: Received, secret: string) {
  expect(request.method).toBe("POST")
  expect(request.headers["content-type"]).toBe("application/json")
  expect(request.headers["x-xone-event"]).toBe(request.payload.event)
  expect(request.headers["x-webhook-event"]).toBe(request.payload.event)
  const timestamp = request.headers["x-xone-timestamp"]!
  const signature = request.headers["x-xone-signature"]!
  expect(request.headers["x-webhook-timestamp"]).toBe(timestamp)
  expect(request.headers["x-webhook-signature"]).toBe(signature)
  expect(signature).toBe(createHmac("sha256", secret).update(`${timestamp}.${request.rawBody}`).digest("hex"))
  expect(WebhookSignature.verify(secret, timestamp, request.rawBody, signature)).toBe(true)
  expect(WebhookSignature.verify("wrong-secret", timestamp, request.rawBody, signature)).toBe(false)
  expect(WebhookSignature.verify(secret, timestamp, `${request.rawBody} `, signature)).toBe(false)
  expect(request.headers["x-xone-signature-256"]).toBe(`sha256=${signature}`)
  const id = request.headers["webhook-id"]!
  expect(id).toMatch(/^evt_[0-9a-f-]{36}$/)
  expect(request.headers["webhook-timestamp"]).toBe(timestamp)
  expect(timestamp).toMatch(/^\d+$/)
  const key = secret.startsWith("whsec_") ? Buffer.from(secret.slice("whsec_".length), "base64") : secret
  const signed = createHmac("sha256", key).update(`${id}.${timestamp}.${request.rawBody}`).digest("base64")
  expect(request.headers["webhook-signature"]).toBe(`v1,${signed}`)
  expect(JSON.stringify(request.headers)).not.toContain(secret)
  expect(request.rawBody).not.toContain(secret)
}

describe("Builder webhooks", () => {
  test("adds Standard Webhooks headers and leaves the earlier ones as they were", () => {
    const secret = "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw"
    const body = '{"test": 2432232314}'
    const hex = createHmac("sha256", secret).update(`1614265330.${body}`).digest("hex")
    expect(
      Webhooks.headers(
        { id: "ci", url: "https://example.com", secretRef: "S" },
        secret,
        "agent.published",
        body,
        "msg_p5jXN8AQM9LWM0D4loKWxJek",
        "1614265330",
      ),
    ).toEqual({
      "content-type": "application/json",
      accept: "application/json",
      "user-agent": "xone-webhooks/1",
      "X-Xone-Event": "agent.published",
      "X-Xone-Timestamp": "1614265330",
      "X-Xone-Signature": hex,
      "X-Webhook-Event": "agent.published",
      "X-Webhook-Timestamp": "1614265330",
      "X-Webhook-Signature": hex,
      "X-Xone-Signature-256": `sha256=${hex}`,
      "X-Hub-Signature-256": `sha256=${hex}`,
      "X-Trigger-Timestamp": "1614265330",
      "X-Trigger-Signature": hex,
      "X-Xone-Webhook": "ci",
      "webhook-id": "msg_p5jXN8AQM9LWM0D4loKWxJek",
      "webhook-timestamp": "1614265330",
      // The example published with the Standard Webhooks libraries.
      "webhook-signature": "v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=",
    })
  })

  test("a secret that is not whsec_ base64 is the key as written", () => {
    for (const secret of ["plain-secret", "whsec_not base64!", "whsec_", "whsec_abc"])
      expect(WebhookSignature.standard(secret, "evt_1", "1", "{}")).toBe(
        `v1,${createHmac("sha256", secret).update("evt_1.1.{}").digest("base64")}`,
      )
  })

  test("a whsec_ secret signs a delivery with its decoded key", async () => {
    const secret = `whsec_${Buffer.from("0123456789abcdef0123456789abcdef").toString("base64")}`
    await using ctx = await setup({
      secretName: "STANDARD_SECRET",
      secret,
      targets: (url) => [{ url: `${url}/standard`, secretRef: "STANDARD_SECRET" }],
    })
    const created = await ctx.builder.registry.create(item({ kind: "prompt", name: "voice", spec: { body: "One." } }))
    if (!("item" in created)) throw new Error(JSON.stringify(created))
    expect(ctx.received.length).toBeGreaterThan(0)
    ctx.received.forEach((request) => expectSigned(request, secret))
  })

  test("registry publish and label moves send signed facts with item, version, label and hash", async () => {
    const secret = "registry-webhook-signing-secret-0123456789"
    await using ctx = await setup({
      secretName: "REGISTRY_WEBHOOK_SECRET",
      secret,
      targets: (url) => [{ id: "registry-ci", url: `${url}/registry`, secretRef: "REGISTRY_WEBHOOK_SECRET" }],
    })
    const initial = ctx.builder.settings.get()
    await ctx.builder.settings.update({
      ...initial,
      registry: { ...initial.registry, autoPromote: false },
    })
    expect(JSON.stringify(ctx.builder.settings.get())).not.toContain(secret)
    expect(ctx.builder.settings.get().webhooks.targets[0]).toMatchObject({
      url: expect.stringContaining("/registry"),
      secretRef: "REGISTRY_WEBHOOK_SECRET",
    })

    const created = await ctx.builder.registry.create(item({ kind: "prompt", name: "voice", spec: { body: "One." } }))
    if (!("item" in created)) throw new Error(JSON.stringify(created))
    const prompt = created.item
    const second = await ctx.builder.registry.update(
      prompt.id,
      item({ kind: "prompt", name: "voice", spec: { body: "Two." }, changelog: "Rewrite" }),
      adminActor,
    )
    if (!second || "errors" in second) throw new Error(JSON.stringify(second))
    expect(
      await ctx.builder.registry.promote(prompt.id, "production", { version: 1, reason: "Start" }, adminActor),
    ).toMatchObject({ item: { labels: { latest: 2, production: 1 } } })
    expect(
      await ctx.builder.registry.promote(prompt.id, "production", { version: 2, expectedVersion: 1 }, adminActor),
    ).toMatchObject({ item: { labels: { latest: 2, production: 2 } } })
    expect(
      await ctx.builder.registry.promote(
        prompt.id,
        "production",
        { version: 1, expectedVersion: 2, reason: "Roll back" },
        adminActor,
      ),
    ).toMatchObject({ item: { labels: { latest: 2, production: 1 } } })

    const first = (await ctx.builder.registry.version(prompt.id, 1))!
    const secondVersion = (await ctx.builder.registry.version(prompt.id, 2))!
    expect(ctx.received).toHaveLength(5)
    ctx.received.forEach((request) => expectSigned(request, secret))
    expect(ctx.received.map((request) => ({ event: request.payload.event, action: request.payload.action }))).toEqual([
      { event: "registry.published", action: "published" },
      { event: "registry.published", action: "published" },
      { event: "registry.promoted", action: "promoted" },
      { event: "registry.promoted", action: "promoted" },
      { event: "registry.rolled_back", action: "rolled_back" },
    ])
    expect(ctx.received.every((request) => request.path === "/registry")).toBe(true)
    expect(ctx.received[0]!.payload).toMatchObject({
      event: "registry.published",
      type: "registry.published",
      action: "published",
      item: { id: prompt.id, kind: "prompt", name: "voice" },
      itemID: prompt.id,
      kind: "prompt",
      name: "voice",
      version: 1,
      label: "latest",
      hash: first.hash,
    })
    expect(ctx.received[1]!.payload).toMatchObject({
      event: "registry.published",
      action: "published",
      item: { id: prompt.id, kind: "prompt", name: "voice" },
      itemID: prompt.id,
      version: 2,
      label: "latest",
      hash: secondVersion.hash,
      actor: adminActor.id,
    })
    expect(ctx.received[2]!.payload).toMatchObject({
      event: "registry.promoted",
      action: "promoted",
      item: { id: prompt.id, kind: "prompt", name: "voice" },
      itemID: prompt.id,
      version: 1,
      label: "production",
      hash: first.hash,
      actor: adminActor.id,
      reason: "Start",
    })
    expect(ctx.received[2]!.payload.from).toBeUndefined()
    expect(ctx.received[3]!.payload).toMatchObject({
      event: "registry.promoted",
      action: "promoted",
      item: { id: prompt.id, kind: "prompt", name: "voice" },
      itemID: prompt.id,
      version: 2,
      label: "production",
      hash: secondVersion.hash,
      actor: adminActor.id,
      from: 1,
    })
    expect(ctx.received[4]!.payload).toMatchObject({
      event: "registry.rolled_back",
      action: "rolled_back",
      item: { id: prompt.id, kind: "prompt", name: "voice" },
      itemID: prompt.id,
      version: 1,
      label: "production",
      hash: first.hash,
      actor: adminActor.id,
      from: 2,
      reason: "Roll back",
    })
    expect(JSON.stringify(ctx.received.map((request) => request.payload))).not.toContain(secret)
  })

  test("agent publish and label moves send signed facts and honor target event filters", async () => {
    const secret = "agent-webhook-signing-secret-0123456789"
    await using ctx = await setup({
      secretName: "AGENT_WEBHOOK_SECRET",
      secret,
      targets: (url) => [
        { id: "agent-ci", url: `${url}/agent`, secretRef: "AGENT_WEBHOOK_SECRET" },
        {
          id: "agent-moves",
          url: `${url}/moves`,
          secretRef: "AGENT_WEBHOOK_SECRET",
          events: ["promoted", "rolled_back"],
        },
      ],
    })
    const initial = ctx.builder.settings.get()
    await ctx.builder.settings.update({
      ...initial,
      registry: { ...initial.registry, autoPromote: false },
    })
    const created = await ctx.builder.agents.create(spec({ name: "writer", prompt: "First." }), adminActor)
    if (!("spec" in created)) throw new Error(JSON.stringify(created))
    const writer = created.spec
    expect(
      await ctx.builder.agents.update(writer.id, spec({ name: "writer", prompt: "Second." }), adminActor),
    ).toMatchObject({ spec: { prompt: "Second." } })
    expect(await ctx.builder.agents.promote(writer.id, "production", { version: 1 }, adminActor)).toEqual({
      label: "production",
      version: 1,
    })
    expect(await ctx.builder.agents.promote(writer.id, "production", { version: 2 }, adminActor)).toEqual({
      label: "production",
      version: 2,
    })
    expect(
      await ctx.builder.agents.promote(writer.id, "production", { version: 1, reason: "Roll back" }, adminActor),
    ).toEqual({ label: "production", version: 1 })

    const first = (await ctx.builder.agents.version(writer.id, 1))!
    const secondVersion = (await ctx.builder.agents.version(writer.id, 2))!
    expect(ctx.received).toHaveLength(8)
    ctx.received.forEach((request) => expectSigned(request, secret))
    const deliveries = (path: string) => ctx.received.filter((request) => request.path === path)
    expect(
      deliveries("/agent").map((request) => ({
        event: request.payload.event,
        action: request.payload.action,
      })),
    ).toEqual([
      { event: "agent.published", action: "published" },
      { event: "agent.published", action: "published" },
      { event: "agent.promoted", action: "promoted" },
      { event: "agent.promoted", action: "promoted" },
      { event: "agent.rolled_back", action: "rolled_back" },
    ])
    expect(
      deliveries("/moves").map((request) => ({
        event: request.payload.event,
        action: request.payload.action,
      })),
    ).toEqual([
      { event: "agent.promoted", action: "promoted" },
      { event: "agent.promoted", action: "promoted" },
      { event: "agent.rolled_back", action: "rolled_back" },
    ])
    const agent = deliveries("/agent")
    const moves = deliveries("/moves")
    expect(agent[0]!.payload).toMatchObject({
      event: "agent.published",
      item: { id: writer.id, kind: "agent", name: "writer" },
      itemID: writer.id,
      kind: "agent",
      name: "writer",
      version: 1,
      label: "latest",
      hash: first.hash,
      actor: adminActor.id,
    })
    expect(agent[1]!.payload).toMatchObject({
      event: "agent.published",
      item: { id: writer.id, kind: "agent", name: "writer" },
      itemID: writer.id,
      version: 2,
      label: "latest",
      hash: secondVersion.hash,
      actor: adminActor.id,
    })
    expect(agent[2]!.payload).toMatchObject({
      event: "agent.promoted",
      item: { id: writer.id, kind: "agent", name: "writer" },
      itemID: writer.id,
      version: 1,
      label: "production",
      hash: first.hash,
      actor: adminActor.id,
    })
    expect(agent[3]!.payload).toMatchObject({
      event: "agent.promoted",
      item: { id: writer.id, kind: "agent", name: "writer" },
      itemID: writer.id,
      version: 2,
      label: "production",
      hash: secondVersion.hash,
      actor: adminActor.id,
      from: 1,
    })
    expect(agent[4]!.payload).toMatchObject({
      event: "agent.rolled_back",
      item: { id: writer.id, kind: "agent", name: "writer" },
      itemID: writer.id,
      version: 1,
      label: "production",
      hash: first.hash,
      actor: adminActor.id,
      from: 2,
      reason: "Roll back",
    })
    // Every target of one event gets its ID, and every event its own.
    expect(moves.map((request) => request.headers["webhook-id"])).toEqual(
      agent.slice(2).map((request) => request.headers["webhook-id"]),
    )
    expect(new Set(agent.map((request) => request.headers["webhook-id"])).size).toBe(agent.length)
    expect(moves[0]!.payload).toEqual(agent[2]!.payload)
    expect(moves[1]!.payload).toEqual(agent[3]!.payload)
    expect(moves[2]!.payload).toEqual(agent[4]!.payload)
    expect(JSON.stringify(ctx.builder.settings.get())).not.toContain(secret)
  })
})
