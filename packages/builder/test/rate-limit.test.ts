import { describe, expect, test } from "bun:test"

import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"

import { tmpDatabase, url } from "../../agent/test/lib/postgres"
import { RateLimit } from "../src/rate-limit"
import { PostgresRateLimitStore } from "../src/rate-limit/postgres"

const BASE = 1_700_000_000_000
const CLEAR_AT = BASE + 86_400_000

async function clear(store: RateLimit.Store) {
  await store.prune(CLEAR_AT)
  expect(await store.size(CLEAR_AT)).toBe(0)
}

/** Shared behavior every RateLimit adapter must satisfy. */
async function verifyRateLimitStore(store: RateLimit.Store) {
  const policy = { maxFailures: 2, windowMs: 60_000, blockMs: 120_000 }
  const email = "login:email:user@example.test"

  await clear(store)
  expect(await store.blocked(email, BASE)).toEqual({ blocked: false, retryAfterSeconds: 0 })
  expect(await store.fail(email, policy, BASE)).toEqual({ blocked: false, retryAfterSeconds: 0 })
  expect(await store.blocked(email, BASE)).toEqual({ blocked: false, retryAfterSeconds: 0 })
  expect(await store.size(BASE)).toBe(1)
  expect(await store.fail(email, policy, BASE + 1000)).toEqual({ blocked: true, retryAfterSeconds: 120 })
  expect(await store.blocked(email, BASE + 1000)).toEqual({ blocked: true, retryAfterSeconds: 120 })
  expect(await store.blocked(email, BASE + 61_000)).toEqual({ blocked: true, retryAfterSeconds: 60 })
  expect(await store.blocked(email, BASE + 121_000)).toEqual({ blocked: false, retryAfterSeconds: 0 })
  expect(await store.size(BASE + 121_000)).toBe(0)

  await clear(store)
  const reset = "reset:email:user@example.test"
  await store.fail(reset, policy, BASE)
  expect(await store.fail(reset, { maxFailures: 2, windowMs: 60_000, blockMs: 120_000 }, BASE + 60_000)).toEqual({
    blocked: false,
    retryAfterSeconds: 0,
  })

  await clear(store)
  const invite = "invite:ip:203.0.113.5"
  await store.fail(invite, { maxFailures: 2, windowMs: 60_000, blockMs: 90_000 }, BASE)
  expect(await store.fail(invite, { maxFailures: 2, windowMs: 60_000, blockMs: 90_000 }, BASE + 1000)).toEqual({
    blocked: true,
    retryAfterSeconds: 90,
  })
  await store.reset(invite)
  expect(await store.blocked(invite, BASE + 1000)).toEqual({ blocked: false, retryAfterSeconds: 0 })
  expect(await store.size(BASE + 1000)).toBe(0)

  await clear(store)
  const single = "login:ip:198.51.100.2"
  expect(await store.fail(single, { maxFailures: 1, windowMs: 60_000, blockMs: 90_000 }, BASE)).toEqual({
    blocked: true,
    retryAfterSeconds: 90,
  })
  expect(await store.blocked(single, BASE + 30_000)).toEqual({ blocked: true, retryAfterSeconds: 60 })
  expect(await store.blocked(single, BASE + 90_000)).toEqual({ blocked: false, retryAfterSeconds: 0 })

  await clear(store)
  const expiredKey = "login:email:expired@example.test"
  const activeKey = "login:email:active@example.test"
  await store.fail(expiredKey, policy, BASE)
  await store.fail(activeKey, policy, BASE + 50_000)
  await store.prune(BASE + 60_000)
  expect(await store.size(BASE + 60_000)).toBe(1)
  expect(await store.blocked(activeKey, BASE + 60_000)).toEqual({ blocked: false, retryAfterSeconds: 0 })
  expect(await store.size(BASE + 60_000)).toBe(1)
  expect(await store.blocked(expiredKey, BASE + 60_000)).toEqual({ blocked: false, retryAfterSeconds: 0 })

  await clear(store)
  const webhook = "webhook:trigger:trg_1"
  const window = { maxRequests: 2, windowMs: 60_000 }
  expect(await store.hit(webhook, window, BASE)).toEqual({ blocked: false, retryAfterSeconds: 0 })
  expect(await store.hit(webhook, window, BASE + 10_000)).toEqual({ blocked: false, retryAfterSeconds: 0 })
  expect(await store.hit(webhook, window, BASE + 20_000)).toEqual({ blocked: true, retryAfterSeconds: 40 })
  expect(await store.hit(webhook, window, BASE + 30_000)).toEqual({ blocked: true, retryAfterSeconds: 30 })
  expect(await store.hit(webhook, window, BASE + 60_000)).toEqual({ blocked: false, retryAfterSeconds: 0 })
  await clear(store)
}

describe("RateLimit store contract", () => {
  test("memory adapter", async () => {
    const store = RateLimit.memory()
    try {
      await verifyRateLimitStore(store)
    } finally {
      await store.close()
    }
  })
})

test.skipIf(!url)("PostgreSQL: RateLimit store satisfies the contract", async () => {
  await using database = await tmpDatabase()
  const sql = Database.open(database.url)
  try {
    await Migrations.applyAll(sql, [PostgresRateLimitStore.migration])
    await verifyRateLimitStore(PostgresRateLimitStore.connect(sql))
  } finally {
    await sql.close()
  }
})

test("memory adapter caps its map and evicts the least recently touched key", async () => {
  const store = RateLimit.memory({ maxEntries: 2 })
  const policy = { maxFailures: 2, windowMs: 60_000, blockMs: 120_000 }
  await store.fail("login:email:a@example.test", policy, BASE)
  await store.fail("login:email:a@example.test", policy, BASE)
  await store.fail("login:email:b@example.test", policy, BASE)
  expect(await store.size(BASE)).toBe(2)
  expect((await store.blocked("login:email:a@example.test", BASE)).blocked).toBe(true)
  await store.fail("login:email:c@example.test", policy, BASE)
  expect(await store.blocked("login:email:a@example.test", BASE)).toEqual({ blocked: false, retryAfterSeconds: 0 })
  expect(await store.size(BASE)).toBe(2)
})

test("keys namespace login, reset and invite acceptance by email and IP", () => {
  expect(RateLimit.key("login", "email", "user@example.test")).toBe("login:email:user@example.test")
  expect(RateLimit.key("login", "ip", "203.0.113.9")).toBe("login:ip:203.0.113.9")
  expect(RateLimit.key("reset", "email", "user@example.test")).toBe("reset:email:user@example.test")
  expect(RateLimit.key("reset", "ip", "203.0.113.9")).toBe("reset:ip:203.0.113.9")
  expect(RateLimit.key("invite", "email", "user@example.test")).toBe("invite:email:user@example.test")
  expect(RateLimit.key("invite", "ip", "203.0.113.9")).toBe("invite:ip:203.0.113.9")
  expect(RateLimit.key("webhook", "trigger", "trg_1")).toBe("webhook:trigger:trg_1")
})
