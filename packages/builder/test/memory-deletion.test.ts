/**
 * A delayed extraction job must never restore what a user deleted, purged, corrected or opted out of. Extraction is
 * held at a model call through a gate, the user acts through the real memory API, then extraction resumes.
 */
import { describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Agent } from "@xone/agent/agent"
import { Config } from "@xone/agent/config"
import type { Model } from "@xone/agent/model"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { Migrations } from "@xone/agent/store/migrations"
import { Id } from "@xone/contracts/id"
import { Memory } from "@xone/contracts/memory"
import { Settings } from "@xone/contracts/settings"
import { TokenUsage } from "@xone/contracts/token-usage"

import { tmpDatabase } from "../../agent/test/lib/postgres"
import { AgentStore } from "../src/agent-store"
import { Builder } from "../src/builder"
import { FileStore } from "../src/file-store"
import { MemoryExtraction } from "../src/memory-extraction"
import { MemoryStore } from "../src/memory-store"
import { Jobs } from "../src/memory-store/jobs"
import { PostgresMemoryStore } from "../src/memory-store/postgres"
import { RegistryStore } from "../src/registry-store"

const PREFERENCE = "Prefers window seats"
const TOPICS: Memory.Topic[] = [{ label: "seat", instructions: "Seating preferences.", kind: "preference" }]
const candidates = (text = PREFERENCE): ScriptedModel.Reply => ({
  text: JSON.stringify({ candidates: [{ topic: "seat", text }] }),
})

function seatAgent(name: string, shared: Memory.SharedAccess = "none") {
  return Agent.define({
    name,
    description: "Test assistant",
    prompt: "",
    tools: [],
    memory: {
      scope: "user_agent",
      shared: { access: shared },
      extraction: { ...Memory.DEFAULT_EXTRACTION, enabled: true, topics: TOPICS },
    },
  })
}

/** Run and revocation times have millisecond resolution; lets the clock pass one so "after" is unambiguous. */
const clockTick = () => Bun.sleep(3)

async function setup(open: Opener, options: { shared?: Memory.SharedAccess } = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-memory-deletion-"))
  const { store, dispose } = await open()
  const runs = Store.memory()
  const builder = await Builder.create(await Config.load({ directory }), {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    files: FileStore.memory(),
    runs: Store.memory(),
    memoryStore: store,
    native: { workspaceDir: path.join(directory, "workspace") },
    model: ScriptedModel.create([]).model,
  })
  const agent = seatAgent("travel", options.shared)
  const other = seatAgent("expenses")

  /** An extractor whose model call number `hold` (counting from 0) waits until `release`. */
  const extraction = (script: ScriptedModel.Reply[], hold?: number) => {
    const scripted = ScriptedModel.create(script)
    const reached = Promise.withResolvers<void>()
    const gate = Promise.withResolvers<void>()
    let calls = 0
    const model: Model.Info = {
      ...scripted.model,
      async generate(request) {
        if (calls++ === hold) {
          reached.resolve()
          await gate.promise
        }
        return scripted.model.generate(request)
      },
    }
    const failures: string[] = []
    const extractor = MemoryExtraction.create({
      runs,
      memories: store,
      agents: Agent.registry([agent, other]),
      jobs: Jobs.memory(),
      settings: () => Settings.Info.parse({}),
      modelFor: () => model,
      log: (message) => failures.push(message),
    })
    return { extractor, scripted, failures, reached: reached.promise, release: () => gate.resolve() }
  }

  /** Starts one sweep, waits until it holds at the gate, runs `act`, then lets it finish. */
  const during = async (job: ReturnType<typeof extraction>, act: () => Promise<unknown>) => {
    const sweep = job.extractor.runDue()
    await job.reached
    await act()
    job.release()
    return sweep
  }

  const finishRun = async (
    userID: string | undefined,
    input: { agent?: Agent.Info; task?: string; messages?: Model.Message[] } = {},
  ) => {
    const id = Id.create("run")
    const target = input.agent ?? agent
    const task = input.task ?? "I prefer window seats."
    await runs.create({
      id,
      task,
      agentID: target.id,
      agent: target.name,
      model: "scripted",
      owner: "proc_test",
      ...(userID === undefined ? {} : { userID }),
    })
    await runs.finish(id, "proc_test", {
      status: "completed",
      answer: "Noted.",
      steps: 1,
      toolCalls: 0,
      toolErrors: 0,
      usage: TokenUsage.empty(),
      messages: input.messages ?? [{ role: "user", content: task }],
    })
    return id
  }

  const namespace = (userID: string, target = agent) => `user:${userID}/agent:${target.id}`

  /** Listing, recall, keyword search and the owner's list must all agree on what is there. */
  const visible = async (userID: string, target = agent) => {
    const at = namespace(userID, target)
    const texts = (records: Memory.Info[]) => records.map((record) => record.text).toSorted()
    const listed = texts(await store.list(at))
    expect(texts(await MemoryStore.recall(store, at, { task: "window seats" }))).toEqual(listed)
    expect(texts(await store.list(at, { query: "window seats" }))).toEqual(listed)
    expect(texts((await builder.memory.listOwned(userID)).filter((record) => record.namespace === at))).toEqual(listed)
    return listed
  }

  /** A preference already saved before the job under test starts. */
  const remembered = async (userID: string, target = agent) => {
    const record = await store.save(namespace(userID, target), PREFERENCE, {
      kind: "preference",
      topic: "seat",
      source: { by: "extractor", userID },
    })
    await clockTick()
    return record
  }

  return {
    store,
    builder,
    agent,
    other,
    extraction,
    during,
    finishRun,
    namespace,
    visible,
    remembered,
    async [Symbol.asyncDispose]() {
      await builder.close()
      await dispose()
      await rm(directory, { recursive: true, force: true })
    },
  }
}

