export * as PostgresProviderStore from "./postgres"

import { Migrations } from "@xone/agent/store/migrations"
import { Provider } from "@xone/contracts/provider"
import { SQL } from "bun"

import type { Record, Store } from "../provider-store"
import type { SecretBox } from "../secret-box"

const STEPS = [
  `CREATE TABLE model_provider (
      id         TEXT COLLATE "C" PRIMARY KEY,
      info       JSONB NOT NULL,
      key_id     TEXT NOT NULL,
      alg        TEXT NOT NULL,
      nonce      TEXT NOT NULL,
      ciphertext TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );`,
  `UPDATE model_provider
    SET info = (info - 'model') || jsonb_build_object('models', jsonb_build_array(info->'model'))
    WHERE info ? 'model' AND NOT (info ? 'models');`,
]

export const migration: Migrations.Plan = { scope: "provider", steps: STEPS }

export async function open(url: string): Promise<Store> {
  const sql = new SQL(url)
  await Migrations.applyAll(sql, [migration]).catch(async (cause: unknown) => {
    await sql.close()
    throw cause
  })
  return { ...connect(sql), close: () => sql.close() }
}

interface ProviderRow {
  id: string
  info: string
  key_id: string
  alg: string
  nonce: string
  ciphertext: string
  created_at: Date | string
  updated_at: Date | string
}

function readProvider(row: ProviderRow): Record {
  return {
    info: Provider.Info.parse(JSON.parse(row.info)),
    sealed: {
      keyID: row.key_id,
      alg: row.alg as SecretBox.Sealed["alg"],
      nonce: row.nonce,
      ciphertext: row.ciphertext,
    },
  }
}

export function connect(sql: SQL): Store {
  return {
    async list() {
      const rows = await sql<ProviderRow[]>`SELECT id, info::text AS info, key_id, alg, nonce, ciphertext,
          created_at, updated_at
        FROM model_provider ORDER BY lower(model_provider.info->>'name'), model_provider.id`
      return rows.map(readProvider)
    },
    async get(id) {
      const rows = await sql<ProviderRow[]>`SELECT id, info::text AS info, key_id, alg, nonce, ciphertext,
          created_at, updated_at
        FROM model_provider WHERE id = ${id}`
      return rows[0] ? readProvider(rows[0]) : undefined
    },
    async put(record) {
      await sql`INSERT INTO model_provider
        (id, info, key_id, alg, nonce, ciphertext, created_at, updated_at)
        VALUES (${record.info.id}, ${JSON.stringify(record.info)}::text::jsonb, ${record.sealed.keyID},
          ${record.sealed.alg}, ${record.sealed.nonce}, ${record.sealed.ciphertext},
          ${record.info.createdAt}::timestamptz, ${record.info.updatedAt}::timestamptz)
        ON CONFLICT (id) DO UPDATE SET
          info = EXCLUDED.info, key_id = EXCLUDED.key_id, alg = EXCLUDED.alg, nonce = EXCLUDED.nonce,
          ciphertext = EXCLUDED.ciphertext, updated_at = EXCLUDED.updated_at`
    },
    async remove(id) {
      const rows: unknown[] = await sql`DELETE FROM model_provider WHERE id = ${id} RETURNING id`
      return rows.length > 0
    },
    close: async () => {},
  }
}
