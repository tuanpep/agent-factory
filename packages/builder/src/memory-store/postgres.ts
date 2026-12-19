export * as PostgresMemoryStore from "./postgres"

import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { Id } from "@xone/contracts/id"
import { SQL } from "bun"

import type { Record, Store } from "../memory-store"

const STEPS = [
  `CREATE TABLE memory (
      id         TEXT COLLATE "C" PRIMARY KEY,
      namespace  TEXT COLLATE "C" NOT NULL,
      text       TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
    CREATE INDEX memory_namespace_recent ON memory (namespace, updated_at DESC, id DESC);`,
]

export const migration: Migrations.Plan = { scope: "memory", steps: STEPS }

export async function open(url: string): Promise<Store> {
  const sql = Database.open(url)
  await Migrations.applyAll(sql, [migration]).catch(async (cause: unknown) => {
    await sql.close()
    throw cause
  })
  return { ...connect(sql), close: () => sql.close() }
}

interface MemoryRow {
  id: string
  namespace: string
  text: string
  created_at: Date | string
  updated_at: Date | string
}

const iso = (value: Date | string) => new Date(value).toISOString()

function readMemory(row: MemoryRow): Record {
  return {
    id: row.id,
    namespace: row.namespace,
    text: row.text,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  }
}

export function connect(sql: SQL): Store {
  const columns = sql`id, namespace, text, created_at, updated_at`
  return {
    async save(namespace, text) {
      const now = new Date().toISOString()
      const record: Record = { id: Id.create("memory"), namespace, text, createdAt: now, updatedAt: now }
      await sql`INSERT INTO memory (id, namespace, text, created_at, updated_at)
        VALUES (${record.id}, ${record.namespace}, ${record.text}, ${record.createdAt}::timestamptz,
          ${record.updatedAt}::timestamptz)`
      return record
    },
    async list(namespace, options = {}) {
      const query = options.query?.trim().toLowerCase() ?? ""
      const limit = options.limit
      const rows: MemoryRow[] =
        query && limit !== undefined
          ? await sql<MemoryRow[]>`SELECT ${columns} FROM memory
              WHERE namespace = ${namespace} AND position(${query}::text in lower(text)) > 0
              ORDER BY updated_at DESC, id DESC LIMIT ${Math.max(0, limit)}`
          : query
            ? await sql<MemoryRow[]>`SELECT ${columns} FROM memory
                WHERE namespace = ${namespace} AND position(${query}::text in lower(text)) > 0
                ORDER BY updated_at DESC, id DESC`
            : limit !== undefined
              ? await sql<MemoryRow[]>`SELECT ${columns} FROM memory
                  WHERE namespace = ${namespace} ORDER BY updated_at DESC, id DESC LIMIT ${Math.max(0, limit)}`
              : await sql<MemoryRow[]>`SELECT ${columns} FROM memory
                  WHERE namespace = ${namespace} ORDER BY updated_at DESC, id DESC`
      return rows.map(readMemory)
    },
    async remove(namespace, id) {
      const rows: unknown[] = await sql`DELETE FROM memory
        WHERE namespace = ${namespace} AND id = ${id} RETURNING id`
      return rows.length > 0
    },
    async listOwned(userID) {
      const rows = await sql<MemoryRow[]>`SELECT ${columns} FROM memory
        WHERE namespace = ${`user:${userID}`} OR starts_with(namespace, ${`user:${userID}/`})
        ORDER BY updated_at DESC, id DESC`
      return rows.map(readMemory)
    },
    async removeOwned(userID, id) {
      const rows: unknown[] = await sql`DELETE FROM memory
        WHERE id = ${id} AND (namespace = ${`user:${userID}`} OR starts_with(namespace, ${`user:${userID}/`}))
        RETURNING id`
      return rows.length > 0
    },
    async all() {
      const rows = await sql<MemoryRow[]>`SELECT ${columns} FROM memory ORDER BY updated_at DESC, id DESC`
      return rows.map(readMemory)
    },
    close: async () => {},
  }
}
