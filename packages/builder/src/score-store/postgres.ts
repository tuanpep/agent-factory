export * as PostgresScoreStore from "./postgres"

import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { Evaluation } from "@xone/contracts/evaluation"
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
  // Sampled evaluations. Records are JSON; the columns are what is looked up, summed or expired. Timestamps in `info`
  // and the columns are the same ISO strings.
  `CREATE TABLE evaluation (
      id              TEXT COLLATE "C" PRIMARY KEY,
      run_id          TEXT COLLATE "C" NOT NULL,
      agent_id        TEXT COLLATE "C" NOT NULL,
      policy_id       TEXT NOT NULL,
      rubric_revision TEXT COLLATE "C" NOT NULL,
      status          TEXT NOT NULL CHECK (status IN ('skipped', 'pending', 'scored', 'unavailable')),
      cost            DOUBLE PRECISION NOT NULL DEFAULT 0,
      created_at      TIMESTAMPTZ NOT NULL,
      finished_at     TIMESTAMPTZ,
      sent_at         TIMESTAMPTZ,
      cost_unknown    BOOLEAN NOT NULL DEFAULT FALSE,
      expires_at      TIMESTAMPTZ,
      info            JSONB NOT NULL,
      UNIQUE (run_id, rubric_revision, policy_id)
    );
    CREATE INDEX evaluation_agent ON evaluation (agent_id, created_at, id);
    CREATE INDEX evaluation_spend ON evaluation (policy_id, finished_at);
    CREATE INDEX evaluation_unknown_cost ON evaluation (policy_id, sent_at) WHERE cost_unknown;
    CREATE INDEX evaluation_pending ON evaluation (created_at) WHERE status = 'pending';
    CREATE INDEX evaluation_expiry ON evaluation (expires_at) WHERE expires_at IS NOT NULL;
    CREATE TABLE evaluation_consent (
      user_id    TEXT COLLATE "C" PRIMARY KEY,
      granted    BOOLEAN NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );`,
  // What people say a scorer should have said, one per person and score.
  `CREATE TABLE score_label (
      score_id   TEXT COLLATE "C" NOT NULL REFERENCES score (id) ON DELETE CASCADE,
      user_id    TEXT COLLATE "C" NOT NULL,
      run_id     TEXT COLLATE "C" NOT NULL,
      agent_id   TEXT COLLATE "C" NOT NULL,
      scorer_id  TEXT NOT NULL,
      verdict    TEXT NOT NULL CHECK (verdict IN ('pass', 'fail')),
      updated_at TIMESTAMPTZ NOT NULL,
      PRIMARY KEY (score_id, user_id)
    );
    CREATE INDEX score_label_agent ON score_label (agent_id, score_id, user_id);`,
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

