export * as PostgresArtifactStore from "./postgres"

import { Database } from "@xone/agent/store/database"
import type { Migrations } from "@xone/agent/store/migrations"
import type { Artifact } from "@xone/contracts/artifact"
import type { SQL } from "bun"

import { ArtifactStore } from "../artifact-store"

const STEPS = [
  `CREATE TABLE run_artifact (
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL,
    step INTEGER NOT NULL,
    call_id TEXT NOT NULL,
    filename TEXT NOT NULL,
    media_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    digest TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'ready', 'abandoned')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    write_deadline TIMESTAMPTZ NOT NULL,
    recheck_at TIMESTAMPTZ NOT NULL DEFAULT '-infinity',
    UNIQUE (run_id, step, call_id)
  );
  CREATE INDEX run_artifact_ready ON run_artifact (run_id, created_at, id) WHERE status = 'ready';
  CREATE INDEX run_artifact_pending ON run_artifact (write_deadline) WHERE status = 'pending';
  CREATE INDEX run_artifact_recheck ON run_artifact (recheck_at) WHERE status = 'abandoned';`,
]

export const migration: Migrations.Plan = { scope: "run_artifact", steps: STEPS }

type InfoRow = Omit<Artifact.Info, "createdAt"> & { createdAt: Date }
type ReservationRow = InfoRow & Pick<ArtifactStore.Row, "digest" | "status" | "writable">

function info(row: InfoRow): Artifact.Info {
  const { id, filename, mediaType, sizeBytes, createdAt } = row
  return { id, filename, mediaType, sizeBytes, createdAt: createdAt.toISOString() }
}

export function connect(sql: SQL): ArtifactStore.Store {
  const columns = sql`id, filename, media_type AS "mediaType", size_bytes AS "sizeBytes", created_at AS "createdAt"`
  function bounded<T>(work: (tx: SQL) => Promise<T>) {
    return Database.transaction(sql, work, {
      statementTimeout: "3s",
      lockTimeout: "1s",
      idleInTransactionTimeout: "5s",
    })
  }
  return {
    async reserve(input, expiresAt) {
      const { id, runID, step, filename, mediaType, sizeBytes, digest } = input
      const callID = JSON.stringify(input.callID)
      await sql`INSERT INTO run_artifact (id, run_id, step, call_id, filename, media_type, size_bytes, digest, write_deadline)
        VALUES (${id}, ${runID}, ${step}, ${callID}, ${filename}, ${mediaType}, ${sizeBytes}, ${digest},
          ${new Date(expiresAt).toISOString()}::timestamptz)
        ON CONFLICT (run_id, step, call_id) DO NOTHING`
      const [row]: ReservationRow[] = await sql`SELECT ${columns}, digest, status,
          write_deadline > clock_timestamp() AS writable FROM run_artifact
        WHERE run_id = ${runID} AND step = ${step} AND call_id = ${callID}`
      if (!row) throw new Error("Artifact reservation not found")
      return { ...info(row), digest: row.digest, status: row.status, writable: row.writable }
    },
    async ready(runID, id, expiresAt, signal) {
      return bounded(async (tx) => {
        // Evaluate the deadline after acquiring the row lock, not before waiting on it.
        const locked = await tx`SELECT id FROM run_artifact WHERE run_id = ${runID} AND id = ${id} FOR UPDATE`
        if (!locked.length || signal?.aborted) return false
        const rows = await tx`UPDATE run_artifact SET status = 'ready'
          WHERE run_id = ${runID} AND id = ${id} AND status = 'pending'
            AND LEAST(write_deadline, ${new Date(expiresAt).toISOString()}::timestamptz) > clock_timestamp()
          RETURNING id`
        return rows.length > 0
      })
    },
    async list(runID) {
      const rows: InfoRow[] = await sql`SELECT ${columns} FROM run_artifact
        WHERE run_id = ${runID} AND status = 'ready' ORDER BY created_at, id`
      return rows.map(info)
    },
    async get(runID, id) {
      const [row]: InfoRow[] = await sql`SELECT ${columns} FROM run_artifact
        WHERE run_id = ${runID} AND id = ${id} AND status = 'ready'`
      return row && info(row)
    },
    async search(query = {}) {
      const term = query.q?.trim().toLowerCase() ?? ""
      const offset = query.offset ?? 0
      const limit = query.limit ?? 20
      const match = term ? sql`strpos(lower(filename), ${term}) > 0` : sql`TRUE`
      const since =
        query.since === undefined ? sql`TRUE` : sql`created_at >= ${new Date(query.since).toISOString()}::timestamptz`
      const ownerRuns =
        query.runIDs === undefined
          ? sql`TRUE`
          : sql`run_id IN (SELECT jsonb_array_elements_text(${JSON.stringify(query.runIDs)}::text::jsonb))`
      const [count]: { total: number }[] = await sql`SELECT count(*)::int AS total FROM run_artifact
        WHERE status = 'ready' AND ${match} AND ${since} AND ${ownerRuns}`
      const rows: (InfoRow & { runID: string })[] = await sql`SELECT ${columns}, run_id AS "runID"
        FROM run_artifact WHERE status = 'ready' AND ${match} AND ${since} AND ${ownerRuns}
        ORDER BY created_at DESC, id DESC LIMIT ${limit} OFFSET ${offset}`
      return {
        items: rows.map((row) => ({ runID: row.runID, artifact: info(row) })),
        total: count?.total ?? 0,
      }
    },
    abandon: (graceMs) =>
      bounded(
        async (tx) =>
          await tx`UPDATE run_artifact SET status = 'abandoned' WHERE id IN (
        SELECT id FROM run_artifact WHERE status = 'pending'
          AND write_deadline <= now() - ${graceMs} * interval '1 millisecond'
        ORDER BY write_deadline LIMIT ${ArtifactStore.BATCH} FOR UPDATE SKIP LOCKED
      ) RETURNING run_id AS "runID", id, (EXTRACT(EPOCH FROM (now() - created_at)) * 1000)::float8 AS "ageMs"`,
      ),
    due: (recheckMs) =>
      bounded(
        async (tx) =>
          await tx`UPDATE run_artifact SET recheck_at = now() + ${recheckMs} * interval '1 millisecond'
        WHERE id IN (SELECT id FROM run_artifact WHERE status = 'abandoned' AND recheck_at <= now()
          ORDER BY recheck_at LIMIT ${ArtifactStore.BATCH} FOR UPDATE SKIP LOCKED)
        RETURNING run_id AS "runID", id`,
      ),
    async tombstone(runIDs) {
      if (!runIDs.length) return []
      return await sql`UPDATE run_artifact SET status = 'abandoned', recheck_at = now()
        WHERE run_id IN (SELECT jsonb_array_elements_text(${JSON.stringify(runIDs)}::text::jsonb))
        RETURNING run_id AS "runID", id`
    },
    async remove(scopes) {
      if (!scopes.length) return
      const ids = scopes.map((scope) => scope.id)
      await sql`DELETE FROM run_artifact
        WHERE id IN (SELECT jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb))`
    },
  }
}
