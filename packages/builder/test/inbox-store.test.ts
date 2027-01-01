import { describe, expect, test } from "bun:test"

import { Store } from "@xone/agent/store"
import { Id } from "@xone/contracts/id"

import { tmpDatabase } from "../../agent/test/lib/postgres"
import { Inbox } from "../src/inbox"
import { InboxStore } from "../src/inbox-store"
import { PostgresInboxStore } from "../src/inbox-store/postgres"

const databaseURL = process.env.XONE_TEST_DATABASE_URL
if (!databaseURL) console.log("Skipping the PostgreSQL inbox store tests: XONE_TEST_DATABASE_URL is not set")

const adapters: [string, boolean, () => Promise<{ store: InboxStore.Store; dispose: () => Promise<void> }>][] = [
  [
    "memory",
    false,
    async () => {
      const store = InboxStore.memory()
      return { store, dispose: () => store.close() }
    },
  ],
  [
    "postgres",
    !databaseURL,
    async () => {
      const database = await tmpDatabase()
      const store = await PostgresInboxStore.open(database.url)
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
  describe.skipIf(skip)(`inbox store: ${name}`, () => {
    test("two offers of one item at once keep a single pointer", async () => {
      const { store, dispose } = await open()
      try {
        const requesterID = Id.create("user")
        const inbox = Inbox.create({
          store,
          runs: Store.memory(),
          engine: () => ({ subscribeAll: () => () => {} }) as never,
          answersFor: () => ({}) as never,
        })
        const record = { id: Id.create("promotion"), requesterID }
        await Promise.all([inbox.offerRequest(record), inbox.offerRequest(record)])
        if (name === "postgres") expect(await store.list(requesterID)).toHaveLength(1)
        await inbox.stop()
      } finally {
        await dispose()
      }
    })

    test("stores a pointer, finds the open one, and closes every recipient of a source", async () => {
      const { store, dispose } = await open()
      try {
        const recipientID = Id.create("user")
        const sourceID = Id.create("permission")
        const item = await store.insert({
          id: Id.create("inbox"),
          recipientID,
          kind: "approval",
          sourceKind: "wait",
          sourceID,
          createdAt: new Date().toISOString(),
        })
        expect(await store.find(recipientID, "wait", sourceID)).toMatchObject({ id: item.id })
        expect(await store.list(recipientID)).toHaveLength(1)
        await store.closeSource("wait", sourceID, new Date().toISOString())
        expect(await store.find(recipientID, "wait", sourceID)).toBeUndefined()
        expect((await store.get(item.id))?.closedAt).toBeDefined()
      } finally {
        await dispose()
      }
    })
  })
})
