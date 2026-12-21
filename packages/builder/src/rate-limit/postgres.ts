export * as PostgresRateLimitStore from "./postgres"

import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { SQL } from "bun"

import type { Store } from "../rate-limit"

const STEPS = [
  `CREATE TABLE rate_limit (
      key           TEXT COLLATE "C" PRIMARY KEY,
      failures      INTEGER NOT NULL,
      reset_at      TIMESTAMPTZ NOT NULL,
      blocked_until TIMESTAMPTZ NOT NULL
    );
    CREATE INDEX rate_limit_reset ON rate_limit (reset_at);
    CREATE INDEX rate_limit_blocked ON rate_limit (blocked_until);`,
]

export const migration: Migrations.Plan = { scope: "rate_limit", steps: STEPS }

export async function open(url: string): Promise<Store> {
  const sql = Database.open(url)
  await Migrations.applyAll(sql, [migration]).catch(async (cause: unknown) => {
    await sql.close()
    throw cause
  })
  return { ...connect(sql), close: () => sql.close() }
}

interface RateLimitRow {
  blocked_until: Date | string
}

function toMs(value: Date | string) {
  return new Date(value).getTime()
}

function status(blockedUntil: number, now: number) {
  if (blockedUntil <= now) return { blocked: false, retryAfterSeconds: 0 }
  return { blocked: true, retryAfterSeconds: Math.ceil((blockedUntil - now) / 1000) }
}

export function connect(sql: SQL): Store {
  let lastPruned = Number.NEGATIVE_INFINITY
  const pruneExpired = async (now: number) => {
    const nowIso = new Date(now).toISOString()
    await sql`DELETE FROM rate_limit
      WHERE reset_at <= ${nowIso}::timestamptz AND blocked_until <= ${nowIso}::timestamptz`
  }
  return {
    async blocked(key, now = Date.now()) {
      const nowIso = new Date(now).toISOString()
      const rows = await sql<RateLimitRow[]>`SELECT blocked_until FROM rate_limit WHERE key = ${key}`
      const row = rows[0]
      if (!row) return status(0, now)
      const blockedUntil = toMs(row.blocked_until)
      if (blockedUntil > now) return status(blockedUntil, now)
      await sql`DELETE FROM rate_limit
        WHERE key = ${key} AND reset_at <= ${nowIso}::timestamptz AND blocked_until <= ${nowIso}::timestamptz`
      return status(0, now)
    },
    async fail(key, policy, now = Date.now()) {
      if (now - lastPruned >= 60_000) {
        await pruneExpired(now)
        lastPruned = now
      }
      const nowIso = new Date(now).toISOString()
      const resetAt = new Date(now + policy.windowMs).toISOString()
      const blockedUntil = new Date(now + policy.blockMs).toISOString()
      const epoch = new Date(0).toISOString()
      const firstBlockedUntil = policy.maxFailures <= 1 ? blockedUntil : epoch
      const rows = await sql<RateLimitRow[]>`
        INSERT INTO rate_limit (key, failures, reset_at, blocked_until)
        VALUES (${key}, 1, ${resetAt}::timestamptz, ${firstBlockedUntil}::timestamptz)
        ON CONFLICT (key) DO UPDATE SET
          failures = CASE
            WHEN rate_limit.reset_at <= ${nowIso}::timestamptz
              AND rate_limit.blocked_until <= ${nowIso}::timestamptz
              THEN 1
            ELSE rate_limit.failures + 1
          END,
          reset_at = CASE
            WHEN rate_limit.reset_at <= ${nowIso}::timestamptz
              AND rate_limit.blocked_until <= ${nowIso}::timestamptz
              THEN ${resetAt}::timestamptz
            ELSE rate_limit.reset_at
          END,
          blocked_until = CASE
            WHEN (
              CASE
                WHEN rate_limit.reset_at <= ${nowIso}::timestamptz
                  AND rate_limit.blocked_until <= ${nowIso}::timestamptz
                  THEN 1
                ELSE rate_limit.failures + 1
              END
            ) >= ${policy.maxFailures}
            THEN ${blockedUntil}::timestamptz
            WHEN rate_limit.reset_at <= ${nowIso}::timestamptz
              AND rate_limit.blocked_until <= ${nowIso}::timestamptz
            THEN ${epoch}::timestamptz
            ELSE rate_limit.blocked_until
          END
        RETURNING blocked_until`
      return status(toMs(rows[0]!.blocked_until), now)
    },
    async hit(key, policy, now = Date.now()) {
      const nowIso = new Date(now).toISOString()
      const resetAt = new Date(now + policy.windowMs).toISOString()
      const epoch = new Date(0).toISOString()
      const rows = await sql<RateLimitRow[]>`
        INSERT INTO rate_limit (key, failures, reset_at, blocked_until)
        VALUES (${key}, 1, ${resetAt}::timestamptz, ${epoch}::timestamptz)
        ON CONFLICT (key) DO UPDATE SET
          failures = CASE
            WHEN rate_limit.reset_at <= ${nowIso}::timestamptz THEN 1
            ELSE rate_limit.failures + 1
          END,
          reset_at = CASE
            WHEN rate_limit.reset_at <= ${nowIso}::timestamptz THEN ${resetAt}::timestamptz
            ELSE rate_limit.reset_at
          END,
          blocked_until = CASE
            WHEN rate_limit.blocked_until > ${nowIso}::timestamptz THEN rate_limit.blocked_until
            WHEN rate_limit.reset_at <= ${nowIso}::timestamptz THEN ${epoch}::timestamptz
            WHEN rate_limit.failures + 1 > ${policy.maxRequests} THEN rate_limit.reset_at
            ELSE ${epoch}::timestamptz
          END
        RETURNING blocked_until`
      return status(toMs(rows[0]!.blocked_until), now)
    },
    async reset(key) {
      await sql`DELETE FROM rate_limit WHERE key = ${key}`
    },
    async prune(now = Date.now()) {
      await pruneExpired(now)
    },
    async size(now = Date.now()) {
      await pruneExpired(now)
      const rows = await sql<{ count: number | string }[]>`SELECT count(*)::int AS count FROM rate_limit`
      return Number(rows[0]?.count ?? 0)
    },
    close: async () => {},
  }
}
