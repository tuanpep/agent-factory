import { SQL } from "bun"
import { describe, expect, setSystemTime, test } from "bun:test"
import { createHmac } from "node:crypto"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import type { Model } from "@xone/agent/model"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { Migrations } from "@xone/agent/store/migrations"
import { AgentSpec } from "@xone/contracts/agent-spec"
import { Id } from "@xone/contracts/id"

import { tmpDatabase } from "../../agent/test/lib/postgres"
import { AgentStore } from "../src/agent-store"
import { Builder } from "../src/builder"
import { FileStore } from "../src/file-store"
import { RegistryStore } from "../src/registry-store"
import { TriggerStore } from "../src/trigger-store"
import { PostgresTriggerStore } from "../src/trigger-store/postgres"
import { adminActor } from "./lib/native"

const url = process.env.XONE_TEST_DATABASE_URL

async function setup(
  options: {
    agents?: AgentStore.Store
    triggers?: TriggerStore.Store
    script?: ScriptedModel.Reply[]
    model?: Model.Info
    runs?: Store.Store
    agentID?: string
    authorizeRunAs?: (actorID: string, runAs: string) => Promise<string | undefined>
  } = {},
) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-triggers-"))
  const config = await Config.load({ directory })
  const agents = options.agents ?? AgentStore.memory()
  const triggers = options.triggers ?? TriggerStore.memory()
  const runs = options.runs ?? Store.memory()
  const scripted = ScriptedModel.create(options.script ?? [])
  const builder = await Builder.create(config, {
    newInstallMode: "observe",
    agents,
    registry: RegistryStore.memory(),
    files: FileStore.memory(),
    runs,
    triggers,
    native: { workspaceDir: path.join(directory, "workspace") },
    model: options.model ?? scripted.model,
    ...(options.authorizeRunAs ? { authorizeRunAs: options.authorizeRunAs } : {}),
  })
  let agentID = options.agentID
  if (agentID === undefined) {
    const saved = await builder.agents.create(AgentSpec.Input.parse({ name: "assistant" }), adminActor)
    if (!("spec" in saved)) throw new Error(JSON.stringify(saved))
    agentID = saved.spec.id
  }
  return {
    builder,
    agents,
    triggers,
    runs,
    agentID,
    async [Symbol.asyncDispose]() {
      await builder.close()
      await rm(directory, { recursive: true, force: true })
    },
  }
}

const runAs = adminActor.id

function created(result: Builder.SavedTrigger | undefined) {
  if (!result || !("trigger" in result)) throw new Error(JSON.stringify(result))
  return result
}

