export * as PostgresRegistryStore from "./postgres"

import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { Preferences } from "@xone/contracts/preferences"
import { Registry } from "@xone/contracts/registry"
import { Settings } from "@xone/contracts/settings"
import { SQL } from "bun"

import type { RegistryStore } from "../registry-store"
import { versionHash, versionSnapshot } from "../registry-store"
import { Revision } from "../revision"

const CEILING = "ceiling_policy_id"
const PREFERENCES = "preferences"
const SETTINGS = "settings"

/** The first step predates versions, so it may find its tables in place. */
const STEPS = [
  `CREATE TABLE IF NOT EXISTS registry_item (
      id          TEXT PRIMARY KEY,
      kind        TEXT NOT NULL,
      name        TEXT NOT NULL,
      category    TEXT NOT NULL,
      item        JSONB NOT NULL,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  CREATE UNIQUE INDEX IF NOT EXISTS registry_item_name ON registry_item (kind, lower(name));
  CREATE TABLE IF NOT EXISTS setting (key TEXT PRIMARY KEY, value JSONB NOT NULL);`,
  // Policy patterns are evaluated in object order.
  `ALTER TABLE registry_item ALTER COLUMN item TYPE JSON USING item::json;`,
  // Platform settings carry order-sensitive permission pattern maps too.
  `ALTER TABLE setting ALTER COLUMN value TYPE JSON USING value::json;`,
  `ALTER TABLE registry_item ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
   ALTER TABLE setting ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;`,
  // Immutable item versions. MCP servers are never versioned; every existing versioned item becomes version 1.
  `CREATE TABLE registry_item_version (
      item_id     TEXT NOT NULL REFERENCES registry_item (id) ON DELETE CASCADE,
      version     INTEGER NOT NULL CHECK (version >= 1),
      spec        JSON NOT NULL,
      hash        TEXT NOT NULL,
      changelog   TEXT,
      author      TEXT NOT NULL,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (item_id, version)
    );
  CREATE OR REPLACE FUNCTION xone_registry_canonical(value jsonb) RETURNS text LANGUAGE plpgsql IMMUTABLE AS $fn$
  DECLARE
    result text;
  BEGIN
    IF value IS NULL THEN
      RETURN 'null';
    END IF;
    CASE jsonb_typeof(value)
      WHEN 'array' THEN
        SELECT '[' || COALESCE(string_agg(xone_registry_canonical(entry), ',' ORDER BY idx), '') || ']'
        INTO result
        FROM jsonb_array_elements(value) WITH ORDINALITY AS items(entry, idx);
        RETURN result;
      WHEN 'object' THEN
        SELECT '{' || COALESCE(string_agg(
          to_json(fields.key)::text || ':' || xone_registry_canonical(fields.item),
          ',' ORDER BY fields.key COLLATE "C"), '') || '}'
        INTO result
        FROM jsonb_each(value) AS fields(key, item);
        RETURN result;
      ELSE
        RETURN value::text;
    END CASE;
  END
  $fn$;
  INSERT INTO registry_item_version (item_id, version, spec, hash, changelog, author)
  SELECT
    item.id,
    1,
    (CASE WHEN item.kind = 'skill' THEN
      jsonb_build_object(
        'description', COALESCE(item.item::jsonb ->> 'description', ''),
        'body', COALESCE(item.item::jsonb -> 'spec' ->> 'body', ''),
        'files', COALESCE(item.item::jsonb -> 'spec' -> 'files', '[]'::jsonb)
      )
    ELSE
      item.item::jsonb -> 'spec'
    END)::json,
    CASE WHEN item.kind = 'skill' THEN
      encode(sha256(convert_to(xone_registry_canonical(jsonb_build_object(
        'description', COALESCE(item.item::jsonb ->> 'description', ''),
        'body', COALESCE(item.item::jsonb -> 'spec' ->> 'body', ''),
        'files', COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'name', files.entry ->> 'name',
            'hash', encode(sha256(convert_to(xone_registry_canonical(files.entry), 'UTF8')), 'hex')
          ) ORDER BY (files.entry ->> 'name') COLLATE "C")
          FROM jsonb_array_elements(COALESCE(item.item::jsonb -> 'spec' -> 'files', '[]'::jsonb)) AS files(entry)
        ), '[]'::jsonb)
      )), 'UTF8')), 'hex')
    ELSE
      encode(sha256(convert_to(xone_registry_canonical(item.item::jsonb -> 'spec'), 'UTF8')), 'hex')
    END,
    NULL,
    'system'
  FROM registry_item AS item
  WHERE item.kind IN ('skill', 'prompt', 'policy');
  DROP FUNCTION xone_registry_canonical(jsonb);`,
  // The fail-closed default permission is empty (read allow, idempotent/unsafe ask by tool effect). Keep every stored
  // setting, but rewrite only the old shipped default so migrated installations stop running unsafe tools unasked.
  `UPDATE setting
     SET value = jsonb_set(value::jsonb, '{permission}', '{}'::jsonb)::json
   WHERE key = 'settings'
     AND value::jsonb -> 'permission' = '{"*":"allow","write_file":"ask"}'::jsonb;`,
]

