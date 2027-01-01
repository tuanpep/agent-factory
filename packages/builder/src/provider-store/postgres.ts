export * as PostgresProviderStore from "./postgres"

import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { Provider } from "@xone/contracts/provider"
import { SQL } from "bun"

import type { Record, Store } from "../provider-store"
import { Revision } from "../revision"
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
  `ALTER TABLE model_provider ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;`,
  // Image and file input used to be guessed from the model name, on by default. Records what was guessed for the
  // OpenAI-compatible models stored then, once, so they keep it; an unrecorded model no longer gets it.
  `UPDATE model_provider
    SET info = info || jsonb_build_object('capabilities', (
      SELECT coalesce(jsonb_object_agg(model, '{"vision": true}'::jsonb), '{}'::jsonb)
      FROM jsonb_array_elements_text(info->'models') AS model
      WHERE model !~* '(^|[-_/])(embedding|whisper|tts|moderation|text-|davinci|babbage|curie|ada)([-_/]|$)'
        AND model !~* 'gpt-3\\.5|gpt-4($|-(0|3|5|1|2|preview))|o1-(mini|preview)'
    ))
    WHERE coalesce(info->>'kind', 'openai-compatible') = 'openai-compatible' AND NOT (info ? 'capabilities');`,
]

export const migration: Migrations.Plan = { scope: "provider", steps: STEPS }

export async function open(url: string): Promise<Store> {
  const sql = Database.open(url)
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
  revision: number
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
  const columns = sql`id, info::text AS info, key_id, alg, nonce, ciphertext, created_at, updated_at,
    revision::int AS revision`
  const entries = async (): Promise<Revision.Entry<Record>[]> => {
    const rows = await sql<ProviderRow[]>`SELECT ${columns}
      FROM model_provider ORDER BY lower(model_provider.info->>'name'), model_provider.id`
    return rows.map((row) => ({ value: readProvider(row), revision: row.revision }))
  }
  const current = async (id: string): Promise<Revision.Entry<Record> | undefined> => {
    const rows = await sql<ProviderRow[]>`SELECT ${columns} FROM model_provider WHERE id = ${id}`
    const row = rows[0]
    return row && { value: readProvider(row), revision: row.revision }
  }
  return {
    list: async () => (await entries()).map((entry) => entry.value),
    entries,
    async get(id) {
      const rows = await sql<ProviderRow[]>`SELECT ${columns} FROM model_provider WHERE id = ${id}`
      return rows[0] ? readProvider(rows[0]) : undefined
    },
    async create(record) {
      const rows: { revision: number }[] = await sql`INSERT INTO model_provider
        (id, info, key_id, alg, nonce, ciphertext, created_at, updated_at)
        VALUES (${record.info.id}, ${JSON.stringify(record.info)}::text::jsonb, ${record.sealed.keyID},
          ${record.sealed.alg}, ${record.sealed.nonce}, ${record.sealed.ciphertext},
          ${record.info.createdAt}::timestamptz, ${record.info.updatedAt}::timestamptz)
        RETURNING revision::int AS revision`
      return { value: record, revision: rows[0]!.revision }
    },
    async update(record, expectedRevision) {
      const rows: { revision: number }[] = await sql`UPDATE model_provider SET
          info = ${JSON.stringify(record.info)}::text::jsonb, key_id = ${record.sealed.keyID},
          alg = ${record.sealed.alg}, nonce = ${record.sealed.nonce},
          ciphertext = ${record.sealed.ciphertext}, updated_at = ${record.info.updatedAt}::timestamptz,
          revision = revision + 1
        WHERE id = ${record.info.id} AND revision = ${expectedRevision}
        RETURNING revision::int AS revision`
      if (rows[0]) return { value: record, revision: rows[0].revision }
      throw new Revision.ConflictError(
        `Model provider ${record.info.id} changed while saving`,
        await current(record.info.id),
      )
    },
    async remove(id) {
      const rows: unknown[] = await sql`DELETE FROM model_provider WHERE id = ${id} RETURNING id`
      return rows.length > 0
    },
    close: async () => {},
  }
}
