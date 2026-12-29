export * as PostgresRegistryStore from "./postgres"

import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { Audit } from "@xone/contracts/audit"
import { Preferences } from "@xone/contracts/preferences"
import { Registry } from "@xone/contracts/registry"
import { Settings } from "@xone/contracts/settings"
import { SQL } from "bun"

import { Change } from "@xone/contracts/change"
import { RegistryStore } from "../registry-store"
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
  // Labels point at immutable versions; deprecation is a lifecycle mark; releases are an append-only audit trail.
  `ALTER TABLE registry_item_version ADD COLUMN deprecated_at TIMESTAMPTZ;
   CREATE TABLE registry_item_label (
      item_id    TEXT NOT NULL REFERENCES registry_item (id) ON DELETE CASCADE,
      label      TEXT NOT NULL,
      version    INTEGER NOT NULL CHECK (version >= 1),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_by TEXT NOT NULL,
      PRIMARY KEY (item_id, label),
      FOREIGN KEY (item_id, version) REFERENCES registry_item_version (item_id, version) ON DELETE CASCADE
    );
   CREATE TABLE registry_release (
      seq           BIGSERIAL PRIMARY KEY,
      time          TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      actor         TEXT NOT NULL,
      item_id       TEXT NOT NULL,
      action        TEXT NOT NULL CHECK (action IN ('published', 'promoted', 'rolled_back', 'deprecated')),
      label         TEXT,
      from_version  INTEGER,
      to_version    INTEGER NOT NULL CHECK (to_version >= 1),
      reason        TEXT
    );
   CREATE INDEX registry_release_item ON registry_release (item_id, seq);
   INSERT INTO registry_item_label (item_id, label, version, updated_at, updated_by)
   SELECT latest.item_id, pointer.label, latest.version, now(), 'system'
   FROM (
     SELECT version.item_id, MAX(version.version) AS version
     FROM registry_item_version AS version
     JOIN registry_item AS item ON item.id = version.item_id
     WHERE item.kind IN ('skill', 'prompt', 'policy')
     GROUP BY version.item_id
   ) AS latest
   CROSS JOIN (VALUES ('latest'), ('production')) AS pointer(label);`,
  // Registry v2 phase 4: a promotion that bypassed a failed label gate records that on the release audit.
  `ALTER TABLE registry_release ADD COLUMN override BOOLEAN NOT NULL DEFAULT false;`,
  // Maintainers and contributor change requests per registry item.
  `CREATE TABLE registry_maintainer (
      item_id  TEXT NOT NULL REFERENCES registry_item (id) ON DELETE CASCADE,
      user_id  TEXT NOT NULL,
      ordinal  INTEGER NOT NULL,
      PRIMARY KEY (item_id, user_id)
    );
   CREATE INDEX registry_maintainer_user ON registry_maintainer (user_id);
   CREATE TABLE registry_change_request (
      id           TEXT PRIMARY KEY,
      item_id      TEXT NOT NULL REFERENCES registry_item (id) ON DELETE CASCADE,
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
   CREATE INDEX registry_change_request_item ON registry_change_request (item_id, created_at, id);`,
  // Label gates were held in memory only, so a restart or another process did not see them.
  `CREATE TABLE registry_label_gate (
      item_id TEXT NOT NULL REFERENCES registry_item (id) ON DELETE CASCADE,
      label   TEXT NOT NULL,
      gate    JSON NOT NULL,
      PRIMARY KEY (item_id, label)
    );`,
  // Which draft each Agent Plugin entry was imported into. A skill or toolbox, so no foreign key: a link to a deleted
  // draft is replaced by the next import.
  `CREATE TABLE registry_plugin_link (
      plugin    TEXT NOT NULL,
      kind      TEXT NOT NULL,
      name      TEXT NOT NULL,
      target_id TEXT NOT NULL,
      version   TEXT,
      source    TEXT NOT NULL,
      digest    TEXT NOT NULL,
      revision  INTEGER NOT NULL,
      PRIMARY KEY (plugin, kind, name)
    );`,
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
  deprecated_at: Date | string | null
}

