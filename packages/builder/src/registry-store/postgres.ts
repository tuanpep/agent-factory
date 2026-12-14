export * as PostgresRegistryStore from "./postgres"

import { Registry } from "@xone/contracts/registry"
import { SQL } from "bun"

import type { RegistryStore } from "../registry-store"

const CEILING = "ceiling_policy_id"

/** Connects, creates the tables if they are missing, and returns the store. */
export async function open(url: string): Promise<RegistryStore.Store> {
  const sql = new SQL(url)
  // The lock keeps two servers starting together from racing on CREATE TABLE.
  await sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtext('xone.migrate'))`
    await tx`CREATE TABLE IF NOT EXISTS registry_item (
      id          TEXT PRIMARY KEY,
      kind        TEXT NOT NULL,
      name        TEXT NOT NULL,
      category    TEXT NOT NULL,
      item        JSONB NOT NULL,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
    )`
    await tx`CREATE UNIQUE INDEX IF NOT EXISTS registry_item_name ON registry_item (kind, lower(name))`
    await tx`CREATE TABLE IF NOT EXISTS setting (key TEXT PRIMARY KEY, value JSONB NOT NULL)`
  })

  return {
    async list() {
      const rows: { item: unknown }[] = await sql`SELECT item FROM registry_item ORDER BY created_at, id`
      return rows.map((row) => Registry.Item.parse(row.item))
    },
    async create(item) {
      await sql`INSERT INTO registry_item (id, kind, name, category, item)
        VALUES (${item.id}, ${item.kind}, ${item.name}, ${item.category}, ${item}::jsonb)`
    },
    async update(item) {
      await sql`UPDATE registry_item
        SET name = ${item.name}, category = ${item.category}, item = ${item}::jsonb, updated_at = now()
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
      await sql`INSERT INTO setting (key, value) VALUES (${CEILING}, ${{ policyID }}::jsonb)
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`
    },
    close: () => sql.close(),
  }
}
