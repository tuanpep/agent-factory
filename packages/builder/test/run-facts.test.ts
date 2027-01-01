/** AGE-135: what is kept of a run, on both fact stores. */
import { describe, expect, test } from "bun:test"
import { Store } from "@xone/agent/store"
import { TokenUsage } from "@xone/contracts/token-usage"

import { tmpDatabase, url } from "../../agent/test/lib/postgres"
import { RunFactStore } from "../src/run-fact-store"
import { PostgresRunFactStore } from "../src/run-fact-store/postgres"
import { RunFacts } from "../src/run-facts"

if (!url) console.log("Skipping the PostgreSQL run fact store tests: XONE_TEST_DATABASE_URL is not set")

const adapters = {
  memory: async () => ({ store: RunFactStore.memory(), [Symbol.asyncDispose]: async () => {} }),
  postgres: async () => {
    const database = await tmpDatabase()
    const store = await PostgresRunFactStore.open(database.url)
    return {
      store,
      [Symbol.asyncDispose]: async () => {
        await store.close()
        await database[Symbol.asyncDispose]()
      },
    }
  },
}

const ended: Store.Outcome = {
  status: "completed",
  answer: "MARKER answer",
  steps: 1,
  toolCalls: 0,
  toolErrors: 0,
  usage: TokenUsage.empty(),
  messages: [{ role: "user", content: "MARKER message" }],
}

function setup(facts: RunFactStore.Store, runs = Store.memory()) {
  const service = RunFacts.create({
    runs,
    facts,
    agent: () => ({ scope: "team", teamID: "team_1" }),
    settled: async () => {},
  })
  const start = (id: string, extra: Partial<Store.CreateInput> = {}) =>
    runs.create({ id, task: "MARKER task", agentID: "agt_1", agent: "a", model: "m", owner: "proc_1", ...extra })
  return { runs, service, start }
}

for (const [name, make] of Object.entries(adapters)) {
  describe.skipIf(name === "postgres" && !url)(`run facts (${name})`, () => {
    test("backfills finished runs in batches, once", async () => {
      await using made = await make()
      const { runs, service, start } = setup(made.store)
      for (const id of ["run_1", "run_2", "run_3", "run_4"]) await start(id, { userID: "user_1" })
      for (const id of ["run_1", "run_2", "run_3"]) await runs.finish(id, "proc_1", ended)

      expect(await service.backfill(2)).toBe(3)
      expect(await service.backfill(2)).toBe(0)
      const { items } = await service.list()
      expect(items.map((fact) => [fact.runID, fact.revision])).toEqual([
        ["run_3", 1],
        ["run_2", 1],
        ["run_1", 1],
      ])
      expect(items[0]).toMatchObject({ scope: "team", teamID: "team_1", userID: "user_1", accountID: "user_1" })
      expect(JSON.stringify(items)).not.toContain("MARKER")
      expect((await service.list({ limit: 2 })).truncated).toBe(true)
      expect((await service.list({ userID: "user_2" })).items).toEqual([])
    })

    test("marks each run as interactive, background or test", async () => {
      await using made = await make()
      const { runs, service, start } = setup(made.store)
      const draft = {
        target: { kind: "draft" as const, revision: 2, hash: "h" },
        limits: { maxSteps: 5 },
      }
      await start("run_1", { origin: { kind: "chat" } })
      await start("run_2", { origin: { kind: "cron", triggerID: "trg_1" } })
      await start("run_3", { origin: { kind: "mcp", keyID: "key_1" } })
      await start("run_4", { origin: { kind: "mcp", keyID: "key_1", grantID: "grant_1" } })
      await start("run_5", { origin: { kind: "api" }, snapshot: draft })
      await start("run_6", { origin: { kind: "api" }, parentRunID: "run_5" })
      for (const id of ["run_1", "run_2", "run_3", "run_4", "run_5", "run_6"]) await runs.finish(id, "proc_1", ended)
      await service.backfill()
      const found = (await service.list()).items.toReversed()
      expect(found.map((fact) => fact.workClass)).toEqual([
        "interactive",
        "background",
        "background",
        "background",
        "test",
        "test",
      ])
      expect(found[4]!.target).toEqual({ kind: "draft", number: 2, hash: "h" })
    })

    test("keeps the chat when its facts cannot be stored", async () => {
      await using made = await make()
      const { runs, service, start } = setup({
        ...made.store,
        append: async () => {
          throw new Error("store down")
        },
      })
      await runs.createSession({ id: "ses_1", agentID: "agt_1", agent: "a", title: "t" })
      await start("run_1", { sessionID: "ses_1" })
      await runs.finish("run_1", "proc_1", ended)
      await expect(service.wrap(runs).deleteSession("ses_1")).rejects.toThrow("store down")
      expect(await runs.get("run_1")).toBeDefined()
    })

    test("refuses a second copy of one revision", async () => {
      await using made = await make()
      const { runs, service, start } = setup(made.store)
      await start("run_1")
      await runs.finish("run_1", "proc_1", ended)
      await service.backfill()
      const [fact] = await made.store.revisions("run_1")
      expect(await made.store.append({ ...fact!, toolCalls: 9 })).toBe(false)
      expect(await made.store.revisions("run_1")).toEqual([fact!])
    })
  })
}