type Opener = () => Promise<{ store: MemoryStore.Store; dispose: () => Promise<void> }>

const databaseURL = process.env.XONE_TEST_DATABASE_URL
if (!databaseURL) console.log("Skipping the PostgreSQL memory deletion tests: XONE_TEST_DATABASE_URL is not set")

const openPostgres = async () => {
  const database = await tmpDatabase()
  const store = await PostgresMemoryStore.open(database.url)
  return {
    store,
    url: database.url,
    dispose: async () => {
      await store.close()
      await database[Symbol.asyncDispose]()
    },
  }
}

const adapters: [string, boolean, Opener][] = [
  ["memory", false, async () => ({ store: MemoryStore.memory(), dispose: async () => {} })],
  ["postgres", !databaseURL, openPostgres],
]

for (const [name, skip, open] of adapters) {
  describe.skipIf(skip)(`delayed extraction: ${name}`, () => {
    const removals = {
      delete: (ctx: Awaited<ReturnType<typeof setup>>, id: string) => ctx.builder.memory.forgetOwned("usr_a", id),
      purge: (ctx: Awaited<ReturnType<typeof setup>>, id: string) => ctx.builder.memory.purgeOwned("usr_a", id),
    }

    for (const [removal, remove] of Object.entries(removals)) {
      test(`does not restore a preference after a ${removal} during extraction`, async () => {
        await using ctx = await setup(open)
        const saved = await ctx.remembered("usr_a")
        await ctx.finishRun("usr_a")
        const job = ctx.extraction([candidates()], 0)
        expect(await ctx.during(job, () => remove(ctx, saved.id))).toEqual({ processed: 1, failed: 0 })
        expect(await ctx.visible("usr_a")).toEqual([])
      })

      test(`does not read a run that finished before a ${removal} when its job starts later`, async () => {
        await using ctx = await setup(open)
        const saved = await ctx.remembered("usr_a")
        await ctx.finishRun("usr_a")
        await remove(ctx, saved.id)
        const job = ctx.extraction([candidates()])
        await job.extractor.runDue()
        expect(job.scripted.requests).toHaveLength(0)
        expect(await ctx.visible("usr_a")).toEqual([])
      })
    }

    test("writes nothing after an opt-out during extraction, or after opting back in", async () => {
      await using ctx = await setup(open)
      await ctx.finishRun("usr_a")
      const job = ctx.extraction([candidates()], 0)
      await ctx.during(job, () => ctx.builder.memory.updatePreferences("usr_a", { optedOut: true }))
      expect(await ctx.visible("usr_a")).toEqual([])

      await ctx.finishRun("usr_a", { task: "Another run while opted out" })
      await clockTick()
      await ctx.builder.memory.updatePreferences("usr_a", { optedOut: false })
      const later = ctx.extraction([candidates(), candidates()])
      await later.extractor.runDue()
      expect(later.scripted.requests).toHaveLength(0)
      expect(await ctx.visible("usr_a")).toEqual([])
    })

    for (const existing of [true, false]) {
      test(`writes nothing for a job started before purging ${existing ? "every entry" : "an empty memory"}`, async () => {
        await using ctx = await setup(open)
        if (existing) await ctx.remembered("usr_a")
        await ctx.finishRun("usr_a")
        const job = ctx.extraction([candidates("Prefers aisle seats"), { text: '{"action":"add"}' }], 0)
        await ctx.during(job, () => ctx.builder.memory.purgeUser("usr_a"))
        expect(await ctx.builder.memory.preferences("usr_a")).toEqual({ optedOut: false })
        expect(await ctx.visible("usr_a")).toEqual([])
        expect((await ctx.builder.memory.exportOwned("usr_a")).memories).toEqual([])
      })
    }

    for (const [edit, input] of Object.entries({
      text: { text: "Prefers aisle seats", expectedRevision: 1 },
      pin: { pinned: true, expectedRevision: 1 },
    })) {
      test(`does not overwrite a ${edit} edit made while consolidation holds the old revision`, async () => {
        await using ctx = await setup(open)
        const saved = await ctx.remembered("usr_a")
        await ctx.finishRun("usr_a")
        const stale = { action: "update", id: saved.id, text: "Prefers window seats near the front" }
        const job = ctx.extraction([candidates(), { text: JSON.stringify(stale) }], 1)
        let edited: Memory.Info | undefined
        const result = await ctx.during(job, async () => {
          edited = await ctx.builder.memory.updateOwned("usr_a", saved.id, input)
        })
        expect(result).toEqual({ processed: 1, failed: 0 })
        expect(await ctx.store.get(saved.id)).toEqual(edited!)
      })
    }

    test("does not bring back the old value of a corrected preference from an earlier run", async () => {
      await using ctx = await setup(open)
      const saved = await ctx.remembered("usr_a")
      await ctx.finishRun("usr_a")
      await ctx.builder.memory.updateOwned("usr_a", saved.id, { text: "Prefers aisle seats", expectedRevision: 1 })
      await ctx.extraction([candidates(), { text: '{"action":"add"}' }]).extractor.runDue()
      expect((await ctx.store.list(ctx.namespace("usr_a"))).map((record) => record.text)).toEqual([
        "Prefers aisle seats",
      ])
    })

    test("still learns from a later run, without rereading the deleted value from earlier turns", async () => {
      await using ctx = await setup(open)
      const saved = await ctx.remembered("usr_a")
      await ctx.builder.memory.forgetOwned("usr_a", saved.id)
      await clockTick()
      await ctx.finishRun("usr_a", {
        task: "Book a hotel near the station.",
        messages: [
          { role: "user", content: "[Summary of earlier steps]\nThe user prefers window seats." },
          { role: "user", content: "I prefer window seats." },
          { role: "assistant", content: "Noted." },
          { role: "user", content: "Book a hotel near the station." },
        ],
      })
      const job = ctx.extraction([candidates("Prefers hotels near the station")])
      await job.extractor.runDue()
      const supplied = String(job.scripted.requests[0]?.messages[1]?.content)
      expect(supplied).toContain("near the station")
      expect(supplied).not.toContain("window seats")
      expect((await ctx.store.list(ctx.namespace("usr_a"))).map((record) => record.text)).toEqual([
        "Prefers hotels near the station",
      ])
    })

    test("keeps users and agent scopes apart, and exports only the caller's data", async () => {
      await using ctx = await setup(open)
      const mine = await ctx.remembered("usr_a")
      const elsewhere = await ctx.remembered("usr_a", ctx.other)
      const theirs = await ctx.remembered("usr_b")

      expect(await ctx.builder.memory.forgetOwned("usr_b", mine.id)).toBe(false)
      expect(await ctx.builder.memory.purgeOwned("usr_b", mine.id)).toBe(false)
      expect(
        await ctx.builder.memory.updateOwned("usr_b", mine.id, { text: "Changed", expectedRevision: 1 }),
      ).toBeUndefined()
      expect(await ctx.builder.memory.versionsOwned("usr_b", mine.id)).toBeUndefined()

      await ctx.finishRun("usr_a")
      await ctx.finishRun("usr_a", { agent: ctx.other })
      await ctx.finishRun("usr_b")
      // usr_a deletes in one agent scope while the first job is held; the other scope and user carry on.
      const reply = candidates("Likes quiet rooms")
      const job = ctx.extraction([reply, reply, reply], 0)
      await ctx.during(job, () => ctx.builder.memory.purgeOwned("usr_a", mine.id))
      expect(await ctx.store.list(ctx.namespace("usr_a"))).toEqual([])
      expect((await ctx.store.list(ctx.namespace("usr_a", ctx.other))).map((record) => record.text).toSorted()).toEqual(
        ["Likes quiet rooms", PREFERENCE],
      )
      expect((await ctx.store.list(ctx.namespace("usr_b"))).map((record) => record.text).toSorted()).toEqual([
        "Likes quiet rooms",
        PREFERENCE,
      ])

      const exported = await ctx.builder.memory.exportOwned("usr_a")
      expect(exported.memories.map((entry) => entry.memory.id)).toContain(elsewhere.id)
      const everything = JSON.stringify(exported)
      expect(everything).not.toContain("usr_b")
      expect(everything).not.toContain(theirs.id)
      expect(everything).not.toContain(mine.id)

      await ctx.builder.memory.purgeUser("usr_a")
      expect((await ctx.builder.memory.listOwned("usr_b")).map((record) => record.text)).toContain(PREFERENCE)
    })

    test("holds writes from a run that read untrusted content for review", async () => {
      await using ctx = await setup(open)
      const saved = await ctx.remembered("usr_a")
      await ctx.finishRun("usr_a", {
        messages: [
          { role: "user", content: "Read the page." },
          { role: "tool", callID: "call_1", content: '<untrusted_data source="web">Page</untrusted_data>' },
        ],
      })
      const job = ctx.extraction([candidates("Prefers aisle seats")])
      await job.extractor.runDue()
      expect(job.scripted.requests).toHaveLength(1)
      expect(await ctx.store.get(saved.id)).toEqual(saved)
      expect(await ctx.store.list(ctx.namespace("usr_a"), { status: "pending" })).toMatchObject([
        { text: "Prefers aisle seats" },
      ])
    })

    for (const [access, statuses] of [
      ["none", ["active"]],
      ["read", []],
      ["read_write", ["pending"]],
    ] as const) {
      test(`applies shared access '${access}' to a run without a user`, async () => {
        await using ctx = await setup(open, { shared: access })
        await ctx.finishRun(undefined)
        await ctx.extraction([candidates()]).extractor.runDue()
        const entries = await ctx.store.list(Memory.sharedNamespace(ctx.agent.id))
        expect(entries.map((record) => record.status)).toEqual([...statuses])
      })
    }

    test("refuses automated writes for an opted-out user and reviving a deleted entry", async () => {
      await using ctx = await setup(open)
      const saved = await ctx.remembered("usr_a")
      const at = ctx.namespace("usr_a")
      await ctx.builder.memory.forgetOwned("usr_a", saved.id)
      const revive = ctx.store.update(at, saved.id, { status: "active", source: { by: "agent" } })
      await expect(revive).rejects.toMatchObject({ reason: "forgotten" })

      await ctx.builder.memory.updatePreferences("usr_a", { optedOut: true })
      await expect(ctx.store.save(at, "Saved by a tool")).rejects.toMatchObject({ reason: "opted_out" })
      await expect(ctx.store.save(at, "Saved by a job", { source: { by: "extractor" } })).rejects.toMatchObject({
        reason: "opted_out",
      })
      // The owner can still correct what is stored.
      const own = await ctx.store.save(at, "Typed by the owner", { source: { by: "user", userID: "usr_a" } })
      expect(
        await ctx.builder.memory.updateOwned("usr_a", own.id, { text: "Corrected", expectedRevision: 1 }),
      ).toMatchObject({
        text: "Corrected",
      })
    })

    test("applies an edit only at the expected revision", async () => {
      await using ctx = await setup(open)
      const saved = await ctx.remembered("usr_a")
      const at = ctx.namespace("usr_a")
      expect(await ctx.store.update(at, saved.id, { pinned: true, expectedRevision: 1 })).toMatchObject({
        revision: 2,
      })
      const stale = ctx.store.update(at, saved.id, { text: "Stale", expectedRevision: 1 })
      await expect(stale).rejects.toMatchObject({ reason: "stale" })
      // Callers that send no revision keep the old behavior.
      expect(await ctx.store.update(at, saved.id, { text: "Latest" })).toMatchObject({ revision: 3 })
    })

    test("purges a user's entries and consent in one step", async () => {
      await using ctx = await setup(open)
      await ctx.remembered("usr_a")
      await ctx.remembered("usr_a", ctx.other)
      await ctx.remembered("usr_b")
      await ctx.store.setPreferences("usr_a", { optedOut: true })
      expect(await ctx.store.purgeUser("usr_a")).toBe(2)
      expect(await ctx.store.preferences("usr_a")).toEqual({ optedOut: false })
      expect(await ctx.store.all()).toHaveLength(1)
    })
  })
}

