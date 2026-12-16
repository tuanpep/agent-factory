export * as PostgresToolboxStore from "./postgres"

import { Migrations } from "@xone/agent/store/migrations"
import { Toolbox } from "@xone/contracts/toolbox"
import { SQL } from "bun"

import type { HeadRecord, SnapshotRecord, State, VersionRecord } from "../toolbox-store"
import type { Store } from "../toolbox-store"

/**
 * Versioned toolbox storage in its own `toolbox` scope, following the current per-scope store pattern (like the
 * agent and registry stores): `toolbox` head, immutable `toolbox_version`, per-version `tool_definition_snapshot`
 * and append-only `toolbox_test`. The unified `config`/`config_version` store proposal remains a future
 * cross-cutting migration.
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
]

export const migration: Migrations.Plan = { scope: "toolbox", steps: STEPS }

export async function open(url: string): Promise<Store> {
  const sql = new SQL(url)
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
    createdAt: iso(row.created_at),
    publishedAt: row.published_at === null ? null : iso(row.published_at),
  }
}

function readSnapshot(row: SnapshotRow): SnapshotRecord {
  return {
    toolboxID: row.toolbox_id,
    version: row.version,
    toolName: row.tool_name,
    definition: JSON.parse(row.definition) as SnapshotRecord["definition"],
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

export function connect(sql: SQL): Store {
  const insertVersion = async (executor: SQL, version: VersionRecord, snapshots: SnapshotRecord[] = []) => {
    await executor`INSERT INTO toolbox_version
      (id, version, spec, hash, status, note, reverted_from, created_at, published_at)
      VALUES (${version.id}, ${version.version}, ${json(version.spec)}::text::json, ${version.hash},
        ${version.status}, ${version.note}, ${version.revertedFrom}, ${version.createdAt}::timestamptz,
        ${version.publishedAt}::timestamptz)`
    for (const snapshot of snapshots) {
      await executor`INSERT INTO tool_definition_snapshot (toolbox_id, version, tool_name, definition, hash)
        VALUES (${snapshot.toolboxID}, ${snapshot.version}, ${snapshot.toolName},
          ${json(snapshot.definition)}::text::json, ${snapshot.hash})`
    }
  }
  const updateHead = async (executor: SQL, head: HeadRecord) => {
    await executor`UPDATE toolbox SET
      name = ${head.name}, enabled = ${head.enabled}, draft_version = ${head.draftVersion},
      published_version = ${head.publishedVersion}, updated_at = ${head.updatedAt}::timestamptz,
      deleted_at = ${head.deletedAt}::timestamptz
      WHERE id = ${head.id}`
  }
  return {
    async load(): Promise<State> {
      // JSON columns are selected as text, as the other Postgres adapters do: the driver may return them already parsed.
      const [heads, versions, snapshots, tests] = await Promise.all([
        sql<HeadRow[]>`SELECT * FROM toolbox ORDER BY created_at, id`,
        sql<VersionRow[]>`SELECT id, version, spec::text AS spec, hash, status, note, reverted_from, created_at, published_at
          FROM toolbox_version ORDER BY id, version`,
        sql<SnapshotRow[]>`SELECT toolbox_id, version, tool_name, definition::text AS definition, hash
          FROM tool_definition_snapshot ORDER BY toolbox_id, version, tool_name`,
        sql<TestRow[]>`SELECT id, toolbox_id, version, operation, input::text AS input, result::text AS result, passed,
          created_at FROM toolbox_test ORDER BY created_at, id`,
      ])
      return {
        heads: heads.map(readHead),
        versions: versions.map(readVersion),
        snapshots: snapshots.map(readSnapshot),
        tests: tests.map(readTest),
      }
    },
    create: (head, version) =>
      sql.begin(async (tx) => {
        await tx`INSERT INTO toolbox
          (id, name, enabled, draft_version, published_version, created_at, updated_at, deleted_at)
          VALUES (${head.id}, ${head.name}, ${head.enabled}, ${head.draftVersion},
            ${head.publishedVersion}, ${head.createdAt}::timestamptz, ${head.updatedAt}::timestamptz,
            ${head.deletedAt}::timestamptz)`
        await insertVersion(tx, version)
      }) as Promise<void>,
    save: (head, version) =>
      sql.begin(async (tx) => {
        await updateHead(tx, head)
        await insertVersion(tx, version)
      }) as Promise<void>,
    publish: (head, version, snapshots) =>
      sql.begin(async (tx) => {
        await insertVersion(tx, version, snapshots)
        await updateHead(tx, head)
      }) as Promise<void>,
    remove: (head) => updateHead(sql, head) as Promise<void>,
    addTest: async (test) => {
      await sql`INSERT INTO toolbox_test (id, toolbox_id, version, operation, input, result, passed, created_at)
        VALUES (${test.id}, ${test.toolboxID}, ${test.version}, ${test.operation}, ${json(test.input)}::text::json,
          ${json(test.result)}::text::json, ${test.passed}, ${test.createdAt}::timestamptz)`
    },
    close: async () => {},
  }
}
