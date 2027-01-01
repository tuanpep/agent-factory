import { describe, expect, test } from "bun:test"

import { AgentTest } from "@xone/contracts/agent-test"
import { Id } from "@xone/contracts/id"
import { SharedExample } from "@xone/contracts/shared-example"

import { tmpDatabase } from "../../agent/test/lib/postgres"
import { AgentTestStore } from "../src/agent-test-store"
import { PostgresAgentTestStore } from "../src/agent-test-store/postgres"

const databaseURL = process.env.XONE_TEST_DATABASE_URL
if (!databaseURL) {
  console.log("Skipping the PostgreSQL agent test store tests: XONE_TEST_DATABASE_URL is not set")
}

const agentA = Id.create("agent")
const agentB = Id.create("agent")
const now = "2026-03-01T00:00:00.000Z"

function makeCase(agentID: string, overrides: Partial<AgentTest.Case> = {}): AgentTest.Case {
  return AgentTest.Case.parse({
    id: Id.create("agentTest"),
    agentID,
    name: "refunds",
    task: "Refund order 42",
    assertions: [{ type: "finished_ok" }, { type: "answer_contains", text: "refunded" }],
    createdAt: now,
    updatedAt: now,
    ...overrides,
  })
}

function makeRun(caseID: string, overrides: Partial<AgentTest.Run> = {}): AgentTest.Run {
  return AgentTest.Run.parse({
    id: Id.create("agentTestRun"),
    caseID,
    candidate: { agent: { draft: true }, overrides: [] },
    model: "scripted",
    status: "pending",
    results: [],
    createdAt: now,
    finishedAt: null,
    ...overrides,
  })
}

type Adapter = [string, boolean, () => Promise<{ store: AgentTestStore.Store; dispose: () => Promise<void> }>]

