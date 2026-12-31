export * as PostgresInboxStore from "./postgres"

import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import type { Inbox } from "@xone/contracts/inbox"
import type { SQL } from "bun"

import type { Item, Store } from "../inbox-store"

const STEPS = [
  `CREATE TABLE inbox_item (
      id           TEXT COLLATE "C" PRIMARY KEY,
      recipient_id TEXT COLLATE "C" NOT NULL,
      kind         TEXT NOT NULL,
      source_kind  TEXT NOT NULL,
      source_id    TEXT COLLATE "C" NOT NULL,
      run_id       TEXT COLLATE "C",
      agent_id     TEXT COLLATE "C",
      session_id   TEXT COLLATE "C",
      read_at      TIMESTAMPTZ,
      closed_at    TIMESTAMPTZ,
      created_at   TIMESTAMPTZ NOT NULL
    );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS inbox_item_open
      ON inbox_item (recipient_id, source_kind, source_id) WHERE closed_at IS NULL;`,
  `CREATE INDEX IF NOT EXISTS inbox_item_recipient ON inbox_item (recipient_id, id DESC);`,
]

export const migration: Migrations.Plan = { scope: "inbox", steps: STEPS }

export async function open(url: string): Promise<Store> {
  const sql = Database.open(url)
  await Migrations.applyAll(sql, [migration]).catch(async (cause: unknown) => {
    await sql.close()
    throw cause
  })
  return { ...connect(sql), close: () => sql.close() }
}

export function connect(sql: SQL): Store {
  const columns = sql`id, recipient_id, kind, source_kind, source_id, run_id, agent_id, session_id, read_at, closed_at, created_at`
  return {
    async get(id) {
      const [row] = await sql<Row[]>`SELECT ${columns} FROM inbox_item WHERE id = ${id}`
      return row ? read(row) : undefined
    },
    async list(recipientID) {
      const rows = await sql<
        Row[]
      >`SELECT ${columns} FROM inbox_item WHERE recipient_id = ${recipientID} ORDER BY id DESC`
      return rows.map(read)
    },
    async find(recipientID, sourceKind, sourceID) {
      const [row] = await sql<Row[]>`SELECT ${columns} FROM inbox_item
        WHERE recipient_id = ${recipientID} AND source_kind = ${sourceKind} AND source_id = ${sourceID} AND closed_at IS NULL`
      return row ? read(row) : undefined
    },
    async insert(item) {
      await sql`INSERT INTO inbox_item (
          id, recipient_id, kind, source_kind, source_id, run_id, agent_id, session_id, read_at, closed_at, created_at
        ) VALUES (
          ${item.id}, ${item.recipientID}, ${item.kind}, ${item.sourceKind}, ${item.sourceID},
          ${item.runID ?? null}, ${item.agentID ?? null}, ${item.sessionID ?? null},
          ${item.readAt ?? null}, ${item.closedAt ?? null}, ${item.createdAt}
        )`
      const stored = await this.get(item.id)
      if (!stored) throw new Error(`Inbox item '${item.id}' was not stored`)
      return stored
    },
    async save(item) {
      await sql`UPDATE inbox_item SET read_at = ${item.readAt ?? null}, closed_at = ${item.closedAt ?? null}
        WHERE id = ${item.id}`
      const stored = await this.get(item.id)
      if (!stored) throw new Error(`Inbox item '${item.id}' is not stored`)
      return stored
    },
    async closeSource(sourceKind, sourceID, at) {
      await sql`UPDATE inbox_item SET closed_at = ${at}
        WHERE source_kind = ${sourceKind} AND source_id = ${sourceID} AND closed_at IS NULL`
    },
    close: async () => {},
  }
}

interface Row {
  id: string
  recipient_id: string
  kind: Inbox.Kind
  source_kind: Inbox.SourceKind
  source_id: string
  run_id: string | null
  agent_id: string | null
  session_id: string | null
  read_at: Date | string | null
  closed_at: Date | string | null
  created_at: Date | string
}

const iso = (value: Date | string | null): string | undefined =>
  value === null ? undefined : new Date(value).toISOString()

function read(row: Row): Item {
  return {
    id: row.id,
    recipientID: row.recipient_id,
    kind: row.kind,
    sourceKind: row.source_kind,
    sourceID: row.source_id,
    ...(row.run_id ? { runID: row.run_id } : {}),
    ...(row.agent_id ? { agentID: row.agent_id } : {}),
    ...(row.session_id ? { sessionID: row.session_id } : {}),
    ...(iso(row.read_at) ? { readAt: iso(row.read_at) } : {}),
    ...(iso(row.closed_at) ? { closedAt: iso(row.closed_at) } : {}),
    createdAt: new Date(row.created_at).toISOString(),
  }
}
