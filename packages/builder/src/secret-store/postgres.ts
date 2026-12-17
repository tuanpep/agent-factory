export * as PostgresSecretStore from "./postgres"

import { Migrations } from "@xone/agent/store/migrations"
import { SQL } from "bun"

import type { SecretBox } from "../secret-box"
import type { Record, Store } from "../secret-store"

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
]

export const migration: Migrations.Plan = { scope: "secret", steps: STEPS }

export async function open(url: string): Promise<Store> {
  const sql = new SQL(url)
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
  }
}

export function connect(sql: SQL): Store {
  return {
    async list(ownerID) {
      const rows = await sql<SecretRow[]>`SELECT * FROM user_secret WHERE owner_id = ${ownerID} ORDER BY name`
      return rows.map(readSecret)
    },
    async get(ownerID, name) {
      const rows = await sql<SecretRow[]>`SELECT * FROM user_secret WHERE owner_id = ${ownerID} AND name = ${name}`
      return rows[0] ? readSecret(rows[0]) : undefined
    },
    async put(record) {
      await sql`INSERT INTO user_secret
        (owner_id, name, key_id, alg, nonce, ciphertext, created_at, updated_at)
        VALUES (${record.ownerID}, ${record.name}, ${record.sealed.keyID}, ${record.sealed.alg},
          ${record.sealed.nonce}, ${record.sealed.ciphertext}, ${record.createdAt}::timestamptz,
          ${record.updatedAt}::timestamptz)
        ON CONFLICT (owner_id, name) DO UPDATE SET
          key_id = EXCLUDED.key_id, alg = EXCLUDED.alg, nonce = EXCLUDED.nonce,
          ciphertext = EXCLUDED.ciphertext, updated_at = EXCLUDED.updated_at`
    },
    async remove(ownerID, name) {
      const rows: unknown[] =
        await sql`DELETE FROM user_secret WHERE owner_id = ${ownerID} AND name = ${name} RETURNING name`
      return rows.length > 0
    },
    async all() {
      const rows = await sql<SecretRow[]>`SELECT * FROM user_secret ORDER BY owner_id, name`
      return rows.map(readSecret)
    },
    close: async () => {},
  }
}
