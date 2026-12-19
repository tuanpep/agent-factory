export * as PostgresToolboxStore from "./postgres"

import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { McpReview } from "@xone/contracts/mcp-review"
import { Toolbox } from "@xone/contracts/toolbox"
import { ToolboxReview } from "@xone/contracts/toolbox-review"
import { SQL } from "bun"

import type {
  Expected,
  HeadRecord,
  McpDefinitionRecord,
  ReviewRecord,
  SnapshotRecord,
  State,
  VersionRecord,
} from "../toolbox-store"
import { ConflictError } from "../toolbox-store"
import type { Store } from "../toolbox-store"

/**
 * Versioned toolbox storage in its own `toolbox` scope, following the current per-scope store pattern (like the
 * agent and registry stores): `toolbox` head, immutable `toolbox_version`, per-version `tool_definition_snapshot`
 * and append-only `toolbox_test`. The unified `config`/`config_version` store proposal remains a future
 * cross-cutting migration. `mcp_tool_review` persists discovered MCP definitions and their approved baseline.
 */
const STEPS = [
  `CREATE TABLE toolbox (
      id                TEXT COLLATE "C" PRIMARY KEY,
      name              TEXT NOT NULL,
      enabled           BOOLEAN NOT NULL DEFAULT true,
      draft_version     INTEGER NOT NULL,
      published_version INTEGER,
      created_at        TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      updated_at        TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      deleted_at        TIMESTAMPTZ
    );
    CREATE UNIQUE INDEX toolbox_name ON toolbox (lower(name)) WHERE deleted_at IS NULL;

    CREATE TABLE toolbox_version (
      id            TEXT COLLATE "C" NOT NULL REFERENCES toolbox (id),
      version       INTEGER NOT NULL,
      spec          JSON NOT NULL,
      hash          TEXT NOT NULL,
      status        TEXT NOT NULL CHECK (status IN ('draft', 'published')),
      note          TEXT,
      reverted_from INTEGER,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      published_at  TIMESTAMPTZ,
      PRIMARY KEY (id, version)
    );

    CREATE TABLE tool_definition_snapshot (
      toolbox_id TEXT COLLATE "C" NOT NULL,
      version    INTEGER NOT NULL,
      tool_name  TEXT NOT NULL,
      definition JSON NOT NULL,
      hash       TEXT NOT NULL,
      PRIMARY KEY (toolbox_id, version, tool_name),
      FOREIGN KEY (toolbox_id, version) REFERENCES toolbox_version (id, version)
    );

    CREATE TABLE toolbox_test (
      id         TEXT COLLATE "C" PRIMARY KEY,
      toolbox_id TEXT COLLATE "C" NOT NULL,
      version    INTEGER NOT NULL,
      operation  TEXT NOT NULL,
      input      JSON NOT NULL,
      result     JSON NOT NULL,
      passed     BOOLEAN NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      FOREIGN KEY (toolbox_id, version) REFERENCES toolbox_version (id, version)
    );
    CREATE INDEX toolbox_test_recent ON toolbox_test (toolbox_id, created_at DESC);`,
  `CREATE TABLE mcp_tool_review (
      server_id     TEXT COLLATE "C" NOT NULL,
      tool_name     TEXT COLLATE "C" NOT NULL,
      server_name   TEXT NOT NULL,
      remote_name   TEXT NOT NULL,
      baseline      JSON NOT NULL,
      current       JSON NOT NULL,
      baseline_hash TEXT NOT NULL,
      current_hash  TEXT NOT NULL,
      state         TEXT NOT NULL CHECK (state IN ('approved', 'changed', 'pending')),
      changed_at    TIMESTAMPTZ,
      reviewed_at   TIMESTAMPTZ,
      note          TEXT,
      updated_at    TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      PRIMARY KEY (server_id, tool_name)
    );`,
  `ALTER TABLE toolbox ADD COLUMN owner_id TEXT;
    ALTER TABLE toolbox ADD COLUMN env_fallback BOOLEAN NOT NULL DEFAULT true;
    ALTER TABLE toolbox_version ADD COLUMN owner_id TEXT;
    ALTER TABLE toolbox_version ADD COLUMN env_fallback BOOLEAN NOT NULL DEFAULT true;

    CREATE TABLE toolbox_review (
      id                TEXT COLLATE "C" PRIMARY KEY,
      toolbox_id        TEXT COLLATE "C" NOT NULL,
      version           INTEGER NOT NULL,
      hash              TEXT NOT NULL,
      submitter_id      TEXT COLLATE "C" NOT NULL,
      submitter_name    TEXT NOT NULL,
      state             TEXT NOT NULL CHECK (state IN ('pending', 'approved', 'rejected', 'superseded')),
      note              TEXT,
      decision_note     TEXT,
      reviewer_id       TEXT COLLATE "C",
      reviewer_name     TEXT,
      published_version INTEGER,
      created_at        TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      decided_at        TIMESTAMPTZ,
      FOREIGN KEY (toolbox_id, version) REFERENCES toolbox_version (id, version)
    );
    CREATE UNIQUE INDEX toolbox_review_pending ON toolbox_review (toolbox_id) WHERE state = 'pending';
    CREATE INDEX toolbox_review_recent ON toolbox_review (created_at DESC, id DESC);`,
  // Each legacy registry HTTP MCP item with at least one approved review row and no changed rows becomes a toolbox
  // with one MCP source, published as version 1 from its approved baselines in mcp_tool_review. Servers with changed
  // rows keep their legacy registry item and McpRefs: publishing their unapproved drifted definitions would silently
  // accept a third-party change, and snapshotting their baseline would not match the live server. Items without an
  // approved definition likewise keep their legacy registry item and McpRefs (the builder still seeds and compiles
  // those). The UUIDv7 keeps the server's UUID under the toolbox prefix, so the agent store migration can rewrite
  // McpRefs without depending on this step having run first. Stdio items cannot be represented as an MCP source and
  // stay only in the legacy registry.
  `DO $migration$
  DECLARE
    source RECORD;
    toolbox_id TEXT;
    toolbox_name TEXT;
    headers_text TEXT;
    spec_text TEXT;
    version_hash TEXT;
  BEGIN
    IF to_regclass('registry_item') IS NULL THEN
      RETURN;
    END IF;
    FOR source IN
      SELECT id, name, category, item, created_at, updated_at
      FROM registry_item
      WHERE kind = 'mcp' AND coalesce(item->'spec'->'transport'->>'type', '') = 'http'
        AND EXISTS (SELECT 1 FROM mcp_tool_review AS review
          WHERE review.server_id = registry_item.id AND review.state = 'approved')
        AND NOT EXISTS (SELECT 1 FROM mcp_tool_review AS review
          WHERE review.server_id = registry_item.id AND review.state = 'changed')
      ORDER BY created_at, id
    LOOP
      toolbox_id := 'tbx_' || substr(source.id, 5);
      IF EXISTS (SELECT 1 FROM toolbox WHERE id = toolbox_id) THEN
        CONTINUE;
      END IF;
      toolbox_name := source.name;
      IF EXISTS (SELECT 1 FROM toolbox WHERE lower(name) = lower(toolbox_name) AND deleted_at IS NULL) THEN
        toolbox_name := source.name || '-' || substr(source.id, 5, 8);
      END IF;
      SELECT coalesce(
          '{' || string_agg(to_json(entry.key)::text || ':' || to_json(entry.value)::text, ','
            ORDER BY entry.key COLLATE "C") || '}', '{}')
        INTO headers_text
        FROM json_each_text(coalesce(source.item->'spec'->'transport'->'headers', '{}'::json)) AS entry;
      spec_text := '{"category":' || to_json(source.category)::text ||
        ',"description":' || to_json(coalesce(source.item->>'description', ''))::text ||
        ',"enabled":true' ||
        ',"name":' || to_json(toolbox_name)::text ||
        ',"prefix":' || to_json(source.item->'spec'->>'prefix')::text ||
        ',"sources":[{"id":"mcp","name":"MCP","transport":{"headers":' || headers_text ||
        ',"type":"http","url":' || to_json(source.item->'spec'->'transport'->>'url')::text ||
        '},"type":"mcp"}]}';
      version_hash := encode(sha256(convert_to(spec_text, 'UTF8')), 'hex');
      INSERT INTO toolbox
        (id, name, enabled, draft_version, published_version, owner_id, env_fallback, created_at, updated_at,
          deleted_at)
      VALUES
        (toolbox_id, toolbox_name, true, 1, 1, null, true, source.created_at, source.updated_at, null);
      INSERT INTO toolbox_version
        (id, version, spec, hash, status, note, reverted_from, owner_id, env_fallback, created_at, published_at)
      VALUES
        (toolbox_id, 1, spec_text::json, version_hash, 'published', null, null, null, true, source.created_at,
          source.created_at);
      INSERT INTO tool_definition_snapshot (toolbox_id, version, tool_name, definition, hash)
      SELECT toolbox_id, 1, review.tool_name, review.baseline, review.baseline_hash
      FROM mcp_tool_review AS review
      WHERE review.server_id = source.id AND review.state = 'approved';
    END LOOP;
  END
  $migration$;`,
]

