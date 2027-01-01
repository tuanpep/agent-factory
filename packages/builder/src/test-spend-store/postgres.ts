export * as PostgresTestSpendStore from "./postgres"

import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { SQL } from "bun"

import type { Store } from "../test-spend-store"

const STEPS = [
  `CREATE TABLE test_spend (
     seq         BIGSERIAL PRIMARY KEY,
     agent_id    TEXT NOT NULL,
     test_run_id TEXT NOT NULL,
     digest      TEXT,
     cost        DOUBLE PRECISION NOT NULL,
     at          TEXT COLLATE "C" NOT NULL
   );
   CREATE INDEX test_spend_agent ON test_spend (agent_id, at);
   CREATE INDEX test_spend_at ON test_spend (at);`,
]

export const migration: Migrations.Plan = { scope: "test-spend", steps: STEPS }

export async function open(url: string): Promise<Store> {
  const sql = Database.open(url)
  await Migrations.applyAll(sql, [migration]).catch(async (cause: unknown) => {
    await sql.close()
    throw cause
  })
  return { ...connect(sql), close: () => sql.close() }
}

interface Row {
  agent_id: string
  test_run_id: string
  digest: string | null
  cost: number
  at: string
}

export function connect(sql: SQL): Store {
  return {
    async add(entry) {
      await sql`INSERT INTO test_spend (agent_id, test_run_id, digest, cost, at)
        VALUES (${entry.agentID}, ${entry.testRunID}, ${entry.digest}, ${entry.cost}, ${entry.at})`
    },
    async list(query = {}) {
      const rows: Row[] = await sql`SELECT * FROM test_spend
        WHERE (${query.agentID ?? null}::text IS NULL OR agent_id = ${query.agentID ?? null})
          AND (${query.since ?? null}::text IS NULL OR at >= ${query.since ?? null})
        ORDER BY seq`
      return rows.map((row) => ({
        agentID: row.agent_id,
        testRunID: row.test_run_id,
        digest: row.digest,
        cost: Number(row.cost),
        at: row.at,
      }))
    },
    close: async () => {},
  }
}
