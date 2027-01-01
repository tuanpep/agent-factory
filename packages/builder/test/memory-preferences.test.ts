/**
 * What people control about saved preferences: who sees them, what may be saved, that removing one holds against a
 * run in progress and against extraction, who may copy one into shared memory, and what an export carries.
 */
import { describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import type { Model } from "@xone/agent/model"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentSpec } from "@xone/contracts/agent-spec"
import type { Auth } from "@xone/contracts/auth"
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
import { adminActor, publishNative } from "./lib/native"

type Opener = () => Promise<{ store: MemoryStore.Store; dispose: () => Promise<void> }>

const databaseURL = process.env.XONE_TEST_DATABASE_URL
if (!databaseURL) console.log("Skipping the PostgreSQL memory preference tests: XONE_TEST_DATABASE_URL is not set")

const openPostgres: Opener = async () => {
  const database = await tmpDatabase()
  const store = await PostgresMemoryStore.open(database.url)
  return {
    store,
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

const PREFERENCE = "Prefers window seats"

/** Run and revocation times have millisecond resolution; lets the clock pass one so "after" is unambiguous. */
const clockTick = () => Bun.sleep(3)

const person = (role: Auth.Actor["role"], name: string): Auth.Actor => ({
  id: Id.create("user"),
  email: `${name}@example.test`,
  name,
  role,
})

/** A builder over one memory store, with two agents that have the memory tools. */
async function setup(open: Opener, script: ScriptedModel.Reply[] = [], shared: Memory.SharedAccess = "none") {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-memory-preferences-"))
  const { store, dispose } = await open()
  const scripted = ScriptedModel.create(script)
  const gates = new Map<number, { reached: () => void; release: Promise<void> }>()
  let calls = 0
  const held = async () => {
    const gate = gates.get(calls++)
    if (!gate) return
    gate.reached()
    await gate.release
  }
  const model: Model.Info = {
    ...scripted.model,
    async generate(request) {
      await held()
      return scripted.model.generate(request)
    },
    ...(scripted.model.stream
      ? {
          async stream(request: Model.Request, onDelta: (delta: string) => void) {
            await held()
            return scripted.model.stream!(request, onDelta)
          },
        }
      : {}),
  }
  const builder = await Builder.create(await Config.load({ directory }), {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    files: FileStore.memory(),
    runs: Store.memory(),
    memoryStore: store,
    native: { workspaceDir: path.join(directory, "workspace") },
    secretKeyring: { active: "k1", keys: { k1: Buffer.alloc(32, 1).toString("base64") } },
    model,
  })
  builder.engine.subscribeAll((event) => {
    if (event.type === "permission.asked") void builder.engine.permission.reply(event.request.id, "once")
  })
  const toolbox = await publishNative(builder, {
    name: "memory",
    tools: ["memory_save", "memory_search", "memory_forget", "memory_update"],
  })
  const create = async (name: string) => {
    const saved = await builder.agents.create(
      AgentSpec.Input.parse({
        name,
        memory: { scope: "user_agent", shared: { access: shared } },
        tools: [{ toolbox: toolbox.id, version: toolbox.version }],
      }),
      adminActor,
    )
    if (!("spec" in saved)) throw new Error(JSON.stringify(saved))
    return saved.spec
  }
  const travel = await create("travel")
  const expenses = await create("expenses")

  /** Starts a run, stops it at model call `hold`, runs `act`, then lets it finish. */
  const during = async (userID: string, hold: number, act: () => Promise<unknown>) => {
    const reached = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    gates.set(calls + hold, { reached: () => reached.resolve(), release: release.promise })
    const run = builder.engine.run({ task: "Book a seat", agentID: travel.id, userID })
    await reached.promise
    await clockTick()
    await act()
    release.resolve()
    return run
  }

  const keys = async (preferenceKeys: unknown[], guardrails?: string[]) => {
    const { revision, ...current } = builder.settings.get()
    const updated = await builder.settings.update(
      Settings.Info.parse({
        ...current,
        ...(guardrails ? { guardrails } : {}),
        memory: { ...current.memory, preferenceKeys },
      }),
      adminActor,
    )
    if ("errors" in updated || "conflict" in updated) throw new Error(JSON.stringify(updated))
  }

  const namespace = (userID: string, agent = travel) => `user:${userID}/agent:${agent.id}`
  const remembered = async (userID: string, agent = travel) => {
    const record = await store.save(namespace(userID, agent), PREFERENCE, {
      kind: "preference",
      source: { by: "user", userID },
    })
    await clockTick()
    return record
  }
  const results = async (runID: string) =>
    JSON.stringify(
      (await builder.engine.store.events(runID)).filter((event) => event.type === "tool.finished" && event.isError),
    )

  /** Everything an agent could read back: recall, keyword search and the plain list. */
  const readable = async (at: string) => [
    ...(await MemoryStore.recall(store, at, { task: "window seats" })),
    ...(await store.list(at, { query: "window seats" })),
    ...(await store.list(at)),
  ]

  return {
    store,
    builder,
    scripted,
    travel,
    expenses,
    during,
    keys,
    namespace,
    remembered,
    results,
    readable,
    async [Symbol.asyncDispose]() {
      await builder.close()
      await dispose()
      await rm(directory, { recursive: true, force: true })
    },
  }
}

const save = (text: string, more: object = {}): ScriptedModel.Reply => ({
  calls: [{ name: "memory_save", arguments: { text, ...more } }],
})

for (const [name, skip, open] of adapters) {
  describe.skipIf(skip)(`saved preferences: ${name}`, () => {
    test("two users and two agents do not see each other's private values", async () => {
      await using ctx = await setup(open, [{ calls: [{ name: "memory_search", arguments: {} }] }, { text: "Done." }])
      const owners = [
        ["usr_a", ctx.travel],
        ["usr_a", ctx.expenses],
        ["usr_b", ctx.travel],
        ["usr_b", ctx.expenses],
      ] as const
      for (const [userID, agent] of owners)
        await ctx.store.save(ctx.namespace(userID, agent), `Private to ${userID} with ${agent.name}`)

      for (const [userID, agent] of owners)
        expect((await ctx.readable(ctx.namespace(userID, agent))).map((entry) => entry.text)).toEqual(
          expect.arrayContaining([`Private to ${userID} with ${agent.name}`]),
        )
      const run = await ctx.builder.engine.run({ task: "What do you know?", agentID: ctx.travel.id, userID: "usr_a" })
      expect(run.status).toBe("completed")
      const seen = JSON.stringify(ctx.scripted.requests.map((request) => request.messages))
      expect(seen).toContain("Private to usr_a with travel")
      for (const hidden of ["usr_a with expenses", "usr_b with travel", "usr_b with expenses"])
        expect(seen).not.toContain(hidden)

      const [theirs] = await ctx.builder.memory.listOwned("usr_b")
      expect(await ctx.builder.memory.versionsOwned("usr_a", theirs!.id)).toBeUndefined()
      expect(
        await ctx.builder.memory.updateOwned("usr_a", theirs!.id, { text: "Mine now", expectedRevision: 1 }),
      ).toBeUndefined()
      expect(await ctx.builder.memory.purgeOwned("usr_a", theirs!.id)).toBe(false)
    })

    test("holds manual edits, tool saves and extraction to the allowlisted keys", async () => {
      await using ctx = await setup(open, [
        save("window", { kind: "preference", topic: "shoe_size" }),
        save("aisle-ish", { kind: "preference", topic: "seat" }),
        save("aisle", { kind: "preference", topic: "seat" }),
        { text: "Done." },
      ])
      await ctx.keys([
        { key: "seat", type: "choice", choices: ["window", "aisle"] },
        { key: "quiet", type: "boolean", retentionDays: 30 },
        { key: "notes", type: "text" },
      ])
      const run = await ctx.builder.engine.run({ task: "Save my seat", agentID: ctx.travel.id, userID: "usr_a" })
      expect(run.status).toBe("completed")
      expect(await ctx.results(run.runID)).toContain("one of these keys")
      expect(await ctx.results(run.runID)).toContain("takes one of: window, aisle")
      const [saved] = await ctx.builder.memory.listOwned("usr_a")
      expect(saved).toMatchObject({ text: "aisle", topic: "seat", revision: 1, source: { by: "agent" } })
      // No retention unless a key sets one.
      expect(saved!.expiresAt).toBeUndefined()

      const edit = (text: string) => ctx.builder.memory.updateOwned("usr_a", saved!.id, { text, expectedRevision: 1 })
      await expect(edit("middle")).rejects.toMatchObject({ reason: "invalid_value" })
      expect(await edit("window")).toMatchObject({ text: "window", revision: 2 })
      await expect(edit("aisle")).rejects.toMatchObject({ reason: "stale" })
      expect(await ctx.store.get(saved!.id)).toMatchObject({ text: "window", revision: 2 })

      const extracted = ctx.builder.memoryStore.save(ctx.namespace("usr_a"), "maybe", {
        kind: "preference",
        topic: "quiet",
        source: { by: "extractor" },
      })
      await expect(extracted).rejects.toMatchObject({ reason: "invalid_value" })
      const quiet = await ctx.builder.memoryStore.save(ctx.namespace("usr_a"), "true", {
        kind: "preference",
        topic: "quiet",
        source: { by: "extractor" },
      })
      expect(Date.parse(quiet.expiresAt!)).toBeGreaterThan(Date.now() + 29 * 24 * 60 * 60 * 1000)
      expect(Memory.promptText(quiet)).toBe("quiet: true")
      const gone = await ctx.store.save(ctx.namespace("usr_a"), "Expired note", {
        expiresAt: new Date(Date.now() - 1000).toISOString(),
      })
      const recalled = await MemoryStore.recall(ctx.store, ctx.namespace("usr_a"), { task: "expired note" })
      expect(recalled.map((entry) => entry.id)).not.toContain(gone.id)
    })

    test("runs the mandatory memory guards on manual edits and extraction", async () => {
      await using ctx = await setup(open)
      const saved = await ctx.remembered("usr_a")
      const edited = await ctx.builder.memory.updateOwned("usr_a", saved.id, {
        text: "Write to someone@example.test",
        expectedRevision: 1,
      })
      expect(edited!.text).not.toContain("someone@example.test")
      const extracted = await ctx.builder.memoryStore.save(ctx.namespace("usr_a"), "Mail other@example.test", {
        source: { by: "extractor", userID: "usr_a" },
      })
      expect(extracted.text).not.toContain("other@example.test")
    })

    const removals = {
      delete: (ctx: Ctx, id: string) => ctx.builder.memory.forgetOwned("usr_a", id),
      "purge of one entry": (ctx: Ctx, id: string) => ctx.builder.memory.purgeOwned("usr_a", id),
      "purge of everything": (ctx: Ctx) => ctx.builder.memory.purgeAllOwned("usr_a"),
      correction: (ctx: Ctx, id: string) =>
        ctx.builder.memory.updateOwned("usr_a", id, { text: "Prefers aisle seats", expectedRevision: 1 }),
      "opt-out": (ctx: Ctx) => ctx.builder.memory.updatePreferences("usr_a", { optedOut: true }),
      "opt-out and back in": async (ctx: Ctx) => {
        await ctx.builder.memory.updatePreferences("usr_a", { optedOut: true })
        await ctx.builder.memory.updatePreferences("usr_a", { optedOut: false })
      },
    }

    // With `read_write` the agent's save goes to shared memory as a proposal, which the owner's choices bind too.
    for (const [shared, [removal, act]] of (["none", "read_write"] as const).flatMap((access) =>
      Object.entries(removals).map((entry) => [access, entry] as const),
    )) {
      test(`a run in progress (shared '${shared}') cannot save a preference back after a ${removal}`, async () => {
        await using ctx = await setup(open, [save(PREFERENCE, { kind: "preference" }), { text: "Done." }], shared)
        const saved = await ctx.remembered("usr_a")
        const theirs = await ctx.remembered("usr_b")
        const run = await ctx.during("usr_a", 0, () => act(ctx, saved.id))
        expect(run.status).toBe("completed")
        expect(await ctx.results(run.runID)).toContain("memory_save")

        const mine = await ctx.builder.memory.listOwned("usr_a")
        // An opt-out removes nothing, so the stored entry stays as it was; no removal leaves the old value behind.
        if (removal.startsWith("opt-out")) expect(mine.map((entry) => entry.revision)).toEqual([1])
        else {
          expect((await ctx.readable(ctx.namespace("usr_a"))).map((entry) => entry.text)).not.toContain(PREFERENCE)
          expect(await ctx.store.list(Memory.sharedNamespace(ctx.travel.id), { status: "all" })).toEqual([])
        }
        expect(await ctx.store.get(theirs.id)).toEqual(theirs)
        expect((await ctx.readable(ctx.namespace("usr_b"))).map((entry) => entry.id)).toContain(theirs.id)
      })
    }

    test("a run in progress cannot change a preference after the user corrects it", async () => {
      let id = ""
      await using ctx = await setup(open, [
        {
          get calls() {
            return [{ name: "memory_update", arguments: { id, text: PREFERENCE } }]
          },
        },
        { text: "Done." },
      ])
      const saved = await ctx.remembered("usr_a")
      id = saved.id
      const run = await ctx.during("usr_a", 0, () =>
        ctx.builder.memory.updateOwned("usr_a", saved.id, { text: "Prefers aisle seats", expectedRevision: 1 }),
      )
      expect(await ctx.results(run.runID)).toContain("memory_update")
      expect(await ctx.store.get(saved.id)).toMatchObject({ text: "Prefers aisle seats", revision: 2 })
    })

    test("a run may forget and then save again, but not what another run forgot meanwhile", async () => {
      await using ctx = await setup(open, [{ text: "unused" }])
      const at = ctx.namespace("usr_a")
      const saved = await ctx.remembered("usr_a")
      const asOf = new Date().toISOString()
      await clockTick()
      await ctx.store.update(at, saved.id, { status: "invalid", source: { by: "agent", runID: "run_mine" } })
      const replaced = await ctx.store.save(at, "Prefers aisle seats", {
        source: { by: "agent", runID: "run_mine" },
        asOf,
      })
      expect(replaced.status).toBe("active")
      const other = ctx.store.save(at, PREFERENCE, { source: { by: "agent", runID: "run_other" }, asOf })
      await expect(other).rejects.toMatchObject({ reason: "revoked" })
    })

    test("a later run's forget does not hide what an earlier run forgot", async () => {
      await using ctx = await setup(open, [{ text: "unused" }])
      const at = ctx.namespace("usr_a")
      const first = await ctx.remembered("usr_a")
      const second = await ctx.store.save(at, "Prefers quiet rooms")
      await clockTick()
      // Runs A and B both start before either forgets.
      const asOf = new Date().toISOString()
      await clockTick()
      const source = (runID: string): Memory.Source => ({ by: "agent", runID })
      await ctx.store.update(at, first.id, { status: "invalid", source: source("run_a") })
      await clockTick()
      // Its own forget does not stop run B from saving.
      const bAsOf = new Date().toISOString()
      await clockTick()
      await ctx.store.update(at, second.id, { status: "invalid", source: source("run_b") })
      const again = ctx.store.save(at, PREFERENCE, { source: source("run_b"), asOf })
      await expect(again).rejects.toMatchObject({ reason: "revoked" })
      expect(await ctx.store.save(at, "Likes aisle seats", { source: source("run_b"), asOf: bAsOf })).toMatchObject({
        status: "active",
      })
    })

    for (const [removal, act] of Object.entries({
      "opt-out": (ctx: Ctx) => ctx.builder.memory.updatePreferences("usr_a", { optedOut: true }),
      purge: (ctx: Ctx) => ctx.builder.memory.purgeAllOwned("usr_a"),
    })) {
      test(`extraction racing a ${removal} leaves no recall or index hit and spares another user`, async () => {
        await using ctx = await setup(open)
        const theirs = await ctx.remembered("usr_b")
        const scripted = ScriptedModel.create([
          { text: JSON.stringify({ candidates: [{ topic: "seat", text: PREFERENCE }] }) },
        ])
        const reached = Promise.withResolvers<void>()
        const release = Promise.withResolvers<void>()
        const runs = Store.memory()
        const id = Id.create("run")
        await runs.create({
          id,
          task: "I prefer window seats.",
          agentID: ctx.travel.id,
          agent: "travel",
          model: "scripted",
          owner: "proc_test",
          userID: "usr_a",
        })
        await runs.finish(id, "proc_test", {
          status: "completed",
          answer: "Noted.",
          steps: 1,
          toolCalls: 0,
          toolErrors: 0,
          usage: TokenUsage.empty(),
          messages: [{ role: "user", content: "I prefer window seats." }],
        })
        const extractor = MemoryExtraction.create({
          runs,
          memories: ctx.builder.memoryStore,
          agents: {
            get: () => ({
              ...ctx.builder.engine.agents.get(ctx.travel.id)!,
              memory: {
                scope: "user_agent",
                shared: { access: "none" },
                extraction: {
                  ...Memory.DEFAULT_EXTRACTION,
                  enabled: true,
                  topics: [{ label: "seat", instructions: "Seats.", kind: "preference" }],
                },
              },
            }),
          },
          jobs: Jobs.memory(),
          settings: () => Settings.Info.parse({}),
          modelFor: () => ({
            ...scripted.model,
            async generate(request) {
              reached.resolve()
              await release.promise
              return scripted.model.generate(request)
            },
          }),
          log: () => {},
        })
        const sweep = extractor.runDue()
        await reached.promise
        await act(ctx)
        release.resolve()
        expect(await sweep).toEqual({ processed: 1, failed: 0 })
        expect(await ctx.readable(ctx.namespace("usr_a"))).toEqual([])
        expect(await ctx.builder.memory.listOwned("usr_a")).toEqual([])
        expect((await ctx.readable(ctx.namespace("usr_b"))).map((entry) => entry.id)).toContain(theirs.id)
      })
    }

    test("a maintainer copies a personal entry to shared memory only with the owner's consent", async () => {
      await using ctx = await setup(open)
      const admin = person("admin", "admin")
      const saved = await ctx.remembered("usr_a")
      const promote = () => ctx.builder.memory.createShared(ctx.travel.id, { memoryID: saved.id }, admin)
      await expect(promote()).rejects.toMatchObject({ reason: "no_consent" })

      const share = (shareable: boolean, expectedRevision: number) =>
        ctx.builder.memory.updateOwned("usr_a", saved.id, { shareable, expectedRevision })
      await share(true, 1)
      // Changing the text withdraws the consent given for the old one.
      await ctx.builder.memory.updateOwned("usr_a", saved.id, { text: "Prefers aisle seats", expectedRevision: 2 })
      await expect(promote()).rejects.toMatchObject({ reason: "no_consent" })

      await share(true, 3)
      await ctx.builder.memory.updatePreferences("usr_a", { optedOut: true })
      await clockTick()
      await expect(promote()).rejects.toMatchObject({ reason: "opted_out" })
      await ctx.builder.memory.updatePreferences("usr_a", { optedOut: false })
      await clockTick()
      expect(await promote()).toMatchObject({ text: "Prefers aisle seats", shareable: false })

      // A withdrawal that lands while the copy is being made wins.
      const asOf = new Date().toISOString()
      await share(false, 4)
      const late = ctx.store.save(Memory.sharedNamespace(ctx.expenses.id), "Prefers aisle seats", {
        source: { by: "maintainer", userID: admin.id },
        asOf,
        subject: ctx.namespace("usr_a"),
      })
      await expect(late).rejects.toMatchObject({ reason: "revoked" })
      await ctx.builder.memory.forgetOwned("usr_a", saved.id)
      expect(await promote()).toBeUndefined()
    })

    test("exports only the caller's memories, with secrets removed", async () => {
      await using ctx = await setup(open)
      const owner = "usr_a"
      await ctx.store.save(ctx.namespace(owner), "Uses the code hunter2-very-secret")
      const theirs = await ctx.remembered("usr_b")
      // Saved as a secret after the memory was written.
      const put = await ctx.builder.secrets.put(owner, "ORDERS_TOKEN", "hunter2-very-secret")
      expect("secret" in put).toBe(true)
      const exported = JSON.stringify(await ctx.builder.memory.exportOwned(owner))
      expect(exported).toContain("Uses the code ***")
      expect(exported).not.toContain("hunter2")
      expect(exported).not.toContain("usr_b")
      expect(exported).not.toContain(theirs.id)
    })

    test("deleting everything keeps the opt-out and leaves other users alone", async () => {
      await using ctx = await setup(open)
      await ctx.remembered("usr_a")
      await ctx.remembered("usr_a", ctx.expenses)
      const theirs = await ctx.remembered("usr_b")
      await ctx.builder.memory.updatePreferences("usr_a", { optedOut: true })
      expect(await ctx.builder.memory.purgeAllOwned("usr_a")).toBe(2)
      expect(await ctx.builder.memory.preferences("usr_a")).toEqual({ optedOut: true })
      expect(await ctx.store.all()).toEqual([theirs])
    })
  })
}

type Ctx = Awaited<ReturnType<typeof setup>>
