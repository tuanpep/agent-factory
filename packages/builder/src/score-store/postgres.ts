export * as PostgresScoreStore from "./postgres"

import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { Score } from "@xone/contracts/score"
import type { SQL } from "bun"

import type { Store } from "../score-store"

const STEPS = [
  `CREATE TABLE score (
      id            TEXT COLLATE "C" PRIMARY KEY,
      run_id        TEXT COLLATE "C" NOT NULL,
      agent_id      TEXT COLLATE "C" NOT NULL,
      agent_version INTEGER NOT NULL CHECK (agent_version >= 0),
      scorer_id     TEXT NOT NULL,
      value         DOUBLE PRECISION NOT NULL CHECK (value >= 0 AND value <= 1),
      reason        TEXT NOT NULL,
      source        TEXT NOT NULL CHECK (source IN ('scorer', 'user')),
      created_at    TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
    CREATE INDEX score_run ON score (run_id, created_at, id);
    CREATE INDEX score_agent ON score (agent_id, created_at, id);`,
]

export const migration: Migrations.Plan = { scope: "score", steps: STEPS }

export async function open(url: string): Promise<Store> {
  const sql = Database.open(url)
  await Migrations.applyAll(sql, [migration]).catch(async (cause: unknown) => {
    await sql.close()
    throw cause
  })
  return { ...connect(sql), close: () => sql.close() }
}

interface ScoreRow {
  id: string
  run_id: string
  agent_id: string
  agent_version: number
  scorer_id: string
  value: number
  reason: string
  source: string
  created_at: Date | string
}

const iso = (value: Date | string): string => new Date(value).toISOString()

function readScore(row: ScoreRow): Score.Info {
  return Score.Info.parse({
    id: row.id,
    runID: row.run_id,
    agentID: row.agent_id,
    agentVersion: row.agent_version,
    scorerID: row.scorer_id,
    value: row.value,
    reason: row.reason,
    source: row.source,
    createdAt: iso(row.created_at),
  })
}

/** Borrows a migrated pool; the caller is responsible for closing it. */
export function connect(sql: SQL): Store {
  const columns = sql`id, run_id, agent_id, agent_version::int AS agent_version, scorer_id, value, reason, source,
    created_at`
  return {
    async create(score) {
      await sql`INSERT INTO score
        (id, run_id, agent_id, agent_version, scorer_id, value, reason, source, created_at)
        VALUES (${score.id}, ${score.runID}, ${score.agentID}, ${score.agentVersion}, ${score.scorerID},
          ${score.value}, ${score.reason}, ${score.source}, ${score.createdAt}::timestamptz)`
      return score
    },
    async listByRun(runID) {
      const rows = await sql<ScoreRow[]>`SELECT ${columns} FROM score
        WHERE run_id = ${runID} ORDER BY created_at, id`
      return rows.map(readScore)
    },
    async listByAgent(agentID) {
      const rows = await sql<ScoreRow[]>`SELECT ${columns} FROM score
        WHERE agent_id = ${agentID} ORDER BY created_at, id`
      return rows.map(readScore)
    },
    close: async () => {},
  }
}