export const migration: Migrations.Plan = { scope: "toolbox", steps: STEPS }

export async function open(url: string): Promise<Store> {
  const sql = Database.open(url)
  await Migrations.applyAll(sql, [migration]).catch(async (cause: unknown) => {
    await sql.close()
    throw cause
  })
  return { ...connect(sql), close: () => sql.close() }
}

interface HeadRow {
  id: string
  name: string
  enabled: boolean
  draft_version: number
  published_version: number | null
  owner_id: string | null
  env_fallback: boolean
  created_at: Date | string
  updated_at: Date | string
  deleted_at: Date | string | null
}

interface VersionRow {
  id: string
  version: number
  spec: string
  hash: string
  status: string
  note: string | null
  reverted_from: number | null
  owner_id: string | null
  env_fallback: boolean
  created_at: Date | string
  published_at: Date | string | null
}

interface SnapshotRow {
  toolbox_id: string
  version: number
  tool_name: string
  definition: string
  hash: string
}

interface TestRow {
  id: string
  toolbox_id: string
  version: number
  operation: string
  input: string
  result: string
  passed: boolean
  created_at: Date | string
}

interface McpDefinitionRow {
  server_id: string
  tool_name: string
  server_name: string
  remote_name: string
  baseline: string
  current: string
  baseline_hash: string
  current_hash: string
  state: string
  changed_at: Date | string | null
  reviewed_at: Date | string | null
  note: string | null
}

