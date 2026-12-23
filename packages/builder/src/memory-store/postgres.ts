export * as PostgresMemoryStore from "./postgres"

import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { Id } from "@xone/contracts/id"
import { Memory } from "@xone/contracts/memory"
import { SQL } from "bun"

import { MemoryStore } from "../memory-store"
import type { ListOptions, Record, Store, UpdateInput } from "../memory-store"
import type { Jobs } from "./jobs"
import { Search } from "./search"

const STEPS = [
  `CREATE TABLE memory (
      id         TEXT COLLATE "C" PRIMARY KEY,
      namespace  TEXT COLLATE "C" NOT NULL,
      text       TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
    CREATE INDEX memory_namespace_recent ON memory (namespace, updated_at DESC, id DESC);`,
  `ALTER TABLE memory ADD COLUMN kind TEXT NOT NULL DEFAULT 'fact'
      CHECK (kind IN ('fact', 'preference', 'episode', 'instruction'));
    ALTER TABLE memory ADD COLUMN status TEXT NOT NULL DEFAULT 'active'
      CHECK (status IN ('active', 'pending', 'invalid'));
    ALTER TABLE memory ADD COLUMN source JSON NOT NULL DEFAULT '{"by":"agent"}'::json;
    ALTER TABLE memory ADD COLUMN revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0);
    ALTER TABLE memory ADD COLUMN topic TEXT;
    ALTER TABLE memory ADD COLUMN expires_at TIMESTAMPTZ;

    CREATE TABLE memory_version (
      id         TEXT COLLATE "C" NOT NULL REFERENCES memory (id) ON DELETE CASCADE,
      revision   INTEGER NOT NULL CHECK (revision > 0),
      text       TEXT NOT NULL,
      kind       TEXT NOT NULL CHECK (kind IN ('fact', 'preference', 'episode', 'instruction')),
      status     TEXT NOT NULL CHECK (status IN ('active', 'pending', 'invalid')),
      source     JSON NOT NULL,
      topic      TEXT,
      expires_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL,
      PRIMARY KEY (id, revision)
    );
    INSERT INTO memory_version (id, revision, text, kind, status, source, topic, expires_at, created_at, updated_at)
    SELECT id, revision, text, kind, status, source, topic, expires_at, created_at, updated_at FROM memory;`,
  `ALTER TABLE memory ADD COLUMN search_vector tsvector
      GENERATED ALWAYS AS (to_tsvector('english', text)) STORED;
    CREATE INDEX memory_search_vector ON memory USING GIN (search_vector);`,
  `CREATE TABLE memory_extraction_job (
      run_id     TEXT COLLATE "C" PRIMARY KEY,
      status     TEXT NOT NULL CHECK (status IN ('running', 'done', 'failed')),
      owner      TEXT,
      attempts   INTEGER NOT NULL DEFAULT 1 CHECK (attempts > 0),
      error      TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
    CREATE INDEX memory_extraction_job_due ON memory_extraction_job (status, updated_at);`,
  `ALTER TABLE memory ADD COLUMN pinned BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE memory_version ADD COLUMN pinned BOOLEAN NOT NULL DEFAULT FALSE;
    CREATE TABLE memory_user_pref (
      user_id    TEXT COLLATE "C" PRIMARY KEY,
      opted_out  BOOLEAN NOT NULL DEFAULT FALSE,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );`,
  // Times only, never deleted text: content older than these must not be written back by a delayed job.
  `CREATE TABLE memory_revocation (
      namespace  TEXT COLLATE "C" PRIMARY KEY,
      revoked_at TIMESTAMPTZ NOT NULL
    );
    ALTER TABLE memory_user_pref ADD COLUMN revoked_at TIMESTAMPTZ;
    UPDATE memory_user_pref SET revoked_at = updated_at;
    INSERT INTO memory_revocation (namespace, revoked_at)
    SELECT namespace, max(updated_at) FROM memory
    WHERE status = 'invalid' AND source->>'by' IN ('user', 'agent') GROUP BY namespace;`,
]

export const migration: Migrations.Plan = { scope: "memory", steps: STEPS }

export async function open(url: string): Promise<Store> {
  const sql = Database.open(url)
  await Migrations.applyAll(sql, [migration]).catch(async (cause: unknown) => {
    await sql.close()
    throw cause
  })
  return { ...connect(sql), close: () => sql.close() }
}

