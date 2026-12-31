export * as PostgresAccessRequestStore from "./postgres"

import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import type { SQL } from "bun"

import type { Reader, Record, Store } from "../access-request-store"

const STEPS = [
  `CREATE TABLE access_request (
      id             TEXT COLLATE "C" PRIMARY KEY,
      agent_id       TEXT COLLATE "C" NOT NULL,
      requester_id   TEXT COLLATE "C" NOT NULL,
      reason         TEXT NOT NULL,
      need           TEXT NOT NULL CHECK (need IN ('use', 'tool', 'knowledge')),
      item_id        TEXT COLLATE "C" NOT NULL,
      state          TEXT NOT NULL CHECK (state IN ('pending', 'approved', 'declined')),
      decision_note  TEXT,
      reviewer_id    TEXT COLLATE "C",
      created_at     TIMESTAMPTZ NOT NULL,
      decided_at     TIMESTAMPTZ
    );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS access_request_open
      ON access_request (requester_id, need, item_id) WHERE state = 'pending';`,
  `CREATE INDEX IF NOT EXISTS access_request_requester ON access_request (requester_id, created_at);`,
  `CREATE TABLE access_reader (
      kind     TEXT NOT NULL CHECK (kind IN ('toolbox', 'knowledge')),
      item_id  TEXT COLLATE "C" NOT NULL,
      user_id  TEXT COLLATE "C" NOT NULL,
      PRIMARY KEY (kind, item_id, user_id)
    );`,
]

export const migration: Migrations.Plan = { scope: "access_request", steps: STEPS }

export async function open(url: string): Promise<Store> {
  const sql = Database.open(url)
  await Migrations.applyAll(sql, [migration]).catch(async (cause: unknown) => {
    await sql.close()
    throw cause
  })
  return { ...connect(sql), close: () => sql.close() }
}

export function connect(sql: SQL): Store {
  const columns = sql`id, agent_id, requester_id, reason, need, item_id, state, decision_note, reviewer_id, created_at, decided_at`
  return {
    async get(id) {
      const [row] = await sql<Row[]>`SELECT ${columns} FROM access_request WHERE id = ${id}`
      return row ? read(row) : undefined
    },
    async list() {
      const rows = await sql<Row[]>`SELECT ${columns} FROM access_request ORDER BY id`
      return rows.map(read)
    },
    async insert(record) {
      await sql`INSERT INTO access_request (
          id, agent_id, requester_id, reason, need, item_id, state, decision_note, reviewer_id, created_at, decided_at
        ) VALUES (
          ${record.id}, ${record.agentID}, ${record.requesterID}, ${record.reason}, ${record.need}, ${record.itemID},
          ${record.state}, ${record.decisionNote}, ${record.reviewerID}, ${record.createdAt}, ${record.decidedAt}
        )`
      const stored = await this.get(record.id)
      if (!stored) throw new Error(`Access request '${record.id}' was not stored`)
      return stored
    },
    async save(record) {
      await sql`UPDATE access_request SET
          state = ${record.state}, decision_note = ${record.decisionNote}, reviewer_id = ${record.reviewerID},
          decided_at = ${record.decidedAt}
        WHERE id = ${record.id}`
      const stored = await this.get(record.id)
      if (!stored) throw new Error(`Access request '${record.id}' is not stored`)
      return stored
    },
    async readers() {
      const rows = await sql<ReaderRow[]>`SELECT kind, item_id, user_id FROM access_reader`
      return rows.map((row) => ({ kind: row.kind, itemID: row.item_id, userID: row.user_id }))
    },
    async addReader(reader) {
      await sql`INSERT INTO access_reader (kind, item_id, user_id)
        VALUES (${reader.kind}, ${reader.itemID}, ${reader.userID})
        ON CONFLICT DO NOTHING`
    },
    close: async () => {},
  }
}

interface Row {
  id: string
  agent_id: string
  requester_id: string
  reason: string
  need: Record["need"]
  item_id: string
  state: Record["state"]
  decision_note: string | null
  reviewer_id: string | null
  created_at: Date | string
  decided_at: Date | string | null
}

interface ReaderRow {
  kind: Reader["kind"]
  item_id: string
  user_id: string
}

function read(row: Row): Record {
  return {
    id: row.id,
    agentID: row.agent_id,
    requesterID: row.requester_id,
    reason: row.reason,
    need: row.need,
    itemID: row.item_id,
    state: row.state,
    decisionNote: row.decision_note,
    reviewerID: row.reviewer_id,
    createdAt: new Date(row.created_at).toISOString(),
    decidedAt: row.decided_at === null ? null : new Date(row.decided_at).toISOString(),
  }
}
