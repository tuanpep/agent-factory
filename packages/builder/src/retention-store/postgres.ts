export * as PostgresRetentionStore from "./postgres"

import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { Retention } from "@xone/contracts/retention"
import type { SQL } from "bun"

import type { Store } from "../retention-store"

// No policy row content is written by a step: an upgrade never switches deletion on.
const STEPS = [
  `CREATE TABLE retention_state (
     id           INTEGER PRIMARY KEY CHECK (id = 1),
     installed_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
     revision     INTEGER NOT NULL DEFAULT 0,
     policy       JSON,
     updated_at   TEXT,
     updated_by   TEXT
   );
   INSERT INTO retention_state (id) VALUES (1);
   CREATE TABLE retention_hold (id TEXT COLLATE "C" PRIMARY KEY, data JSON NOT NULL);
   CREATE TABLE retention_held (id TEXT COLLATE "C" PRIMARY KEY, data JSON NOT NULL);`,
]

export const migration: Migrations.Plan = { scope: "retention", steps: STEPS }

export async function open(url: string): Promise<Store> {
  const sql = Database.open(url)
  await Migrations.applyAll(sql, [migration]).catch(async (cause: unknown) => {
    await sql.close()
    throw cause
  })
  return { ...connect(sql), close: () => sql.close() }
}

export function connect(sql: SQL): Store {
  return {
    async state() {
      const [row]: {
        installed_at: Date
        revision: number
        policy: string | null
        updated_at: string | null
        updated_by: string | null
      }[] = await sql`SELECT installed_at, revision, policy::text AS policy, updated_at, updated_by
        FROM retention_state WHERE id = 1`
      return {
        installedAt: row!.installed_at.toISOString(),
        revision: row!.revision,
        policy: row!.policy === null ? null : Retention.Policy.parse(JSON.parse(row!.policy)),
        updatedAt: row!.updated_at,
        updatedBy: row!.updated_by,
      }
    },
    async savePolicy(next) {
      await sql`UPDATE retention_state SET revision = ${next.revision}::integer,
        policy = ${next.policy === null ? null : JSON.stringify(next.policy)}::text::json,
        updated_at = ${next.updatedAt}, updated_by = ${next.updatedBy} WHERE id = 1`
    },
    async holds() {
      const rows: { data: string }[] = await sql`SELECT data::text AS data FROM retention_hold ORDER BY id`
      return rows.map((row) => Retention.Hold.parse(JSON.parse(row.data)))
    },
    async putHold(hold) {
      await sql`INSERT INTO retention_hold (id, data) VALUES (${hold.id}, ${JSON.stringify(hold)}::text::json)
        ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data`
    },
    async items() {
      const rows: { data: string }[] = await sql`SELECT data::text AS data FROM retention_held ORDER BY id`
      return rows.map((row) => Retention.HeldItem.parse(JSON.parse(row.data)))
    },
    async putItem(item) {
      await sql`INSERT INTO retention_held (id, data) VALUES (${item.id}, ${JSON.stringify(item)}::text::json)
        ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data`
    },
    async removeItem(id) {
      await sql`DELETE FROM retention_held WHERE id = ${id}`
    },
    // The lock ends with the transaction, which does nothing else: `work` uses other connections.
    locked: <T>(work: () => Promise<T>): Promise<T> =>
      sql.begin(async (tx) => {
        await tx`SELECT pg_advisory_xact_lock(hashtext('xone.retention'))`
        return work()
      }) as Promise<T>,
    close: async () => {},
  }
}
