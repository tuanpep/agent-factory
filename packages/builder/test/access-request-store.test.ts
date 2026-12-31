import { describe, expect, test } from "bun:test"

import { Id } from "@xone/contracts/id"

import { tmpDatabase } from "../../agent/test/lib/postgres"
import { AccessRequestStore } from "../src/access-request-store"
import { PostgresAccessRequestStore } from "../src/access-request-store/postgres"

const databaseURL = process.env.XONE_TEST_DATABASE_URL
if (!databaseURL) console.log("Skipping the PostgreSQL access request store tests: XONE_TEST_DATABASE_URL is not set")

const adapters: [string, boolean, () => Promise<{ store: AccessRequestStore.Store; dispose: () => Promise<void> }>][] =
  [
    [
      "memory",
      false,
      async () => {
        const store = AccessRequestStore.memory()
        return { store, dispose: () => store.close() }
      },
    ],
    [
      "postgres",
      !databaseURL,
      async () => {
        const database = await tmpDatabase()
        const store = await PostgresAccessRequestStore.open(database.url)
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
  describe.skipIf(skip)(`access request store: ${name}`, () => {
    test("stores a request and the extra reader an approval grants", async () => {
      const { store, dispose } = await open()
      try {
        const record = await store.insert({
          id: Id.create("accessRequest"),
          agentID: Id.create("agent"),
          requesterID: Id.create("user"),
          reason: "Need it for orders.",
          need: "use",
          itemID: Id.create("agent"),
          state: "pending",
          decisionNote: null,
          reviewerID: null,
          createdAt: "2026-01-01T00:00:00.000Z",
          decidedAt: null,
        })
        expect(await store.get(record.id)).toEqual(record)
        const saved = await store.save({
          ...record,
          state: "approved",
          decisionNote: "Yes.",
          reviewerID: Id.create("user"),
          decidedAt: "2026-01-02T00:00:00.000Z",
        })
        expect(saved.state).toBe("approved")
        expect((await store.list()).map((item) => item.id)).toEqual([record.id])
        await store.addReader({ kind: "toolbox", itemID: "tbx_1", userID: record.requesterID })
        await store.addReader({ kind: "toolbox", itemID: "tbx_1", userID: record.requesterID })
        expect(await store.readers()).toEqual([{ kind: "toolbox", itemID: "tbx_1", userID: record.requesterID }])
      } finally {
        await dispose()
      }
    })
  })
})