interface ChangeRequestRow {
  id: string
  item_id: string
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

interface ReleaseRow {
  time: Date | string
  actor: string
  item_id: string
  action: string
  label: string | null
  from_version: number | null
  to_version: number
  reason: string | null
  override: boolean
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
  ...(row.deprecated_at === null ? {} : { deprecated: true, deprecatedAt: iso(row.deprecated_at) }),
})

const readRelease = (row: ReleaseRow): Audit.RegistryRelease =>
  Audit.RegistryRelease.parse({
    time: iso(row.time),
    actor: row.actor,
    itemID: row.item_id,
    action: row.action,
    ...(row.label === null ? {} : { label: row.label }),
    ...(row.from_version === null ? {} : { from: row.from_version }),
    to: row.to_version,
    ...(row.reason === null ? {} : { reason: row.reason }),
    ...(row.override ? { override: true } : {}),
  })

const readChangeRequest = (row: ChangeRequestRow): RegistryStore.ChangeRequestRecord => ({
  id: row.id,
  itemID: row.item_id,
  baseVersion: row.base_version,
  revision: row.revision,
  state: row.state as Change.State,
  title: row.title,
  description: row.description,
  spec: JSON.parse(row.spec) as Registry.Input,
  hash: row.hash,
  authorID: row.author_id,
  authorName: row.author_name,
  review: row.review === null ? null : (JSON.parse(row.review) as Change.Review),
  ...(row.conflicts === null ? {} : { conflicts: JSON.parse(row.conflicts) as Change.FieldError[] }),
  createdAt: iso(row.created_at),
  updatedAt: iso(row.updated_at),
})

const withoutLabels = (item: Registry.Item): Record<string, unknown> => {
  const { labels: _labels, ...value } = item
  return value
}

const readCeiling = (text: string): string | null => {
  const parsed = JSON.parse(text) as { policyID?: string | null }
  return parsed.policyID ?? null
}

