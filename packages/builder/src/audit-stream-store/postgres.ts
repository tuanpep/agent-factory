export * as PostgresAuditStreamStore from "./postgres"

import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { AuditStream } from "@xone/contracts/audit-stream"
import { SQL } from "bun"

import type { Entry, Store } from "../audit-stream-store"

// Every filter has an index ending in (time, seq), which is the order a search answers in.
const STEPS = [
  `CREATE TABLE audit_stream (
     seq      BIGSERIAL PRIMARY KEY,
     key      TEXT COLLATE "C" NOT NULL UNIQUE,
     time     TEXT COLLATE "C" NOT NULL,
     category TEXT COLLATE "C" NOT NULL,
     action   TEXT COLLATE "C" NOT NULL,
     actor    TEXT COLLATE "C",
     account  TEXT COLLATE "C",
     target   TEXT COLLATE "C" NOT NULL,
     result   TEXT COLLATE "C" NOT NULL,
     run_id   TEXT COLLATE "C",
     data     JSON NOT NULL
   );
   CREATE INDEX audit_stream_time ON audit_stream (time, seq);
   CREATE INDEX audit_stream_category ON audit_stream (category, time, seq);
   CREATE INDEX audit_stream_action ON audit_stream (action, time, seq);
   CREATE INDEX audit_stream_actor ON audit_stream (actor, time, seq);
   CREATE INDEX audit_stream_account ON audit_stream (account, time, seq);
   CREATE INDEX audit_stream_target ON audit_stream (target, time, seq);
   CREATE INDEX audit_stream_result ON audit_stream (result, time, seq);
   CREATE INDEX audit_stream_run ON audit_stream (run_id, time, seq);
   CREATE TABLE audit_stream_position (name TEXT PRIMARY KEY, position BIGINT NOT NULL);`,
]

export const migration: Migrations.Plan = { scope: "audit-stream", steps: STEPS }

export async function open(url: string): Promise<Store> {
  const sql = Database.open(url)
  await Migrations.applyAll(sql, [migration]).catch(async (cause: unknown) => {
    await sql.close()
    throw cause
  })
  return { ...connect(sql), close: () => sql.close() }
}

interface Row {
  seq: number | string
  data: string
}

const read = (row: Row) => AuditStream.Record.parse({ ...JSON.parse(row.data), seq: Number(row.seq) })

const EXACT = [
  ["category", "category"],
  ["action", "action"],
  ["actor", "actor"],
  ["account", "account"],
  ["target", "target"],
  ["result", "result"],
  ["runID", "run_id"],
] as const

export function connect(sql: SQL): Store {
  return {
    async append(entries: readonly Entry[]) {
      if (!entries.length) return
      await sql.begin(async (tx) => {
        // One writer at a time, so a reader never sees a number before every smaller one is committed.
        await tx`SELECT pg_advisory_xact_lock(hashtext('xone.audit_stream'))`
        const rows = entries.map(({ key, ...record }) => ({ key, record }))
        // One statement for the batch, numbered in the order given.
        await tx`INSERT INTO audit_stream (key, time, category, action, actor, account, target, result, run_id, data)
          SELECT item->>'key', r->>'time', r->>'category', r->>'action', r->>'actor', r->>'account', r->>'target',
            r->>'result', r->>'runID', r
          FROM json_array_elements(${JSON.stringify(rows)}::text::json) WITH ORDINALITY AS batch(item, position),
            LATERAL (SELECT item->'record' AS r) AS record
          WHERE NOT EXISTS (SELECT 1 FROM audit_stream WHERE key = item->>'key')
          ORDER BY position
          ON CONFLICT (key) DO NOTHING`
      })
    },
    async search(query, limit) {
      const values: (string | number)[] = []
      const value = (item: string | number) => `$${values.push(item)}`
      const where = EXACT.flatMap(([field, column]) => {
        const wanted = query[field]
        return wanted === undefined ? [] : [`${column} = ${value(wanted)}`]
      })
      if (query.after !== undefined) where.push(`seq > ${value(query.after)}`)
      if (query.before !== undefined) {
        const [time, seq] = query.before.split("|")
        where.push(`(time, seq) < (${value(time!)}, ${value(Number(seq))})`)
      }
      if (query.from !== undefined) where.push(`time >= ${value(query.from)}`)
      if (query.to !== undefined) where.push(`time <= ${value(query.to)}`)
      const order = query.after === undefined ? "time DESC, seq DESC" : "seq"
      const rows: Row[] = await sql.unsafe(
        `SELECT seq, data::text AS data FROM audit_stream ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
         ORDER BY ${order} LIMIT ${value(limit)}`,
        values,
      )
      return rows.map(read)
    },
    async position(name) {
      const rows: { position: string }[] = await sql`SELECT position FROM audit_stream_position WHERE name = ${name}`
      return Number(rows[0]?.position ?? 0)
    },
    async advance(name, position) {
      await sql`INSERT INTO audit_stream_position (name, position) VALUES (${name}, ${position})
        ON CONFLICT (name) DO UPDATE SET position = GREATEST(audit_stream_position.position, EXCLUDED.position)`
    },
    close: async () => {},
  }
}
