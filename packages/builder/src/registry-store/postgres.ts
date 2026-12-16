export * as PostgresRegistryStore from "./postgres"

import { Migrations } from "@xone/agent/store/migrations"
import { Preferences } from "@xone/contracts/preferences"
import { Registry } from "@xone/contracts/registry"
import { Settings } from "@xone/contracts/settings"
import { SQL } from "bun"

import type { RegistryStore } from "../registry-store"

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
]

export const migration: Migrations.Plan = { scope: "registry", steps: STEPS }

/** Connects, brings the tables up to date, and returns the store. */
export async function open(url: string): Promise<RegistryStore.Store> {
  const sql = new SQL(url)
  await Migrations.applyAll(sql, [migration]).catch(async (cause: unknown) => {
    await sql.close()
    throw cause
  })
  return { ...connect(sql), close: () => sql.close() }
}

/** Borrows a migrated pool; the caller is responsible for closing it. */
export function connect(sql: SQL): RegistryStore.Store {
  return {
    async list() {
      const rows: { item: string }[] = await sql`SELECT item::text AS item FROM registry_item ORDER BY created_at, id`
      return rows.map((row) => Registry.Item.parse(JSON.parse(row.item)))
    },
    async create(item) {
      await sql`INSERT INTO registry_item (id, kind, name, category, item)
        VALUES (${item.id}, ${item.kind}, ${item.name}, ${item.category}, ${JSON.stringify(item)}::text::json)`
    },
    async update(item) {
      await sql`UPDATE registry_item
        SET name = ${item.name}, category = ${item.category}, item = ${JSON.stringify(item)}::text::json, updated_at = now()
        WHERE id = ${item.id}`
    },
    async remove(id) {
      await sql`DELETE FROM registry_item WHERE id = ${id}`
    },
    async ceiling() {
      const rows: { policy_id: string | null }[] =
        await sql`SELECT value->>'policyID' AS policy_id FROM setting WHERE key = ${CEILING}`
      return rows[0]?.policy_id ?? null
    },
    async setCeiling(policyID) {
      await sql`INSERT INTO setting (key, value)
        VALUES (${CEILING}, ${JSON.stringify({ policyID })}::text::json)
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`
    },
    async preferences() {
      const rows: { value: string }[] = await sql`SELECT value::text AS value FROM setting WHERE key = ${PREFERENCES}`
      return Preferences.Info.parse(JSON.parse(rows[0]?.value ?? '{"pinnedAgentIDs":[]}'))
    },
    async setPreferences(preferences) {
      await sql`INSERT INTO setting (key, value) VALUES (${PREFERENCES}, ${JSON.stringify(preferences)}::text::json)
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`
    },
    async settings() {
      const rows: { value: string }[] = await sql`SELECT value::text AS value FROM setting WHERE key = ${SETTINGS}`
      return Settings.Info.parse(JSON.parse(rows[0]?.value ?? "{}"))
    },
    async setSettings(settings) {
      await sql`INSERT INTO setting (key, value) VALUES (${SETTINGS}, ${JSON.stringify(settings)}::text::json)
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`
    },
    close: async () => {},
  }
}
