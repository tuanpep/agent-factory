import { describe, expect, test } from "bun:test"

import { Id } from "@xone/contracts/id"

import { tmpDatabase } from "../../agent/test/lib/postgres"
import { AgentGrantStore } from "../src/agent-grant-store"
import { PostgresAgentGrantStore } from "../src/agent-grant-store/postgres"

const databaseURL = process.env.XONE_TEST_DATABASE_URL
if (!databaseURL) console.log("Skipping the PostgreSQL agent grant store tests: XONE_TEST_DATABASE_URL is not set")

const adapters: [string, boolean, () => Promise<{ store: AgentGrantStore.Store; dispose: () => Promise<void> }>][] = [
  [
    "memory",
    false,
    async () => {
      const store = AgentGrantStore.memory()
      return { store, dispose: () => store.close() }
    },
  ],
  [
    "postgres",
    !databaseURL,
    async () => {
      const database = await tmpDatabase()
      const store = await PostgresAgentGrantStore.open(database.url)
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
  describe.skipIf(skip)(`agent grant store: ${name}`, () => {
    test("stores a grant, lists it by agent, and remembers the backfill", async () => {
      const { store, dispose } = await open()
      try {
        const agentID = Id.create("agent")
        const grant = {
          id: Id.create("agentGrant"),
          agentID,
          audience: { kind: "everyone" as const },
          grantedBy: null,
          expiresAt: null,
          createdAt: new Date().toISOString(),
        }
        expect(await store.backfilled()).toBe(false)
        expect(await store.insert(grant)).toEqual(grant)
        expect(await store.get(grant.id)).toEqual(grant)
        expect(await store.listByAgent(agentID)).toEqual([grant])
        await store.markBackfilled()
        expect(await store.backfilled()).toBe(true)
        await store.removeByAgent(agentID)
        expect(await store.list()).toEqual([])
      } finally {
        await dispose()
      }
    })
  })
})
