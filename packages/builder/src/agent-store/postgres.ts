export * as PostgresAgentStore from "./postgres"

import { AgentTemplate } from "@xone/contracts/agent-template"
import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { AgentRelease } from "@xone/contracts/agent-release"
import { AgentSpec } from "@xone/contracts/agent-spec"
import { Release } from "@xone/contracts/release"
import { Change } from "@xone/contracts/change"
import { SQL } from "bun"

import { AgentStore } from "../agent-store"
import { Hash } from "../hash"
import { ReleaseApproval } from "../release-approval"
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
  // Label pointers live next to the draft row; every existing agent keeps its latest version in production.
  `CREATE TABLE agent_label (
      agent_id    TEXT NOT NULL REFERENCES agent (id) ON DELETE CASCADE,
      label       TEXT NOT NULL,
      version     INTEGER NOT NULL CHECK (version >= 1),
      updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (agent_id, label),
      FOREIGN KEY (agent_id, version) REFERENCES agent_version (agent_id, version) ON DELETE CASCADE
    );
  INSERT INTO agent_label (agent_id, label, version)
  SELECT agent_id, 'production', MAX(version)
  FROM agent_version
  GROUP BY agent_id;`,
  // Human-gated instruction drafts from procedural memory extraction (M6); never mutates agent head or versions.
  `CREATE TABLE agent_instruction_draft (
      agent_id          TEXT NOT NULL REFERENCES agent (id) ON DELETE CASCADE,
      id                TEXT NOT NULL,
      text              TEXT NOT NULL,
      evidence_run_ids  JSON NOT NULL,
      status            TEXT NOT NULL DEFAULT 'pending'
                          CHECK (status IN ('pending', 'accepted', 'rejected')),
      created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (agent_id, id)
    );
  CREATE INDEX agent_instruction_draft_agent ON agent_instruction_draft (agent_id, created_at);`,
  // Version snapshots were backfilled before the draft McpRef rewrite, so they still hold legacy refs that the
  // builder can no longer compile. Rewrite them the same way and refresh their hashes so default runs, which resolve
  // production, keep working for migrated agents.
  `CREATE OR REPLACE FUNCTION xone_agent_canonical(value jsonb) RETURNS text LANGUAGE plpgsql IMMUTABLE AS $fn$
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
  DO $migration$
  DECLARE
    version_row RECORD;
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
    FOR version_row IN SELECT agent_id, version, spec FROM agent_version LOOP
      IF version_row.spec->'tools' IS NULL THEN
        CONTINUE;
      END IF;
      changed := false;
      tools_text := '[';
      FOR tool_row IN SELECT value FROM json_array_elements(version_row.spec->'tools') LOOP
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
      FOR entry IN SELECT key, value FROM json_each(version_row.spec) LOOP
        spec_text := spec_text || CASE WHEN spec_text = '{' THEN '' ELSE ',' END ||
          to_json(entry.key)::text || ':' ||
          CASE WHEN entry.key = 'tools' THEN tools_text ELSE entry.value::text END;
      END LOOP;
      spec_text := spec_text || '}';
      UPDATE agent_version
      SET spec = spec_text::json,
          hash = encode(sha256(convert_to(xone_agent_canonical(spec_text::jsonb), 'UTF8')), 'hex')
      WHERE agent_id = version_row.agent_id AND version = version_row.version;
    END LOOP;
  END
  $migration$;
  DROP FUNCTION xone_agent_canonical(jsonb);`,
  // Label routing weights for new sessions and the split each routed session was assigned.
  `CREATE TABLE agent_label_routing (
      agent_id  TEXT NOT NULL,
      label     TEXT NOT NULL,
      weight    INTEGER NOT NULL CHECK (weight > 0),
      PRIMARY KEY (agent_id, label),
      FOREIGN KEY (agent_id, label) REFERENCES agent_label (agent_id, label) ON DELETE CASCADE
    );
  CREATE TABLE agent_session_label (
      session_id  TEXT COLLATE "C" PRIMARY KEY,
      label       TEXT NOT NULL,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
    );`,
  // Maintainers and contributor change requests per agent.
  `CREATE TABLE agent_maintainer (
      agent_id  TEXT NOT NULL REFERENCES agent (id) ON DELETE CASCADE,
      user_id   TEXT NOT NULL,
      ordinal   INTEGER NOT NULL,
      PRIMARY KEY (agent_id, user_id)
    );
   CREATE INDEX agent_maintainer_user ON agent_maintainer (user_id);
   CREATE TABLE agent_change_request (
      id           TEXT PRIMARY KEY,
      agent_id     TEXT NOT NULL REFERENCES agent (id) ON DELETE CASCADE,
      base_version INTEGER NOT NULL CHECK (base_version >= 1),
      revision     INTEGER NOT NULL CHECK (revision >= 1),
      state        TEXT NOT NULL,
      title        TEXT NOT NULL DEFAULT '',
      description  TEXT NOT NULL DEFAULT '',
      spec         JSON NOT NULL,
      hash         TEXT NOT NULL,
      author_id    TEXT NOT NULL,
      author_name  TEXT NOT NULL,
      review       JSON,
      conflicts    JSON,
      created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
    );
   CREATE INDEX agent_change_request_agent ON agent_change_request (agent_id, created_at, id);`,
  // The release frozen with a version. Earlier versions keep NULL: a manifest is never rebuilt for them.
  `ALTER TABLE agent_version ADD COLUMN release JSON;`,
  // Release gates: the append-only history of label movements, each agent's optional release policy, and the stored
  // comparisons promotions are checked against.
  `CREATE TABLE agent_release_movement (
      agent_id  TEXT NOT NULL REFERENCES agent (id) ON DELETE CASCADE,
      label     TEXT NOT NULL,
      revision  INTEGER NOT NULL CHECK (revision >= 1),
      info      JSON NOT NULL,
      PRIMARY KEY (agent_id, label, revision)
    );
  CREATE TABLE agent_release_policy (
      agent_id  TEXT PRIMARY KEY REFERENCES agent (id) ON DELETE CASCADE,
      info      JSON NOT NULL
    );
  CREATE TABLE agent_release_report (
      id        TEXT COLLATE "C" PRIMARY KEY,
      agent_id  TEXT NOT NULL REFERENCES agent (id) ON DELETE CASCADE,
      info      JSON NOT NULL
    );
  CREATE INDEX agent_release_report_agent ON agent_release_report (agent_id, id);`,
  // Retirement keeps the row, its versions and approvals. A retired name may be used again.
  `ALTER TABLE agent ADD COLUMN retired_at TIMESTAMPTZ;
  DROP INDEX agent_name;
  CREATE UNIQUE INDEX agent_name ON agent (lower(name)) WHERE retired_at IS NULL;`,
  // Separation of duties: who saved each draft revision, and who built and decided each version. Earlier versions
  // keep NULL, which is what marks them as published before approvals existed.
  `ALTER TABLE agent_version ADD COLUMN governance JSONB;
  CREATE TABLE agent_editor (
      agent_id  TEXT NOT NULL REFERENCES agent (id) ON DELETE CASCADE,
      revision  INTEGER NOT NULL,
      user_id   TEXT NOT NULL,
      PRIMARY KEY (agent_id, revision, user_id)
    );`,
  // Templates are copies that belong to no agent. JSON, not JSONB: permission pattern order decides which rule wins.
  `CREATE TABLE agent_template (
      id    TEXT COLLATE "C" PRIMARY KEY,
      info  JSON NOT NULL
    );`,
  // Personal agents: a name is unique per owner. Shared agents have no personal owner and stay unique among themselves.
  `ALTER TABLE agent ADD COLUMN personal_owner_id TEXT COLLATE "C";
  DROP INDEX agent_name;
  CREATE UNIQUE INDEX agent_name ON agent (coalesce(personal_owner_id, ''), lower(name)) WHERE retired_at IS NULL;`,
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
  release: string | null
  governance?: ReleaseApproval.Governance | string | null
  created_at: Date | string
}