export const migration: Migrations.Plan = { scope: "registry", steps: STEPS }

/** Connects, brings the tables up to date, and returns the store. */
export async function open(url: string): Promise<RegistryStore.Store> {
  const sql = Database.open(url)
  await Migrations.applyAll(sql, [migration]).catch(async (cause: unknown) => {
    await sql.close()
    throw cause
  })
  return { ...connect(sql), close: () => sql.close() }
}

interface SettingRow {
  key: string
  value: string
  revision: number
}

interface VersionRow {
  item_id: string
  version: number
  spec: string
  hash: string
  changelog: string | null
  author: string
  created_at: Date | string
}

const iso = (value: Date | string): string => new Date(value).toISOString()

const readVersion = (row: VersionRow): RegistryStore.VersionRecord => ({
  itemID: row.item_id,
  version: row.version,
  spec: JSON.parse(row.spec) as Record<string, unknown>,
  hash: row.hash,
  changelog: row.changelog,
  author: row.author,
  createdAt: iso(row.created_at),
})

const readCeiling = (text: string): string | null => {
  const parsed = JSON.parse(text) as { policyID?: string | null }
  return parsed.policyID ?? null
}

/** Borrows a migrated pool; the caller is responsible for closing it. */
export function connect(sql: SQL): RegistryStore.Store {
  const entries = async (): Promise<Revision.Entry<Registry.Item>[]> => {
    const rows: { item: string; revision: number }[] =
      await sql`SELECT item::text AS item, revision::int AS revision FROM registry_item ORDER BY created_at, id`
    return rows.map((row) => ({ value: Registry.Item.parse(JSON.parse(row.item)), revision: row.revision }))
  }
  const current = async (id: string): Promise<Revision.Entry<Registry.Item> | undefined> => {
    const rows: { item: string; revision: number }[] =
      await sql`SELECT item::text AS item, revision::int AS revision FROM registry_item WHERE id = ${id}`
    const row = rows[0]
    return row && { value: Registry.Item.parse(JSON.parse(row.item)), revision: row.revision }
  }
  const state = async (): Promise<RegistryStore.State> => {
    const rows: SettingRow[] = await sql`SELECT key, value::text AS value, revision::int AS revision FROM setting
        WHERE key IN (${CEILING}, ${PREFERENCES}, ${SETTINGS})`
    const byKey = new Map(rows.map((row) => [row.key, row]))
    const ceiling = byKey.get(CEILING)
    const preferences = byKey.get(PREFERENCES)
    const settings = byKey.get(SETTINGS)
    return {
      ceiling: {
        value: ceiling ? readCeiling(ceiling.value) : null,
        revision: ceiling?.revision ?? 0,
      },
      preferences: {
        value: preferences
          ? Preferences.Info.parse(JSON.parse(preferences.value))
          : Preferences.Info.parse({ pinnedAgentIDs: [] }),
        revision: preferences?.revision ?? 0,
      },
      settings: {
        value: settings ? Settings.Info.parse(JSON.parse(settings.value)) : Settings.Info.parse({}),
        revision: settings?.revision ?? 0,
      },
    }
  }
  const writeSetting = async <T>(
    key: string,
    payload: unknown,
    expectedRevision: number,
    read: (text: string) => T,
    label: string,
  ): Promise<Revision.Entry<T>> => {
    const rows: SettingRow[] =
      expectedRevision === 0
        ? await sql`INSERT INTO setting (key, value, revision)
            VALUES (${key}, ${JSON.stringify(payload)}::text::json, 1)
            ON CONFLICT (key) DO NOTHING RETURNING key, value::text AS value, revision::int AS revision`
        : await sql`UPDATE setting SET value = ${JSON.stringify(payload)}::text::json, revision = revision + 1
            WHERE key = ${key} AND revision = ${expectedRevision}
            RETURNING key, value::text AS value, revision::int AS revision`
    const row = rows[0]
    if (row) return { value: read(row.value), revision: row.revision }
    const latest: SettingRow[] =
      await sql`SELECT key, value::text AS value, revision::int AS revision FROM setting WHERE key = ${key}`
    throw new Revision.ConflictError(
      `${label} changed while saving`,
      latest[0] ? { value: read(latest[0].value), revision: latest[0].revision } : undefined,
    )
  }
  return {
    async list() {
      const rows: { item: string }[] = await sql`SELECT item::text AS item FROM registry_item ORDER BY created_at, id`
      return rows.map((row) => Registry.Item.parse(JSON.parse(row.item)))
    },
    entries,
    async create(item) {
      const rows: { revision: number }[] = await sql`INSERT INTO registry_item (id, kind, name, category, item)
        VALUES (${item.id}, ${item.kind}, ${item.name}, ${item.category}, ${JSON.stringify(item)}::text::json)
        RETURNING revision::int AS revision`
      return { value: item, revision: rows[0]!.revision }
    },
    async update(item, expectedRevision) {
      const rows: { revision: number }[] = await sql`UPDATE registry_item
        SET name = ${item.name}, category = ${item.category}, item = ${JSON.stringify(item)}::text::json,
          updated_at = now(), revision = revision + 1
        WHERE id = ${item.id} AND revision = ${expectedRevision} RETURNING revision::int AS revision`
      if (rows[0]) return { value: item, revision: rows[0].revision }
      throw new Revision.ConflictError(`Registry item ${item.id} changed while saving`, await current(item.id))
    },
    async remove(id) {
      await sql`DELETE FROM registry_item WHERE id = ${id}`
    },
    async versions(itemID) {
      const rows: VersionRow[] =
        await sql`SELECT item_id, version, spec::text AS spec, hash, changelog, author, created_at
          FROM registry_item_version WHERE item_id = ${itemID} ORDER BY version`
      return rows.map(readVersion)
    },
    async version(itemID, version) {
      const rows: VersionRow[] =
        await sql`SELECT item_id, version, spec::text AS spec, hash, changelog, author, created_at
          FROM registry_item_version WHERE item_id = ${itemID} AND version = ${version}`
      return rows[0] ? readVersion(rows[0]) : undefined
    },
    publish: (itemID, options) =>
      sql.begin(async (tx) => {
        const rows: { item: string; revision: number }[] =
          await tx`SELECT item::text AS item, revision::int AS revision FROM registry_item
            WHERE id = ${itemID} FOR UPDATE`
        const row = rows[0]
        if (!row) throw new Revision.ConflictError(`Registry item ${itemID} does not exist`)
        const item = Registry.Item.parse(JSON.parse(row.item))
        if (options.expectedRevision !== undefined && row.revision !== options.expectedRevision) {
          throw new Revision.ConflictError(`Registry item ${itemID} changed while saving`, {
            value: item,
            revision: row.revision,
          })
        }
        if (item.kind === "mcp") throw new Error("MCP items are not versioned or hashed")
        const [latest]: { version: number }[] = await tx`SELECT COALESCE(MAX(version), 0)::int AS version
          FROM registry_item_version WHERE item_id = ${itemID}`
        const record: RegistryStore.VersionRecord = {
          itemID,
          version: (latest?.version ?? 0) + 1,
          spec: versionSnapshot(item),
          hash: versionHash(item),
          changelog: options.changelog ?? null,
          author: options.author,
          createdAt: new Date().toISOString(),
        }
        await tx`INSERT INTO registry_item_version (item_id, version, spec, hash, changelog, author, created_at)
          VALUES (${record.itemID}, ${record.version}, ${JSON.stringify(record.spec)}::text::json, ${record.hash},
            ${record.changelog}, ${record.author}, ${record.createdAt}::timestamptz)`
        return record
      }) as Promise<RegistryStore.VersionRecord>,
    async ceiling() {
      const rows: { policy_id: string | null }[] =
        await sql`SELECT value->>'policyID' AS policy_id FROM setting WHERE key = ${CEILING}`
      return rows[0]?.policy_id ?? null
    },
    setCeiling: (policyID, expectedRevision) =>
      writeSetting(CEILING, { policyID }, expectedRevision, readCeiling, "The policy ceiling"),
    async preferences() {
      const rows: { value: string }[] = await sql`SELECT value::text AS value FROM setting WHERE key = ${PREFERENCES}`
      return Preferences.Info.parse(JSON.parse(rows[0]?.value ?? '{"pinnedAgentIDs":[]}'))
    },
    setPreferences: (preferences, expectedRevision) =>
      writeSetting(
        PREFERENCES,
        preferences,
        expectedRevision,
        (text) => Preferences.Info.parse(JSON.parse(text)),
        "Chat preferences",
      ),
    async settings() {
      const rows: { value: string }[] = await sql`SELECT value::text AS value FROM setting WHERE key = ${SETTINGS}`
      return Settings.Info.parse(JSON.parse(rows[0]?.value ?? "{}"))
    },
    setSettings: (settings, expectedRevision) =>
      writeSetting(
        SETTINGS,
        settings,
        expectedRevision,
        (text) => Settings.Info.parse(JSON.parse(text)),
        "Platform settings",
      ),
    state,
    close: async () => {},
  }
}