interface MemoryRow {
  id: string
  namespace: string
  text: string
  kind: string
  status: string
  source: string | object
  revision: number
  pinned: boolean
  topic: string | null
  expires_at: Date | string | null
  created_at: Date | string
  updated_at: Date | string
}

const iso = (value: Date | string) => new Date(value).toISOString()
const normalizeText = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase()
const agentSource: Memory.Source = { by: "agent" }
const json = (value: unknown) => JSON.stringify(value)

function readSource(value: MemoryRow["source"]): Memory.Source {
  const parsed = typeof value === "string" ? JSON.parse(value) : value
  return Memory.Source.parse(parsed)
}

function readMemory(row: MemoryRow): Record {
  return {
    id: row.id,
    namespace: row.namespace,
    text: row.text,
    kind: Memory.Kind.parse(row.kind),
    status: Memory.Status.parse(row.status),
    source: readSource(row.source),
    revision: row.revision,
    pinned: Boolean(row.pinned),
    ...(row.topic === null ? {} : { topic: row.topic }),
    ...(row.expires_at === null ? {} : { expiresAt: iso(row.expires_at) }),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  }
}

function visibility(options: ListOptions) {
  const includeAll = options.status === "all" || options.includeInvalid === true
  const status = includeAll ? null : (options.status ?? null)
  const excludeInvalid = !includeAll && options.status === undefined
  return { includeAll, status, excludeInvalid }
}