interface ReviewRow {
  id: string
  toolbox_id: string
  version: number
  hash: string
  submitter_id: string
  submitter_name: string
  state: string
  note: string | null
  decision_note: string | null
  reviewer_id: string | null
  reviewer_name: string | null
  published_version: number | null
  created_at: Date | string
  decided_at: Date | string | null
}

function iso(value: Date | string) {
  return new Date(value).toISOString()
}

function readHead(row: HeadRow): HeadRecord {
  return {
    id: row.id,
    name: row.name,
    enabled: row.enabled,
    draftVersion: row.draft_version,
    publishedVersion: row.published_version,
    ownerID: row.owner_id,
    envFallback: row.env_fallback,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
    deletedAt: row.deleted_at === null ? null : iso(row.deleted_at),
  }
}

function readVersion(row: VersionRow): VersionRecord {
  return {
    id: row.id,
    version: row.version,
    spec: Toolbox.Spec.parse(JSON.parse(row.spec)),
    hash: row.hash,
    status: Toolbox.VersionStatus.parse(row.status),
    note: row.note,
    revertedFrom: row.reverted_from,
    ownerID: row.owner_id,
    envFallback: row.env_fallback,
    createdAt: iso(row.created_at),
    publishedAt: row.published_at === null ? null : iso(row.published_at),
  }
}

function readReview(row: ReviewRow): ReviewRecord {
  return ToolboxReview.Record.parse({
    id: row.id,
    toolboxID: row.toolbox_id,
    version: row.version,
    hash: row.hash,
    submitterID: row.submitter_id,
    submitterName: row.submitter_name,
    state: ToolboxReview.State.parse(row.state),
    note: row.note,
    decisionNote: row.decision_note,
    reviewerID: row.reviewer_id,
    reviewerName: row.reviewer_name,
    publishedVersion: row.published_version,
    createdAt: iso(row.created_at),
    decidedAt: row.decided_at === null ? null : iso(row.decided_at),
  })
}

function readSnapshot(row: SnapshotRow): SnapshotRecord {
  return {
    toolboxID: row.toolbox_id,
    version: row.version,
    toolName: row.tool_name,
    definition: Toolbox.Definition.parse(JSON.parse(row.definition)),
    hash: row.hash,
  }
}

function readTest(row: TestRow): Toolbox.TestRecord {
  return Toolbox.TestRecord.parse({
    id: row.id,
    toolboxID: row.toolbox_id,
    version: row.version,
    operation: row.operation,
    input: JSON.parse(row.input),
    result: JSON.parse(row.result),
    passed: row.passed,
    createdAt: iso(row.created_at),
  })
}