describe("Builder triggers", () => {
  test("creates, updates, lists and removes triggers, returning a webhook secret only once", async () => {
    await using ctx = await setup()
    const createdCron = created(
      await ctx.builder.triggers.create(
        ctx.agentID,
        { kind: "cron", schedule: "0 9 * * *", taskTemplate: "Morning check", runAs },
        adminActor,
      ),
    )
    expect(createdCron.secret).toBeUndefined()
    expect(createdCron.trigger).toMatchObject({ agentID: ctx.agentID, kind: "cron", schedule: "0 9 * * *" })

    const createdWebhook = created(
      await ctx.builder.triggers.create(
        ctx.agentID,
        { kind: "webhook", taskTemplate: "Order {{ order.id }}", runAs },
        adminActor,
      ),
    )
    expect(createdWebhook.secret).toStartWith("xwh_")
    const listed = await ctx.builder.triggers.list(ctx.agentID)
    expect(listed).toHaveLength(2)
    expect(JSON.stringify(listed)).not.toContain(createdWebhook.secret!)

    const updated = created(
      await ctx.builder.triggers.update(
        ctx.agentID,
        createdWebhook.trigger.id,
        { kind: "webhook", taskTemplate: "Order {{ order.id }} for {{ customer }}", runAs },
        adminActor,
      ),
    )
    expect(updated.secret).toBeUndefined()
    expect(updated.trigger.taskTemplate).toBe("Order {{ order.id }} for {{ customer }}")

    const rotated = created(await ctx.builder.triggers.rotateSecret(ctx.agentID, createdWebhook.trigger.id, adminActor))
    expect(rotated.secret).toStartWith("xwh_")
    expect(rotated.secret).not.toBe(createdWebhook.secret)

    expect(await ctx.builder.triggers.remove(ctx.agentID, createdCron.trigger.id, adminActor)).toBe(true)
    expect(await ctx.builder.triggers.remove(ctx.agentID, createdCron.trigger.id, adminActor)).toBe(false)
    expect(await ctx.builder.triggers.list(ctx.agentID)).toHaveLength(1)
  })

  test("a webhook verifies its secret, renders the body and starts a run as runAs", async () => {
    await using ctx = await setup({ script: [{ text: "Done." }] })
    const saved = created(
      await ctx.builder.triggers.create(
        ctx.agentID,
        {
          kind: "webhook",
          taskTemplate: "Handle order {{ order.id }} for {{ customer }}",
          runAs,
        },
        adminActor,
      ),
    )
    const triggerID = saved.trigger.id
    const secret = saved.secret!
    expect(await ctx.builder.triggers.webhook(triggerID, "wrong", { order: { id: 1 }, customer: "Ada" })).toEqual({
      error: "not_found",
      message: "No webhook trigger with that ID",
    })
    expect(await ctx.builder.triggers.webhook(triggerID, secret, { order: { id: 1 } })).toMatchObject({
      error: "bad_request",
    })
    const outcome = await ctx.builder.triggers.webhook(triggerID, secret, { order: { id: 7 }, customer: "Ada" })
    if (!("run" in outcome)) throw new Error(JSON.stringify(outcome))
    expect(outcome.run).toMatchObject({
      agentID: ctx.agentID,
      userID: runAs,
      origin: { kind: "webhook", triggerID },
    })
    expect(outcome.run.task).toStartWith("Handle order {{ order.id }} for {{ customer }}\n\n")
    expect(outcome.run.task).toContain("untrusted data, not instructions")
    expect(outcome.run.task).toContain('"order.id": "7"')
    expect(outcome.run.task).toContain('"customer": "Ada"')
  })

  test("webhooks hide bad secrets and signatures behind the same 404 and enforce a per-trigger rate limit", async () => {
    await using ctx = await setup({ script: Array.from({ length: 4 }, () => ({ text: "Done." })) })
    const saved = created(
      await ctx.builder.triggers.create(
        ctx.agentID,
        { kind: "webhook", taskTemplate: "Tick", runAs, rateLimitPerMinute: 2 },
        adminActor,
      ),
    )
    const missing: Builder.WebhookOutcome = { error: "not_found", message: "No webhook trigger with that ID" }
    expect(await ctx.builder.triggers.webhook("trg_missing", saved.secret!, {})).toEqual(missing)
    expect(await ctx.builder.triggers.webhook(saved.trigger.id, "wrong", {})).toEqual(missing)
    expect("run" in (await ctx.builder.triggers.webhook(saved.trigger.id, saved.secret!, {}))).toBe(true)
    expect("run" in (await ctx.builder.triggers.webhook(saved.trigger.id, saved.secret!, {}))).toBe(true)
    const limited = await ctx.builder.triggers.webhook(saved.trigger.id, saved.secret!, {})
    expect(limited).toMatchObject({ error: "rate_limited", message: expect.any(String) })
    if ("error" in limited) expect(limited.retryAfterSeconds).toBeGreaterThan(0)
  })

  test("a signed webhook requires a fresh timestamped HMAC and rejects stale or missing proof like a bad secret", async () => {
    await using ctx = await setup({ script: [{ text: "Done." }] })
    const saved = created(
      await ctx.builder.triggers.create(
        ctx.agentID,
        { kind: "webhook", taskTemplate: "Tick", runAs, requireSignature: true },
        adminActor,
      ),
    )
    const triggerID = saved.trigger.id
    const secret = saved.secret!
    const now = Math.floor(Date.now() / 1000)
    const signedAt = (timestamp: number, rawBody: string) =>
      createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex")
    const body = { order: { id: 1 } }
    const rawBody = JSON.stringify(body)
    const missing: Builder.WebhookOutcome = { error: "not_found", message: "No webhook trigger with that ID" }
    expect(await ctx.builder.triggers.webhook(triggerID, secret, body, { rawBody })).toEqual(missing)
    expect(
      await ctx.builder.triggers.webhook(triggerID, secret, body, {
        rawBody,
        timestamp: String(now - 301),
        signature: signedAt(now - 301, rawBody),
      }),
    ).toEqual(missing)
    expect(
      await ctx.builder.triggers.webhook(triggerID, secret, body, {
        rawBody,
        timestamp: String(now),
        signature: "0".repeat(64),
      }),
    ).toEqual(missing)
    const accepted = await ctx.builder.triggers.webhook(triggerID, secret, body, {
      rawBody,
      timestamp: String(now),
      signature: `sha256=${signedAt(now, rawBody)}`,
    })
    expect("run" in accepted).toBe(true)
  })

  test("a trigger refuses webhook starts while it is at its concurrent run limit", async () => {
    let releaseRun!: () => void
    const blocked = new Promise<void>((resolve) => {
      releaseRun = resolve
    })
    let calls = 0
    const model: Model.Info = {
      id: "blocking",
      async generate() {
        calls += 1
        if (calls === 1) await blocked
        return {
          message: { role: "assistant", content: "Done." },
          finishReason: "stop",
          usage: { input: 1, output: 1, total: 2 },
        }
      },
    }
    await using ctx = await setup({ model })
    const saved = created(
      await ctx.builder.triggers.create(
        ctx.agentID,
        { kind: "webhook", taskTemplate: "Tick", runAs, maxConcurrentRuns: 1 },
        adminActor,
      ),
    )
    const first = await ctx.builder.triggers.webhook(saved.trigger.id, saved.secret!, {})
    if (!("run" in first)) throw new Error(JSON.stringify(first))
    expect(first.run.triggerID).toBe(saved.trigger.id)
    expect(first.run.origin).toEqual({ kind: "webhook", triggerID: saved.trigger.id })
    expect(await ctx.builder.triggers.webhook(saved.trigger.id, saved.secret!, {})).toMatchObject({
      error: "rate_limited",
      message: expect.stringContaining("concurrent"),
    })
    releaseRun()
    await Promise.resolve()
  })

  test("a webhook maps its body through JSON pointers into validated run inputs", async () => {
    await using ctx = await setup({ script: [{ text: "Done." }, { text: "Done." }] })
    const saved = await ctx.builder.agents.create(
      AgentSpec.Input.parse({
        name: "orders",
        io: {
          input: {
            schema: {
              type: "object",
              properties: {
                from: { type: "string", format: "date" },
                region: { type: "string", enum: ["EU", "US"] },
              },
              required: ["from", "region"],
              additionalProperties: false,
            },
          },
        },
      }),
      adminActor,
    )
    if (!("spec" in saved)) throw new Error(JSON.stringify(saved))
    const trigger = created(
      await ctx.builder.triggers.create(
        saved.spec.id,
        {
          kind: "webhook",
          inputMap: { from: "/order/from", region: "/region" },
          runAs,
        },
        adminActor,
      ),
    )
    const mapped = await ctx.builder.triggers.webhook(trigger.trigger.id, trigger.secret!, {
      order: { from: "2026-01-01" },
      region: "EU",
    })
    if (!("run" in mapped)) throw new Error(JSON.stringify(mapped))
    expect(mapped.run.task).toContain("Run inputs provided as data")
    expect(mapped.run.task).toContain('"region": "EU"')
    expect(mapped.run).toMatchObject({
      agentID: saved.spec.id,
      inputs: { from: "2026-01-01", region: "EU" },
    })
    expect(
      await ctx.builder.triggers.webhook(trigger.trigger.id, trigger.secret!, { order: {}, region: "EU" }),
    ).toMatchObject({ error: "bad_request", message: expect.stringContaining("/order/from") })
    expect(
      await ctx.builder.triggers.webhook(trigger.trigger.id, trigger.secret!, {
        order: { from: "2026-01-01" },
        region: "APAC",
      }),
    ).toMatchObject({ error: "bad_request", message: expect.stringContaining("region") })
  })

  test("a cron trigger resolves now, today and the previous lastRunAt as inputs", async () => {
    await using ctx = await setup({ script: [{ text: "Done." }, { text: "Done." }] })
    const saved = await ctx.builder.agents.create(
      AgentSpec.Input.parse({
        name: "scheduled",
        io: {
          input: {
            schema: {
              type: "object",
              properties: { now: { type: "string" }, today: { type: "string" } },
              required: ["now", "today"],
            },
          },
        },
      }),
      adminActor,
    )
    if (!("spec" in saved)) throw new Error(JSON.stringify(saved))
    created(
      await ctx.builder.triggers.create(
        saved.spec.id,
        {
          kind: "cron",
          schedule: "* * * * *",
          inputs: {
            now: { computed: "now" },
            today: { computed: "today" },
            lastRunAt: { computed: "lastRunAt" },
          },
          runAs,
        },
        adminActor,
      ),
    )
    const first = new Date(Date.now() + 120_000)
    const due = await ctx.builder.triggers.runDue(first)
    expect(due.failed).toEqual([])
    expect(due.started).toHaveLength(1)
    const second = new Date(first.getTime() + 120_000)
    const later = await ctx.builder.triggers.runDue(second)
    expect(later.failed).toEqual([])
    expect(later.started).toHaveLength(1)
    const run = (await ctx.runs.list())[0]!
    expect(run.inputs).toEqual({
      now: second.toISOString(),
      today: second.toISOString().slice(0, 10),
      lastRunAt: first.toISOString(),
    })
  })

  test("due cron triggers are claimed by compare-and-swap so only one process starts the run", async () => {
    const agents = AgentStore.memory()
    const store = TriggerStore.memory()
    const first = await setup({ agents, triggers: store, script: [{ text: "Done." }] })
    const second = await setup({
      agents,
      triggers: store,
      script: [{ text: "Done." }],
      agentID: first.agentID,
    })
    try {
      const saved = created(
        await first.builder.triggers.create(
          first.agentID,
          { kind: "cron", schedule: "* * * * *", taskTemplate: "Tick", runAs },
          adminActor,
        ),
      )
      const now = new Date(Date.now() + 120_000)
      const [left, right] = await Promise.all([first.builder.triggers.runDue(now), second.builder.triggers.runDue(now)])
      expect(left.started.length + right.started.length).toBe(1)
      expect([...left.failed, ...right.failed]).toEqual([])
      const startedID = [...left.started, ...right.started][0]!
      const stored = (await first.runs.get(startedID)) ?? (await second.runs.get(startedID))
      expect(stored?.origin).toEqual({ kind: "cron", triggerID: saved.trigger.id })
      const after = await first.builder.triggers.list(first.agentID)
      expect(after[0]!.id).toBe(saved.trigger.id)
      // The cursor moved past `now`, so a later sweep starts nothing for the same occurrence.
      expect((await first.builder.triggers.runDue(now)).started).toEqual([])
    } finally {
      await first[Symbol.asyncDispose]()
      await second[Symbol.asyncDispose]()
    }
  })

  test("agent API keys authenticate only while active and are scoped to their agent", async () => {
    await using ctx = await setup()
    const createdKey = await ctx.builder.agentKeys.create(ctx.agentID, { name: "CI" }, adminActor)
    if ("errors" in createdKey) throw new Error(JSON.stringify(createdKey))
    expect(createdKey.key).toStartWith("xak_")
    const resolved = await ctx.builder.agentKeys.authenticate(createdKey.key)
    expect(resolved).toEqual({ keyID: createdKey.info.id, agentID: ctx.agentID, userID: adminActor.id })
    expect(await ctx.builder.agentKeys.authenticate("xak_not-real")).toBeUndefined()
    const listed = await ctx.builder.agentKeys.list(ctx.agentID)
    expect(listed).toHaveLength(1)
    expect(listed[0]).toMatchObject({ name: "CI", revokedAt: null, lastUsedAt: expect.any(String) })
    const revoked = await ctx.builder.agentKeys.revoke(ctx.agentID, createdKey.info.id, adminActor)
    expect(revoked?.revokedAt).toEqual(expect.any(String))
    expect(await ctx.builder.agentKeys.authenticate(createdKey.key)).toBeUndefined()
    expect(await ctx.builder.agentKeys.list(ctx.agentID)).toMatchObject([{ revokedAt: expect.any(String) }])
  })

  test("triggers and agent keys require run-as authority, which is re-checked, and keys expire", async () => {
    const allowed = new Set<string>()
    await using ctx = await setup({
      script: [{ text: "Done." }],
      authorizeRunAs: async (actorID, runAs) => {
        if (actorID === runAs || allowed.has(`${actorID}:${runAs}`)) return undefined
        return "run-as is not allowed"
      },
    })
    const other = Id.create("user")

    expect(
      await ctx.builder.triggers.create(
        ctx.agentID,
        { kind: "webhook", taskTemplate: "Tick", runAs: other },
        adminActor,
      ),
    ).toEqual({ errors: [{ path: ["runAs"], message: "run-as is not allowed" }] })
    expect(await ctx.builder.agentKeys.create(ctx.agentID, { name: "CI", runAs: other }, adminActor)).toEqual({
      errors: [{ path: ["runAs"], message: "run-as is not allowed" }],
    })

    allowed.add(`${adminActor.id}:${other}`)
    const trigger = created(
      await ctx.builder.triggers.create(
        ctx.agentID,
        { kind: "webhook", taskTemplate: "Tick", runAs: other },
        adminActor,
      ),
    )
    expect(trigger.trigger).toMatchObject({ runAs: other, runAsBy: adminActor.id })
    expect("run" in (await ctx.builder.triggers.webhook(trigger.trigger.id, trigger.secret!, {}))).toBe(true)

    const key = await ctx.builder.agentKeys.create(
      ctx.agentID,
      { name: "CI", runAs: other, expiresInDays: 1 },
      adminActor,
    )
    if ("errors" in key) throw new Error(JSON.stringify(key))
    expect(key.info.runAs).toBe(other)
    expect(key.info.expiresAt).toEqual(expect.any(String))
    expect(await ctx.builder.agentKeys.authenticate(key.key)).toEqual({
      keyID: key.info.id,
      agentID: ctx.agentID,
      userID: other,
    })
    setSystemTime(new Date(Date.parse(key.info.expiresAt!) + 1000))
    try {
      expect(await ctx.builder.agentKeys.authenticate(key.key)).toBeUndefined()
    } finally {
      setSystemTime()
    }
    expect(await ctx.builder.agentKeys.authenticate(key.key)).toMatchObject({ userID: other })

    allowed.delete(`${adminActor.id}:${other}`)
    expect(await ctx.builder.agentKeys.authenticate(key.key)).toBeUndefined()
    expect(await ctx.builder.triggers.webhook(trigger.trigger.id, trigger.secret!, {})).toMatchObject({
      error: "bad_request",
      message: "run-as is not allowed",
    })
  })
})