interface InstructionDraftRow {
  agent_id: string
  id: string
  text: string
  evidence_run_ids: string
  status: string
  created_at: Date | string
  updated_at: Date | string
}

interface DraftRow {
  id: string
  spec: string
  revision: number
  created_at: Date | string
  updated_at: Date | string
}

interface ChangeRequestRow {
  id: string
  agent_id: string
  base_version: number
  revision: number
  state: string
  title: string
  description: string
  spec: string
  hash: string
  author_id: string
  author_name: string
  review: string | null
  conflicts: string | null
  created_at: Date | string
  updated_at: Date | string
}

interface LabelRow {
  label: string
  version: number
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
  ...(row.release ? { release: Release.Info.parse(JSON.parse(row.release)) } : {}),
  ...(row.governance
    ? { governance: typeof row.governance === "string" ? JSON.parse(row.governance) : row.governance }
    : {}),
})

const readDraft = (row: InstructionDraftRow): AgentStore.InstructionDraftRecord => ({
  id: row.id,
  agentID: row.agent_id,
  text: row.text,
  evidenceRunIDs: JSON.parse(row.evidence_run_ids) as string[],
  status: row.status as AgentStore.InstructionDraftRecord["status"],
  createdAt: iso(row.created_at),
  updatedAt: iso(row.updated_at),
})

