import { describe, expect, test } from "bun:test"

import type { Model } from "@xone/agent/model"

import { tmpDatabase } from "../../agent/test/lib/postgres"
import { MemorySemantic } from "../src/memory-semantic"
import { MemoryStore } from "../src/memory-store"
import { PostgresMemoryStore } from "../src/memory-store/postgres"

const databaseURL = process.env.XONE_TEST_DATABASE_URL
if (!databaseURL) console.log("Skipping the PostgreSQL semantic memory test: XONE_TEST_DATABASE_URL is not set")

const vectorOf = (text: string) => [/dog|puppy/i.test(text) ? 1 : 0, /coffee|espresso/i.test(text) ? 1 : 0, 0.1]

function recording() {
  const sent: string[] = []
  const embedder: Model.Embedder = {
    id: "test-embed",
    async embed(texts) {
      sent.push(...texts)
      return texts.map(vectorOf)
    },
  }
  return { sent, embedder }
}

const adapters: [string, boolean, () => Promise<{ store: MemoryStore.Store; dispose: () => Promise<void> }>][] = [
  ["memory", false, async () => ({ store: MemoryStore.memory(), dispose: async () => {} })],
  [
    "postgres",
    !databaseURL,
    async () => {
      const database = await tmpDatabase()
      const store = await PostgresMemoryStore.open(database.url)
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

const user = "usr_a"
const namespace = `user:${user}/agent:agt_1`
const query = { query: "my dog", status: "active" as const }

for (const [name, skip, open] of adapters)
  describe.skipIf(skip)(`semantic memory: ${name}`, () => {
    const setup = async (embedder?: Model.Embedder) => {
      const { store, dispose } = await open()
      const semantic = MemorySemantic.create({
        store,
        ...(embedder ? { embedder } : {}),
        embedding: () => undefined,
        provider: () => undefined,
      })
      return {
        store,
        semantic,
        memories: semantic.store,
        texts: async (search = query) => (await semantic.store.list(namespace, search)).map((entry) => entry.text),
        async [Symbol.asyncDispose]() {
          semantic.stop()
          await semantic.settled()
          await dispose()
        },
      }
    }

    test("is hybrid with an embedding model and lexical without one", async () => {
      const { embedder } = recording()
      await using lexical = await setup()
      await lexical.memories.save(namespace, "Has a puppy")
      expect(await lexical.texts()).toEqual([])

      await using hybrid = await setup(embedder)
      await hybrid.memories.save(namespace, "Has a puppy")
      await hybrid.memories.save(namespace, "Walks my dog daily")
      await hybrid.memories.save(namespace, "Takes espresso")
      await hybrid.semantic.settled()
      // Matching both ways outranks matching by meaning alone; the unrelated entry is left out.
      expect(await hybrid.texts()).toEqual(["Walks my dog daily", "Has a puppy"])
    })

    test("a failing model leaves the search lexical and the entry to be embedded later", async () => {
      await using ctx = await setup({ id: "test-embed", embed: () => Promise.reject(new Error("down")) })
      await ctx.memories.save(namespace, "Walks my dog daily")
      await ctx.semantic.settled()
      expect(await ctx.texts()).toEqual(["Walks my dog daily"])
      expect(await ctx.store.pendingEmbeddings("test-embed")).toHaveLength(1)
    })

    test("deletion, invalidation, correction and opting out remove vectors", async () => {
      const { sent, embedder } = recording()
      await using ctx = await setup(embedder)
      const pending = async () => (await ctx.store.pendingEmbeddings("test-embed")).map((entry) => entry.text)
      const hits = async () =>
        (
          await ctx.store.list(namespace, {
            query: "unmatched",
            vector: { model: "test-embed", vector: vectorOf("dog") },
          })
        ).map((entry) => entry.text)
      const puppy = await ctx.memories.save(namespace, "Has a puppy")
      await ctx.semantic.settled()
      expect(await hits()).toEqual(["Has a puppy"])
      expect(await pending()).toEqual([])

      // A correction drops the old vector at once; the new text gets its own.
      await ctx.store.update(namespace, puppy.id, { text: "Has two puppies, one dog" })
      expect(await hits()).toEqual([])
      const current = (await ctx.store.get(puppy.id))!
      expect(await ctx.store.setEmbedding(puppy.id, current.revision - 1, { model: "m", vector: [1] })).toBeFalse()

      await ctx.memories.update(namespace, puppy.id, { pinned: true })
      await ctx.semantic.settled()
      expect(await hits()).toEqual(["Has two puppies, one dog"])

      await ctx.memories.update(namespace, puppy.id, { status: "invalid" })
      await ctx.memories.update(namespace, puppy.id, { status: "active", source: { by: "user" } })
      await ctx.semantic.settled()
      expect(await hits()).toHaveLength(1)

      await ctx.memories.setPreferences(user, { optedOut: true })
      expect(await hits()).toEqual([])
      expect(await pending()).toEqual([])
      const latest = (await ctx.store.get(puppy.id))!
      expect(await ctx.store.setEmbedding(puppy.id, latest.revision, { model: "m", vector: [1] })).toBeFalse()
      sent.length = 0
      await ctx.texts()
      await ctx.semantic.settled()
      expect(sent).toEqual([])

      await ctx.memories.setPreferences(user, { optedOut: false })
      await ctx.semantic.settled()
      expect(await hits()).toHaveLength(1)

      await ctx.memories.removeOwned(user, puppy.id)
      expect(await hits()).toEqual([])
    })
  })
