import { describe, expect, test } from "bun:test"

import { tmpDatabase, url } from "../../agent/test/lib/postgres"
import { PushStore } from "../src/push-store"
import { PostgresPushStore } from "../src/push-store/postgres"

if (!url) console.log("Skipping the PostgreSQL push store tests: XONE_TEST_DATABASE_URL is not set")

/** An empty store of each kind, closed and gone after the test. */
const adapters = {
  memory: async () => {
    const store = PushStore.memory()
    return { store, [Symbol.asyncDispose]: () => store.close() }
  },
  postgres: async () => {
    const database = await tmpDatabase()
    const store = await PostgresPushStore.open(database.url)
    return {
      store,
      [Symbol.asyncDispose]: async () => {
        await store.close()
        await database[Symbol.asyncDispose]()
      },
    }
  },
}

const at = (minute: number) => new Date(Date.UTC(2030, 0, 1, 0, minute)).toISOString()
const sealed = { keyID: "k1", alg: "AES-256-GCM" as const, nonce: "n", ciphertext: "c" }

const config = (taskID: string, id: string, minute = 0): PushStore.ConfigRecord => ({
  taskID,
  id,
  url: "https://receiver.example.test/hook",
  scheme: "Bearer",
  sealed: null,
  createdAt: at(minute),
})

const delivery = (id: string, identity: string, options: Partial<PushStore.DeliveryRecord> = {}) => ({
  id,
  taskID: "run_a",
  configID: "one",
  identity,
  final: false,
  payload: "{}",
  state: "pending" as const,
  attempts: 0,
  nextAt: at(0),
  revision: 0,
  ...options,
})

for (const [name, make] of Object.entries(adapters)) {
  describe.skipIf(name === "postgres" && !url)(`push store (${name})`, () => {
    test("keeps settings per task up to a limit, replaces by ID and removes idempotently", async () => {
      await using made = await make()
      const { store } = made
      expect(await store.putConfig(config("run_a", "two", 2), 2)).toBe(true)
      expect(await store.putConfig(config("run_a", "one", 1), 2)).toBe(true)
      expect(await store.putConfig(config("run_a", "three", 3), 2)).toBe(false)
      expect(await store.putConfig({ ...config("run_a", "one", 1), sealed }, 2)).toBe(true)
      expect(await store.putConfig(config("run_b", "one"), 2)).toBe(true)
      expect((await store.configs("run_a")).map((entry) => entry.id)).toEqual(["one", "two"])
      expect(await store.config("run_a", "one")).toEqual({ ...config("run_a", "one", 1), sealed })
      expect(await store.config("run_a", "three")).toBeUndefined()
      expect((await store.sealedConfigs()).map((entry) => [entry.taskID, entry.id])).toEqual([["run_a", "one"]])

      await store.removeConfig("run_a", "one")
      await store.removeConfig("run_a", "one")
      expect((await store.configs("run_a")).map((entry) => entry.id)).toEqual(["two"])
      await store.removeTask("run_a")
      expect(await store.configs("run_a")).toEqual([])
      expect((await store.configs("run_b")).length).toBe(1)
    })

    test("admits no more than the limit when settings are added at once", async () => {
      await using made = await make()
      const added = await Promise.all(
        ["a", "b", "c", "d", "e"].map((id) => made.store.putConfig(config("run_a", id), 2)),
      )
      expect(added.filter(Boolean).length).toBe(2)
      expect((await made.store.configs("run_a")).length).toBe(2)
    })

    test("replaces a sealed value only while it is the expected one", async () => {
      await using made = await make()
      const { store } = made
      await store.putConfig({ ...config("run_a", "one"), sealed }, 10)
      const next = { ...sealed, keyID: "k2" }
      expect(await store.replaceSealed("run_a", "one", next, sealed)).toBe(false)
      expect(await store.replaceSealed("run_a", "one", sealed, next)).toBe(true)
      expect((await store.config("run_a", "one"))?.sealed).toEqual(next)
      expect(await store.replaceSealed("run_a", "gone", sealed, next)).toBe(false)
    })

    test("queues each identity once, keeps only the newest pending and nothing after the end", async () => {
      await using made = await make()
      const { store } = made
      await store.enqueue(delivery("pnd_0", "waiting:w0"))
      expect(await store.deliveries("run_a")).toEqual([])

      await store.putConfig(config("run_a", "one"), 10)
      await store.enqueue(delivery("pnd_1", "waiting:w1"))
      await store.enqueue(delivery("pnd_2", "waiting:w1"))
      await store.enqueue(delivery("pnd_3", "waiting:w2"))
      expect(await store.watched()).toEqual(["run_a"])
      await store.enqueue(delivery("pnd_4", "ended", { final: true }))
      await store.enqueue(delivery("pnd_5", "waiting:w3"))
      expect((await store.deliveries("run_a")).map((entry) => [entry.id, entry.state])).toEqual([
        ["pnd_1", "superseded"],
        ["pnd_3", "superseded"],
        ["pnd_4", "pending"],
      ])
      expect(await store.watched()).toEqual([])
    })

    test("saves a delivery by revision, and prunes a setting once its end is finished", async () => {
      await using made = await make()
      const { store } = made
      await store.putConfig(config("run_a", "one"), 10)
      await store.enqueue(delivery("pnd_1", "ended", { final: true, nextAt: at(5) }))
      expect(await store.due(at(4), 10)).toEqual([])
      const [due] = await store.due(at(5), 10)
      const claimed = await store.saveDelivery({ ...due!, nextAt: at(7) })
      expect(claimed?.revision).toBe(1)
      expect(await store.saveDelivery({ ...due!, nextAt: at(9) })).toBeUndefined()
      expect(await store.due(at(5), 10)).toEqual([])

      await store.prune()
      expect((await store.configs("run_a")).length).toBe(1)
      await store.saveDelivery({ ...claimed!, state: "delivered" })
      await store.prune()
      expect(await store.configs("run_a")).toEqual([])
      expect(await store.deliveries("run_a")).toEqual([])
    })
  })
}