const readChangeRequest = (row: ChangeRequestRow): AgentStore.ChangeRequestRecord => ({
  id: row.id,
  agentID: row.agent_id,
  baseVersion: row.base_version,
  revision: row.revision,
  state: row.state as Change.State,
  title: row.title,
  description: row.description,
  spec: AgentSpec.Info.parse(JSON.parse(row.spec)),
  hash: row.hash,
  authorID: row.author_id,
  authorName: row.author_name,
  review: row.review === null ? null : (JSON.parse(row.review) as Change.Review),
  ...(row.conflicts === null ? {} : { conflicts: JSON.parse(row.conflicts) as Change.FieldError[] }),
  createdAt: iso(row.created_at),
  updatedAt: iso(row.updated_at),
})

const readLabels = (rows: LabelRow[]): Record<string, number> =>
  Object.fromEntries(rows.map((row) => [row.label, row.version]))

/** Borrows a migrated pool; the caller is responsible for closing it. */
export function connect(sql: SQL): AgentStore.Store {
  const entries = async (): Promise<Revision.Entry<AgentSpec.Info>[]> => {
    const rows: { spec: string; revision: number }[] =
      await sql`SELECT spec::text AS spec, revision::int AS revision FROM agent WHERE retired_at IS NULL ORDER BY created_at, id`
    return rows.map((row) => ({ value: AgentSpec.Info.parse(JSON.parse(row.spec)), revision: row.revision }))
  }
  const current = async (id: string): Promise<Revision.Entry<AgentSpec.Info> | undefined> => {
    const rows: { spec: string; revision: number }[] =
      await sql`SELECT spec::text AS spec, revision::int AS revision FROM agent WHERE id = ${id} AND retired_at IS NULL`
    const row = rows[0]
    return row && { value: AgentSpec.Info.parse(JSON.parse(row.spec)), revision: row.revision }
  }
  return {
    async list() {
      const rows: { spec: string }[] =
        await sql`SELECT spec::text AS spec FROM agent WHERE retired_at IS NULL ORDER BY created_at, id`
      return rows.map((row) => AgentSpec.Info.parse(JSON.parse(row.spec)))
    },
    entries,
    async personalOwners() {
      const rows: { id: string; owner: string }[] =
        await sql`SELECT id, personal_owner_id AS owner FROM agent WHERE personal_owner_id IS NOT NULL`
      return rows.map((row): [string, string] => [row.id, row.owner])
    },
    share: (spec, expectedRevision) =>
      sql.begin(async (tx) => {
        const rows: { revision: number }[] = await tx`UPDATE agent SET
            name = ${spec.name}, spec = ${JSON.stringify(spec)}::text::json, personal_owner_id = NULL,
            revision = revision + 1, updated_at = clock_timestamp()
          WHERE id = ${spec.id} AND revision = ${expectedRevision} AND personal_owner_id IS NOT NULL
            AND retired_at IS NULL
          RETURNING revision::int AS revision`
        if (!rows[0]) throw new Revision.ConflictError(`Agent ${spec.id} changed while saving`)
        // Routing goes with its labels by the foreign key.
        await tx`DELETE FROM agent_label WHERE agent_id = ${spec.id}`
        await tx`DELETE FROM agent_release_movement WHERE agent_id = ${spec.id}`
        await tx`DELETE FROM agent_release_report WHERE agent_id = ${spec.id}`
        await tx`DELETE FROM agent_release_policy WHERE agent_id = ${spec.id}`
        await tx`DELETE FROM agent_instruction_draft WHERE agent_id = ${spec.id}`
        await tx`DELETE FROM agent_change_request WHERE agent_id = ${spec.id}`
        return { value: structuredClone(spec), revision: rows[0].revision }
      }) as Promise<Revision.Entry<AgentSpec.Info>>,
    async create(spec, personalOwnerID) {
      const rows: { revision: number }[] = await sql`INSERT INTO agent (id, name, spec, personal_owner_id)
        VALUES (${spec.id}, ${spec.name}, ${JSON.stringify(spec)}::text::json, ${personalOwnerID ?? null})
        RETURNING revision::int AS revision`
      return { value: spec, revision: rows[0]!.revision }
    },
    async update(spec, expectedRevision) {
      const rows: { revision: number }[] = await sql`UPDATE agent
        SET name = ${spec.name}, spec = ${JSON.stringify(spec)}::text::json, updated_at = now(), revision = revision + 1
        WHERE id = ${spec.id} AND revision = ${expectedRevision} AND retired_at IS NULL RETURNING revision::int AS revision`
      if (rows[0]) return { value: spec, revision: rows[0].revision }
      throw new Revision.ConflictError(`Agent ${spec.id} changed while saving`, await current(spec.id))
    },
    async saveDraft(agentID, spec, expectedRevision) {
      const stored = { ...spec, id: agentID }
      const rows: { revision: number }[] =
        expectedRevision === undefined
          ? await sql`UPDATE agent
              SET name = ${stored.name}, spec = ${JSON.stringify(stored)}::text::json, updated_at = now(),
                revision = revision + 1
              WHERE id = ${agentID} AND retired_at IS NULL RETURNING revision::int AS revision`
          : await sql`UPDATE agent
              SET name = ${stored.name}, spec = ${JSON.stringify(stored)}::text::json, updated_at = now(),
                revision = revision + 1
              WHERE id = ${agentID} AND revision = ${expectedRevision} AND retired_at IS NULL RETURNING revision::int AS revision`
      if (rows[0]) return { value: stored, revision: rows[0].revision }
      const latest = await current(agentID)
      if (!latest) throw new Revision.ConflictError(`Agent ${agentID} does not exist`)
      throw new Revision.ConflictError(`Agent ${agentID} changed while saving`, latest)
    },
    async recordEditor(agentID, editor) {
      await sql`INSERT INTO agent_editor (agent_id, revision, user_id)
        VALUES (${agentID}, ${editor.revision}, ${editor.userID}) ON CONFLICT DO NOTHING`
    },
    async editors(agentID) {
      const rows: { user_id: string; revision: number }[] =
        await sql`SELECT user_id, revision::int AS revision FROM agent_editor
          WHERE agent_id = ${agentID} ORDER BY revision, user_id`
      return rows.map((row) => ({ userID: row.user_id, revision: row.revision }))
    },
    decideVersion: (agentID, version, governance) =>
      sql.begin(async (tx) => {
        const rows: VersionRow[] = await tx`SELECT governance FROM agent_version
          WHERE agent_id = ${agentID} AND version = ${version} FOR UPDATE`
        const row = rows[0]
        if (!row) return false
        const stored = typeof row.governance === "string" ? JSON.parse(row.governance) : row.governance
        if (ReleaseApproval.approved(stored ?? undefined)) return false
        await tx`UPDATE agent_version SET governance = ${JSON.stringify(governance)}::text::jsonb
          WHERE agent_id = ${agentID} AND version = ${version}`
        return true
      }) as Promise<boolean>,
    async draft(agentID) {
      const rows: DraftRow[] = await sql`SELECT id, spec::text AS spec, revision::int AS revision, created_at,
        updated_at FROM agent WHERE id = ${agentID} AND retired_at IS NULL`
      const row = rows[0]
      if (!row) return undefined
      const spec = AgentSpec.Info.parse(JSON.parse(row.spec))
      const labelRows: LabelRow[] =
        await sql`SELECT label, version::int AS version FROM agent_label WHERE agent_id = ${agentID} ORDER BY label`
      return {
        agentID,
        revision: row.revision,
        hash: Hash.agent(spec),
        spec,
        labels: readLabels(labelRows),
        createdAt: iso(row.created_at),
        updatedAt: iso(row.updated_at),
      }
    },
    async remove(id) {
      await sql`UPDATE agent SET retired_at = clock_timestamp(), updated_at = clock_timestamp()
        WHERE id = ${id} AND retired_at IS NULL`
    },
    async versions(agentID) {
      const rows: VersionRow[] =
        await sql`SELECT agent_id, version, spec::text AS spec, hash, changelog, author, created_at,
          release::text AS release, governance FROM agent_version WHERE agent_id = ${agentID} ORDER BY version`
      return rows.map(readVersion)
    },
    async version(agentID, version) {
      const rows: VersionRow[] =
        await sql`SELECT agent_id, version, spec::text AS spec, hash, changelog, author, created_at,
          release::text AS release, governance FROM agent_version WHERE agent_id = ${agentID} AND version = ${version}`
      return rows[0] ? readVersion(rows[0]) : undefined
    },
    publish: (agentID, options) =>
      sql.begin(async (tx) => {
        const rows: { spec: string; revision: number }[] =
          await tx`SELECT spec::text AS spec, revision::int AS revision FROM agent
            WHERE id = ${agentID} AND retired_at IS NULL FOR UPDATE`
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
          hash: Hash.agent(spec),
          changelog: options.changelog ?? null,
          author: options.author,
          createdAt: new Date().toISOString(),
          ...AgentStore.releaseOf(row.revision, spec, options),
          ...(options.governance ? { governance: structuredClone(options.governance) } : {}),
        }
        await tx`INSERT INTO agent_version
          (agent_id, version, spec, hash, changelog, author, created_at, release, governance)
          VALUES (${record.agentID}, ${record.version}, ${JSON.stringify(record.spec)}::text::json, ${record.hash},
            ${record.changelog}, ${record.author}, ${record.createdAt}::timestamptz,
            ${record.release ? JSON.stringify(record.release) : null}::text::json,
            ${record.governance ? JSON.stringify(record.governance) : null}::text::jsonb)`
        await tx`INSERT INTO agent_label (agent_id, label, version) VALUES (${agentID}, 'latest', ${record.version})
          ON CONFLICT (agent_id, label) DO UPDATE SET version = EXCLUDED.version, updated_at = now()`
        return record
      }) as Promise<AgentStore.VersionRecord>,
    async proposeInstruction(agentID, input) {
      const text = AgentStore.normalizeInstruction(input.text).slice(0, 500)
      if (!text) throw new Error("Instruction draft text is empty")
      const runIDs = [...new Set(input.evidenceRunIDs.map((id) => id.trim()).filter(Boolean))]
      if (!runIDs.length) throw new Error("Instruction draft needs at least one evidence run")
      const id = AgentStore.instructionDraftId(agentID, text)
      const now = (input.now ?? new Date()).toISOString()
      return sql.begin(async (tx) => {
        const existing: InstructionDraftRow[] =
          await tx`SELECT agent_id, id, text, evidence_run_ids::text AS evidence_run_ids, status, created_at, updated_at
            FROM agent_instruction_draft WHERE agent_id = ${agentID} AND id = ${id} FOR UPDATE`
        const row = existing[0]
        if (row) {
          const evidenceRunIDs = JSON.parse(row.evidence_run_ids) as string[]
          for (const runID of runIDs) {
            if (!evidenceRunIDs.includes(runID)) evidenceRunIDs.push(runID)
          }
          const updated: InstructionDraftRow[] = await tx`UPDATE agent_instruction_draft
              SET text = ${text}, evidence_run_ids = ${JSON.stringify(evidenceRunIDs)}::text::json,
                  updated_at = ${now}::timestamptz
              WHERE agent_id = ${agentID} AND id = ${id}
              RETURNING agent_id, id, text, evidence_run_ids::text AS evidence_run_ids, status, created_at, updated_at`
          return readDraft(updated[0]!)
        }
        const created: InstructionDraftRow[] =
          await tx`INSERT INTO agent_instruction_draft (agent_id, id, text, evidence_run_ids, status, created_at, updated_at)
            VALUES (${agentID}, ${id}, ${text}, ${JSON.stringify(runIDs)}::text::json, 'pending',
              ${now}::timestamptz, ${now}::timestamptz)
            RETURNING agent_id, id, text, evidence_run_ids::text AS evidence_run_ids, status, created_at, updated_at`
        return readDraft(created[0]!)
      }) as Promise<AgentStore.InstructionDraftRecord>
    },
    async instructionDrafts(agentID) {
      const rows: InstructionDraftRow[] =
        await sql`SELECT agent_id, id, text, evidence_run_ids::text AS evidence_run_ids, status, created_at, updated_at
          FROM agent_instruction_draft WHERE agent_id = ${agentID} ORDER BY created_at, id`
      return rows.map(readDraft)
    },
    async instructionDraft(agentID, id) {
      const rows: InstructionDraftRow[] =
        await sql`SELECT agent_id, id, text, evidence_run_ids::text AS evidence_run_ids, status, created_at, updated_at
          FROM agent_instruction_draft WHERE agent_id = ${agentID} AND id = ${id}`
      return rows[0] ? readDraft(rows[0]) : undefined
    },
    async labels(agentID) {
      const rows: LabelRow[] =
        await sql`SELECT label, version::int AS version FROM agent_label WHERE agent_id = ${agentID} ORDER BY label`
      return readLabels(rows)
    },
    async label(agentID, label) {
      const rows: LabelRow[] = await sql`SELECT label, version::int AS version FROM agent_label
        WHERE agent_id = ${agentID} AND label = ${label}`
      return rows[0]?.version
    },
    async routing(agentID) {
      const rows: { label: string; weight: number }[] =
        await sql`SELECT label, weight::int AS weight FROM agent_label_routing
          WHERE agent_id = ${agentID} ORDER BY label`
      return Object.fromEntries(rows.map((row) => [row.label, row.weight]))
    },
    promote: (agentID, label, version, options = {}) =>
      sql.begin(async (tx) => {
        if (options.weight !== undefined && (!Number.isInteger(options.weight) || options.weight < 0))
          throw new Error("Routing weight must be a non-negative integer")
        const agents: { id: string }[] = await tx`SELECT id FROM agent WHERE id = ${agentID} FOR UPDATE`
        if (!agents.length) throw new Revision.ConflictError(`Agent ${agentID} does not exist`)
        const target: unknown[] =
          await tx`SELECT 1 FROM agent_version WHERE agent_id = ${agentID} AND version = ${version}`
        if (!target.length) throw new Error(`Agent ${agentID} has no published version ${version}`)
        const existing: LabelRow[] = await tx`SELECT label, version::int AS version FROM agent_label
          WHERE agent_id = ${agentID} AND label = ${label}`
        const current = existing[0]?.version
        const expected = options.expectedVersion
        if (expected !== undefined && (expected === null ? current !== undefined : current !== expected)) {
          throw new Revision.ConflictError(
            `Label ${label} on agent ${agentID} changed while saving`,
            current === undefined ? undefined : { value: { label, version: current }, revision: current },
          )
        }
        const [moved]: { revision: number }[] = await tx`SELECT COALESCE(MAX(revision), 0)::int AS revision
          FROM agent_release_movement WHERE agent_id = ${agentID} AND label = ${label}`
        const revision = moved?.revision ?? 0
        if (options.expectedRevision !== undefined && options.expectedRevision !== revision) {
          throw new Revision.ConflictError(
            `Label ${label} on agent ${agentID} changed while saving`,
            current === undefined ? undefined : { value: { label, version: current }, revision: current },
          )
        }
        const movement = AgentStore.movementOf(agentID, label, version, current, revision, options)
        if (movement)
          await tx`INSERT INTO agent_release_movement (agent_id, label, revision, info)
            VALUES (${agentID}, ${label}, ${movement.revision}::integer, ${JSON.stringify(movement)}::text::json)`
        await tx`INSERT INTO agent_label (agent_id, label, version) VALUES (${agentID}, ${label}, ${version})
          ON CONFLICT (agent_id, label) DO UPDATE SET version = EXCLUDED.version, updated_at = now()`
        if (options.weight === 0) {
          await tx`DELETE FROM agent_label_routing WHERE agent_id = ${agentID} AND label = ${label}`
        } else if (options.weight !== undefined) {
          await tx`INSERT INTO agent_label_routing (agent_id, label, weight)
            VALUES (${agentID}, ${label}, ${options.weight}::integer)
            ON CONFLICT (agent_id, label) DO UPDATE SET weight = EXCLUDED.weight`
        }
        return AgentSpec.LabelTarget.parse({ label, version })
      }) as Promise<AgentSpec.LabelTarget>,
    async releaseHistory(agentID) {
      const rows: { info: string }[] = await sql`SELECT info::text AS info FROM agent_release_movement
        WHERE agent_id = ${agentID} ORDER BY info->>'createdAt', label, revision`
      return rows.map((row) => AgentRelease.Movement.parse(JSON.parse(row.info)))
    },
    async releasePolicy(agentID) {
      const rows: { info: string }[] =
        await sql`SELECT info::text AS info FROM agent_release_policy WHERE agent_id = ${agentID}`
      return rows[0] ? AgentRelease.Policy.parse(JSON.parse(rows[0].info)) : undefined
    },
    async saveReleasePolicy(agentID, policy) {
      if (!policy) await sql`DELETE FROM agent_release_policy WHERE agent_id = ${agentID}`
      else
        await sql`INSERT INTO agent_release_policy (agent_id, info)
          VALUES (${agentID}, ${JSON.stringify(policy)}::text::json)
          ON CONFLICT (agent_id) DO UPDATE SET info = EXCLUDED.info`
    },
    async saveReleaseReport(report) {
      await sql`INSERT INTO agent_release_report (id, agent_id, info)
        VALUES (${report.id}, ${report.agentID}, ${JSON.stringify(report)}::text::json)`
    },
    async releaseReports(agentID) {
      const rows: { info: string }[] = await sql`SELECT info::text AS info FROM agent_release_report
        WHERE agent_id = ${agentID} ORDER BY id DESC`
      return rows.map((row) => AgentRelease.Report.parse(JSON.parse(row.info)))
    },
    async releaseReport(agentID, id) {
      const rows: { info: string }[] = await sql`SELECT info::text AS info FROM agent_release_report
        WHERE agent_id = ${agentID} AND id = ${id}`
      return rows[0] ? AgentRelease.Report.parse(JSON.parse(rows[0].info)) : undefined
    },
    async maintainers(agentID) {
      const rows: { user_id: string }[] =
        await sql`SELECT user_id FROM agent_maintainer WHERE agent_id = ${agentID} ORDER BY ordinal, user_id`
      return rows.map((row) => row.user_id)
    },
    async saveMaintainers(agentID, maintainers) {
      const unique = [...new Set(maintainers)]
      await sql.begin(async (tx) => {
        await tx`DELETE FROM agent_maintainer WHERE agent_id = ${agentID}`
        for (const [ordinal, userID] of unique.entries()) {
          await tx`INSERT INTO agent_maintainer (agent_id, user_id, ordinal)
            VALUES (${agentID}, ${userID}, ${ordinal})`
        }
      })
    },
    async changeRequests() {
      const rows: ChangeRequestRow[] =
        await sql`SELECT id, agent_id, base_version::int AS base_version, revision::int AS revision, state, title,
            description, spec::text AS spec, hash, author_id, author_name, review::text AS review,
            conflicts::text AS conflicts, created_at, updated_at
          FROM agent_change_request ORDER BY created_at, id`
      return rows.map(readChangeRequest)
    },
    saveChangeRequest: async (record, expectedRevision) => {
      const review = record.review === null ? null : JSON.stringify(record.review)
      const conflicts = record.conflicts === undefined ? null : JSON.stringify(record.conflicts)
      if (expectedRevision === undefined) {
        await sql`INSERT INTO agent_change_request
            (id, agent_id, base_version, revision, state, title, description, spec, hash, author_id, author_name,
              review, conflicts, created_at, updated_at)
          VALUES (${record.id}, ${record.agentID}, ${record.baseVersion}, ${record.revision}, ${record.state},
            ${record.title}, ${record.description}, ${JSON.stringify(record.spec)}::text::json, ${record.hash},
            ${record.authorID}, ${record.authorName}, ${review}::text::json, ${conflicts}::text::json,
            ${record.createdAt}::timestamptz, ${record.updatedAt}::timestamptz)
          ON CONFLICT (id) DO UPDATE SET
            base_version = EXCLUDED.base_version, revision = EXCLUDED.revision, state = EXCLUDED.state,
            title = EXCLUDED.title, description = EXCLUDED.description, spec = EXCLUDED.spec, hash = EXCLUDED.hash,
            review = EXCLUDED.review, conflicts = EXCLUDED.conflicts, updated_at = EXCLUDED.updated_at`
        return
      }
      const updated: { id: string }[] = await sql`UPDATE agent_change_request SET
            base_version = ${record.baseVersion}, revision = ${record.revision}, state = ${record.state},
            title = ${record.title}, description = ${record.description},
            spec = ${JSON.stringify(record.spec)}::text::json, hash = ${record.hash},
            review = ${review}::text::json, conflicts = ${conflicts}::text::json,
            updated_at = ${record.updatedAt}::timestamptz
          WHERE id = ${record.id} AND revision = ${expectedRevision} RETURNING id`
      if (!updated[0]) throw new AgentStore.ConflictError(`Change request ${record.id} changed while saving`)
    },
    async templates() {
      const rows: { info: string }[] = await sql`SELECT info::text AS info FROM agent_template ORDER BY id`
      return rows.map((row) => AgentTemplate.Record.parse(JSON.parse(row.info)))
    },
    async createTemplate(record) {
      await sql`INSERT INTO agent_template (id, info) VALUES (${record.id}, ${JSON.stringify(record)}::text::json)`
    },
    async removeTemplate(id) {
      const rows: unknown[] = await sql`DELETE FROM agent_template WHERE id = ${id} RETURNING id`
      return rows.length > 0
    },
    async recordSessionLabel(sessionID, label) {
      await sql`INSERT INTO agent_session_label (session_id, label) VALUES (${sessionID}, ${label})
        ON CONFLICT (session_id) DO UPDATE SET label = EXCLUDED.label`
    },
    async sessionLabel(sessionID) {
      const rows: { label: string }[] = await sql`SELECT label FROM agent_session_label WHERE session_id = ${sessionID}`
      return rows[0]?.label
    },
    async sessionLabels(sessionIDs) {
      if (!sessionIDs.length) return {}
      const rows: { session_id: string; label: string }[] = await sql`SELECT session_id, label FROM agent_session_label
          WHERE session_id IN (SELECT jsonb_array_elements_text(${JSON.stringify(sessionIDs)}::text::jsonb))`
      return Object.fromEntries(rows.map((row) => [row.session_id, row.label]))
    },
    async deleteSessionLabel(sessionID) {
      await sql`DELETE FROM agent_session_label WHERE session_id = ${sessionID}`
    },
    close: async () => {},
  }
}
