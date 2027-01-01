export * as PostgresAgentRequestStore from "./postgres"

import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import type { SQL } from "bun"

import type { Record, Store } from "../agent-request-store"
import { Revision } from "../revision"

const STEPS = [
  `CREATE TABLE agent_request (
      id            TEXT COLLATE "C" PRIMARY KEY,
      kind          TEXT NOT NULL CHECK (kind IN ('promotion', 'hiring')),
      agent_id      TEXT COLLATE "C",
      requester_id  TEXT COLLATE "C" NOT NULL,
      state         TEXT NOT NULL CHECK (state IN ('pending', 'changes', 'approved', 'rejected', 'withdrawn')),
      data          JSONB NOT NULL,
      revision      INTEGER NOT NULL CHECK (revision >= 1),
      reviewer_id   TEXT COLLATE "C",
      created_at    TIMESTAMPTZ NOT NULL,
      decided_at    TIMESTAMPTZ
    );
    CREATE UNIQUE INDEX agent_request_open ON agent_request (agent_id) WHERE state IN ('pending', 'changes');`,
]

export const migration: Migrations.Plan = { scope: "agent_request", steps: STEPS }

export async function open(url: string): Promise<Store> {
  const sql = Database.open(url)
  await Migrations.applyAll(sql, [migration]).catch(async (cause: unknown) => {
    await sql.close()
    throw cause
  })
  return { ...connect(sql), close: () => sql.close() }
}

export function connect(sql: SQL): Store {
  const columns = sql`id, kind, agent_id, requester_id, state, data, revision, reviewer_id, created_at, decided_at`
  async function get(id: string) {
    const [row] = await sql<Row[]>`SELECT ${columns} FROM agent_request WHERE id = ${id}`
    return row ? read(row) : undefined
  }
  return {
    get,
    async list() {
      return (await sql<Row[]>`SELECT ${columns} FROM agent_request ORDER BY id`).map(read)
    },
    async insert(record) {
      const rows = await sql`INSERT INTO agent_request (
          id, kind, agent_id, requester_id, state, data, revision, reviewer_id, created_at, decided_at
        ) VALUES (
          ${record.id}, ${record.kind}, ${record.agentID}, ${record.requesterID}, ${record.state},
          ${JSON.stringify(record.data)}::text::jsonb, ${record.revision}, ${record.reviewerID}, ${record.createdAt},
          ${record.decidedAt}
        ) ON CONFLICT DO NOTHING RETURNING id`
      if (!rows.length) throw new Revision.ConflictError("This agent already has an open request", undefined)
      return record
    },
    async save(record, expectedRevision) {
      const [row] = await sql<Row[]>`UPDATE agent_request SET
          state = ${record.state}, data = ${JSON.stringify(record.data)}::text::jsonb,
          reviewer_id = ${record.reviewerID}, decided_at = ${record.decidedAt}, revision = revision + 1
        WHERE id = ${record.id} AND revision = ${expectedRevision}
        RETURNING ${columns}`
      if (row) return read(row)
      const current = await get(record.id)
      throw new Revision.ConflictError(
        "The request changed; reload and retry.",
        current ? { value: current, revision: current.revision } : undefined,
      )
    },
    close: async () => {},
  }
}

interface Row {
  id: string
  kind: Record["kind"]
  agent_id: string | null
  requester_id: string
  state: Record["state"]
  data: unknown
  revision: number
  reviewer_id: string | null
  created_at: Date | string
  decided_at: Date | string | null
}

function read(row: Row): Record {
  return {
    id: row.id,
    kind: row.kind,
    agentID: row.agent_id,
    requesterID: row.requester_id,
    state: row.state,
    data: typeof row.data === "string" ? JSON.parse(row.data) : row.data,
    revision: row.revision,
    reviewerID: row.reviewer_id,
    createdAt: new Date(row.created_at).toISOString(),
    decidedAt: row.decided_at === null ? null : new Date(row.decided_at).toISOString(),
  } as Record
}
