export * as Migrations from "./migrations"

import type { SQL } from "bun"

import { Database } from "./database"

export interface Plan {
  scope: string
  steps: readonly string[]
}

/**
 * Checks every store's version before applying any changes in one transaction. Each SQL step runs once per
 * database and is recorded under its scope. Never edit a released step: add a new one.
 */
export async function applyAll(sql: SQL, plans: readonly Plan[]): Promise<void> {
  // Migrations are deliberately allowed to take longer than ordinary store queries; the advisory lock may also wait
  // for another process that is already migrating the same database.
  await Database.transaction(
    sql,
    async (tx) => {
      // Held until the transaction ends, so servers starting together take turns.
      await tx`SELECT pg_advisory_xact_lock(hashtext('xone.migrate'))`
      await tx`CREATE TABLE IF NOT EXISTS schema_migration (
      scope      TEXT NOT NULL,
      version    INTEGER NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (scope, version)
    )`
      const rows: { scope: string; version: number }[] =
        await tx`SELECT scope, max(version)::int AS version FROM schema_migration GROUP BY scope`
      const versions = new Map(rows.map(({ scope, version }) => [scope, version]))
      const pending = plans.map(({ scope, steps }) => {
        const current = versions.get(scope) ?? 0
        if (current > steps.length) {
          throw new Error(
            `The database is newer than this server: '${scope}' is at version ${current}, and this server knows ${steps.length}. Update the server.`,
          )
        }
        return { scope, current, steps: steps.slice(current) }
      })
      for (const { scope, current, steps } of pending) {
        for (const [index, step] of steps.entries()) {
          await tx.unsafe(step)
          await tx`INSERT INTO schema_migration (scope, version) VALUES (${scope}, ${current + index + 1})`
        }
      }
    },
    { statementTimeout: "5min", lockTimeout: "1min", idleInTransactionTimeout: "1min" },
  )
}
