import { describe, expect, test } from "bun:test"

import type { Evaluation } from "@xone/contracts/evaluation"
import { Score } from "@xone/contracts/score"
import { Id } from "@xone/contracts/id"

import { tmpDatabase } from "../../agent/test/lib/postgres"
import { ScoreStore } from "../src/score-store"
import { PostgresScoreStore } from "../src/score-store/postgres"

const databaseURL = process.env.XONE_TEST_DATABASE_URL
if (!databaseURL) console.log("Skipping the PostgreSQL score store tests: XONE_TEST_DATABASE_URL is not set")

const adapters: [string, boolean, () => Promise<{ store: ScoreStore.Store; dispose: () => Promise<void> }>][] = [
  [
    "memory",
    false,
    async () => {
      const store = ScoreStore.memory()
      return { store, dispose: () => store.close() }
    },
  ],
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

function score(overrides: Partial<Score.Info> = {}): Score.Info {
  return {
    id: Id.create("score"),
    runID: "run_1",
    agentID: Id.create("agent"),
    agentVersion: 1,
    scorerID: "helpful",
    value: 0.5,
    reason: "Decent answer",
    source: "scorer",
    createdAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  }
}

function evaluation(overrides: Partial<Evaluation.Info> = {}): Evaluation.Info {
  return {
    id: Id.create("evaluation"),
    runID: "run_1",
    agentID: "agt_1",
    release: { version: 1, hash: "h1" },
    policyID: "quality",
    rubricRevision: "r1",
    scorer: { id: "quality", type: "judge" },
    status: "pending",
    createdAt: "2026-01-01T00:00:00.000Z",
    finishedAt: null,
    ...overrides,
  }
}

adapters.forEach(([name, skip, open]) => {
  describe.skipIf(skip)(`score store: ${name}`, () => {
    test("keeps one label per person and score, the latest one", async () => {
      const { store, dispose } = await open()
      try {
        const scored = score()
        await store.create(scored)
        const { agentID, runID, scorerID } = scored
        const label: Score.Label = {
          scoreID: scored.id,
          runID,
          agentID,
          scorerID,
          userID: "usr_a",
          verdict: "pass",
          updatedAt: "2026-01-02T00:00:00.000Z",
        }
        await store.saveLabel(label)
        await store.saveLabel({ ...label, userID: "usr_b" })
        await store.saveLabel({ ...label, verdict: "fail", updatedAt: "2026-01-03T00:00:00.000Z" })
        expect(await store.labelsByAgent(agentID)).toEqual([
          { ...label, verdict: "fail", updatedAt: "2026-01-03T00:00:00.000Z" },
          { ...label, userID: "usr_b" },
        ])
        expect(await store.labelsByAgent(Id.create("agent"))).toEqual([])
      } finally {
        await dispose()
      }
    })

    test("stores scores and lists them by run and agent oldest first", async () => {
      const { store, dispose } = await open()
      try {
        const agentID = Id.create("agent")
        const otherAgent = Id.create("agent")
        const first = score({
          runID: "run_a",
          agentID,
          source: "user",
          createdAt: "2026-01-01T00:00:00.000Z",
        })
        const second = score({
          runID: "run_a",
          agentID,
          scorerID: "second",
          createdAt: "2026-01-01T00:00:01.000Z",
        })
        const third = score({
          runID: "run_b",
          agentID,
          agentVersion: 2,
          scorerID: "other",
          value: 1,
          createdAt: "2026-01-01T00:00:02.000Z",
        })
        const unrelated = score({
          runID: "run_c",
          agentID: otherAgent,
          createdAt: "2026-01-01T00:00:03.000Z",
        })
        await store.create(second)
        await store.create(first)
        await store.create(third)
        await store.create(unrelated)

        expect(await store.listByRun("run_a")).toEqual([first, second])
        expect(await store.listByRun("run_missing")).toEqual([])
        expect(await store.listByAgent(agentID)).toEqual([first, second, third])
        expect(await store.listByAgent(otherAgent)).toEqual([unrelated])

        // Reads are copies: mutating a returned record does not change what is stored.
        const copied = (await store.listByRun("run_a"))[0]!
        copied.reason = "changed"
        expect((await store.listByRun("run_a"))[0]!.reason).toBe("Decent answer")
      } finally {
        await dispose()
      }
    })

    test("keeps one evaluation per run, rubric and policy, and settles it once", async () => {
      const { store, dispose } = await open()
      try {
        const first = evaluation()
        const claims = await Promise.all([first, evaluation(), evaluation()].map((r) => store.claimEvaluation(r)))
        expect(claims.filter(Boolean)).toHaveLength(1)
        const [kept] = await store.evaluationsByRun("run_1")
        expect(await store.claimEvaluation(evaluation({ rubricRevision: "r2" }))).toBe(true)
        expect(await store.claimEvaluation(evaluation({ policyID: "tone" }))).toBe(true)

        const scored: Evaluation.Info = {
          ...kept!,
          status: "scored",
          value: 1,
          passed: true,
          note: "Good",
          usage: { input: 1, output: 1, total: 2, cached: 0, cost: 0.25 },
          finishedAt: "2026-01-02T00:00:01.000Z",
        }
        expect(await store.settleEvaluation(scored)).toBe(true)
        expect(await store.settleEvaluation({ ...scored, value: 0 })).toBe(false)
        expect((await store.evaluationsByAgent("agt_1")).find((r) => r.id === scored.id)).toEqual(scored)
        expect(await store.evaluationCost("quality", "2026-01-02T00:00:00.000Z")).toBe(0.25)
        expect(await store.evaluationCost("quality", "2026-01-03T00:00:00.000Z")).toBe(0)
        expect(await store.evaluationCost("tone", "2026-01-01T00:00:00.000Z")).toBe(0)

        await store.redactEvaluations(["run_1"])
        const { note: _, ...redacted } = scored
        expect((await store.evaluationsByRun("run_1")).find((r) => r.id === scored.id)).toEqual(redacted)

        await store.interruptEvaluations("2026-01-01T00:00:01.000Z", "2026-01-02T00:00:00.000Z")
        const after = await store.evaluationsByRun("run_1")
        expect(after.map((r) => r.status).toSorted()).toEqual(["scored", "unavailable", "unavailable"])
        expect(after.filter((r) => r.unavailable === "interrupted")).toHaveLength(2)
      } finally {
        await dispose()
      }
    })

    test("finds a sent call of unknown cost once it is over", async () => {
      const { store, dispose } = await open()
      try {
        const record = evaluation()
        await store.claimEvaluation(record)
        const since = "2026-01-01T00:00:00.000Z"
        const unknown = (from = since, staleBefore = since) => store.evaluationCostUnknown("quality", from, staleBefore)
        const sent = { ...record, sentAt: "2026-01-01T10:00:00.000Z", costUnknown: true }
        expect(await store.settleEvaluation(sent)).toBe(true)
        // In flight: not yet lost.
        expect(await unknown()).toBe(false)
        expect(await unknown(since, "2026-01-01T10:00:01.000Z")).toBe(true)
        await store.settleEvaluation({ ...sent, status: "unavailable", unavailable: "timeout" })
        expect(await unknown()).toBe(true)
        expect(await unknown("2026-01-02T00:00:00.000Z")).toBe(false)
        expect(await store.evaluationCostUnknown("tone", since, since)).toBe(false)
      } finally {
        await dispose()
      }
    })

    test("removes expired evaluations and remembers consent", async () => {
      const { store, dispose } = await open()
      try {
        await store.claimEvaluation(evaluation({ expiresAt: "2026-02-01T00:00:00.000Z" }))
        await store.claimEvaluation(evaluation({ runID: "run_2" }))
        await store.expireEvaluations("2026-01-31T00:00:00.000Z")
        expect(await store.evaluationsByAgent("agt_1")).toHaveLength(2)
        await store.expireEvaluations("2026-02-01T00:00:00.000Z")
        expect((await store.evaluationsByAgent("agt_1")).map((r) => r.runID)).toEqual(["run_2"])

        expect(await store.consent("usr_1")).toBe(false)
        await store.setConsent("usr_1", true)
        expect(await store.consent("usr_1")).toBe(true)
        await store.setConsent("usr_1", false)
        expect(await store.consent("usr_1")).toBe(false)
      } finally {
        await dispose()
      }
    })
  })
})