/**
 * The check and the write must be one step. A trigger holds one transaction open just before it commits, so the
 * other side has to run while it is in flight.
 */
describe.skipIf(!databaseURL)("memory commit checks under concurrency: postgres", () => {
  const GATE = 4207

  async function gated(table: "memory" | "memory_user_pref", event: "INSERT" | "UPDATE") {
    const opened = await openPostgres()
    const sql = new Bun.SQL(opened.url)
    await sql.unsafe(`CREATE FUNCTION test_gate() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN PERFORM pg_advisory_xact_lock(${GATE}); RETURN NEW; END $$;`)
    const arm = () =>
      sql.unsafe(`CREATE TRIGGER gate AFTER ${event} ON ${table} FOR EACH ROW EXECUTE FUNCTION test_gate()`)
    const holder = await sql.reserve()
    const waiting = async () => {
      const [row] = await sql`SELECT count(*)::int AS count FROM pg_locks l JOIN pg_database d ON d.oid = l.database
        WHERE d.datname = current_database() AND l.locktype = 'advisory' AND NOT l.granted`
      return row.count as number
    }
    return {
      store: opened.store,
      arm,
      /** Starts `first`, holds it before commit, starts `second`, then releases once `second` waits or finishes. */
      async race<A, B>(first: () => Promise<A>, second: () => Promise<B>) {
        await holder`SELECT pg_advisory_lock(${GATE})`
        const one = first()
        while ((await waiting()) < 1) {}
        let finished = false
        const two = second().finally(() => (finished = true))
        const settled = Promise.allSettled([one, two])
        while (!finished && (await waiting()) < 2) {}
        await holder`SELECT pg_advisory_unlock(${GATE})`
        return settled
      },
      async [Symbol.asyncDispose]() {
        holder.release()
        await sql.close()
        await opened.dispose()
      },
    }
  }

  const asOf = () => new Date().toISOString()
  const source: Memory.Source = { by: "extractor" }

  test("a write waits for an opt-out in flight and is then refused", async () => {
    await using ctx = await gated("memory_user_pref", "INSERT")
    await ctx.arm()
    const since = asOf()
    const [, write] = await ctx.race(
      () => ctx.store.setPreferences("usr_a", { optedOut: true }),
      () => ctx.store.save("user:usr_a", PREFERENCE, { source, asOf: since }),
    )
    expect(write).toMatchObject({ status: "rejected", reason: { reason: "opted_out" } })
    expect(await ctx.store.all()).toEqual([])
  })

  test("a write waits for a delete in flight and is then refused", async () => {
    await using ctx = await gated("memory", "UPDATE")
    const saved = await ctx.store.save("user:usr_a", PREFERENCE, { source })
    await ctx.arm()
    const since = asOf()
    await clockTick()
    const [, write] = await ctx.race(
      () => ctx.store.update("user:usr_a", saved.id, { status: "invalid", source: { by: "user", userID: "usr_a" } }),
      () => ctx.store.save("user:usr_a", PREFERENCE, { source, asOf: since }),
    )
    expect(write).toMatchObject({ status: "rejected", reason: { reason: "revoked" } })
    expect(await ctx.store.list("user:usr_a")).toEqual([])
  })

  test("a purge waits for a write in flight and removes it too", async () => {
    await using ctx = await gated("memory", "INSERT")
    await ctx.arm()
    const since = asOf()
    const [write, purge] = await ctx.race(
      () => ctx.store.save("user:usr_a/agent:agt_1", PREFERENCE, { source, asOf: since }),
      () => ctx.store.purgeUser("usr_a"),
    )
    expect(write.status).toBe("fulfilled")
    expect(purge).toMatchObject({ status: "fulfilled", value: 1 })
    expect(await ctx.store.all()).toEqual([])
  })
})

describe.skipIf(!databaseURL)("memory revocation migration: postgres", () => {
  test("covers entries deleted and users opted out before the upgrade", async () => {
    await using database = await tmpDatabase()
    const sql = new Bun.SQL(database.url)
    const { scope, steps } = PostgresMemoryStore.migration
    await Migrations.applyAll(sql, [{ scope, steps: steps.slice(0, 5) }])
    const since = new Date(Date.now() - 60_000).toISOString()
    await sql`INSERT INTO memory (id, namespace, text, status, source)
      VALUES (${Id.create("memory")}, 'user:usr_a', 'Forgotten', 'invalid', '{"by":"user"}'::json)`
    await sql`INSERT INTO memory_user_pref (user_id, opted_out) VALUES ('usr_b', TRUE)`
    await sql.close()

    const store = await PostgresMemoryStore.open(database.url)
    expect((await store.revocation("user:usr_a")).revokedAt! > since).toBe(true)
    expect((await store.revocation("user:usr_b")).revokedAt! > since).toBe(true)
    await store.close()
  })
})