/** Borrows a migrated pool; the caller is responsible for closing it. */
export function connect(sql: SQL): RegistryStore.Store {
  const allLabelVersions = async (): Promise<Map<string, Registry.Labels>> => {
    const rows: { item_id: string; label: string; version: number }[] =
      await sql`SELECT item_id, label, version::int AS version FROM registry_item_label`
    const result = new Map<string, Registry.Labels>()
    for (const row of rows) {
      const labels = result.get(row.item_id) ?? {}
      labels[row.label] = row.version
      result.set(row.item_id, labels)
    }
    return result
  }
  const labelVersions = async (itemID: string): Promise<Registry.Labels> => {
    const rows: { label: string; version: number }[] =
      await sql`SELECT label, version::int AS version FROM registry_item_label WHERE item_id = ${itemID}`
    return Object.fromEntries(rows.map((row) => [row.label, row.version]))
  }
  const withLabels = (item: Registry.Item, labels: Registry.Labels): Registry.Item => ({ ...item, labels })
  const entries = async (): Promise<Revision.Entry<Registry.Item>[]> => {
    const rows: { item: string; revision: number }[] =
      await sql`SELECT item::text AS item, revision::int AS revision FROM registry_item ORDER BY created_at, id`
    const labels = await allLabelVersions()
    return rows.map((row) => {
      const item = Registry.Item.parse(JSON.parse(row.item))
      return { value: withLabels(item, labels.get(item.id) ?? {}), revision: row.revision }
    })
  }
  const current = async (id: string): Promise<Revision.Entry<Registry.Item> | undefined> => {
    const rows: { item: string; revision: number }[] =
      await sql`SELECT item::text AS item, revision::int AS revision FROM registry_item WHERE id = ${id}`
    const row = rows[0]
    return (
      row && {
        value: withLabels(Registry.Item.parse(JSON.parse(row.item)), await labelVersions(id)),
        revision: row.revision,
      }
    )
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
      const labels = await allLabelVersions()
      return rows.map((row) => {
        const item = Registry.Item.parse(JSON.parse(row.item))
        return withLabels(item, labels.get(item.id) ?? {})
      })
    },
    entries,
    async create(item) {
      const rows: { revision: number }[] = await sql`INSERT INTO registry_item (id, kind, name, category, item)
        VALUES (${item.id}, ${item.kind}, ${item.name}, ${item.category}, ${JSON.stringify(withoutLabels(item))}::text::json)
        RETURNING revision::int AS revision`
      return { value: withLabels(item, {}), revision: rows[0]!.revision }
    },
    async update(item, expectedRevision) {
      const rows: { revision: number }[] = await sql`UPDATE registry_item
        SET name = ${item.name}, category = ${item.category}, item = ${JSON.stringify(withoutLabels(item))}::text::json,
          updated_at = now(), revision = revision + 1
        WHERE id = ${item.id} AND revision = ${expectedRevision} RETURNING revision::int AS revision`
      if (rows[0]) {
        return { value: withLabels(item, await labelVersions(item.id)), revision: rows[0].revision }
      }
      throw new Revision.ConflictError(`Registry item ${item.id} changed while saving`, await current(item.id))
    },
    async remove(id) {
      await sql`DELETE FROM registry_item WHERE id = ${id}`
    },
    async versions(itemID) {
      const rows: VersionRow[] =
        await sql`SELECT item_id, version, spec::text AS spec, hash, changelog, author, created_at, deprecated_at
          FROM registry_item_version WHERE item_id = ${itemID} ORDER BY version`
      return rows.map(readVersion)
    },
    async version(itemID, version) {
      const rows: VersionRow[] =
        await sql`SELECT item_id, version, spec::text AS spec, hash, changelog, author, created_at, deprecated_at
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
        const item = withLabels(
          Registry.Item.parse(JSON.parse(row.item)),
          Object.fromEntries(
            (await tx`SELECT label, version::int AS version FROM registry_item_label WHERE item_id = ${itemID}`).map(
              (label: { label: string; version: number }) => [label.label, label.version],
            ),
          ),
        )
        if (options.expectedRevision !== undefined && row.revision !== options.expectedRevision) {
          throw new Revision.ConflictError(`Registry item ${itemID} changed while saving`, {
            value: item,
            revision: row.revision,
          })
        }
        const [latest]: { version: number }[] = await tx`SELECT COALESCE(MAX(version), 0)::int AS version
          FROM registry_item_version WHERE item_id = ${itemID}`
        const [previous]: { version: number }[] = await tx`SELECT version::int AS version
          FROM registry_item_label WHERE item_id = ${itemID} AND label = 'latest'`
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
        await tx`INSERT INTO registry_item_label (item_id, label, version, updated_at, updated_by)
          VALUES (${itemID}, 'latest', ${record.version}, ${record.createdAt}::timestamptz, ${record.author})
          ON CONFLICT (item_id, label) DO UPDATE
          SET version = EXCLUDED.version, updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by`
        await tx`INSERT INTO registry_release (time, actor, item_id, action, from_version, to_version)
          VALUES (${record.createdAt}::timestamptz, ${record.author}, ${itemID}, 'published',
            ${previous?.version ?? null}::int, ${record.version})`
        return record
      }) as Promise<RegistryStore.VersionRecord>,
    promote: (itemID, label, version, options = {}) =>
      sql.begin(async (tx) => {
        const rows: { item: string; revision: number }[] =
          await tx`SELECT item::text AS item, revision::int AS revision FROM registry_item
            WHERE id = ${itemID} FOR UPDATE`
        const row = rows[0]
        if (!row) throw new Revision.ConflictError(`Registry item ${itemID} does not exist`)
        const item = Registry.Item.parse(JSON.parse(row.item))
        const name = Registry.Label.parse(label)
        const versions: { version: number }[] =
          await tx`SELECT version FROM registry_item_version WHERE item_id = ${itemID} AND version = ${version}`
        if (!versions[0]) throw new Error(`Registry item ${itemID} has no version ${version}`)
        const labelRows: { label: string; version: number }[] =
          await tx`SELECT label, version::int AS version FROM registry_item_label WHERE item_id = ${itemID}`
        const labels = new Map(labelRows.map((entry) => [entry.label, entry.version]))
        const currentItem = withLabels(item, Object.fromEntries(labels))
        const existing = labels.get(name)
        if (options.expectedVersion !== undefined && existing !== options.expectedVersion) {
          throw new Revision.ConflictError(`Label '${name}' on registry item ${itemID} changed while moving`, {
            value: currentItem,
            revision: row.revision,
          })
        }
        if (existing === version) {
          if (options.override) {
            const now = new Date().toISOString()
            const actor = options.actor ?? "system"
            await tx`INSERT INTO registry_release
                (time, actor, item_id, action, label, from_version, to_version, reason, override)
              VALUES (${now}::timestamptz, ${actor}, ${itemID}, 'promoted', ${name}, ${existing}::int, ${version},
                ${options.reason ? options.reason : null}, true)`
          }
          return currentItem
        }
        const now = new Date().toISOString()
        const actor = options.actor ?? "system"
        if (existing === undefined) {
          const inserted: { label: string }[] =
            await tx`INSERT INTO registry_item_label (item_id, label, version, updated_at, updated_by)
              VALUES (${itemID}, ${name}, ${version}, ${now}::timestamptz, ${actor})
              ON CONFLICT (item_id, label) DO NOTHING RETURNING label`
          if (!inserted[0]) {
            throw new Revision.ConflictError(`Label '${name}' on registry item ${itemID} changed while moving`, {
              value: currentItem,
              revision: row.revision,
            })
          }
        } else {
          const updated: { label: string }[] =
            await tx`UPDATE registry_item_label SET version = ${version}, updated_at = ${now}::timestamptz,
                updated_by = ${actor}
              WHERE item_id = ${itemID} AND label = ${name} AND version = ${existing} RETURNING label`
          if (!updated[0]) {
            throw new Revision.ConflictError(`Label '${name}' on registry item ${itemID} changed while moving`, {
              value: currentItem,
              revision: row.revision,
            })
          }
        }
        labels.set(name, version)
        await tx`INSERT INTO registry_release (time, actor, item_id, action, label, from_version, to_version, reason, override)
          VALUES (${now}::timestamptz, ${actor}, ${itemID},
            ${existing !== undefined && version < existing ? "rolled_back" : "promoted"}, ${name},
            ${existing ?? null}::int, ${version}, ${options.reason ? options.reason : null},
            ${options.override ?? false})`
        return withLabels(item, Object.fromEntries(labels))
      }) as Promise<Registry.Item>,
    deprecate: (itemID, version, options = {}) =>
      sql.begin(async (tx) => {
        const items: { kind: string }[] = await tx`SELECT kind FROM registry_item WHERE id = ${itemID} FOR UPDATE`
        if (!items[0]) throw new Revision.ConflictError(`Registry item ${itemID} does not exist`)
        const rows: VersionRow[] =
          await tx`SELECT item_id, version, spec::text AS spec, hash, changelog, author, created_at, deprecated_at
            FROM registry_item_version WHERE item_id = ${itemID} AND version = ${version} FOR UPDATE`
        const row = rows[0]
        if (!row) throw new Error(`Registry item ${itemID} has no version ${version}`)
        const existing = readVersion(row)
        if (existing.deprecated) return existing
        const now = new Date().toISOString()
        const actor = options.actor ?? "system"
        const updated: VersionRow[] = await tx`UPDATE registry_item_version SET deprecated_at = ${now}::timestamptz
            WHERE item_id = ${itemID} AND version = ${version}
            RETURNING item_id, version, spec::text AS spec, hash, changelog, author, created_at, deprecated_at`
        await tx`INSERT INTO registry_release (time, actor, item_id, action, to_version, reason)
          VALUES (${now}::timestamptz, ${actor}, ${itemID}, 'deprecated', ${version},
            ${options.reason ? options.reason : null})`
        return readVersion(updated[0]!)
      }) as Promise<RegistryStore.VersionRecord>,
    async releases(itemID) {
      const rows: ReleaseRow[] =
        await sql`SELECT time, actor, item_id, action, label, from_version::int AS from_version,
            to_version::int AS to_version, reason, override
          FROM registry_release WHERE item_id = ${itemID} ORDER BY seq`
      return rows.map(readRelease)
    },
    async maintainers(itemID) {
      const rows: { user_id: string }[] =
        await sql`SELECT user_id FROM registry_maintainer WHERE item_id = ${itemID} ORDER BY ordinal, user_id`
      return rows.map((row) => row.user_id)
    },
    async saveMaintainers(itemID, maintainers) {
      const unique = [...new Set(maintainers)]
      await sql.begin(async (tx) => {
        await tx`DELETE FROM registry_maintainer WHERE item_id = ${itemID}`
        for (const [ordinal, userID] of unique.entries()) {
          await tx`INSERT INTO registry_maintainer (item_id, user_id, ordinal)
            VALUES (${itemID}, ${userID}, ${ordinal})`
        }
      })
    },
    async labelGates() {
      const rows: { item_id: string; label: string; gate: string }[] =
        await sql`SELECT item_id, label, gate::text AS gate FROM registry_label_gate`
      return rows.map((row) => ({
        itemID: row.item_id,
        label: row.label,
        gate: Registry.LabelGate.parse(JSON.parse(row.gate)),
      }))
    },
    async pluginLinks(plugin) {
      const rows: (Omit<RegistryStore.PluginLink, "targetID" | "version"> & {
        target_id: string
        version: string | null
      })[] = await sql`SELECT plugin, kind, name, target_id, version, source, digest, revision::int AS revision
        FROM registry_plugin_link WHERE plugin = ${plugin}`
      return rows.map(({ target_id, version, ...row }) => ({
        ...row,
        targetID: target_id,
        ...(version === null ? {} : { version }),
      }))
    },
    async savePluginLink(link) {
      await sql`INSERT INTO registry_plugin_link (plugin, kind, name, target_id, version, source, digest, revision)
        VALUES (${link.plugin}, ${link.kind}, ${link.name}, ${link.targetID}, ${link.version ?? null}, ${link.source},
          ${link.digest}, ${link.revision})
        ON CONFLICT (plugin, kind, name) DO UPDATE SET target_id = excluded.target_id, version = excluded.version,
          source = excluded.source, digest = excluded.digest, revision = excluded.revision`
    },
    async saveLabelGate({ itemID, label, gate }) {
      await sql`INSERT INTO registry_label_gate (item_id, label, gate)
        VALUES (${itemID}, ${label}, ${JSON.stringify(gate)}::text::json)
        ON CONFLICT (item_id, label) DO UPDATE SET gate = excluded.gate`
    },
    async changeRequests() {
      const rows: ChangeRequestRow[] =
        await sql`SELECT id, item_id, base_version::int AS base_version, revision::int AS revision, state, title,
            description, spec::text AS spec, hash, author_id, author_name, review::text AS review,
            conflicts::text AS conflicts, created_at, updated_at
          FROM registry_change_request ORDER BY created_at, id`
      return rows.map(readChangeRequest)
    },
    saveChangeRequest: async (record, expectedRevision) => {
      const review = record.review === null ? null : JSON.stringify(record.review)
      const conflicts = record.conflicts === undefined ? null : JSON.stringify(record.conflicts)
      if (expectedRevision === undefined) {
        await sql`INSERT INTO registry_change_request
            (id, item_id, base_version, revision, state, title, description, spec, hash, author_id, author_name,
              review, conflicts, created_at, updated_at)
          VALUES (${record.id}, ${record.itemID}, ${record.baseVersion}, ${record.revision}, ${record.state},
            ${record.title}, ${record.description}, ${JSON.stringify(record.spec)}::text::json, ${record.hash},
            ${record.authorID}, ${record.authorName}, ${review}::text::json, ${conflicts}::text::json,
            ${record.createdAt}::timestamptz, ${record.updatedAt}::timestamptz)
          ON CONFLICT (id) DO UPDATE SET
            base_version = EXCLUDED.base_version, revision = EXCLUDED.revision, state = EXCLUDED.state,
            title = EXCLUDED.title, description = EXCLUDED.description, spec = EXCLUDED.spec, hash = EXCLUDED.hash,
            review = EXCLUDED.review, conflicts = EXCLUDED.conflicts, updated_at = EXCLUDED.updated_at`
        return
      }
      const updated: { id: string }[] = await sql`UPDATE registry_change_request SET
            base_version = ${record.baseVersion}, revision = ${record.revision}, state = ${record.state},
            title = ${record.title}, description = ${record.description},
            spec = ${JSON.stringify(record.spec)}::text::json, hash = ${record.hash},
            review = ${review}::text::json, conflicts = ${conflicts}::text::json,
            updated_at = ${record.updatedAt}::timestamptz
          WHERE id = ${record.id} AND revision = ${expectedRevision} RETURNING id`
      if (!updated[0]) throw new RegistryStore.ConflictError(`Change request ${record.id} changed while saving`)
    },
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
