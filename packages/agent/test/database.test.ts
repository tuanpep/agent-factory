import { expect, test } from "bun:test"

import { Database } from "../src/store/database"
import { tmpDatabase, url } from "./lib/postgres"

test.skipIf(!url)("Database.open applies bounded statement, lock and idle-transaction defaults", async () => {
  await using database = await tmpDatabase()
  const sql = Database.open(database.url)
  try {
    const [row] = await sql`SELECT
      current_setting('statement_timeout') AS statement,
      current_setting('lock_timeout') AS lock,
      current_setting('idle_in_transaction_session_timeout') AS idle`
    expect(row).toEqual({
      statement: Database.DEFAULTS.statementTimeout,
      lock: Database.DEFAULTS.lockTimeout,
      idle: Database.DEFAULTS.idleInTransactionTimeout,
    })
  } finally {
    await sql.close()
  }
})

test.skipIf(!url)("a stuck query and lock are bounded and the connection is released", async () => {
  await using database = await tmpDatabase()
  const sql = Database.open(database.url, {
    max: 1,
    statementTimeout: "100ms",
    lockTimeout: "50ms",
    idleInTransactionTimeout: "100ms",
  })
  const locker = Database.open(database.url)
  try {
    await sql`CREATE TABLE lock_probe (id INT PRIMARY KEY)`
    const queryStart = performance.now()
    await expect(sql`SELECT pg_sleep(1)`).rejects.toMatchObject({ errno: "57014" })
    expect(performance.now() - queryStart).toBeLessThan(900)
    expect(await sql`SELECT 1 AS ok`).toEqual([{ ok: 1 }])

    const locked = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const holding = locker.begin(async (tx) => {
      await tx`LOCK TABLE lock_probe IN ACCESS EXCLUSIVE MODE`
      locked.resolve()
      await release.promise
    })
    try {
      await locked.promise
      const lockStart = performance.now()
      await expect(
        sql.begin(async (tx) => {
          await tx`LOCK TABLE lock_probe IN ACCESS EXCLUSIVE MODE`
        }),
      ).rejects.toMatchObject({ errno: "55P03" })
      expect(performance.now() - lockStart).toBeLessThan(900)
    } finally {
      release.resolve()
      await holding
    }
    expect(await sql`SELECT 2 AS ok`).toEqual([{ ok: 2 }])
  } finally {
    await sql.close()
    await locker.close()
  }
})

test.skipIf(!url)("Database.transaction applies local timeouts and restores the connection defaults", async () => {
  await using database = await tmpDatabase()
  const sql = Database.open(database.url, { max: 1 })
  try {
    const rows = await Database.transaction(
      sql,
      async (tx) =>
        await tx`SELECT current_setting('statement_timeout') AS statement,
          current_setting('lock_timeout') AS lock`,
      { statementTimeout: "250ms", lockTimeout: "150ms", idleInTransactionTimeout: "500ms" },
    )
    expect(rows[0]).toEqual({ statement: "250ms", lock: "150ms" })
    const [outside] = await sql`SELECT current_setting('statement_timeout') AS statement`
    expect(outside).toEqual({ statement: Database.DEFAULTS.statementTimeout })
  } finally {
    await sql.close()
  }
})