const readEvaluation = (row: { info: unknown }): Evaluation.Info =>
  Evaluation.Info.parse(typeof row.info === "string" ? JSON.parse(row.info) : row.info)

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
    async saveLabel(label) {
      await sql`INSERT INTO score_label (score_id, user_id, run_id, agent_id, scorer_id, verdict, updated_at)
        VALUES (${label.scoreID}, ${label.userID}, ${label.runID}, ${label.agentID}, ${label.scorerID},
          ${label.verdict}, ${label.updatedAt}::timestamptz)
        ON CONFLICT (score_id, user_id) DO UPDATE SET verdict = EXCLUDED.verdict, updated_at = EXCLUDED.updated_at`
      return label
    },
    async labelsByAgent(agentID) {
      const rows = await sql<(Omit<Score.Label, "updatedAt"> & { updatedAt: Date | string })[]>`SELECT
          score_id AS "scoreID", user_id AS "userID", run_id AS "runID", agent_id AS "agentID",
          scorer_id AS "scorerID", verdict, updated_at AS "updatedAt"
        FROM score_label WHERE agent_id = ${agentID} ORDER BY score_id, user_id`
      return rows.map((row) => Score.Label.parse({ ...row, updatedAt: iso(row.updatedAt) }))
    },
    async claimEvaluation(record) {
      const rows = await sql<unknown[]>`INSERT INTO evaluation (id, run_id, agent_id, policy_id, rubric_revision,
          status, cost, created_at, finished_at, expires_at, info)
        VALUES (${record.id}, ${record.runID}, ${record.agentID}, ${record.policyID}, ${record.rubricRevision},
          ${record.status}, ${record.usage?.cost ?? 0}, ${record.createdAt}::timestamptz,
          ${record.finishedAt}::timestamptz, ${record.expiresAt ?? null}::timestamptz,
          ${JSON.stringify(record)}::text::jsonb)
        ON CONFLICT (run_id, rubric_revision, policy_id) DO NOTHING RETURNING id`
      return rows.length > 0
    },
    async settleEvaluation(record) {
      const rows = await sql<unknown[]>`UPDATE evaluation SET status = ${record.status},
        cost = ${record.usage?.cost ?? 0}, finished_at = ${record.finishedAt}::timestamptz,
        sent_at = ${record.sentAt ?? null}::timestamptz, cost_unknown = ${record.costUnknown ?? false},
        info = ${JSON.stringify(record)}::text::jsonb
        WHERE id = ${record.id} AND status = 'pending' RETURNING id`
      return rows.length > 0
    },
    async evaluationsByRun(runID) {
      const rows = await sql<{ info: unknown }[]>`SELECT info FROM evaluation
        WHERE run_id = ${runID} ORDER BY created_at, id`
      return rows.map(readEvaluation)
    },
    async evaluationsByAgent(agentID) {
      const rows = await sql<{ info: unknown }[]>`SELECT info FROM evaluation
        WHERE agent_id = ${agentID} ORDER BY created_at, id`
      return rows.map(readEvaluation)
    },
    async evaluationCost(policyID, since) {
      const [row] = await sql<{ cost: number }[]>`SELECT COALESCE(sum(cost), 0)::float8 AS cost FROM evaluation
        WHERE policy_id = ${policyID} AND finished_at >= ${since}::timestamptz`
      return row?.cost ?? 0
    },
    async evaluationCostUnknown(policyID, since, staleBefore) {
      const rows = await sql<unknown[]>`SELECT 1 FROM evaluation
        WHERE policy_id = ${policyID} AND cost_unknown AND sent_at >= ${since}::timestamptz
          AND (status <> 'pending' OR sent_at < ${staleBefore}::timestamptz)
        LIMIT 1`
      return rows.length > 0
    },
    async interruptEvaluations(before, at) {
      const patch = JSON.stringify({ status: "unavailable", unavailable: "interrupted", finishedAt: at })
      await sql`UPDATE evaluation SET status = 'unavailable', finished_at = ${at}::timestamptz, info = info || ${patch}::text::jsonb
        WHERE status = 'pending' AND created_at < ${before}::timestamptz`
    },
    async expireEvaluations(now) {
      await sql`DELETE FROM evaluation WHERE expires_at <= ${now}::timestamptz`
    },
    async redactEvaluations(runIDs) {
      await sql`UPDATE evaluation SET info = info - 'note'
        WHERE run_id IN (SELECT jsonb_array_elements_text(${JSON.stringify(runIDs)}::text::jsonb))`
    },
    async consent(userID) {
      const [row] = await sql<{ granted: boolean }[]>`SELECT granted FROM evaluation_consent
        WHERE user_id = ${userID}`
      return row?.granted ?? false
    },
    async setConsent(userID, granted) {
      await sql`INSERT INTO evaluation_consent (user_id, granted) VALUES (${userID}, ${granted})
        ON CONFLICT (user_id) DO UPDATE SET granted = EXCLUDED.granted, updated_at = clock_timestamp()`
    },
    close: async () => {},
  }
}
