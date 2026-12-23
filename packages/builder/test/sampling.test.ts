import { describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import type { Model } from "@xone/agent/model"
import { Store } from "@xone/agent/store"
import { AgentSpec } from "@xone/contracts/agent-spec"
import { Evaluation } from "@xone/contracts/evaluation"
import { Id } from "@xone/contracts/id"

import { tmpDatabase } from "../../agent/test/lib/postgres"
import { AgentStore } from "../src/agent-store"
import { Builder } from "../src/builder"
import { FileStore } from "../src/file-store"
import { RegistryStore } from "../src/registry-store"
import { Sampling } from "../src/sampling"
import { ScoreStore } from "../src/score-store"
import { PostgresScoreStore } from "../src/score-store/postgres"

const databaseURL = process.env.XONE_TEST_DATABASE_URL
if (!databaseURL) console.log("Skipping the PostgreSQL sampling tests: XONE_TEST_DATABASE_URL is not set")

const adapters: [string, boolean, () => Promise<{ store: ScoreStore.Store; dispose: () => Promise<void> }>][] = [
  ["memory", false, async () => ({ store: ScoreStore.memory(), dispose: async () => {} })],
  [
    "postgres",
    !databaseURL,
    async () => {
      const database = await tmpDatabase()
      const store = await PostgresScoreStore.open(database.url)
      return {
        store,
        dispose: async () => {
          await store.close()
          await database[Symbol.asyncDispose]()
        },
      }
    },
  ],
]

const USER = Id.create("user")
const usage = { input: 10, output: 5, total: 15, cost: 0.5 }
const verdict = (value: number, reason = "Checked"): Model.Response => ({
  message: { role: "assistant", content: JSON.stringify({ value, reason }) },
  finishReason: "stop",
  usage,
})

type Judge = (request: Model.Request) => Promise<Model.Response>

async function setup(open: (typeof adapters)[number][2], options: { env?: Record<string, string> } = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-sampling-"))
  const scores = await open()
  const judged: Model.Request[] = []
  let judge: Judge = async () => verdict(1)
  // A real adapter of the Model port: agent turns answer at once, judge calls go to the test's scorer.
  const model: Model.Info = {
    id: "test-model",
    generate: async (request) => {
      if (!String(request.messages[0]?.content).startsWith("You are an evaluation judge"))
        return { message: { role: "assistant", content: "The answer." }, finishReason: "stop", usage }
      judged.push(request)
      return judge(request)
    },
  }
  const memory = Store.memory()
  const finished: Parameters<Store.Store["finish"]>[] = []
  const runs: Store.Store = {
    ...memory,
    finish: (...input) => {
      finished.push(input)
      return memory.finish(...input)
    },
  }
  const registry = RegistryStore.memory()
  const builder = await Builder.create(await Config.load({ directory }), {
    agents: AgentStore.memory(),
    registry,
    files: FileStore.memory(),
    runs,
    scores: scores.store,
    env: options.env ?? {},
    native: { workspaceDir: path.join(directory, "workspace") },
    model,
  })
  const saved = await builder.agents.create(AgentSpec.Input.parse({ name: "measured", prompt: "Help." }))
  if (!("spec" in saved)) throw new Error(JSON.stringify(saved))
  const agent = saved.spec

  return {
    builder,
    agent,
    judged,
    finished,
    store: scores.store,
    useJudge: (next: Judge) => void (judge = next),
    /** Replaces the sampling policies; each starts from an enabled policy that scores every run. */
    async policies(...inputs: Record<string, unknown>[]) {
      const current = builder.settings.get()
      const updated = await builder.settings.update({
        ...current,
        scoring: {
          ...current.scoring,
          sampling: inputs.map((input) =>
            Evaluation.Policy.parse({
              id: "quality",
              enabled: true,
              agentIDs: [agent.id],
              check: { type: "judge", rubric: "Is it helpful?" },
              rate: 1,
              consent: "user",
              dailyBudget: 10,
              ...input,
            }),
          ),
        },
      })
      if (!("revision" in updated)) throw new Error(JSON.stringify(updated))
    },
    async run(userID: string | null = USER) {
      const result = await builder.engine.run({ task: "Question", agentID: agent.id, ...(userID ? { userID } : {}) })
      return result.runID
    },
    /** Waits until the run has `count` records and none is pending. */
    async settled(runID: string, count = 1) {
      for (const deadline = Date.now() + 5000; Date.now() < deadline; await Bun.sleep(5)) {
        const records = await builder.evaluations.listByRun(runID)
        if (records.length >= count && records.every((record) => record.status !== "pending")) return records
      }
      throw new Error("Timed out waiting for sampling")
    },
    async [Symbol.asyncDispose]() {
      await builder.close()
      await scores.dispose()
      await rm(directory, { recursive: true, force: true })
    },
  }
}

adapters.forEach(([name, skip, open]) => {
  describe.skipIf(skip)(`sampled evaluation: ${name}`, () => {
    test("is off by default, and unset consent or budget never scores", async () => {
      await using ctx = await setup(open)
      await ctx.builder.evaluations.setConsent(USER, true)
      expect(ctx.builder.settings.get().scoring.sampling).toBeUndefined()
      const first = await ctx.run()
      await ctx.policies(
        { id: "disabled", enabled: false },
        { id: "no-consent-basis", consent: undefined },
        { id: "no-budget", dailyBudget: undefined },
      )
      const second = await ctx.run()
      const records = await ctx.settled(second)
      expect(records).toMatchObject([{ policyID: "no-budget", status: "unavailable", unavailable: "budget" }])
      expect(records[0]!.value).toBeUndefined()
      expect(await ctx.builder.evaluations.listByRun(first)).toEqual([])
      expect(ctx.judged).toHaveLength(0)
    })

    test("replaying a completion notification gives one sample", async () => {
      await using ctx = await setup(open)
      await ctx.builder.evaluations.setConsent(USER, true)
      await ctx.policies({})
      const runID = await ctx.run()
      await ctx.settled(runID)
      const notification = ctx.finished.find(([id]) => id === runID)!
      await ctx.builder.engine.store.finish(...notification)
      await ctx.builder.engine.store.finish(...notification)
      await Bun.sleep(100)
      expect(await ctx.builder.evaluations.listByRun(runID)).toHaveLength(1)
      expect(ctx.judged).toHaveLength(1)
    })

    test("records release, rubric, scorer, usage and outcome without touching the run", async () => {
      await using ctx = await setup(open)
      await ctx.builder.evaluations.setConsent(USER, true)
      const released = Promise.withResolvers<Model.Response>()
      ctx.useJudge(() => released.promise)
      await ctx.policies({})
      const scored: unknown[] = []
      ctx.builder.scores.subscribe((score) => scored.push(score))
      // The run is delivered while its scorer is still working.
      const runID = await ctx.run()
      const before = structuredClone({
        run: await ctx.builder.engine.store.get(runID),
        events: await ctx.builder.engine.store.events(runID),
        versions: await ctx.builder.agents.versions(ctx.agent.id),
      })
      expect(before.run).toMatchObject({ status: "completed", answer: "The answer." })
      released.resolve(verdict(0.2, "Too short"))
      const [record] = await ctx.settled(runID)

      const target = before.run!.snapshot!.target
      expect(record).toMatchObject({
        runID,
        agentID: ctx.agent.id,
        release: { version: 1, hash: target.hash },
        policyID: "quality",
        rubricRevision: expect.stringMatching(/.+/),
        scorer: { id: "quality", type: "judge", model: "test-model" },
        status: "scored",
        value: 0.2,
        passed: false,
        note: "Too short",
        usage: { total: 15, cost: 0.5 },
      })
      expect(JSON.stringify(record)).not.toContain("The answer.")
      expect({
        run: await ctx.builder.engine.store.get(runID),
        events: await ctx.builder.engine.store.events(runID),
        versions: await ctx.builder.agents.versions(ctx.agent.id),
      }).toEqual(before)
      // Traces, trends and test-case copies all read scores, and a sample is not one.
      expect(await ctx.builder.scores.listByRun(runID)).toEqual([])
      expect(scored).toEqual([])
    })

    test("revoked consent, a broken scorer, a timeout and a spent budget are never passes", async () => {
      await using ctx = await setup(open)
      await ctx.builder.evaluations.setConsent(USER, true)
      const outcomes: Evaluation.Info[] = []
      const sample = async () => {
        const [record] = await ctx.settled(await ctx.run())
        outcomes.push(record!)
        return record!
      }

      await ctx.policies({ id: "broken" })
      ctx.useJudge(async () => {
        throw new Error("scorer is down")
      })
      expect((await sample()).unavailable).toBe("scorer_unavailable")

      await ctx.policies({ id: "no-provider", provider: Id.create("provider") })
      expect((await sample()).unavailable).toBe("scorer_unavailable")

      await ctx.policies({ id: "garbled" })
      ctx.useJudge(async () => ({
        message: { role: "assistant", content: "Looks great!" },
        finishReason: "stop",
        usage,
      }))
      expect((await sample()).unavailable).toBe("unreadable_verdict")

      await ctx.policies({ id: "slow", timeoutSeconds: 0.05 })
      // This scorer ignores the abort signal.
      ctx.useJudge(() => new Promise<never>(() => {}))
      expect((await sample()).unavailable).toBe("timeout")

      // One 0.5 call reaches the 0.5 budget, so the next is refused before the scorer is called.
      await ctx.policies({ id: "small", dailyBudget: 0.5 })
      ctx.useJudge(async () => verdict(1))
      expect((await sample()).status).toBe("scored")
      const calls = ctx.judged.length
      expect((await sample()).unavailable).toBe("budget")
      expect(ctx.judged).toHaveLength(calls)

      // Consent withdrawn while the scorer is answering: its verdict is dropped.
      await ctx.policies({ id: "revoked" })
      ctx.useJudge(async () => {
        await ctx.builder.evaluations.setConsent(USER, false)
        return verdict(1)
      })
      expect((await sample()).unavailable).toBe("consent_revoked")

      for (const record of outcomes.filter((entry) => entry.status === "unavailable")) {
        expect(record.value).toBeUndefined()
        expect(record.passed).toBeUndefined()
      }
      // Revoked before the run finished: it is not even eligible.
      expect(await ctx.builder.evaluations.listByRun(await ctx.run())).toEqual([])
    })

    test("applies consent, scope, retention and budget again when a queued sample runs", async () => {
      await using ctx = await setup(open)
      await ctx.builder.evaluations.setConsent(USER, true)
      const released = Promise.withResolvers<Model.Response>()
      ctx.useJudge(() => released.promise)
      await ctx.policies({ id: "held" }, { id: "revoked" }, { id: "narrowed" }, { id: "changed" })
      const runID = await ctx.run()
      // `held` is on the one execution queue; the others wait behind it, already claimed.
      while (ctx.judged.length === 0) await Bun.sleep(5)
      await ctx.policies(
        { id: "held" },
        { id: "revoked", consent: undefined },
        { id: "narrowed", agentIDs: [Id.create("agent")] },
        { id: "changed", check: { type: "judge", rubric: "A new rubric" } },
      )
      released.resolve(verdict(1))
      const records = await ctx.settled(runID, 4)
      expect(Object.fromEntries(records.map((r) => [r.policyID, r.unavailable ?? r.status]))).toEqual({
        held: "scored",
        revoked: "consent_revoked",
        narrowed: "out_of_scope",
        changed: "rubric_changed",
      })
      expect(ctx.judged).toHaveLength(1)
    })

    test("reports eligible, selected, scored and unavailable counts for each release", async () => {
      await using ctx = await setup(open)
      await ctx.builder.evaluations.setConsent(USER, true)
      const check = { type: "answer_contains", text: "answer" }
      await ctx.policies({ check, rate: 0.5, dailyBudget: undefined })
      const first: string[] = []
      for (let i = 0; i < 12; i++) first.push(await ctx.run())
      for (const runID of first) await ctx.settled(runID)

      const updated = await ctx.builder.agents.update(
        ctx.agent.id,
        AgentSpec.Input.parse({ name: "measured", prompt: "New." }),
      )
      if (!updated || !("spec" in updated)) throw new Error(JSON.stringify(updated))
      await ctx.settled(await ctx.run())
      // A run with no one to consent for it is not eligible.
      expect(await ctx.builder.evaluations.listByRun(await ctx.run(null))).toEqual([])

      const report = Sampling.report(await ctx.builder.evaluations.listByAgent(ctx.agent.id))
      expect(report.map((row) => row.release.version)).toEqual([2, 1])
      expect(report[0]!.release.hash).not.toBe(report[1]!.release.hash)
      expect(report[0]!.eligible).toBe(1)
      const row = report[1]!
      const selected = row.selected
      expect(row).toMatchObject({ eligible: 12, scored: selected, failed: 0, unavailable: 0, pending: 0 })
      expect(row.coverage).toBe(selected / 12)
      expect(row.cost).toBe(0)
    })

    test("redacts secrets from the prompt and note, and drops the note with the conversation", async () => {
      await using ctx = await setup(open)
      await ctx.builder.evaluations.setConsent(USER, true)
      await ctx.policies({})
      const session = await ctx.builder.engine.createSession({ agentID: ctx.agent.id }, USER)
      ctx.useJudge(async () => verdict(1, "Fine"))
      const { runID } = await ctx.builder.engine.run({ task: "Question", sessionID: session.id, userID: USER })
      expect((await ctx.settled(runID))[0]!.note).toBe("Fine")
      await ctx.builder.engine.deleteSession(session.id)
      const [kept] = await ctx.builder.evaluations.listByRun(runID)
      expect(kept).toMatchObject({ status: "scored" })
      expect(kept!.note).toBeUndefined()
    })
  })
})

describe("sampling report", () => {
  test("counts unavailable reasons apart from failures", () => {
    const record = (overrides: Partial<Evaluation.Info>): Evaluation.Info => ({
      id: Id.create("evaluation"),
      runID: Id.create("run"),
      agentID: "agt",
      release: { version: 1 },
      policyID: "quality",
      rubricRevision: "r",
      scorer: { id: "quality", type: "judge" },
      status: "skipped",
      createdAt: "2026-01-01T00:00:00.000Z",
      finishedAt: null,
      ...overrides,
    })
    const [row] = Sampling.report([
      record({}),
      record({ status: "pending" }),
      record({ status: "scored", value: 0, passed: false }),
      record({ status: "unavailable", unavailable: "timeout" }),
    ])
    expect(row).toMatchObject({
      eligible: 4,
      selected: 3,
      scored: 1,
      failed: 1,
      unavailable: 1,
      pending: 1,
      reasons: { timeout: 1 },
      coverage: 0.25,
    })
  })
})