export function connect(sql: SQL): Store {
  const columns = sql`id, namespace, text, kind, status, source::text AS source, revision, pinned, topic,
    expires_at, created_at, updated_at`
  const versionColumns = sql`id, text, kind, status, source::text AS source, revision, pinned, topic, expires_at,
    created_at, updated_at`
  const insertVersion = async (executor: SQL, record: Record) => {
    await executor`INSERT INTO memory_version
      (id, revision, text, kind, status, source, pinned, topic, expires_at, created_at, updated_at)
      VALUES (${record.id}, ${record.revision}, ${record.text}, ${record.kind}, ${record.status},
        ${json(record.source)}::text::json, ${record.pinned}, ${record.topic ?? null},
        ${record.expiresAt ?? null}::timestamptz, ${record.createdAt}::timestamptz, ${record.updatedAt}::timestamptz)`
  }
  const findInNamespace = async (executor: SQL, namespace: string, id: string, lock = false) => {
    const rows: MemoryRow[] = lock
      ? await executor`SELECT ${columns} FROM memory WHERE namespace = ${namespace} AND id = ${id} FOR UPDATE`
      : await executor`SELECT ${columns} FROM memory WHERE namespace = ${namespace} AND id = ${id}`
    return rows[0] ? readMemory(rows[0]) : undefined
  }
  const insertHead = async (executor: SQL, record: Record) => {
    await executor`INSERT INTO memory
      (id, namespace, text, kind, status, source, revision, pinned, topic, expires_at, created_at, updated_at)
      VALUES (${record.id}, ${record.namespace}, ${record.text}, ${record.kind}, ${record.status},
        ${json(record.source)}::text::json, ${record.revision}, ${record.pinned}, ${record.topic ?? null},
        ${record.expiresAt ?? null}::timestamptz, ${record.createdAt}::timestamptz, ${record.updatedAt}::timestamptz)`
  }
  /**
   * Runs a write while holding the owner's lock (a user across all their namespaces, or a shared namespace), so a
   * deletion or opt-out cannot commit between a check and the write it allows.
   */
  const locked = <T>(namespace: string, work: (tx: SQL) => Promise<T>) =>
    Database.transaction(sql, async (tx) => {
      const userID = MemoryStore.userOf(namespace)
      const owner = userID === undefined ? namespace : `user:${userID}`
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`xone.memory:${owner}`}, 0))`
      return work(tx)
    })
  const revocation = async (executor: SQL, namespace: string): Promise<MemoryStore.Revocation> => {
    const userID = MemoryStore.userOf(namespace) ?? null
    const rows: { opted_out: boolean | null; revoked_at: Date | string | null }[] = await executor`SELECT
        p.opted_out, GREATEST(p.revoked_at, r.revoked_at) AS revoked_at
      FROM (SELECT 1) AS one
      LEFT JOIN memory_user_pref p ON p.user_id = ${userID}
      LEFT JOIN memory_revocation r ON r.namespace = ${namespace}`
    const row = rows[0]!
    return {
      optedOut: row.opted_out ?? false,
      ...(row.revoked_at === null ? {} : { revokedAt: iso(row.revoked_at) }),
    }
  }
  const revoke = async (executor: SQL, namespace: string) => {
    await executor`INSERT INTO memory_revocation (namespace, revoked_at)
      VALUES (${namespace}, ${new Date().toISOString()}::timestamptz)
      ON CONFLICT (namespace) DO UPDATE SET
        revoked_at = GREATEST(memory_revocation.revoked_at, EXCLUDED.revoked_at)`
  }
  const writePreferences = async (executor: SQL, userID: string, optedOut: boolean) => {
    await executor`INSERT INTO memory_user_pref (user_id, opted_out, updated_at, revoked_at)
      VALUES (${userID}, ${optedOut}, clock_timestamp(), ${new Date().toISOString()}::timestamptz)
      ON CONFLICT (user_id) DO UPDATE SET opted_out = EXCLUDED.opted_out, updated_at = EXCLUDED.updated_at,
        revoked_at = GREATEST(memory_user_pref.revoked_at, EXCLUDED.revoked_at)`
  }
  return {
    async get(id) {
      const rows: MemoryRow[] = await sql<MemoryRow[]>`SELECT ${columns} FROM memory WHERE id = ${id}`
      return rows[0] ? readMemory(rows[0]) : undefined
    },
    async save(namespace, raw, options = {}) {
      const text = Memory.redact(raw)
      return locked(namespace, async (tx) => {
        MemoryStore.admitSave(await revocation(tx, namespace), options)
        const rows: MemoryRow[] = await tx<MemoryRow[]>`SELECT ${columns} FROM memory
          WHERE namespace = ${namespace} AND status <> 'invalid' ORDER BY updated_at DESC, id DESC`
        const duplicate = rows.map(readMemory).find((record) => normalizeText(record.text) === normalizeText(text))
        if (duplicate) return duplicate
        const now = new Date().toISOString()
        const record: Record = {
          id: Id.create("memory"),
          namespace,
          text,
          kind: options.kind ?? "fact",
          status: options.status ?? "active",
          source: options.source ?? agentSource,
          revision: 1,
          ...(options.topic === undefined ? {} : { topic: options.topic }),
          ...(options.expiresAt === undefined ? {} : { expiresAt: options.expiresAt }),
          pinned: options.pinned ?? false,
          createdAt: now,
          updatedAt: now,
        }
        await insertHead(tx, record)
        await insertVersion(tx, record)
        return record
      })
    },
    async update(namespace, id, input: UpdateInput) {
      return locked(namespace, async (tx) => {
        const current = await findInNamespace(tx, namespace, id, true)
        if (!current) return undefined
        MemoryStore.admitUpdate(await revocation(tx, namespace), current, input)
        if (MemoryStore.revokes(current, input)) await revoke(tx, namespace)
        const now = new Date().toISOString()
        const next: Record = {
          ...current,
          ...(input.text === undefined ? {} : { text: Memory.redact(input.text) }),
          ...(input.kind === undefined ? {} : { kind: input.kind }),
          ...(input.status === undefined ? {} : { status: input.status }),
          ...(input.source === undefined ? {} : { source: input.source }),
          ...(input.topic === undefined ? {} : input.topic === null ? { topic: undefined } : { topic: input.topic }),
          ...(input.expiresAt === undefined
            ? {}
            : input.expiresAt === null
              ? { expiresAt: undefined }
              : { expiresAt: input.expiresAt }),
          ...(input.pinned === undefined ? {} : { pinned: input.pinned }),
          revision: current.revision + 1,
          updatedAt: now,
        }
        if (next.topic === undefined) delete next.topic
        if (next.expiresAt === undefined) delete next.expiresAt
        await tx`UPDATE memory SET
          text = ${next.text}, kind = ${next.kind}, status = ${next.status},
          source = ${json(next.source)}::text::json, revision = ${next.revision}, pinned = ${next.pinned},
          topic = ${next.topic ?? null}, expires_at = ${next.expiresAt ?? null}::timestamptz,
          updated_at = ${next.updatedAt}::timestamptz
          WHERE namespace = ${namespace} AND id = ${id}`
        await insertVersion(tx, next)
        return next
      })
    },
    async versions(namespace, id) {
      const rows: MemoryRow[] = await sql<MemoryRow[]>`SELECT ${versionColumns} FROM memory_version
        WHERE id = ${id} AND EXISTS (
          SELECT 1 FROM memory WHERE id = ${id} AND namespace = ${namespace}
        ) ORDER BY revision`
      return rows.map(readMemory)
    },
    async list(namespace, options = {}) {
      const rawQuery = options.query?.trim() ?? ""
      const tsQuery = Search.tsquery(rawQuery)
      if (rawQuery && !tsQuery) return []
      const kind = options.kind ?? null
      const { includeAll, status, excludeInvalid } = visibility(options)
      const filtered = sql`namespace = ${namespace}
        AND (${kind}::text IS NULL OR kind = ${kind})
        AND (${includeAll}::boolean OR (${status}::text IS NOT NULL AND status = ${status})
          OR (${excludeInvalid}::boolean AND status <> 'invalid'))`
      const limit = options.limit
      if (tsQuery) {
        const rows: MemoryRow[] =
          limit !== undefined
            ? await sql<MemoryRow[]>`SELECT ${columns} FROM memory
                WHERE ${filtered} AND search_vector @@ to_tsquery('english', ${tsQuery})
                ORDER BY ts_rank_cd(search_vector, to_tsquery('english', ${tsQuery})) DESC,
                  updated_at DESC, id DESC
                LIMIT ${Math.max(0, limit)}`
            : await sql<MemoryRow[]>`SELECT ${columns} FROM memory
                WHERE ${filtered} AND search_vector @@ to_tsquery('english', ${tsQuery})
                ORDER BY ts_rank_cd(search_vector, to_tsquery('english', ${tsQuery})) DESC,
                  updated_at DESC, id DESC`
        return rows.map(readMemory)
      }
      const rows: MemoryRow[] =
        limit !== undefined
          ? await sql<MemoryRow[]>`SELECT ${columns} FROM memory
              WHERE ${filtered}
              ORDER BY updated_at DESC, id DESC LIMIT ${Math.max(0, limit)}`
          : await sql<MemoryRow[]>`SELECT ${columns} FROM memory
              WHERE ${filtered}
              ORDER BY updated_at DESC, id DESC`
      return rows.map(readMemory)
    },
    async remove(namespace, id) {
      return locked(namespace, async (tx) => {
        const rows: unknown[] = await tx`DELETE FROM memory
          WHERE namespace = ${namespace} AND id = ${id} RETURNING id`
        if (rows.length) await revoke(tx, namespace)
        return rows.length > 0
      })
    },
    async listOwned(userID, options = {}) {
      if (options.runID !== undefined) {
        const rows: MemoryRow[] = await sql<MemoryRow[]>`SELECT
            v.id, m.namespace, v.text, v.kind, v.status, v.source::text AS source, v.revision, v.pinned, v.topic,
            v.expires_at, v.created_at, v.updated_at
          FROM memory_version v JOIN memory m ON m.id = v.id
          WHERE (m.namespace = ${`user:${userID}`} OR starts_with(m.namespace, ${`user:${userID}/`}))
            AND v.source->>'runID' = ${options.runID}
          ORDER BY v.updated_at DESC, v.id DESC, v.revision DESC`
        return rows.map(readMemory)
      }
      const rawQuery = options.query?.trim() ?? ""
      const tsQuery = Search.tsquery(rawQuery)
      if (rawQuery && !tsQuery) return []
      const { includeAll, status, excludeInvalid } = visibility(options)
      const kind = options.kind ?? null
      const filtered = sql`(namespace = ${`user:${userID}`} OR starts_with(namespace, ${`user:${userID}/`}))
        AND (${kind}::text IS NULL OR kind = ${kind})
        AND (${includeAll}::boolean OR (${status}::text IS NOT NULL AND status = ${status})
          OR (${excludeInvalid}::boolean AND status <> 'invalid'))`
      const rows: MemoryRow[] = tsQuery
        ? await sql<MemoryRow[]>`SELECT ${columns} FROM memory
            WHERE ${filtered} AND search_vector @@ to_tsquery('english', ${tsQuery})
            ORDER BY ts_rank_cd(search_vector, to_tsquery('english', ${tsQuery})) DESC,
              updated_at DESC, id DESC`
        : await sql<MemoryRow[]>`SELECT ${columns} FROM memory
            WHERE ${filtered}
            ORDER BY updated_at DESC, id DESC`
      const mapped = rows.map(readMemory)
      return options.limit === undefined ? mapped : mapped.slice(0, Math.max(0, options.limit))
    },
    async removeOwned(userID, id) {
      return locked(`user:${userID}`, async (tx) => {
        const rows: { namespace: string }[] = await tx`DELETE FROM memory
          WHERE id = ${id} AND (namespace = ${`user:${userID}`} OR starts_with(namespace, ${`user:${userID}/`}))
          RETURNING namespace`
        if (rows[0]) await revoke(tx, rows[0].namespace)
        return rows.length > 0
      })
    },
    async preferences(userID) {
      const rows: { opted_out: boolean }[] = await sql`SELECT opted_out FROM memory_user_pref
        WHERE user_id = ${userID}`
      return { optedOut: rows[0]?.opted_out ?? false }
    },
    async setPreferences(userID, input) {
      await locked(`user:${userID}`, (tx) => writePreferences(tx, userID, input.optedOut))
      return { optedOut: input.optedOut }
    },
    async purgeUser(userID) {
      return locked(`user:${userID}`, async (tx) => {
        const rows: unknown[] = await tx`DELETE FROM memory
          WHERE namespace = ${`user:${userID}`} OR starts_with(namespace, ${`user:${userID}/`})
          RETURNING id`
        await writePreferences(tx, userID, false)
        return rows.length
      })
    },
    revocation: (namespace) => revocation(sql, namespace),
    async all() {
      const rows = await sql<MemoryRow[]>`SELECT ${columns} FROM memory ORDER BY updated_at DESC, id DESC`
      return rows.map(readMemory)
    },
    close: async () => {},
  }
}

interface JobRow {
  run_id: string
  status: string
  owner: string | null
  attempts: number
  error: string | null
  updated_at: Date | string
}

/** PostgreSQL adapter for background memory-extraction job claims. */
export function connectJobs(sql: SQL): Jobs.Store {
  return {
    async claim(runID, owner, now, staleBefore) {
      const rows: { run_id: string }[] = await sql`
        INSERT INTO memory_extraction_job (run_id, status, owner, attempts, created_at, updated_at)
        VALUES (${runID}, 'running', ${owner}, 1, ${now.toISOString()}::timestamptz, ${now.toISOString()}::timestamptz)
        ON CONFLICT (run_id) DO UPDATE SET
          status = 'running',
          owner = EXCLUDED.owner,
          attempts = memory_extraction_job.attempts + 1,
          error = NULL,
          updated_at = EXCLUDED.updated_at
        WHERE memory_extraction_job.status = 'running'
          AND memory_extraction_job.updated_at < ${staleBefore.toISOString()}::timestamptz
        RETURNING run_id`
      return rows.length > 0
    },
    async complete(runID, now) {
      await sql`UPDATE memory_extraction_job
        SET status = 'done', error = NULL, updated_at = ${now.toISOString()}::timestamptz
        WHERE run_id = ${runID}`
    },
    async fail(runID, error, now) {
      await sql`UPDATE memory_extraction_job
        SET status = 'failed', error = ${error}, updated_at = ${now.toISOString()}::timestamptz
        WHERE run_id = ${runID}`
    },
    async get(runID) {
      const rows: JobRow[] = await sql`SELECT run_id, status, owner, attempts, error, updated_at
        FROM memory_extraction_job WHERE run_id = ${runID}`
      const row = rows[0]
      if (!row) return undefined
      return {
        runID: row.run_id,
        status: row.status as Jobs.Status,
        ...(row.owner === null ? {} : { owner: row.owner }),
        attempts: row.attempts,
        ...(row.error === null ? {} : { error: row.error }),
        updatedAt: iso(row.updated_at),
      }
    },
    close: async () => {},
  }
}
