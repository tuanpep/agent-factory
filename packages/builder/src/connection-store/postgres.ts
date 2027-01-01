export * as PostgresConnectionStore from "./postgres"

import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { Connection } from "@xone/contracts/connection"
import type { SQL } from "bun"

import { ConnectionMigration } from "./migration"
import type { Filter, Record, Store } from "../connection-store"
import { Revision } from "../revision"
import type { SecretBox } from "../secret-box"

const UNIQUE_VIOLATION = "23505"

const STEPS = [
  ConnectionMigration.schema,
  // One connection per scheme and owner, so two servers cannot both store one and leave a revoked scheme working.
  `CREATE UNIQUE INDEX toolbox_connection_one
     ON toolbox_connection (toolbox_id, auth_scheme_id, scope, coalesce(owner_id, ''));`,
  // An agent connection belongs to that agent's principal. The original check allowed only personal and shared.
  `ALTER TABLE toolbox_connection DROP CONSTRAINT IF EXISTS toolbox_connection_scope_check;
   ALTER TABLE toolbox_connection
     ADD CONSTRAINT toolbox_connection_scope_check CHECK (scope IN ('personal', 'shared', 'agent'));`,
]

export const migration: Migrations.Plan = { scope: "connection", steps: STEPS }

export async function open(url: string): Promise<Store> {
  const sql = Database.open(url)
  await Migrations.applyAll(sql, [migration]).catch(async (cause: unknown) => {
    await sql.close()
    throw cause
  })
  return { ...connect(sql), close: () => sql.close() }
}

interface ConnectionRow {
  id: string
  toolbox_id: string
  auth_scheme_id: string
  scope: string
  status: string
  owner_id: string | null
  secret_owner_id: string | null
  env_fallback: boolean
  secret_name: string | null
  client_id: string | null
  client_secret_key_id: string | null
  client_secret_alg: string | null
  client_secret_nonce: string | null
  client_secret_ciphertext: string | null
  access_token_key_id: string | null
  access_token_alg: string | null
  access_token_nonce: string | null
  access_token_ciphertext: string | null
  refresh_token_key_id: string | null
  refresh_token_alg: string | null
  refresh_token_nonce: string | null
  refresh_token_ciphertext: string | null
  scopes: string
  token_expires_at: Date | string | null
  fingerprint: string
  disabled: boolean
  revision: number
  created_at: Date | string
  updated_at: Date | string
}

function iso(value: Date | string) {
  return new Date(value).toISOString()
}

function readSealed(
  keyID: string | null,
  alg: string | null,
  nonce: string | null,
  ciphertext: string | null,
): SecretBox.Sealed | null {
  if (keyID === null || alg === null || nonce === null || ciphertext === null) return null
  return { keyID, alg: alg as SecretBox.Sealed["alg"], nonce, ciphertext }
}

function readConnection(row: ConnectionRow): Record {
  return {
    id: row.id,
    toolboxID: row.toolbox_id,
    authSchemeID: row.auth_scheme_id,
    scope: Connection.Scope.parse(row.scope),
    status: Connection.Status.parse(row.status),
    ownerID: row.owner_id,
    secretOwnerID: row.secret_owner_id,
    envFallback: row.env_fallback,
    secret: row.secret_name,
    clientID: row.client_id,
    sealed: {
      clientSecret: readSealed(
        row.client_secret_key_id,
        row.client_secret_alg,
        row.client_secret_nonce,
        row.client_secret_ciphertext,
      ),
      accessToken: readSealed(
        row.access_token_key_id,
        row.access_token_alg,
        row.access_token_nonce,
        row.access_token_ciphertext,
      ),
      refreshToken: readSealed(
        row.refresh_token_key_id,
        row.refresh_token_alg,
        row.refresh_token_nonce,
        row.refresh_token_ciphertext,
      ),
    },
    scopes: JSON.parse(row.scopes) as string[],
    tokenExpiresAt: row.token_expires_at === null ? null : iso(row.token_expires_at),
    fingerprint: Connection.Fingerprint.parse(JSON.parse(row.fingerprint)),
    disabled: row.disabled,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  }
}

