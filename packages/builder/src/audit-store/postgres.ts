export * as PostgresAuditStore from "./postgres"

import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { Audit } from "@xone/contracts/audit"
import { SQL } from "bun"

import type { ConfigEntry, ConfigRecord, Entry, Record, Store } from "../audit-store"

const STEPS = [
  `CREATE TABLE auth_audit (
      seq        BIGSERIAL PRIMARY KEY,
      time       TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      type       TEXT NOT NULL,
      actor      TEXT,
      subject    TEXT,
      ip         TEXT,
      user_agent TEXT,
      outcome    TEXT NOT NULL CHECK (outcome IN ('ok', 'error')),
      reason     TEXT
    );
    CREATE INDEX auth_audit_time ON auth_audit (time);
    CREATE INDEX auth_audit_actor ON auth_audit (actor);
    CREATE INDEX auth_audit_subject ON auth_audit (subject);
    CREATE INDEX auth_audit_type ON auth_audit (type);`,
  `ALTER TABLE auth_audit
      ADD COLUMN target  TEXT,
      ADD COLUMN version INTEGER,
      ADD COLUMN hash    TEXT;
    CREATE INDEX auth_audit_target ON auth_audit (target);`,
  `ALTER TABLE auth_audit ADD COLUMN contributors JSONB;`,
  `ALTER TABLE auth_audit ADD COLUMN change JSONB;`,
]

export const migration: Migrations.Plan = { scope: "audit", steps: STEPS }

export async function open(url: string): Promise<Store> {
  const sql = Database.open(url)
  await Migrations.applyAll(sql, [migration]).catch(async (cause: unknown) => {
    await sql.close()
    throw cause
  })
  return { ...connect(sql), close: () => sql.close() }
}

interface AuditRow {
  seq: number | string
  time: Date | string
  type: string
  actor: string | null
  subject: string | null
  ip: string | null
  user_agent: string | null
  outcome: string
  reason: string | null
  target: string | null
  version: number | string | null
  hash: string | null
  contributors?: string[] | string | null
  change?: { before: unknown; after: unknown } | string | null
}

function iso(value: Date | string) {
  return new Date(value).toISOString()
}

function readRecord(row: AuditRow): Record {
  return {
    seq: Number(row.seq),
    time: iso(row.time),
    type: Audit.AuthType.parse(row.type),
    actor: row.actor,
    subject: row.subject,
    ip: row.ip,
    userAgent: row.user_agent,
    outcome: Audit.AuthOutcome.parse(row.outcome),
    reason: row.reason,
  }
}

function readConfigRecord(row: AuditRow): ConfigRecord {
  return {
    seq: Number(row.seq),
    time: iso(row.time),
    type: Audit.ConfigType.parse(row.type),
    actor: row.actor,
    target: row.target ?? "",
    version: row.version === null ? null : Number(row.version),
    hash: row.hash,
    ...(row.contributors
      ? { contributors: typeof row.contributors === "string" ? JSON.parse(row.contributors) : row.contributors }
      : {}),
    ...(row.change ? { change: typeof row.change === "string" ? JSON.parse(row.change) : row.change } : {}),
  }
}

/** Appends one at a time, so a reader that follows `seq` never passes a row that is still being written. */
const ordered = <T>(sql: SQL, insert: (tx: SQL) => Promise<T>) =>
  sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtext('xone.auth_audit'))`
    return insert(tx)
  })

export function connect(sql: SQL): Store {
  return {
    async append(entry: Entry, time = new Date().toISOString()) {
      const rows = await ordered<AuditRow[]>(
        sql,
        (tx) => tx`INSERT INTO auth_audit (time, type, actor, subject, ip, user_agent, outcome, reason)
          VALUES (${time}::timestamptz, ${entry.type}, ${entry.actor}, ${entry.subject}, ${entry.ip},
            ${entry.userAgent}, ${entry.outcome}, ${entry.reason})
          RETURNING *`,
      )
      return readRecord(rows[0]!)
    },
    async appendConfig(entry: ConfigEntry, time = new Date().toISOString()) {
      const rows = await ordered<AuditRow[]>(
        sql,
        (tx) => tx`INSERT INTO auth_audit (time, type, actor, outcome, target, version, hash, contributors, change)
          VALUES (${time}::timestamptz, ${entry.type}, ${entry.actor}, 'ok', ${entry.target},
            ${entry.version}, ${entry.hash},
            ${entry.contributors ? JSON.stringify(entry.contributors) : null}::text::jsonb,
            ${entry.change ? JSON.stringify(entry.change) : null}::text::jsonb)
          RETURNING *`,
      )
      return readConfigRecord(rows[0]!)
    },
    async list() {
      const rows: AuditRow[] = await sql`SELECT * FROM auth_audit
        WHERE type NOT LIKE 'config.%' ORDER BY seq`
      return rows.map(readRecord)
    },
    async listConfig() {
      const rows: AuditRow[] = await sql`SELECT * FROM auth_audit
        WHERE type LIKE 'config.%' ORDER BY seq`
      return rows.map(readConfigRecord)
    },
    async since(seq, limit) {
      const rows: AuditRow[] = await sql`SELECT * FROM auth_audit WHERE seq > ${seq} ORDER BY seq LIMIT ${limit}`
      return rows.map((row) => (row.type.startsWith("config.") ? readConfigRecord(row) : readRecord(row)))
    },
    close: async () => {},
  }
}
