export * as PostgresToolboxStore from "./postgres"

import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { Toolbox } from "@xone/contracts/toolbox"
import { ToolboxReview } from "@xone/contracts/toolbox-review"
import { SQL } from "bun"

import { ConnectionMigration } from "../connection-store/migration"
import type { ReleaseApproval } from "../release-approval"
import type {
  ChangeRequestRecord,
  Expected,
  HeadRecord,
  MaintainerRecord,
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
 * cross-cutting migration. `toolbox_maintainer` holds the toolbox's maintainers with visibility on the head, and
 * `toolbox_change_request` private drafts proposed against published versions.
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
  `ALTER TABLE toolbox_version ADD COLUMN semver TEXT;
    ALTER TABLE toolbox_version ADD COLUMN deprecated_at TIMESTAMPTZ;
    ALTER TABLE toolbox_version ADD COLUMN yanked_at TIMESTAMPTZ;

    WITH published AS (
      SELECT id, version, row_number() OVER (PARTITION BY id ORDER BY version) AS position
      FROM toolbox_version
      WHERE status = 'published'
    )
    UPDATE toolbox_version AS target
    SET semver = '1.' || (published.position - 1) || '.0'
    FROM published
    WHERE target.id = published.id AND target.version = published.version;`,
  `CREATE TABLE toolbox_maintainer (
      toolbox_id TEXT COLLATE "C" NOT NULL REFERENCES toolbox (id),
      user_id    TEXT COLLATE "C" NOT NULL,
      ordinal    INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      PRIMARY KEY (toolbox_id, user_id)
    );
    CREATE INDEX toolbox_maintainer_user ON toolbox_maintainer (user_id);

    ALTER TABLE toolbox ADD COLUMN visibility TEXT NOT NULL DEFAULT 'private'
      CHECK (visibility IN ('private', 'org'));
    UPDATE toolbox SET visibility = 'org';

    CREATE TABLE toolbox_change_request (
      id           TEXT COLLATE "C" PRIMARY KEY,
      toolbox_id   TEXT COLLATE "C" NOT NULL REFERENCES toolbox (id),
      base_version INTEGER NOT NULL,
      revision     INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
      state        TEXT NOT NULL CHECK (state IN ('open', 'submitted', 'approved', 'rejected', 'superseded')),
      title        TEXT NOT NULL DEFAULT '',
      description  TEXT NOT NULL DEFAULT '',
      spec         JSON NOT NULL,
      hash         TEXT NOT NULL,
      author_id    TEXT COLLATE "C" NOT NULL,
      author_name  TEXT NOT NULL,
      conflicts    JSON,
      created_at   TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      updated_at   TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      FOREIGN KEY (toolbox_id, base_version) REFERENCES toolbox_version (id, version)
    );
    CREATE INDEX toolbox_change_request_recent ON toolbox_change_request (toolbox_id, updated_at DESC, id DESC);

    ALTER TABLE toolbox_review ADD COLUMN change_id TEXT COLLATE "C";
    ALTER TABLE toolbox_review ADD COLUMN revision INTEGER;
    DROP INDEX toolbox_review_pending;
    CREATE UNIQUE INDEX toolbox_review_pending_draft ON toolbox_review (toolbox_id)
      WHERE state = 'pending' AND change_id IS NULL;
    CREATE UNIQUE INDEX toolbox_review_pending_change ON toolbox_review (change_id)
      WHERE state = 'pending' AND change_id IS NOT NULL;

    INSERT INTO toolbox_maintainer (toolbox_id, user_id, ordinal)
    SELECT id, owner_id, 0 FROM toolbox WHERE owner_id IS NOT NULL
    ON CONFLICT (toolbox_id, user_id) DO NOTHING;

    DO $$
    BEGIN
      IF to_regclass('account') IS NOT NULL THEN
        INSERT INTO toolbox_maintainer (toolbox_id, user_id, ordinal)
        SELECT t.id, a.id, (row_number() OVER (PARTITION BY t.id ORDER BY a.id) - 1)::int
        FROM toolbox t
        JOIN account a ON a.role = 'admin'
        WHERE t.owner_id IS NULL
          AND NOT EXISTS (SELECT 1 FROM toolbox_maintainer m WHERE m.toolbox_id = t.id)
        ON CONFLICT (toolbox_id, user_id) DO NOTHING;
      END IF;
    END $$;`,
  ConnectionMigration.schema,
  ConnectionMigration.migrateLegacyCredentials,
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
        (id, name, enabled, draft_version, published_version, owner_id, env_fallback, visibility, created_at,
          updated_at, deleted_at)
      VALUES
        (toolbox_id, toolbox_name, true, 1, 1, null, true, 'org', source.created_at, source.updated_at, null);
      INSERT INTO toolbox_version
        (id, version, semver, spec, hash, status, note, reverted_from, owner_id, env_fallback, created_at,
          published_at)
      VALUES
        (toolbox_id, 1, '1.0.0', spec_text::json, version_hash, 'published', null, null, null, true,
          source.created_at, source.created_at);
      INSERT INTO tool_definition_snapshot (toolbox_id, version, tool_name, definition, hash)
      SELECT toolbox_id, 1, review.tool_name, review.baseline, review.baseline_hash
      FROM mcp_tool_review AS review
      WHERE review.server_id = source.id AND review.state = 'approved';
      IF to_regclass('account') IS NOT NULL AND to_regclass('toolbox_maintainer') IS NOT NULL THEN
        INSERT INTO toolbox_maintainer (toolbox_id, user_id, ordinal)
        SELECT toolbox_id, account.id, (row_number() OVER (ORDER BY account.id) - 1)::int
        FROM account
        WHERE account.role = 'admin'
        ON CONFLICT (toolbox_id, user_id) DO NOTHING;
      END IF;
    END LOOP;
  END
  $migration$;`,
  // Registry MCP servers and their review are gone: remove any legacy items left after the migration above and drop the
  // review baseline table.
  `DO $cleanup$
  BEGIN
    IF to_regclass('registry_item') IS NOT NULL THEN
      DELETE FROM registry_item WHERE kind = 'mcp';
    END IF;
  END
  $cleanup$;
  DROP TABLE IF EXISTS mcp_tool_review;`,
  // Imported MCP drafts must not be connected on their own, in this process or after a restart.
  `ALTER TABLE toolbox_version ADD COLUMN held BOOLEAN NOT NULL DEFAULT false;`,
  // Empty composites are omitted from hashes so versions saved before composites keep their recorded hash after
  // Toolbox.Spec fills the default. Credential migration hashed the stored JSON as written, so a spec that already
  // carried composites: [] was rehashed with that key. Drop the empty list and, when the stored hash included it,
  // restore the hash drafts and reviews still check.
  `CREATE OR REPLACE FUNCTION xone_toolbox_canonical(value jsonb) RETURNS text
  LANGUAGE sql IMMUTABLE STRICT AS $fn$
    SELECT CASE jsonb_typeof(value)
      WHEN 'array' THEN '[' || coalesce((
        SELECT string_agg(xone_toolbox_canonical(item), ',' ORDER BY ord)
        FROM jsonb_array_elements(value) WITH ORDINALITY AS entries(item, ord)
      ), '') || ']'
      WHEN 'object' THEN '{' || coalesce((
        SELECT string_agg(to_jsonb(key)::text || ':' || xone_toolbox_canonical(val), ',' ORDER BY key COLLATE "C")
        FROM jsonb_each(value) AS entries(key, val)
      ), '') || '}'
      ELSE value::text
    END
  $fn$;
  DO $composites$
  DECLARE
    version_row RECORD;
    change_row RECORD;
    spec_json JSONB;
    with_empty TEXT;
    without_empty TEXT;
  BEGIN
    IF to_regclass('toolbox_version') IS NULL THEN
      RETURN;
    END IF;
    FOR version_row IN SELECT id, version, spec, hash FROM toolbox_version LOOP
      spec_json := version_row.spec::jsonb;
      IF spec_json ? 'composites'
        AND jsonb_typeof(spec_json->'composites') = 'array'
        AND jsonb_array_length(spec_json->'composites') = 0 THEN
        with_empty := encode(sha256(convert_to(xone_toolbox_canonical(spec_json), 'UTF8')), 'hex');
        spec_json := spec_json - 'composites';
        without_empty := encode(sha256(convert_to(xone_toolbox_canonical(spec_json), 'UTF8')), 'hex');
        UPDATE toolbox_version
        SET spec = spec_json::text::json,
            hash = CASE WHEN version_row.hash = with_empty THEN without_empty ELSE version_row.hash END
        WHERE id = version_row.id AND version = version_row.version;
        IF version_row.hash = with_empty AND to_regclass('toolbox_review') IS NOT NULL THEN
          UPDATE toolbox_review
          SET hash = without_empty
          WHERE toolbox_id = version_row.id AND version = version_row.version AND hash = with_empty;
        END IF;
      END IF;
    END LOOP;
    IF to_regclass('toolbox_change_request') IS NULL THEN
      RETURN;
    END IF;
    FOR change_row IN SELECT id, spec, hash FROM toolbox_change_request LOOP
      spec_json := change_row.spec::jsonb;
      IF spec_json ? 'composites'
        AND jsonb_typeof(spec_json->'composites') = 'array'
        AND jsonb_array_length(spec_json->'composites') = 0 THEN
        with_empty := encode(sha256(convert_to(xone_toolbox_canonical(spec_json), 'UTF8')), 'hex');
        spec_json := spec_json - 'composites';
        without_empty := encode(sha256(convert_to(xone_toolbox_canonical(spec_json), 'UTF8')), 'hex');
        UPDATE toolbox_change_request
        SET spec = spec_json::text::json,
            hash = CASE WHEN change_row.hash = with_empty THEN without_empty ELSE change_row.hash END
        WHERE id = change_row.id;
      END IF;
    END LOOP;
  END
  $composites$;
  DROP FUNCTION IF EXISTS xone_toolbox_canonical(jsonb);`,
  // Separation of duties: who saved a draft, and who built and decided a published version. Earlier versions keep
  // NULL, which is what marks them as published before approvals existed.
  `ALTER TABLE toolbox_version ADD COLUMN saved_by TEXT;
    ALTER TABLE toolbox_version ADD COLUMN governance JSONB;`,
  // MCP apps: an admin's opt-in per toolbox (off), the apps a version pins, and the reviewed HTML by hash.
  `ALTER TABLE toolbox ADD COLUMN app_enabled BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE toolbox ADD COLUMN app_hosts JSONB NOT NULL DEFAULT '[]';
    ALTER TABLE toolbox_version ADD COLUMN apps JSONB;
    CREATE TABLE toolbox_app_resource (
      toolbox_id TEXT NOT NULL,
      hash TEXT NOT NULL,
      html TEXT NOT NULL,
      PRIMARY KEY (toolbox_id, hash)
    );`,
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
  visibility: string
  app_enabled: boolean
  app_hosts: string[] | string
  created_at: Date | string
  updated_at: Date | string
  deleted_at: Date | string | null
}

interface VersionRow {
  id: string
  version: number
  semver: string | null
  spec: string
  hash: string
  status: string
  note: string | null
  reverted_from: number | null
  deprecated_at: Date | string | null
  yanked_at: Date | string | null
  held: boolean
  saved_by?: string | null
  governance?: ReleaseApproval.Governance | string | null
  apps?: VersionRecord["apps"] | string | null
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
  change_id: string | null
  revision: number | null
  created_at: Date | string
  decided_at: Date | string | null
}

interface MaintainerRow {
  toolbox_id: string
  user_id: string
}

interface ChangeRequestRow {
  id: string
  toolbox_id: string
  base_version: number
  revision: number
  state: string
  title: string
  description: string
  spec: string
  hash: string
  author_id: string
  author_name: string
  conflicts: string | null
  created_at: Date | string
  updated_at: Date | string
}

function iso(value: Date | string) {
  return new Date(value).toISOString()
}

function readHead(row: HeadRow): HeadRecord {
  const hosts: string[] = typeof row.app_hosts === "string" ? JSON.parse(row.app_hosts) : row.app_hosts
  return {
    ...(row.app_enabled || hosts.length ? { apps: { enabled: row.app_enabled, hosts } } : {}),
    id: row.id,
    name: row.name,
    enabled: row.enabled,
    draftVersion: row.draft_version,
    publishedVersion: row.published_version,
    ownerID: row.owner_id,
    envFallback: row.env_fallback,
    visibility: Toolbox.Visibility.parse(row.visibility),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
    deletedAt: row.deleted_at === null ? null : iso(row.deleted_at),
  }
}

function readVersion(row: VersionRow): VersionRecord {
  return {
    id: row.id,
    version: row.version,
    semver: row.semver === null ? null : Toolbox.SemVer.parse(row.semver),
    spec: Toolbox.Spec.parse(JSON.parse(row.spec)),
    hash: row.hash,
    status: Toolbox.VersionStatus.parse(row.status),
    note: row.note,
    revertedFrom: row.reverted_from,
    deprecatedAt: row.deprecated_at === null ? null : iso(row.deprecated_at),
    yankedAt: row.yanked_at === null ? null : iso(row.yanked_at),
    ownerID: row.owner_id,
    envFallback: row.env_fallback,
    createdAt: iso(row.created_at),
    publishedAt: row.published_at === null ? null : iso(row.published_at),
    ...(row.held ? { held: true } : {}),
    ...(row.saved_by ? { savedBy: row.saved_by } : {}),
    ...(row.governance
      ? { governance: typeof row.governance === "string" ? JSON.parse(row.governance) : row.governance }
      : {}),
    ...(row.apps ? { apps: typeof row.apps === "string" ? JSON.parse(row.apps) : row.apps } : {}),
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
    ...(row.change_id === null ? {} : { changeID: row.change_id }),
    ...(row.revision === null ? {} : { revision: row.revision }),
    createdAt: iso(row.created_at),
    decidedAt: row.decided_at === null ? null : iso(row.decided_at),
  })
}

function readMaintainer(row: MaintainerRow): MaintainerRecord {
  return { toolboxID: row.toolbox_id, userID: row.user_id }
}

function readChangeRequest(row: ChangeRequestRow): ChangeRequestRecord {
  return {
    id: row.id,
    toolboxID: row.toolbox_id,
    baseVersion: row.base_version,
    revision: row.revision,
    state: ToolboxReview.ChangeState.parse(row.state),
    title: row.title,
    description: row.description,
    spec: Toolbox.Spec.parse(JSON.parse(row.spec)),
    hash: row.hash,
    authorID: row.author_id,
    authorName: row.author_name,
    ...(row.conflicts === null ? {} : { conflicts: Toolbox.FieldError.array().parse(JSON.parse(row.conflicts)) }),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  }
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

function json(value: unknown) {
  return JSON.stringify(value)
}

/** Persist toolbox specs without an empty composites list so stored JSON matches the pre-composites hash. */
function storedSpec(spec: Toolbox.Spec) {
  if ((spec.composites ?? []).length === 0) {
    const { composites: _omit, ...rest } = spec
    return rest
  }
  return spec
}

export function connect(sql: SQL): Store {
  const insertVersion = async (executor: SQL, version: VersionRecord, snapshots: SnapshotRecord[] = []) => {
    const semver = version.status === "draft" ? null : (version.semver ?? null)
    await executor`INSERT INTO toolbox_version
      (id, version, semver, spec, hash, status, note, reverted_from, deprecated_at, yanked_at, owner_id, env_fallback,
        created_at, published_at, held, saved_by, governance, apps)
      VALUES (${version.id}, ${version.version}, ${semver}, ${json(storedSpec(version.spec))}::text::json, ${version.hash},
        ${version.status}, ${version.note}, ${version.revertedFrom}, ${version.deprecatedAt ?? null}::timestamptz,
        ${version.yankedAt ?? null}::timestamptz, ${version.ownerID}, ${version.envFallback},
        ${version.createdAt}::timestamptz, ${version.publishedAt}::timestamptz, ${version.held ?? false},
        ${version.savedBy ?? null}, ${version.governance ? json(version.governance) : null}::text::jsonb,
        ${version.apps ? json(version.apps) : null}::text::jsonb)`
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
          env_fallback = ${head.envFallback},
          visibility = COALESCE(${head.visibility ?? null}::text, visibility),
          updated_at = ${head.updatedAt}::timestamptz,
          deleted_at = ${head.deletedAt}::timestamptz
          WHERE id = ${head.id} AND draft_version = ${expected.draftVersion}
            AND published_version IS NOT DISTINCT FROM ${expected.publishedVersion}
            AND deleted_at IS NOT DISTINCT FROM ${expected.deletedAt}::timestamptz
          RETURNING id`
      : await executor`UPDATE toolbox SET
          name = ${head.name}, enabled = ${head.enabled}, draft_version = ${head.draftVersion},
          published_version = ${head.publishedVersion}, owner_id = ${head.ownerID},
          env_fallback = ${head.envFallback},
          visibility = COALESCE(${head.visibility ?? null}::text, visibility),
          updated_at = ${head.updatedAt}::timestamptz,
          deleted_at = ${head.deletedAt}::timestamptz
          WHERE id = ${head.id}
          RETURNING id`
    if (!rows.length) throw new ConflictError(`Toolbox ${head.id} changed while saving`)
  }
  const writeReview = async (executor: SQL, record: ReviewRecord) => {
    await executor`INSERT INTO toolbox_review
      (id, toolbox_id, version, hash, submitter_id, submitter_name, state, note, decision_note,
        reviewer_id, reviewer_name, published_version, change_id, revision, created_at, decided_at)
      VALUES (${record.id}, ${record.toolboxID}, ${record.version}, ${record.hash}, ${record.submitterID},
        ${record.submitterName}, ${record.state}, ${record.note}, ${record.decisionNote}, ${record.reviewerID},
        ${record.reviewerName}, ${record.publishedVersion}, ${record.changeID ?? null}, ${record.revision ?? null},
        ${record.createdAt}::timestamptz, ${record.decidedAt}::timestamptz)
      ON CONFLICT (id) DO UPDATE SET
        state = EXCLUDED.state, note = EXCLUDED.note, decision_note = EXCLUDED.decision_note,
        reviewer_id = EXCLUDED.reviewer_id, reviewer_name = EXCLUDED.reviewer_name,
        published_version = EXCLUDED.published_version, change_id = EXCLUDED.change_id,
        revision = EXCLUDED.revision, decided_at = EXCLUDED.decided_at`
  }
  const writeChangeRequest = async (
    executor: SQL,
    record: ChangeRequestRecord,
    expectedRevision: number | undefined,
  ) => {
    if (expectedRevision === undefined) {
      await executor`INSERT INTO toolbox_change_request
        (id, toolbox_id, base_version, revision, state, title, description, spec, hash, author_id, author_name,
          conflicts, created_at, updated_at)
        VALUES (${record.id}, ${record.toolboxID}, ${record.baseVersion}, ${record.revision}, ${record.state},
          ${record.title}, ${record.description}, ${json(storedSpec(record.spec))}::text::json, ${record.hash},
          ${record.authorID}, ${record.authorName},
          ${record.conflicts === undefined ? null : json(record.conflicts)}::text::json,
          ${record.createdAt}::timestamptz, ${record.updatedAt}::timestamptz)
        ON CONFLICT (id) DO UPDATE SET
          base_version = EXCLUDED.base_version, revision = EXCLUDED.revision, state = EXCLUDED.state,
          title = EXCLUDED.title, description = EXCLUDED.description, spec = EXCLUDED.spec, hash = EXCLUDED.hash,
          author_id = EXCLUDED.author_id, author_name = EXCLUDED.author_name, conflicts = EXCLUDED.conflicts,
          updated_at = EXCLUDED.updated_at`
      return
    }
    const rows = await executor`UPDATE toolbox_change_request SET
        base_version = ${record.baseVersion}, revision = ${record.revision}, state = ${record.state},
        title = ${record.title}, description = ${record.description}, spec = ${json(storedSpec(record.spec))}::text::json,
        hash = ${record.hash}, author_id = ${record.authorID}, author_name = ${record.authorName},
        conflicts = ${record.conflicts === undefined ? null : json(record.conflicts)}::text::json,
        updated_at = ${record.updatedAt}::timestamptz
      WHERE id = ${record.id} AND revision = ${expectedRevision}
      RETURNING id`
    if (!rows.length) throw new ConflictError(`Change request ${record.id} changed while saving`)
  }
  return {
    async load(): Promise<State> {
      // JSON columns are selected as text, as the other Postgres adapters do: the driver may return them already parsed.
      const [heads, versions, snapshots, tests, reviews, maintainers, changeRequests] = await Promise.all([
        sql<HeadRow[]>`SELECT * FROM toolbox ORDER BY created_at, id`,
        sql<
          VersionRow[]
        >`SELECT id, version, semver, spec::text AS spec, hash, status, note, reverted_from, deprecated_at, yanked_at,
              owner_id, env_fallback, created_at, published_at, held, saved_by, governance, apps
            FROM toolbox_version ORDER BY id, version`,
        sql<SnapshotRow[]>`SELECT toolbox_id, version, tool_name, definition::text AS definition, hash
            FROM tool_definition_snapshot ORDER BY toolbox_id, version, tool_name`,
        sql<TestRow[]>`SELECT id, toolbox_id, version, operation, input::text AS input, result::text AS result, passed,
            created_at FROM toolbox_test ORDER BY created_at, id`,
        sql<ReviewRow[]>`SELECT * FROM toolbox_review ORDER BY toolbox_id, created_at, id`,
        sql<MaintainerRow[]>`SELECT toolbox_id, user_id FROM toolbox_maintainer
            ORDER BY toolbox_id, ordinal, user_id`,
        sql<ChangeRequestRow[]>`SELECT id, toolbox_id, base_version, revision, state, title, description,
              spec::text AS spec, hash, author_id, author_name, conflicts::text AS conflicts, created_at, updated_at
            FROM toolbox_change_request ORDER BY toolbox_id, created_at, id`,
      ])
      return {
        heads: heads.map(readHead),
        versions: versions.map(readVersion),
        snapshots: snapshots.map(readSnapshot),
        tests: tests.map(readTest),
        reviews: reviews.map(readReview),
        maintainers: maintainers.map(readMaintainer),
        changeRequests: changeRequests.map(readChangeRequest),
      }
    },
    async head(id) {
      const rows = await sql<HeadRow[]>`SELECT * FROM toolbox WHERE id = ${id}`
      return rows[0] ? readHead(rows[0]) : undefined
    },
    create: (head, version) =>
      sql.begin(async (tx) => {
        await tx`INSERT INTO toolbox
          (id, name, enabled, draft_version, published_version, owner_id, env_fallback, visibility, created_at,
            updated_at, deleted_at)
          VALUES (${head.id}, ${head.name}, ${head.enabled}, ${head.draftVersion},
            ${head.publishedVersion}, ${head.ownerID}, ${head.envFallback}, ${head.visibility ?? "private"},
            ${head.createdAt}::timestamptz, ${head.updatedAt}::timestamptz, ${head.deletedAt}::timestamptz)`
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
    updateVersion: async (version) => {
      const semver = version.status === "draft" ? null : (version.semver ?? null)
      const rows = await sql`UPDATE toolbox_version SET semver = ${semver},
        deprecated_at = ${version.deprecatedAt ?? null}::timestamptz,
        yanked_at = ${version.yankedAt ?? null}::timestamptz,
        governance = ${version.governance ? json(version.governance) : null}::text::jsonb
        WHERE id = ${version.id} AND version = ${version.version} RETURNING id`
      if (!rows.length) throw new Error(`Toolbox ${version.id} version ${version.version} does not exist`)
    },
    remove: (head) =>
      sql.begin(async (tx) => {
        await updateHead(tx, head)
        await tx`DELETE FROM toolbox_app_resource WHERE toolbox_id = ${head.id}`
      }) as Promise<void>,
    saveApps: async (id, apps) => {
      const rows =
        await sql`UPDATE toolbox SET app_enabled = ${apps.enabled}, app_hosts = ${json(apps.hosts)}::text::jsonb
        WHERE id = ${id} RETURNING id`
      if (!rows.length) throw new ConflictError(`Toolbox ${id} changed while saving`)
    },
    saveAppResource: async (toolboxID, hash, html) => {
      await sql`INSERT INTO toolbox_app_resource (toolbox_id, hash, html) VALUES (${toolboxID}, ${hash}, ${html})
        ON CONFLICT (toolbox_id, hash) DO NOTHING`
    },
    appResource: async (toolboxID, hash) => {
      const rows = await sql<{ html: string }[]>`SELECT html FROM toolbox_app_resource
        WHERE toolbox_id = ${toolboxID} AND hash = ${hash}`
      return rows[0]?.html
    },
    saveMaintainers: (head, maintainers) =>
      sql.begin(async (tx) => {
        await updateHead(tx, head)
        await tx`DELETE FROM toolbox_maintainer WHERE toolbox_id = ${head.id}`
        for (const [ordinal, userID] of [...new Set(maintainers)].entries()) {
          await tx`INSERT INTO toolbox_maintainer (toolbox_id, user_id, ordinal)
            VALUES (${head.id}, ${userID}, ${ordinal})`
        }
      }) as Promise<void>,
    saveChangeRequest: (record, expectedRevision) =>
      sql.begin(async (tx) => {
        await writeChangeRequest(tx, record, expectedRevision)
      }) as Promise<void>,
    addTest: async (test) => {
      await sql`INSERT INTO toolbox_test (id, toolbox_id, version, operation, input, result, passed, created_at)
        VALUES (${test.id}, ${test.toolboxID}, ${test.version}, ${test.operation}, ${json(test.input)}::text::json,
          ${json(test.result)}::text::json, ${test.passed}, ${test.createdAt}::timestamptz)`
    },
    saveReview: (record) => writeReview(sql, record),
    close: async () => {},
  }
}
