export * as PostgresAgentStore from "./postgres"

import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { AgentSpec } from "@xone/contracts/agent-spec"
import { SQL } from "bun"

import type { AgentStore } from "../agent-store"
import { Hash } from "../hash"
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
  // Immutable agent versions; every existing agent becomes version 1 from its current spec.
  `CREATE TABLE agent_version (
      agent_id    TEXT NOT NULL REFERENCES agent (id) ON DELETE CASCADE,
      version     INTEGER NOT NULL CHECK (version >= 1),
      spec        JSON NOT NULL,
      hash        TEXT NOT NULL,
      changelog   TEXT,
      author      TEXT NOT NULL,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (agent_id, version)
    );
  CREATE OR REPLACE FUNCTION xone_agent_canonical(value jsonb) RETURNS text LANGUAGE plpgsql IMMUTABLE AS $fn$
  DECLARE
    result text;
  BEGIN
    IF value IS NULL THEN
      RETURN 'null';
    END IF;
    CASE jsonb_typeof(value)
      WHEN 'array' THEN
        SELECT '[' || COALESCE(string_agg(xone_agent_canonical(entry), ',' ORDER BY idx), '') || ']'
        INTO result
        FROM jsonb_array_elements(value) WITH ORDINALITY AS items(entry, idx);
        RETURN result;
      WHEN 'object' THEN
        SELECT '{' || COALESCE(string_agg(
          to_json(fields.key)::text || ':' || xone_agent_canonical(fields.item),
          ',' ORDER BY fields.key COLLATE "C"), '') || '}'
        INTO result
        FROM jsonb_each(value) AS fields(key, item);
        RETURN result;
      ELSE
        RETURN value::text;
    END CASE;
  END
  $fn$;
  INSERT INTO agent_version (agent_id, version, spec, hash, changelog, author)
  SELECT
    agent.id,
    1,
    agent.spec,
    encode(sha256(convert_to(xone_agent_canonical(agent.spec::jsonb), 'UTF8')), 'hex'),
    NULL,
    'system'
  FROM agent;
  DROP FUNCTION xone_agent_canonical(jsonb);`,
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

interface VersionRow {
  agent_id: string
  version: number
  spec: string
  hash: string
  changelog: string | null
  author: string
  created_at: Date | string
}

const iso = (value: Date | string): string => new Date(value).toISOString()

const readVersion = (row: VersionRow): AgentStore.VersionRecord => ({
  agentID: row.agent_id,
  version: row.version,
  spec: AgentSpec.Info.parse(JSON.parse(row.spec)),
  hash: row.hash,
  changelog: row.changelog,
  author: row.author,
  createdAt: iso(row.created_at),
})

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
    async versions(agentID) {
      const rows: VersionRow[] =
        await sql`SELECT agent_id, version, spec::text AS spec, hash, changelog, author, created_at
          FROM agent_version WHERE agent_id = ${agentID} ORDER BY version`
      return rows.map(readVersion)
    },
    async version(agentID, version) {
      const rows: VersionRow[] =
        await sql`SELECT agent_id, version, spec::text AS spec, hash, changelog, author, created_at
          FROM agent_version WHERE agent_id = ${agentID} AND version = ${version}`
      return rows[0] ? readVersion(rows[0]) : undefined
    },
    publish: (agentID, options) =>
      sql.begin(async (tx) => {
        const rows: { spec: string; revision: number }[] =
          await tx`SELECT spec::text AS spec, revision::int AS revision FROM agent WHERE id = ${agentID} FOR UPDATE`
        const row = rows[0]
        if (!row) throw new Revision.ConflictError(`Agent ${agentID} does not exist`)
        const spec = AgentSpec.Info.parse(JSON.parse(row.spec))
        if (options.expectedRevision !== undefined && row.revision !== options.expectedRevision) {
          throw new Revision.ConflictError(`Agent ${agentID} changed while saving`, {
            value: spec,
            revision: row.revision,
          })
        }
        const [latest]: { version: number }[] = await tx`SELECT COALESCE(MAX(version), 0)::int AS version
          FROM agent_version WHERE agent_id = ${agentID}`
        const record: AgentStore.VersionRecord = {
          agentID,
          version: (latest?.version ?? 0) + 1,
          spec: structuredClone(spec),
          hash: Hash.sha256(spec),
          changelog: options.changelog ?? null,
          author: options.author,
          createdAt: new Date().toISOString(),
        }
        await tx`INSERT INTO agent_version (agent_id, version, spec, hash, changelog, author, created_at)
          VALUES (${record.agentID}, ${record.version}, ${JSON.stringify(record.spec)}::text::json, ${record.hash},
            ${record.changelog}, ${record.author}, ${record.createdAt}::timestamptz)`
        return record
      }) as Promise<AgentStore.VersionRecord>,
    close: async () => {},
  }
}
