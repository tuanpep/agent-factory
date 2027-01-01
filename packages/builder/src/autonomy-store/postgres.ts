export * as PostgresAutonomyStore from "./postgres"

import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { Autonomy } from "@xone/contracts/autonomy"
import { SQL } from "bun"

import type { Probation, Store } from "../autonomy-store"

const STEPS = [
  `CREATE TABLE autonomy_probation (
     agent_id   TEXT PRIMARY KEY,
     started_at TEXT NOT NULL,
     passed_at  TEXT,
     passed_by  TEXT
   );
   CREATE TABLE autonomy_grant (
     id       TEXT COLLATE "C" PRIMARY KEY,
     agent_id TEXT NOT NULL,
     data     JSON NOT NULL
   );
   CREATE TABLE autonomy_reversal (
     id       TEXT COLLATE "C" PRIMARY KEY,
     agent_id TEXT NOT NULL,
     run_id   TEXT NOT NULL,
     tool     TEXT NOT NULL,
     data     JSON NOT NULL,
     UNIQUE (agent_id, run_id, tool)
   );`,
]

export const migration: Migrations.Plan = { scope: "autonomy", steps: STEPS }

export async function open(url: string): Promise<Store> {
  const sql = Database.open(url)
  await Migrations.applyAll(sql, [migration]).catch(async (cause: unknown) => {
    await sql.close()
    throw cause
  })
  return { ...connect(sql), close: () => sql.close() }
}

interface ProbationRow {
  agent_id: string
  started_at: string
  passed_at: string | null
  passed_by: string | null
}

const probation = (row: ProbationRow): Probation => ({
  agentID: row.agent_id,
  startedAt: row.started_at,
  passedAt: row.passed_at,
  passedBy: row.passed_by,
})

export function connect(sql: SQL): Store {
  return {
    async load() {
      const probations: ProbationRow[] = await sql`SELECT * FROM autonomy_probation ORDER BY agent_id`
      const grants: { data: string }[] = await sql`SELECT data::text AS data FROM autonomy_grant ORDER BY id`
      const reversals: { data: string }[] = await sql`SELECT data::text AS data FROM autonomy_reversal ORDER BY id`
      return {
        probations: probations.map(probation),
        grants: grants.map((row) => Autonomy.Grant.parse(JSON.parse(row.data))),
        reversals: reversals.map((row) => Autonomy.Reversal.parse(JSON.parse(row.data))),
      }
    },
    async startProbation(row) {
      await sql`INSERT INTO autonomy_probation (agent_id, started_at, passed_at, passed_by)
        VALUES (${row.agentID}, ${row.startedAt}, ${row.passedAt}, ${row.passedBy}) ON CONFLICT DO NOTHING`
    },
    async passProbation(agentID, by, at) {
      await sql`UPDATE autonomy_probation SET passed_at = ${at}, passed_by = ${by} WHERE agent_id = ${agentID}`
    },
    async saveGrant(grant) {
      await sql`INSERT INTO autonomy_grant (id, agent_id, data)
        VALUES (${grant.id}, ${grant.agentID}, ${JSON.stringify(grant)}::text::json)
        ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data`
    },
    async addReversal(reversal) {
      const rows: unknown[] = await sql`INSERT INTO autonomy_reversal (id, agent_id, run_id, tool, data)
        VALUES (${reversal.id}, ${reversal.agentID}, ${reversal.runID}, ${reversal.tool},
          ${JSON.stringify(reversal)}::text::json)
        ON CONFLICT DO NOTHING RETURNING id`
      return rows.length === 1
    },
    async removeAgent(agentID) {
      await sql`DELETE FROM autonomy_probation WHERE agent_id = ${agentID}`
      await sql`DELETE FROM autonomy_grant WHERE agent_id = ${agentID}`
      await sql`DELETE FROM autonomy_reversal WHERE agent_id = ${agentID}`
    },
    close: async () => {},
  }
}
