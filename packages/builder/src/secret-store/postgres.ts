export * as PostgresSecretStore from "./postgres"

import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { SQL } from "bun"

import { ConnectionMigration } from "../connection-store/migration"
import type { SecretBox } from "../secret-box"
import type { Record, Store } from "../secret-store"
import { Revision } from "../revision"

const STEPS = [
  `CREATE TABLE user_secret (
      owner_id   TEXT COLLATE "C" NOT NULL,
      name       TEXT NOT NULL,
      key_id     TEXT NOT NULL,
      alg        TEXT NOT NULL,
      nonce      TEXT NOT NULL,
      ciphertext TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      PRIMARY KEY (owner_id, name)
    );`,
  `ALTER TABLE user_secret ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;`,
  ConnectionMigration.schema,
  ConnectionMigration.migrateLegacyCredentials,
  `ALTER TABLE user_secret ADD COLUMN last_used_at TIMESTAMPTZ;`,
]

export const migration: Migrations.Plan = { scope: "secret", steps: STEPS }

export async function open(url: string): Promise<Store> {
  const sql = Database.open(url)
  await Migrations.applyAll(sql, [migration]).catch(async (cause: unknown) => {
    await sql.close()
    throw cause
  })
  return { ...connect(sql), close: () => sql.close() }
}

interface SecretRow {
  owner_id: string
  name: string
  key_id: string
  alg: string
  nonce: string
  ciphertext: string
  created_at: Date | string
  updated_at: Date | string
  revision: number
  last_used_at: Date | string | null
}

function iso(value: Date | string) {
  return new Date(value).toISOString()
}

function readSecret(row: SecretRow): Record {
  return {
    ownerID: row.owner_id,
    name: row.name,
    sealed: {
      keyID: row.key_id,
      alg: row.alg as SecretBox.Sealed["alg"],
      nonce: row.nonce,
      ciphertext: row.ciphertext,
    },
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
    ...(row.last_used_at === null ? {} : { lastUsedAt: iso(row.last_used_at) }),
  }
}

export function connect(sql: SQL): Store {
  const entries = async (): Promise<Revision.Entry<Record>[]> => {
    const rows = await sql<SecretRow[]>`SELECT *, revision::int AS revision FROM user_secret ORDER BY owner_id, name`
    return rows.map((row) => ({ value: readSecret(row), revision: row.revision }))
  }
  const current = async (ownerID: string, name: string): Promise<Revision.Entry<Record> | undefined> => {
    const rows = await sql<SecretRow[]>`SELECT *, revision::int AS revision FROM user_secret
        WHERE owner_id = ${ownerID} AND name = ${name}`
    const row = rows[0]
    return row && { value: readSecret(row), revision: row.revision }
  }
  return {
    async list(ownerID) {
      const rows = await sql<SecretRow[]>`SELECT *, revision::int AS revision FROM user_secret
        WHERE owner_id = ${ownerID} ORDER BY name`
      return rows.map(readSecret)
    },
    async get(ownerID, name) {
      const rows = await sql<SecretRow[]>`SELECT *, revision::int AS revision FROM user_secret
          WHERE owner_id = ${ownerID} AND name = ${name}`
      return rows[0] ? readSecret(rows[0]) : undefined
    },
    async create(record) {
      const rows: { revision: number }[] = await sql`INSERT INTO user_secret
        (owner_id, name, key_id, alg, nonce, ciphertext, created_at, updated_at)
        VALUES (${record.ownerID}, ${record.name}, ${record.sealed.keyID}, ${record.sealed.alg},
          ${record.sealed.nonce}, ${record.sealed.ciphertext}, ${record.createdAt}::timestamptz,
          ${record.updatedAt}::timestamptz)
        RETURNING revision::int AS revision`
      return { value: record, revision: rows[0]!.revision }
    },
    async touch(ownerID, name, at) {
      await sql`UPDATE user_secret SET last_used_at = ${at}::timestamptz WHERE owner_id = ${ownerID} AND name = ${name}`
    },
    async update(record, expectedRevision) {
      const rows: { revision: number }[] = await sql`UPDATE user_secret SET
          key_id = ${record.sealed.keyID}, alg = ${record.sealed.alg}, nonce = ${record.sealed.nonce},
          ciphertext = ${record.sealed.ciphertext}, updated_at = ${record.updatedAt}::timestamptz,
          revision = revision + 1
        WHERE owner_id = ${record.ownerID} AND name = ${record.name} AND revision = ${expectedRevision}
        RETURNING revision::int AS revision`
      if (rows[0]) return { value: record, revision: rows[0].revision }
      throw new Revision.ConflictError(
        `Secret ${record.name} changed while saving`,
        await current(record.ownerID, record.name),
      )
    },
    async remove(ownerID, name) {
      const rows: unknown[] =
        await sql`DELETE FROM user_secret WHERE owner_id = ${ownerID} AND name = ${name} RETURNING name`
      return rows.length > 0
    },
    all: async () => (await entries()).map((entry) => entry.value),
    entries,
    close: async () => {},
  }
}