export function connect(sql: SQL): Store {
  const entries = async (): Promise<Revision.Entry<Record>[]> => {
    const rows = await sql<ConnectionRow[]>`SELECT id, toolbox_id, auth_scheme_id, scope, status, owner_id,
      secret_owner_id, env_fallback, secret_name, client_id,
      client_secret_key_id, client_secret_alg, client_secret_nonce, client_secret_ciphertext,
      access_token_key_id, access_token_alg, access_token_nonce, access_token_ciphertext,
      refresh_token_key_id, refresh_token_alg, refresh_token_nonce, refresh_token_ciphertext,
      scopes::text AS scopes, token_expires_at, fingerprint::text AS fingerprint, disabled,
      revision::int AS revision, created_at, updated_at
      FROM toolbox_connection ORDER BY id`
    return rows.map((row) => ({ value: readConnection(row), revision: row.revision }))
  }
  const current = async (id: string): Promise<Revision.Entry<Record> | undefined> => {
    const rows = await sql<ConnectionRow[]>`SELECT id, toolbox_id, auth_scheme_id, scope, status, owner_id,
      secret_owner_id, env_fallback, secret_name, client_id,
      client_secret_key_id, client_secret_alg, client_secret_nonce, client_secret_ciphertext,
      access_token_key_id, access_token_alg, access_token_nonce, access_token_ciphertext,
      refresh_token_key_id, refresh_token_alg, refresh_token_nonce, refresh_token_ciphertext,
      scopes::text AS scopes, token_expires_at, fingerprint::text AS fingerprint, disabled,
      revision::int AS revision, created_at, updated_at
      FROM toolbox_connection WHERE id = ${id}`
    const row = rows[0]
    return row && { value: readConnection(row), revision: row.revision }
  }
  return {
    async list(filter: Filter = {}) {
      const rows = await sql<ConnectionRow[]>`SELECT id, toolbox_id, auth_scheme_id, scope, status, owner_id,
        secret_owner_id, env_fallback, secret_name, client_id,
        client_secret_key_id, client_secret_alg, client_secret_nonce, client_secret_ciphertext,
        access_token_key_id, access_token_alg, access_token_nonce, access_token_ciphertext,
        refresh_token_key_id, refresh_token_alg, refresh_token_nonce, refresh_token_ciphertext,
        scopes::text AS scopes, token_expires_at, fingerprint::text AS fingerprint, disabled,
        revision::int AS revision, created_at, updated_at
        FROM toolbox_connection
        WHERE (${filter.toolboxID ?? null}::text IS NULL OR toolbox_id = ${filter.toolboxID ?? null})
          AND (${filter.authSchemeID ?? null}::text IS NULL OR auth_scheme_id = ${filter.authSchemeID ?? null})
          AND (${filter.scope ?? null}::text IS NULL OR scope = ${filter.scope ?? null})
          AND (${filter.ownerID === undefined}::boolean OR owner_id IS NOT DISTINCT FROM ${filter.ownerID ?? null}::text)
        ORDER BY id`
      return rows.map(readConnection)
    },
    entries,
    async get(id) {
      const rows = await sql<ConnectionRow[]>`SELECT id, toolbox_id, auth_scheme_id, scope, status, owner_id,
        secret_owner_id, env_fallback, secret_name, client_id,
        client_secret_key_id, client_secret_alg, client_secret_nonce, client_secret_ciphertext,
        access_token_key_id, access_token_alg, access_token_nonce, access_token_ciphertext,
        refresh_token_key_id, refresh_token_alg, refresh_token_nonce, refresh_token_ciphertext,
        scopes::text AS scopes, token_expires_at, fingerprint::text AS fingerprint, disabled,
        revision::int AS revision, created_at, updated_at
        FROM toolbox_connection WHERE id = ${id}`
      return rows[0] ? readConnection(rows[0]) : undefined
    },
    async find(filter) {
      const rows = await sql<ConnectionRow[]>`SELECT id, toolbox_id, auth_scheme_id, scope, status, owner_id,
        secret_owner_id, env_fallback, secret_name, client_id,
        client_secret_key_id, client_secret_alg, client_secret_nonce, client_secret_ciphertext,
        access_token_key_id, access_token_alg, access_token_nonce, access_token_ciphertext,
        refresh_token_key_id, refresh_token_alg, refresh_token_nonce, refresh_token_ciphertext,
        scopes::text AS scopes, token_expires_at, fingerprint::text AS fingerprint, disabled,
        revision::int AS revision, created_at, updated_at
        FROM toolbox_connection
        WHERE (${filter.toolboxID ?? null}::text IS NULL OR toolbox_id = ${filter.toolboxID ?? null})
          AND (${filter.authSchemeID ?? null}::text IS NULL OR auth_scheme_id = ${filter.authSchemeID ?? null})
          AND (${filter.scope ?? null}::text IS NULL OR scope = ${filter.scope ?? null})
          AND (${filter.ownerID === undefined}::boolean OR owner_id IS NOT DISTINCT FROM ${filter.ownerID ?? null}::text)
        ORDER BY id LIMIT 1`
      return rows[0] ? readConnection(rows[0]) : undefined
    },
    async create(record) {
      const rows: { revision: number }[] | undefined = await sql`INSERT INTO toolbox_connection (
          id, toolbox_id, auth_scheme_id, scope, status, owner_id, secret_owner_id, env_fallback, secret_name,
          client_id, client_secret_key_id, client_secret_alg, client_secret_nonce, client_secret_ciphertext,
          access_token_key_id, access_token_alg, access_token_nonce, access_token_ciphertext,
          refresh_token_key_id, refresh_token_alg, refresh_token_nonce, refresh_token_ciphertext,
          scopes, token_expires_at, fingerprint, disabled, created_at, updated_at
        ) VALUES (
          ${record.id}, ${record.toolboxID}, ${record.authSchemeID}, ${record.scope}, ${record.status},
          ${record.ownerID}, ${record.secretOwnerID}, ${record.envFallback}, ${record.secret},
          ${record.clientID},
          ${record.sealed.clientSecret?.keyID ?? null}, ${record.sealed.clientSecret?.alg ?? null},
          ${record.sealed.clientSecret?.nonce ?? null}, ${record.sealed.clientSecret?.ciphertext ?? null},
          ${record.sealed.accessToken?.keyID ?? null}, ${record.sealed.accessToken?.alg ?? null},
          ${record.sealed.accessToken?.nonce ?? null}, ${record.sealed.accessToken?.ciphertext ?? null},
          ${record.sealed.refreshToken?.keyID ?? null}, ${record.sealed.refreshToken?.alg ?? null},
          ${record.sealed.refreshToken?.nonce ?? null}, ${record.sealed.refreshToken?.ciphertext ?? null},
          ${JSON.stringify(record.scopes)}::text::json, ${record.tokenExpiresAt}::timestamptz,
          ${JSON.stringify(record.fingerprint)}::text::json, ${record.disabled},
          ${record.createdAt}::timestamptz, ${record.updatedAt}::timestamptz
        ) RETURNING revision::int AS revision`.catch((cause: unknown) => {
        if ((cause as { errno?: string }).errno === UNIQUE_VIOLATION) return undefined
        throw cause
      })
      if (!rows) throw new Revision.ConflictError("A connection for this scheme already exists", undefined)
      return { value: record, revision: rows[0]!.revision }
    },
    async update(record, expectedRevision) {
      const rows: { revision: number }[] = await sql`UPDATE toolbox_connection SET
          scope = ${record.scope}, status = ${record.status}, owner_id = ${record.ownerID},
          secret_owner_id = ${record.secretOwnerID}, env_fallback = ${record.envFallback},
          secret_name = ${record.secret}, client_id = ${record.clientID},
          client_secret_key_id = ${record.sealed.clientSecret?.keyID ?? null},
          client_secret_alg = ${record.sealed.clientSecret?.alg ?? null},
          client_secret_nonce = ${record.sealed.clientSecret?.nonce ?? null},
          client_secret_ciphertext = ${record.sealed.clientSecret?.ciphertext ?? null},
          access_token_key_id = ${record.sealed.accessToken?.keyID ?? null},
          access_token_alg = ${record.sealed.accessToken?.alg ?? null},
          access_token_nonce = ${record.sealed.accessToken?.nonce ?? null},
          access_token_ciphertext = ${record.sealed.accessToken?.ciphertext ?? null},
          refresh_token_key_id = ${record.sealed.refreshToken?.keyID ?? null},
          refresh_token_alg = ${record.sealed.refreshToken?.alg ?? null},
          refresh_token_nonce = ${record.sealed.refreshToken?.nonce ?? null},
          refresh_token_ciphertext = ${record.sealed.refreshToken?.ciphertext ?? null},
          scopes = ${JSON.stringify(record.scopes)}::text::json,
          token_expires_at = ${record.tokenExpiresAt}::timestamptz,
          fingerprint = ${JSON.stringify(record.fingerprint)}::text::json,
          disabled = ${record.disabled}, updated_at = ${record.updatedAt}::timestamptz,
          revision = revision + 1
        WHERE id = ${record.id} AND revision = ${expectedRevision}
        RETURNING revision::int AS revision`
      if (rows[0]) return { value: record, revision: rows[0].revision }
      throw new Revision.ConflictError(`Connection ${record.id} changed while saving`, await current(record.id))
    },
    async remove(id) {
      const rows: unknown[] = await sql`DELETE FROM toolbox_connection WHERE id = ${id} RETURNING id`
      return rows.length > 0
    },
    close: async () => {},
  }
}
