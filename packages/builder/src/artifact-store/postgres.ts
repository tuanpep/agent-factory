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
  `ALTER TABLE run_artifact ADD COLUMN session_id TEXT;
  CREATE INDEX run_artifact_session ON run_artifact (session_id, created_at, id) WHERE status = 'ready';
  CREATE TABLE session_file (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    filename TEXT NOT NULL,
    media_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    digest TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
  );
  CREATE INDEX session_file_session ON session_file (session_id, created_at, id);`,
  `ALTER TABLE run_artifact ADD COLUMN version INTEGER;
  ALTER TABLE session_file ADD COLUMN version INTEGER;
  WITH all_rows AS (
    SELECT 'run' AS kind, id, session_id, run_id, filename, created_at FROM run_artifact
    UNION ALL
    SELECT 'session' AS kind, id, session_id, NULL::text AS run_id, filename, created_at FROM session_file
  ),
  ranked AS (
    SELECT kind, id, CAST(row_number() OVER (
      PARTITION BY COALESCE(session_id, run_id), filename
      ORDER BY created_at, id
    ) AS integer) AS version
    FROM all_rows
  )
  UPDATE run_artifact a SET version = r.version FROM ranked r WHERE r.kind = 'run' AND r.id = a.id;
  WITH all_rows AS (
    SELECT 'run' AS kind, id, session_id, run_id, filename, created_at FROM run_artifact
    UNION ALL
    SELECT 'session' AS kind, id, session_id, NULL::text AS run_id, filename, created_at FROM session_file
  ),
  ranked AS (
    SELECT kind, id, CAST(row_number() OVER (
      PARTITION BY COALESCE(session_id, run_id), filename
      ORDER BY created_at, id
    ) AS integer) AS version
    FROM all_rows
  )
  UPDATE session_file f SET version = r.version FROM ranked r WHERE r.kind = 'session' AND r.id = f.id;
  ALTER TABLE run_artifact ALTER COLUMN version SET NOT NULL;
  ALTER TABLE session_file ALTER COLUMN version SET NOT NULL;`,
  `ALTER TABLE session_file ADD COLUMN cleanup_at TIMESTAMPTZ;
  CREATE INDEX session_file_cleanup ON session_file (cleanup_at, id) WHERE cleanup_at IS NOT NULL;`,
]

export const migration: Migrations.Plan = { scope: "run_artifact", steps: STEPS }

type InfoRow = Omit<Artifact.Info, "createdAt"> & { createdAt: Date }
type ReservationRow = InfoRow & Pick<ArtifactStore.Row, "digest" | "status" | "writable">

function info(row: InfoRow): Artifact.Info {
  const { id, filename, mediaType, sizeBytes, version, createdAt } = row
  return { id, filename, mediaType, sizeBytes, version, createdAt: createdAt.toISOString() }
}

