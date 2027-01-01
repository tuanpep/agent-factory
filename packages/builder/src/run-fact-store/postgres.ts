export * as PostgresRunFactStore from "./postgres"

import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { RunFact } from "@xone/contracts/run-fact"
import { SQL } from "bun"

import type { Store } from "../run-fact-store"

// No reference to `run`: a fact outlives the run it describes.
const STEPS = [
  `CREATE TABLE run_fact (
     run_id      TEXT COLLATE "C" NOT NULL,
     revision    INTEGER NOT NULL CHECK (revision >= 1),
     agent_id    TEXT NOT NULL,
     user_id     TEXT,
     finished_at TEXT COLLATE "C" NOT NULL,
     data        JSON NOT NULL,
     PRIMARY KEY (run_id, revision)
   );
   CREATE INDEX run_fact_agent ON run_fact (agent_id, run_id);
   CREATE INDEX run_fact_user ON run_fact (user_id, run_id);
   CREATE INDEX run_fact_finished ON run_fact (finished_at);`,
  // Numbered so the audit stream can follow the table.
  `ALTER TABLE run_fact ADD COLUMN seq BIGSERIAL;
   CREATE UNIQUE INDEX run_fact_seq ON run_fact (seq);`,
]

export const migration: Migrations.Plan = { scope: "run-fact", steps: STEPS }

export async function open(url: string): Promise<Store> {
  const sql = Database.open(url)
  await Migrations.applyAll(sql, [migration]).catch(async (cause: unknown) => {
    await sql.close()
    throw cause
  })
  return { ...connect(sql), close: () => sql.close() }
}

interface Row {
  data: string
}

const read = (row: Row) => RunFact.Info.parse(JSON.parse(row.data))

export function connect(sql: SQL): Store {
  return {
    async append(fact) {
      // One writer at a time, so a reader that follows `seq` never passes a row that is still being written.
      const rows: unknown[] = await sql.begin(async (tx) => {
        await tx`SELECT pg_advisory_xact_lock(hashtext('xone.run_fact'))`
        return tx`INSERT INTO run_fact (run_id, revision, agent_id, user_id, finished_at, data)
          VALUES (${fact.runID}, ${fact.revision}, ${fact.agentID}, ${fact.userID ?? null}, ${fact.finishedAt},
            ${JSON.stringify(fact)}::text::json)
          ON CONFLICT DO NOTHING RETURNING run_id`
      })
      return rows.length === 1
    },
    async latest(runIDs) {
      if (!runIDs.length) return new Map()
      const rows: Row[] = await sql`SELECT DISTINCT ON (run_id) data::text AS data FROM run_fact
        WHERE run_id IN (SELECT jsonb_array_elements_text(${JSON.stringify(runIDs)}::text::jsonb))
        ORDER BY run_id, revision DESC`
      return new Map(rows.map(read).map((fact) => [fact.runID, fact]))
    },
    async revisions(runID) {
      const rows: Row[] = await sql`SELECT data::text AS data FROM run_fact WHERE run_id = ${runID} ORDER BY revision`
      return rows.map(read)
    },
    async list(query, limit) {
      const rows: Row[] = await sql`SELECT data::text AS data FROM run_fact f
        WHERE NOT EXISTS (SELECT 1 FROM run_fact n WHERE n.run_id = f.run_id AND n.revision > f.revision)
          AND (${query.agentID ?? null}::text IS NULL OR f.agent_id = ${query.agentID ?? null})
          AND (${query.userID ?? null}::text IS NULL OR f.user_id = ${query.userID ?? null})
          AND (${query.from ?? null}::text IS NULL OR f.finished_at >= ${query.from ?? null})
          AND (${query.to ?? null}::text IS NULL OR f.finished_at <= ${query.to ?? null})
        ORDER BY f.run_id DESC LIMIT ${limit}`
      return rows.map(read)
    },
    async since(seq, limit) {
      const rows: (Row & { seq: string })[] = await sql`SELECT seq, data::text AS data FROM run_fact
        WHERE seq > ${seq} ORDER BY seq LIMIT ${limit}`
      return rows.map((row) => ({ seq: Number(row.seq), fact: read(row) }))
    },
    async lastUsed() {
      const rows: { agent_id: string; at: string }[] = await sql`SELECT agent_id, max(finished_at) AS at FROM run_fact
        WHERE data->>'workClass' <> 'test' GROUP BY agent_id`
      return new Map(rows.map((row) => [row.agent_id, row.at]))
    },
    close: async () => {},
  }
}
