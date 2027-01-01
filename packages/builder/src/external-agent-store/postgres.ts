export * as PostgresExternalAgentStore from "./postgres"

import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { ExternalAgent } from "@xone/contracts/external-agent"
import type { SQL } from "bun"

import type { Store } from "../external-agent-store"

const STEPS = [
  `CREATE TABLE external_agent (
      id          TEXT COLLATE "C" PRIMARY KEY,
      name        TEXT NOT NULL,
      tool        TEXT NOT NULL,
      owner       TEXT NOT NULL,
      purpose     TEXT NOT NULL,
      url         TEXT NOT NULL,
      status      TEXT NOT NULL CHECK (status IN ('running', 'stopped')),
      recorded_by TEXT COLLATE "C",
      created_at  TIMESTAMPTZ NOT NULL,
      updated_at  TIMESTAMPTZ NOT NULL
    );
    CREATE UNIQUE INDEX external_agent_tool_name ON external_agent (lower(tool), lower(name));`,
]

export const migration: Migrations.Plan = { scope: "external_agent", steps: STEPS }

/** Connects, brings the tables up to date, and returns the store. */
export async function open(url: string): Promise<Store> {
  const sql = Database.open(url)
  await Migrations.applyAll(sql, [migration]).catch(async (cause: unknown) => {
    await sql.close()
    throw cause
  })
  return { ...connect(sql), close: () => sql.close() }
}

/** Borrows a migrated pool; the caller is responsible for closing it. */
export function connect(sql: SQL): Store {
  const columns = sql`id, name, tool, owner, purpose, url, status, recorded_by, created_at, updated_at`
  return {
    async list() {
      const rows = await sql<Row[]>`SELECT ${columns} FROM external_agent ORDER BY id`
      return rows.map(read)
    },
    async get(id) {
      const [row] = await sql<Row[]>`SELECT ${columns} FROM external_agent WHERE id = ${id}`
      return row ? read(row) : undefined
    },
    async save(record) {
      return sql`INSERT INTO external_agent (
            id, name, tool, owner, purpose, url, status, recorded_by, created_at, updated_at
          ) VALUES (
            ${record.id}, ${record.name}, ${record.tool}, ${record.owner}, ${record.purpose}, ${record.url},
            ${record.status}, ${record.recordedBy}, ${record.createdAt}, ${record.updatedAt}
          ) ON CONFLICT (id) DO UPDATE SET
            name = excluded.name, tool = excluded.tool, owner = excluded.owner, purpose = excluded.purpose,
            url = excluded.url, status = excluded.status, updated_at = excluded.updated_at`.then(
        () => true,
        (cause: unknown) => {
          // 23505: the other unique index, on tool and name.
          if (cause instanceof Error && "errno" in cause && cause.errno === "23505") return false
          throw cause
        },
      )
    },
    async remove(id) {
      await sql`DELETE FROM external_agent WHERE id = ${id}`
    },
    close: async () => {},
  }
}

interface Row {
  id: string
  name: string
  tool: string
  owner: string
  purpose: string
  url: string
  status: string
  recorded_by: string | null
  created_at: Date | string
  updated_at: Date | string
}

function read(row: Row): ExternalAgent.Info {
  return ExternalAgent.Info.parse({
    id: row.id,
    name: row.name,
    tool: row.tool,
    owner: row.owner,
    purpose: row.purpose,
    url: row.url,
    status: row.status,
    recordedBy: row.recorded_by,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  })
}
