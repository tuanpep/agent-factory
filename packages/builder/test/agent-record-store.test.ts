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

    test("reads every field back as it was saved", async () => {
      const { store, dispose } = await open()
      try {
        const first = proposed({ agentID: Id.create("agent"), published: true, ownerID: Id.create("user") })
        await store.insertIfAbsent(first)
        const at = "2026-12-31T10:00:00.000Z"
        const full = {
          ...first,
          scope: "team" as const,
          state: "paused" as const,
          backupOwnerID: Id.create("user"),
          teamID: Id.create("team"),
          purpose: "Help the team.",
          riskTier: "assisted" as const,
          liveTier: "read-only" as const,
          actsAs: "agent" as const,
          principalID: Id.create("user"),
          ownerConfirmedAt: at,
          lastReviewedAt: at,
          reviewDue: at,
          lastUsedAt: at,
          statusReason: "Held.",
          listed: true,
          successorID: Id.create("user"),
          handOverAt: at,
          ownerlessSince: at,
        }
        const saved = await store.save(full, 1)
        expect(saved).toEqual({ ...full, revision: 2 })
        expect(await store.list()).toEqual([saved])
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