const adapters: Adapter[] = [
  [
    "memory",
    false,
    async () => {
      const store = AgentTestStore.memory()
      return { store, dispose: () => store.close() }
    },
  ],
  [
    "postgres",
    !databaseURL,
    async () => {
      const database = await tmpDatabase()
      const store = await PostgresAgentTestStore.open(database.url)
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

adapters.forEach(([name, skip, open]) => {
  describe.skipIf(skip)(`agent test store: ${name}`, () => {
    test("stores cases per agent, updates, lists and cascades remove to runs", async () => {
      const { store, dispose } = await open()
      try {
        const first = makeCase(agentA, { name: "first" })
        const second = makeCase(agentA, {
          name: "second",
          createdAt: "2026-03-01T00:00:01.000Z",
          updatedAt: "2026-03-01T00:00:01.000Z",
        })
        const other = makeCase(agentB, { name: "other-agent" })
        expect(await store.createCase(first)).toEqual(first)
        expect(await store.createCase(second)).toEqual(second)
        await store.createCase(other)

        expect(await store.listCases(agentA)).toEqual([first, second].toSorted((a, b) => a.id.localeCompare(b.id)))
        expect(await store.getCase(agentA, first.id)).toEqual(first)
        expect(await store.getCase(agentB, first.id)).toBeUndefined()
        expect(await store.getCase(agentA, Id.create("agentTest"))).toBeUndefined()

        const updated = {
          ...first,
          name: "first-renamed",
          task: "Refund order 99",
          updatedAt: "2026-03-02T00:00:00.000Z",
        }
        expect(await store.updateCase(updated)).toEqual(updated)
        expect(await store.getCase(agentA, first.id)).toEqual(updated)
        expect(await store.updateCase(makeCase(agentB, { id: first.id }))).toBeUndefined()

        const run = makeRun(first.id)
        await store.createRun(agentA, run)
        expect(await store.listRuns(agentA, first.id)).toEqual([run])
        expect(await store.getRun(agentA, run.id)).toEqual(run)
        expect(await store.getRun(agentB, run.id)).toBeUndefined()

        expect(await store.removeCase(agentB, first.id)).toBe(false)
        expect(await store.removeCase(agentA, first.id)).toBe(true)
        expect(await store.removeCase(agentA, first.id)).toBe(false)
        expect(await store.getCase(agentA, first.id)).toBeUndefined()
        expect(await store.listRuns(agentA, first.id)).toEqual([])
        expect(await store.getRun(agentA, run.id)).toBeUndefined()
        expect(await store.listCases(agentA)).toEqual([second])
        expect(await store.listCases(agentB)).toEqual([other])
      } finally {
        await dispose()
      }
    })

    test("retention keeps the last N runs per case and never drops the latest", async () => {
      const { store, dispose } = await open()
      try {
        const testCase = makeCase(agentA)
        await store.createCase(testCase)
        const runs = Array.from({ length: 5 }, (_, index) =>
          makeRun(testCase.id, {
            createdAt: `2026-03-01T00:00:0${index}.000Z`,
            status: index === 4 ? "passed" : "failed",
            results: index === 4 ? [{ index: 0, passed: true }] : [{ index: 0, passed: false, message: "no" }],
            finishedAt: `2026-03-01T00:00:0${index}.100Z`,
          }),
        )
        for (const run of runs) await store.createRun(agentA, run, { keepLast: 3 })

        const kept = await store.listRuns(agentA, testCase.id)
        expect(kept.map((entry) => entry.id)).toEqual([runs[4]!.id, runs[3]!.id, runs[2]!.id])
        expect(kept[0]?.status).toBe("passed")
        expect(await store.getRun(agentA, runs[0]!.id)).toBeUndefined()
        expect(await store.getRun(agentA, runs[1]!.id)).toBeUndefined()
        expect(await store.getRun(agentA, runs[4]!.id)).toEqual(runs[4])

        // keepLast below 1 still retains the newest run for the case.
        const newest = makeRun(testCase.id, {
          createdAt: "2026-03-01T00:00:10.000Z",
          status: "passed",
          results: [{ index: 0, passed: true }],
          finishedAt: "2026-03-01T00:00:10.100Z",
        })
        await store.createRun(agentA, newest, { keepLast: 0 })
        const afterZero = await store.listRuns(agentA, testCase.id)
        expect(afterZero.map((entry) => entry.id)).toEqual([newest.id])
        expect(afterZero[0]?.status).toBe("passed")
      } finally {
        await dispose()
      }
    })

    test("updates a run in place without changing retention of siblings", async () => {
      const { store, dispose } = await open()
      try {
        const testCase = makeCase(agentA)
        await store.createCase(testCase)
        const older = makeRun(testCase.id, {
          createdAt: "2026-03-01T00:00:00.000Z",
          status: "passed",
          results: [{ index: 0, passed: true }],
          finishedAt: "2026-03-01T00:00:00.100Z",
        })
        const pending = makeRun(testCase.id, {
          createdAt: "2026-03-01T00:00:01.000Z",
          status: "pending",
        })
        await store.createRun(agentA, older, { keepLast: 2 })
        await store.createRun(agentA, pending, { keepLast: 2 })

        const finished: AgentTest.Run = {
          ...pending,
          status: "failed",
          results: [{ index: 0, passed: false, message: "missing refunded" }],
          finishedAt: "2026-03-01T00:00:02.000Z",
          error: undefined,
        }
        expect(await store.updateRun(agentA, finished)).toEqual(finished)
        expect(await store.getRun(agentA, pending.id)).toEqual(finished)
        expect((await store.listRuns(agentA, testCase.id)).map((entry) => entry.id)).toEqual([pending.id, older.id])

        expect(await store.updateRun(agentB, finished)).toBeUndefined()
        expect(
          await store.updateRun(agentA, {
            ...finished,
            id: Id.create("agentTestRun"),
          }),
        ).toBeUndefined()
      } finally {
        await dispose()
      }
    })

    test("removeForAgent clears cases and runs for that agent only", async () => {
      const { store, dispose } = await open()
      try {
        const aCase = makeCase(agentA)
        const bCase = makeCase(agentB)
        await store.createCase(aCase)
        await store.createCase(bCase)
        await store.createRun(agentA, makeRun(aCase.id))
        await store.createRun(agentB, makeRun(bCase.id))
        await store.removeForAgent(agentA)
        expect(await store.listCases(agentA)).toEqual([])
        expect(await store.listRuns(agentA, aCase.id)).toEqual([])
        expect(await store.listCases(agentB)).toEqual([bCase])
        expect((await store.listRuns(agentB, bCase.id)).map((entry) => entry.caseID)).toEqual([bCase.id])
      } finally {
        await dispose()
      }
    })

    test("keeps an agent's newest shared examples and drops them with the agent", async () => {
      const { store, dispose } = await open()
      try {
        const example = (agentID: string) =>
          SharedExample.Info.parse({
            id: Id.create("sharedExample"),
            agentID,
            task: "Refund order 42",
            answer: "Done",
            rating: "up",
            createdAt: now,
          })
        const first = await store.createExample(example(agentA))
        const second = await store.createExample(example(agentA))
        const other = await store.createExample(example(agentB))
        expect(await store.listExamples(agentA)).toEqual([second, first])
        expect(await store.removeExample(agentB, first.id)).toBe(false)
        expect(await store.removeExample(agentA, first.id)).toBe(true)
        expect(await store.listExamples(agentA)).toEqual([second])
        await store.removeForAgent(agentA)
        expect(await store.listExamples(agentA)).toEqual([])
        expect(await store.listExamples(agentB)).toEqual([other])
      } finally {
        await dispose()
      }
    })
  })
})

test("retainCount clamps to at least one so the latest result is never dropped", () => {
  expect(AgentTestStore.retainCount(undefined)).toBe(AgentTestStore.DEFAULT_KEEP_LAST)
  expect(AgentTestStore.retainCount(5)).toBe(5)
  expect(AgentTestStore.retainCount(0)).toBe(1)
  expect(AgentTestStore.retainCount(-3)).toBe(1)
  expect(AgentTestStore.retainCount(2.9)).toBe(2)
})