function readMcpDefinition(row: McpDefinitionRow): McpDefinitionRecord {
  return {
    serverID: row.server_id,
    serverName: row.server_name,
    toolName: row.tool_name,
    remoteName: row.remote_name,
    baseline: Toolbox.Definition.parse(JSON.parse(row.baseline)),
    current: Toolbox.Definition.parse(JSON.parse(row.current)),
    baselineHash: row.baseline_hash,
    currentHash: row.current_hash,
    state: McpReview.State.parse(row.state),
    changedAt: row.changed_at === null ? null : iso(row.changed_at),
    reviewedAt: row.reviewed_at === null ? null : iso(row.reviewed_at),
    note: row.note,
  }
}

function json(value: unknown) {
  return JSON.stringify(value)
}

export function connect(sql: SQL): Store {
  const insertVersion = async (executor: SQL, version: VersionRecord, snapshots: SnapshotRecord[] = []) => {
    await executor`INSERT INTO toolbox_version
      (id, version, spec, hash, status, note, reverted_from, owner_id, env_fallback, created_at, published_at)
      VALUES (${version.id}, ${version.version}, ${json(version.spec)}::text::json, ${version.hash},
        ${version.status}, ${version.note}, ${version.revertedFrom}, ${version.ownerID}, ${version.envFallback},
        ${version.createdAt}::timestamptz, ${version.publishedAt}::timestamptz)`
    for (const snapshot of snapshots) {
      await executor`INSERT INTO tool_definition_snapshot (toolbox_id, version, tool_name, definition, hash)
        VALUES (${snapshot.toolboxID}, ${snapshot.version}, ${snapshot.toolName},
          ${json(snapshot.definition)}::text::json, ${snapshot.hash})`
    }
  }
  const updateHead = async (executor: SQL, head: HeadRecord, expected?: Expected) => {
    const rows = expected
      ? await executor`UPDATE toolbox SET
          name = ${head.name}, enabled = ${head.enabled}, draft_version = ${head.draftVersion},
          published_version = ${head.publishedVersion}, owner_id = ${head.ownerID},
          env_fallback = ${head.envFallback}, updated_at = ${head.updatedAt}::timestamptz,
          deleted_at = ${head.deletedAt}::timestamptz
          WHERE id = ${head.id} AND draft_version = ${expected.draftVersion}
            AND published_version IS NOT DISTINCT FROM ${expected.publishedVersion}
            AND deleted_at IS NOT DISTINCT FROM ${expected.deletedAt}::timestamptz
          RETURNING id`
      : await executor`UPDATE toolbox SET
          name = ${head.name}, enabled = ${head.enabled}, draft_version = ${head.draftVersion},
          published_version = ${head.publishedVersion}, owner_id = ${head.ownerID},
          env_fallback = ${head.envFallback}, updated_at = ${head.updatedAt}::timestamptz,
          deleted_at = ${head.deletedAt}::timestamptz
          WHERE id = ${head.id}
          RETURNING id`
    if (!rows.length) throw new ConflictError(`Toolbox ${head.id} changed while saving`)
  }
  const writeReview = async (executor: SQL, record: ReviewRecord) => {
    await executor`INSERT INTO toolbox_review
      (id, toolbox_id, version, hash, submitter_id, submitter_name, state, note, decision_note,
        reviewer_id, reviewer_name, published_version, created_at, decided_at)
      VALUES (${record.id}, ${record.toolboxID}, ${record.version}, ${record.hash}, ${record.submitterID},
        ${record.submitterName}, ${record.state}, ${record.note}, ${record.decisionNote}, ${record.reviewerID},
        ${record.reviewerName}, ${record.publishedVersion}, ${record.createdAt}::timestamptz,
        ${record.decidedAt}::timestamptz)
      ON CONFLICT (id) DO UPDATE SET
        state = EXCLUDED.state, note = EXCLUDED.note, decision_note = EXCLUDED.decision_note,
        reviewer_id = EXCLUDED.reviewer_id, reviewer_name = EXCLUDED.reviewer_name,
        published_version = EXCLUDED.published_version, decided_at = EXCLUDED.decided_at`
  }
  return {
    async load(): Promise<State> {
      // JSON columns are selected as text, as the other Postgres adapters do: the driver may return them already parsed.
      const [heads, versions, snapshots, tests, mcpDefinitions, reviews] = await Promise.all([
        sql<HeadRow[]>`SELECT * FROM toolbox ORDER BY created_at, id`,
        sql<
          VersionRow[]
        >`SELECT id, version, spec::text AS spec, hash, status, note, reverted_from, owner_id, env_fallback,
            created_at, published_at
          FROM toolbox_version ORDER BY id, version`,
        sql<SnapshotRow[]>`SELECT toolbox_id, version, tool_name, definition::text AS definition, hash
          FROM tool_definition_snapshot ORDER BY toolbox_id, version, tool_name`,
        sql<TestRow[]>`SELECT id, toolbox_id, version, operation, input::text AS input, result::text AS result, passed,
          created_at FROM toolbox_test ORDER BY created_at, id`,
        sql<McpDefinitionRow[]>`SELECT server_id, tool_name, server_name, remote_name, baseline::text AS baseline,
          current::text AS current, baseline_hash, current_hash, state, changed_at, reviewed_at, note
          FROM mcp_tool_review ORDER BY server_id, tool_name`,
        sql<ReviewRow[]>`SELECT * FROM toolbox_review ORDER BY toolbox_id, created_at, id`,
      ])
      return {
        heads: heads.map(readHead),
        versions: versions.map(readVersion),
        snapshots: snapshots.map(readSnapshot),
        tests: tests.map(readTest),
        mcpDefinitions: mcpDefinitions.map(readMcpDefinition),
        reviews: reviews.map(readReview),
      }
    },
    async head(id) {
      const rows = await sql<HeadRow[]>`SELECT * FROM toolbox WHERE id = ${id}`
      return rows[0] ? readHead(rows[0]) : undefined
    },
    create: (head, version) =>
      sql.begin(async (tx) => {
        await tx`INSERT INTO toolbox
          (id, name, enabled, draft_version, published_version, owner_id, env_fallback, created_at, updated_at,
            deleted_at)
          VALUES (${head.id}, ${head.name}, ${head.enabled}, ${head.draftVersion},
            ${head.publishedVersion}, ${head.ownerID}, ${head.envFallback}, ${head.createdAt}::timestamptz,
            ${head.updatedAt}::timestamptz, ${head.deletedAt}::timestamptz)`
        await insertVersion(tx, version)
      }) as Promise<void>,
    save: (head, version, expected) =>
      sql.begin(async (tx) => {
        await updateHead(tx, head, expected)
        await insertVersion(tx, version)
      }) as Promise<void>,
    publish: (head, version, snapshots, expected, review) =>
      sql.begin(async (tx) => {
        await updateHead(tx, head, expected)
        await insertVersion(tx, version, snapshots)
        if (review) await writeReview(tx, review)
      }) as Promise<void>,
    remove: (head) => updateHead(sql, head) as Promise<void>,
    addTest: async (test) => {
      await sql`INSERT INTO toolbox_test (id, toolbox_id, version, operation, input, result, passed, created_at)
        VALUES (${test.id}, ${test.toolboxID}, ${test.version}, ${test.operation}, ${json(test.input)}::text::json,
          ${json(test.result)}::text::json, ${test.passed}, ${test.createdAt}::timestamptz)`
    },
    saveReview: (record) => writeReview(sql, record),
    saveMcpDefinition: async (record) => {
      await sql`INSERT INTO mcp_tool_review
        (server_id, tool_name, server_name, remote_name, baseline, current, baseline_hash, current_hash, state,
          changed_at, reviewed_at, note, updated_at)
        VALUES (${record.serverID}, ${record.toolName}, ${record.serverName}, ${record.remoteName},
          ${json(record.baseline)}::text::json, ${json(record.current)}::text::json, ${record.baselineHash},
          ${record.currentHash}, ${record.state}, ${record.changedAt}::timestamptz, ${record.reviewedAt}::timestamptz,
          ${record.note}, clock_timestamp())
        ON CONFLICT (server_id, tool_name) DO UPDATE SET
          server_name = EXCLUDED.server_name, remote_name = EXCLUDED.remote_name, baseline = EXCLUDED.baseline,
          current = EXCLUDED.current, baseline_hash = EXCLUDED.baseline_hash,
          current_hash = EXCLUDED.current_hash, state = EXCLUDED.state, changed_at = EXCLUDED.changed_at,
          reviewed_at = EXCLUDED.reviewed_at, note = EXCLUDED.note, updated_at = clock_timestamp()`
    },
    removeMcpDefinition: async (serverID, toolName) => {
      await sql`DELETE FROM mcp_tool_review WHERE server_id = ${serverID} AND tool_name = ${toolName}`
    },
    removeMcpDefinitions: async (serverID) => {
      await sql`DELETE FROM mcp_tool_review WHERE server_id = ${serverID}`
    },
    close: async () => {},
  }
}
