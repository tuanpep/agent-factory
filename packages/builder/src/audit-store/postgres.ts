export * as PostgresAuditStore from "./postgres"

import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { Audit } from "@xone/contracts/audit"
import { SQL } from "bun"

import type { Entry, Record, Store } from "../audit-store"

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

export function connect(sql: SQL): Store {
  return {
    async append(entry: Entry, time = new Date().toISOString()) {
      const rows: AuditRow[] = await sql`INSERT INTO auth_audit
        (time, type, actor, subject, ip, user_agent, outcome, reason)
        VALUES (${time}::timestamptz, ${entry.type}, ${entry.actor}, ${entry.subject}, ${entry.ip},
          ${entry.userAgent}, ${entry.outcome}, ${entry.reason})
        RETURNING *`
      return readRecord(rows[0]!)
    },
    async list() {
      const rows: AuditRow[] = await sql`SELECT * FROM auth_audit ORDER BY seq`
      return rows.map(readRecord)
    },
    close: async () => {},
  }
}