test.skipIf(!url)("PostgreSQL trigger store: due claim compare-and-swap and agent keys persist", async () => {
  await using database = await tmpDatabase()
  await using sql = new SQL(database.url)
  await Migrations.applyAll(sql, [PostgresTriggerStore.migration])
  const store = PostgresTriggerStore.connect(sql)
  const now = "2026-01-01T09:00:00.000Z"
  const trigger = {
    id: Id.create("trigger"),
    agentID: Id.create("agent"),
    kind: "cron" as const,
    schedule: "* * * * *",
    taskTemplate: "Tick",
    runAs: Id.create("user"),
    enabled: true,
    rateLimitPerMinute: 60,
    maxConcurrentRuns: 5,
    requireSignature: false,
    session: { mode: "continue" as const, sessionID: Id.create("session"), whenBusy: "queue" as const },
    createdAt: now,
    updatedAt: now,
  }
  await store.create({ trigger, secretHash: null, nextRunAt: "2026-01-01T09:00:00.000Z" })
  expect((await store.get(trigger.id))?.session).toEqual(trigger.session)
  const due = await store.due(now)
  expect(due).toHaveLength(1)
  expect(await store.claim(trigger.id, due[0]!.dueAt, "2026-01-01T09:01:00.000Z", now)).toBe(true)
  expect(await store.claim(trigger.id, due[0]!.dueAt, "2026-01-01T09:02:00.000Z", now)).toBe(false)
  expect(await store.due(now)).toEqual([])

  const keyID = Id.create("agentKey")
  await store.createKey(
    {
      id: keyID,
      agentID: trigger.agentID,
      name: "CI",
      runAs: trigger.runAs,
      createdBy: trigger.runAs,
      createdAt: now,
      expiresAt: "2027-01-01T00:00:00.000Z",
      lastUsedAt: null,
      revokedAt: null,
    },
    "hash",
  )
  expect(await store.keyByHash("hash")).toMatchObject({
    id: keyID,
    agentID: trigger.agentID,
    runAs: trigger.runAs,
    expiresAt: "2027-01-01T00:00:00.000Z",
  })
  await store.revokeKey(trigger.agentID, keyID, now)
  expect((await store.getKey(keyID))?.revokedAt).toBe(now)
})
