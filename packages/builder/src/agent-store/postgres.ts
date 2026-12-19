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
  // Legacy registry McpRefs become exact ToolboxRefs for a migrated toolbox (same UUIDv7 under `tbx_`, published
  // as version 1), keeping every other field and key order in the spec. Only servers with at least one approved
  // review row and no changed rows were migrated to toolboxes, so refs to others (including drifted servers) stay
  // legacy (the builder still seeds and compiles them); if the review table does not exist yet on a direct upgrade,
  // no MCP item has baseline rows and every ref stays legacy. Legacy `tools` entries are the sanitized suffix of the
  // tool name after `<prefix>_`, while ToolboxRef selects raw remote operation names, so each entry is mapped through
  // the approved baseline definition the migrated toolbox snapshots.
  `DO $migration$
  DECLARE
    agent_row RECORD;
    tool_row RECORD;
    entry RECORD;
    tool JSON;
    rewritten TEXT;
    tools_text TEXT;
    mapped_tools TEXT;
    spec_text TEXT;
    changed BOOLEAN;
  BEGIN
    IF to_regclass('mcp_tool_review') IS NULL THEN
      RETURN;
    END IF;
    FOR agent_row IN SELECT id, spec FROM agent LOOP
      IF agent_row.spec->'tools' IS NULL THEN
        CONTINUE;
      END IF;
      changed := false;
      tools_text := '[';
      FOR tool_row IN SELECT value FROM json_array_elements(agent_row.spec->'tools') LOOP
        tool := tool_row.value;
        IF tool->'mcp' IS NOT NULL
          AND EXISTS (
            SELECT 1 FROM mcp_tool_review review
            WHERE review.server_id = tool->>'mcp' AND review.state = 'approved'
          )
          AND NOT EXISTS (
            SELECT 1 FROM mcp_tool_review review
            WHERE review.server_id = tool->>'mcp' AND review.state = 'changed'
          ) THEN
          changed := true;
          rewritten := '{"toolbox":' || to_json('tbx_' || substr(tool->>'mcp', 5))::text || ',"version":1';
          IF tool->'tools' IS NOT NULL THEN
            SELECT '[' || coalesce(string_agg(to_json(coalesce(
                (SELECT coalesce(review.baseline->>'remoteName', review.remote_name)
                  FROM mcp_tool_review review
                  WHERE review.server_id = tool->>'mcp'
                    AND review.state = 'approved'
                    AND substr(review.tool_name, strpos(review.tool_name, '_') + 1) = allowed.value
                  ORDER BY review.tool_name
                  LIMIT 1),
                allowed.value))::text, ',' ORDER BY allowed.ordinality), '') || ']'
              INTO mapped_tools
              FROM json_array_elements_text(tool->'tools') WITH ORDINALITY AS allowed(value, ordinality);
            rewritten := rewritten || ',"tools":' || mapped_tools;
          END IF;
          rewritten := rewritten || '}';
        ELSE
          rewritten := tool::text;
        END IF;
        tools_text := tools_text || CASE WHEN tools_text = '[' THEN '' ELSE ',' END || rewritten;
      END LOOP;
      tools_text := tools_text || ']';
      IF NOT changed THEN
        CONTINUE;
      END IF;
      spec_text := '{';
      FOR entry IN SELECT key, value FROM json_each(agent_row.spec) LOOP
        spec_text := spec_text || CASE WHEN spec_text = '{' THEN '' ELSE ',' END ||
          to_json(entry.key)::text || ':' ||
          CASE WHEN entry.key = 'tools' THEN tools_text ELSE entry.value::text END;
      END LOOP;
      spec_text := spec_text || '}';
      UPDATE agent SET spec = spec_text::json WHERE id = agent_row.id;
    END LOOP;
  END
  $migration$;`,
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
