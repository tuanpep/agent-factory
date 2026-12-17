export * as PostgresAgentStore from "./postgres"

import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { AgentSpec } from "@xone/contracts/agent-spec"
import { SQL } from "bun"

import type { AgentStore } from "../agent-store"
import { Revision } from "../revision"

/** The first step predates versions, so it may find its tables in place. */
const STEPS = [
  `CREATE TABLE IF NOT EXISTS agent (
      id         TEXT PRIMARY KEY,
      name       TEXT NOT NULL,
      spec       JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  CREATE UNIQUE INDEX IF NOT EXISTS agent_name ON agent (lower(name));`,
  // Keep the stored order on conversion, and keep author order for new writes. JSONB cannot recover old author order.
  `ALTER TABLE agent ALTER COLUMN spec TYPE JSON USING spec::json;`,
  `ALTER TABLE agent ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;`,
]

export const migration: Migrations.Plan = { scope: "agent", steps: STEPS }

/** Connects, brings the tables up to date, and returns the store. */
export async function open(url: string): Promise<AgentStore.Store> {
  const sql = Database.open(url)
  await Migrations.applyAll(sql, [migration]).catch(async (cause: unknown) => {
    await sql.close()
    throw cause
  })
  return { ...connect(sql), close: () => sql.close() }
}

/** Borrows a migrated pool; the caller is responsible for closing it. */
export function connect(sql: SQL): AgentStore.Store {
  const entries = async (): Promise<Revision.Entry<AgentSpec.Info>[]> => {
    const rows: { spec: string; revision: number }[] =
      await sql`SELECT spec::text AS spec, revision::int AS revision FROM agent ORDER BY created_at, id`
    return rows.map((row) => ({ value: AgentSpec.Info.parse(JSON.parse(row.spec)), revision: row.revision }))
  }
  const current = async (id: string): Promise<Revision.Entry<AgentSpec.Info> | undefined> => {
    const rows: { spec: string; revision: number }[] =
      await sql`SELECT spec::text AS spec, revision::int AS revision FROM agent WHERE id = ${id}`
    const row = rows[0]
    return row && { value: AgentSpec.Info.parse(JSON.parse(row.spec)), revision: row.revision }
  }
  return {
    async list() {
      const rows: { spec: string }[] = await sql`SELECT spec::text AS spec FROM agent ORDER BY created_at, id`
      return rows.map((row) => AgentSpec.Info.parse(JSON.parse(row.spec)))
    },
    entries,
    async create(spec) {
      const rows: { revision: number }[] = await sql`INSERT INTO agent (id, name, spec)
        VALUES (${spec.id}, ${spec.name}, ${JSON.stringify(spec)}::text::json) RETURNING revision::int AS revision`
      return { value: spec, revision: rows[0]!.revision }
    },
    async update(spec, expectedRevision) {
      const rows: { revision: number }[] = await sql`UPDATE agent
        SET name = ${spec.name}, spec = ${JSON.stringify(spec)}::text::json, updated_at = now(), revision = revision + 1
        WHERE id = ${spec.id} AND revision = ${expectedRevision} RETURNING revision::int AS revision`
      if (rows[0]) return { value: spec, revision: rows[0].revision }
      throw new Revision.ConflictError(`Agent ${spec.id} changed while saving`, await current(spec.id))
    },
    async remove(id) {
      await sql`DELETE FROM agent WHERE id = ${id}`
    },
    close: async () => {},
  }
}
