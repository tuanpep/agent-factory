export * as Migrations from "./migrations"

import type { SQL } from "bun"

/**
 * Brings one store's tables up to date. `steps` are SQL scripts in order; each runs once per database, and the ones
 * already applied are recorded under `scope`. Never edit a released step: add a new one. All of it is one transaction,
 * so a failing step leaves the database as it was.
 */
export async function apply(sql: SQL, scope: string, steps: readonly string[]): Promise<void> {
  await sql.begin(async (tx) => {
    // Held until the transaction ends, so servers starting together take turns.
    await tx`SELECT pg_advisory_xact_lock(hashtext('xone.migrate'))`
    await tx`CREATE TABLE IF NOT EXISTS schema_migration (
      scope      TEXT NOT NULL,
      version    INTEGER NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (scope, version)
    )`
    const rows: { version: number }[] =
      await tx`SELECT version::int AS version FROM schema_migration WHERE scope = ${scope} ORDER BY version DESC LIMIT 1`
    const current = rows[0]?.version ?? 0
    if (current > steps.length) {
      throw new Error(
        `The database is newer than this server: '${scope}' is at version ${current}, and this server knows ${steps.length}. Update the server.`,
      )
    }
    for (const [index, step] of steps.slice(current).entries()) {
      await tx.unsafe(step)
      await tx`INSERT INTO schema_migration (scope, version) VALUES (${scope}, ${current + index + 1})`
    }
  })
}
