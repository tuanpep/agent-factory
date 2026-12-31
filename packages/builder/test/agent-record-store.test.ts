import { describe, expect, test } from "bun:test"

import { Id } from "@xone/contracts/id"

import { tmpDatabase } from "../../agent/test/lib/postgres"
import { proposed } from "../src/agent-records"
import { AgentRecordStore } from "../src/agent-record-store"
import { PostgresAgentRecordStore } from "../src/agent-record-store/postgres"

const databaseURL = process.env.XONE_TEST_DATABASE_URL
if (!databaseURL) console.log("Skipping the PostgreSQL agent record store tests: XONE_TEST_DATABASE_URL is not set")

const adapters: [string, boolean, () => Promise<{ store: AgentRecordStore.Store; dispose: () => Promise<void> }>][] = [
  [
    "memory",
    false,
    async () => {
      const store = AgentRecordStore.memory()
      return { store, dispose: () => store.close() }
    },
  ],
  [
    "postgres",
    !databaseURL,
    async () => {
      const database = await tmpDatabase()
      const store = await PostgresAgentRecordStore.open(database.url)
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
  describe.skipIf(skip)(`agent record store: ${name}`, () => {
    test("stores one record per agent and leaves a second insert unchanged", async () => {
      const { store, dispose } = await open()
      try {
        const agentID = Id.create("agent")
        const first = proposed({ agentID, published: true, ownerID: Id.create("user") })
        expect(await store.insertIfAbsent(first)).toEqual(first)
        const again = proposed({ agentID, published: false, ownerID: null })
        expect(await store.insertIfAbsent(again)).toEqual(first)
        expect(await store.get(agentID)).toEqual(first)
        expect(await store.list()).toEqual([first])
      } finally {
        await dispose()
      }
    })

    test("saves only while the revision still matches, then removes the record", async () => {
      const { store, dispose } = await open()
      try {
        const agentID = Id.create("agent")
        const first = proposed({ agentID, published: false, ownerID: null })
        await store.insertIfAbsent(first)
        const saved = await store.save({ ...first, purpose: "Help the team." }, 1)
        expect(saved).toMatchObject({ purpose: "Help the team.", revision: 2, state: "configuring" })
        await expect(store.save({ ...saved, purpose: "Other" }, 1)).rejects.toThrow()
        expect(await store.get(agentID)).toEqual(saved)
        await store.remove(agentID)
        expect(await store.get(agentID)).toBeUndefined()
        expect(await store.list()).toEqual([])
      } finally {
        await dispose()
      }
    })
  })
})
