import { describe, expect, test } from "bun:test"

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

adapters.forEach(([name, skip, open]) => {
  describe.skipIf(skip)(`score store: ${name}`, () => {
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
  })
})