export function connect(sql: SQL): ArtifactStore.Store {
  const columns = sql`id, filename, media_type AS "mediaType", size_bytes AS "sizeBytes", version, created_at AS "createdAt"`
  let runTable: boolean | undefined
  async function hasRunTable() {
    if (runTable !== undefined) return runTable
    const [row]: { present: boolean }[] = await sql`SELECT to_regclass('run') IS NOT NULL AS present`
    runTable = row?.present === true
    return runTable
  }
  function bounded<T>(work: (tx: SQL) => Promise<T>) {
    return Database.transaction(sql, work, {
      statementTimeout: "3s",
      lockTimeout: "1s",
      idleInTransactionTimeout: "5s",
    })
  }
  return {
    async inventory() {
      const rows: (Omit<ArtifactStore.FileRef, "createdAt" | "runID" | "sessionID"> & {
        runID: string | null
        sessionID: string | null
        createdAt: Date
      })[] = await sql`SELECT id, run_id AS "runID", session_id AS "sessionID", filename,
            size_bytes AS "sizeBytes", created_at AS "createdAt" FROM run_artifact WHERE status = 'ready'
          UNION ALL
          SELECT id, NULL, session_id, filename, size_bytes, created_at FROM session_file WHERE cleanup_at IS NULL
          ORDER BY id`
      return rows.map(({ runID, sessionID, createdAt, ...row }) => ({
        ...row,
        ...(runID ? { runID } : {}),
        ...(sessionID ? { sessionID } : {}),
        createdAt: createdAt.toISOString(),
      }))
    },
    async reserve(input, expiresAt) {
      const { id, runID, step, filename, mediaType, sizeBytes, digest } = input
      const callID = JSON.stringify(input.callID)
      const sessionID = input.sessionID ?? null
      const workspace = sessionID ?? `run:${runID}`
      return bounded(async (tx) => {
        // Serialize version assignment per workspace and filename so concurrent writers never share a version.
        await tx`SELECT pg_advisory_xact_lock(hashtext(${workspace}), hashtext(${filename}))`
        await tx`INSERT INTO run_artifact (id, run_id, step, call_id, filename, media_type, size_bytes, digest, write_deadline, session_id, version)
          VALUES (${id}, ${runID}, ${step}, ${callID}, ${filename}, ${mediaType}, ${sizeBytes}, ${digest},
            ${new Date(expiresAt).toISOString()}::timestamptz, ${sessionID},
            (SELECT COALESCE(MAX(version), 0) + 1 FROM (
              SELECT version FROM run_artifact
                WHERE filename = ${filename} AND (
                  (${sessionID}::text IS NOT NULL AND session_id = ${sessionID}::text)
                  OR (${sessionID}::text IS NULL AND session_id IS NULL AND run_id = ${runID})
                )
              UNION ALL
              SELECT version FROM session_file
                WHERE ${sessionID}::text IS NOT NULL
                  AND session_id = ${sessionID}::text
                  AND filename = ${filename}
            ) versions))
          ON CONFLICT (run_id, step, call_id) DO NOTHING`
        const [row]: ReservationRow[] = await tx`SELECT ${columns}, digest, status,
            write_deadline > clock_timestamp() AS writable FROM run_artifact
          WHERE run_id = ${runID} AND step = ${step} AND call_id = ${callID}`
        if (!row) throw new Error("Artifact reservation not found")
        return { ...info(row), digest: row.digest, status: row.status, writable: row.writable }
      })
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
    async locate(id) {
      const [row]: (InfoRow & { runID: string })[] = await sql`SELECT run_id AS "runID", ${columns} FROM run_artifact
          WHERE id = ${id} AND status = 'ready'`
      return row ? { runID: row.runID, artifact: info(row) } : undefined
    },
    async sessionOf(runID) {
      // An artifact-only database (store contract tests) has no run table to resolve sessions from.
      if (!(await hasRunTable())) return null
      const rows: { sessionID: string | null }[] = await sql`SELECT session_id AS "sessionID" FROM run
        WHERE id = ${runID}`
      return rows[0]?.sessionID ?? null
    },
    async listSessionArtifacts(sessionID) {
      const rows: (InfoRow & { runID: string })[] = await sql`SELECT ${columns}, run_id AS "runID"
        FROM run_artifact WHERE session_id = ${sessionID} AND status = 'ready' ORDER BY created_at, id`
      return rows.map((row) => ({ runID: row.runID, artifact: info(row) }))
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
        RETURNING run_id AS "runID", id, session_id AS "sessionID"`
    },
    async remove(scopes) {
      if (!scopes.length) return
      const ids = scopes.map((scope) => scope.id)
      await sql`DELETE FROM run_artifact
        WHERE id IN (SELECT jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb))`
    },
    async expired(before) {
      const cutoff = new Date(before).toISOString()
      const [artifacts, files] = await Promise.all([
        sql<{ runID: string; id: string; sessionID: string | null }[]>`SELECT run_id AS "runID", id,
            session_id AS "sessionID" FROM run_artifact
          WHERE status = 'ready' AND created_at < ${cutoff}::timestamptz
          ORDER BY created_at, id LIMIT ${ArtifactStore.BATCH}`,
        sql<{ sessionID: string; id: string }[]>`SELECT session_id AS "sessionID", id FROM session_file
          WHERE cleanup_at IS NULL AND created_at < ${cutoff}::timestamptz
          ORDER BY created_at, id LIMIT ${ArtifactStore.BATCH}`,
      ])
      return { artifacts, sessionFiles: files }
    },
    async saveSessionFile(input) {
      return bounded(async (tx) => {
        await tx`SELECT pg_advisory_xact_lock(hashtext(${input.sessionID}), hashtext(${input.filename}))`
        const [row]: InfoRow[] =
          await tx`INSERT INTO session_file (id, session_id, filename, media_type, size_bytes, digest, version)
          VALUES (${input.id}, ${input.sessionID}, ${input.filename}, ${input.mediaType}, ${input.sizeBytes}, ${input.digest},
            (SELECT COALESCE(MAX(version), 0) + 1 FROM (
              SELECT version FROM session_file WHERE session_id = ${input.sessionID} AND filename = ${input.filename}
              UNION ALL
              SELECT version FROM run_artifact WHERE session_id = ${input.sessionID} AND filename = ${input.filename}
            ) versions))
          RETURNING ${columns}`
        if (!row) throw new Error("Session file was not stored")
        return info(row)
      })
    },
    async listSessionFiles(sessionID) {
      const rows: InfoRow[] = await sql`SELECT ${columns} FROM session_file
        WHERE session_id = ${sessionID} AND cleanup_at IS NULL ORDER BY created_at, id`
      return rows.map(info)
    },
    async getSessionFile(sessionID, id) {
      const [row]: InfoRow[] = await sql`SELECT ${columns} FROM session_file
        WHERE session_id = ${sessionID} AND id = ${id} AND cleanup_at IS NULL`
      return row && info(row)
    },
    async tombstoneSessionFiles(sessionIDs) {
      if (!sessionIDs.length) return []
      return await sql`UPDATE session_file SET cleanup_at = COALESCE(cleanup_at, now())
        WHERE session_id IN (SELECT jsonb_array_elements_text(${JSON.stringify(sessionIDs)}::text::jsonb))
        RETURNING session_id AS "sessionID", id`
    },
    async dueSessionFiles() {
      return await sql`UPDATE session_file SET cleanup_at = now()
        WHERE id IN (SELECT id FROM session_file WHERE cleanup_at IS NOT NULL
          ORDER BY cleanup_at, id LIMIT ${ArtifactStore.BATCH} FOR UPDATE SKIP LOCKED)
        RETURNING session_id AS "sessionID", id`
    },
    async removeSessionFiles(scopes) {
      if (!scopes.length) return
      const ids = scopes.map((scope) => scope.id)
      await sql`DELETE FROM session_file
        WHERE id IN (SELECT jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb))`
    },
  }
}
