export * as PostgresRegistryStore from "./postgres"

import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { Preferences } from "@xone/contracts/preferences"
import { Registry } from "@xone/contracts/registry"
import { Settings } from "@xone/contracts/settings"
import { SQL } from "bun"

import type { RegistryStore } from "../registry-store"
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
