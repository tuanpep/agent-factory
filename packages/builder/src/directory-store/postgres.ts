export * as PostgresDirectoryStore from "./postgres"

import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { SQL } from "bun"

import type { Credential, Group, Planned, Store, UserLink } from "../directory-store"

const STEPS = [
  `CREATE TABLE directory_credential (
      singleton    BOOLEAN PRIMARY KEY DEFAULT true CHECK (singleton),
      token_hash   TEXT NOT NULL,
      created_by   TEXT NOT NULL,
      created_at   TIMESTAMPTZ NOT NULL,
      last_used_at TIMESTAMPTZ
    );
    CREATE TABLE directory_user (
      user_id TEXT COLLATE "C" PRIMARY KEY,
      data    JSONB NOT NULL
    );
    CREATE TABLE directory_group (
      id   TEXT COLLATE "C" PRIMARY KEY,
      data JSONB NOT NULL
    );
    CREATE TABLE directory_group_member (
      group_id TEXT COLLATE "C" NOT NULL REFERENCES directory_group (id) ON DELETE CASCADE,
      user_id  TEXT COLLATE "C" NOT NULL,
      PRIMARY KEY (group_id, user_id)
    );
    CREATE TABLE directory_planned (
      key  TEXT COLLATE "C" PRIMARY KEY,
      data JSONB NOT NULL
    );`,
]

export const migration: Migrations.Plan = { scope: "directory", steps: STEPS }

export async function open(url: string): Promise<Store & { close(): Promise<void> }> {
  const sql = Database.open(url)
  await Migrations.applyAll(sql, [migration]).catch(async (cause: unknown) => {
    await sql.close()
    throw cause
  })
  return { ...connect(sql), close: () => sql.close() }
}

export function connect(sql: SQL): Store {
  const read = <T>(row: { data: unknown }) => (typeof row.data === "string" ? JSON.parse(row.data) : row.data) as T
  const time = (value: unknown) => new Date(value as string).toISOString()
  return {
    credential: async () => {
      const rows = await sql`SELECT * FROM directory_credential`
      const row = rows[0] as Record<string, unknown> | undefined
      if (!row) return undefined
      return {
        tokenHash: String(row.token_hash),
        createdBy: String(row.created_by),
        createdAt: time(row.created_at),
        ...(row.last_used_at ? { lastUsedAt: time(row.last_used_at) } : {}),
      } satisfies Credential
    },
    putCredential: async (next) => {
      await sql`INSERT INTO directory_credential (token_hash, created_by, created_at)
        VALUES (${next.tokenHash}, ${next.createdBy}, ${next.createdAt}::timestamptz)
        ON CONFLICT (singleton) DO UPDATE SET token_hash = ${next.tokenHash}, created_by = ${next.createdBy},
          created_at = ${next.createdAt}::timestamptz, last_used_at = NULL`
    },
    touchCredential: async (tokenHash, at) => {
      await sql`UPDATE directory_credential SET last_used_at = ${at}::timestamptz WHERE token_hash = ${tokenHash}`
    },
    removeCredential: async () => (await sql`DELETE FROM directory_credential RETURNING singleton`).length > 0,
    users: async () =>
      (await sql`SELECT data FROM directory_user ORDER BY user_id`).map((row: { data: unknown }) =>
        read<UserLink>(row),
      ),
    putUser: async (link) => {
      const data = JSON.stringify(link)
      await sql`INSERT INTO directory_user (user_id, data) VALUES (${link.userID}, ${data}::text::jsonb)
        ON CONFLICT (user_id) DO UPDATE SET data = ${data}::text::jsonb`
    },
    removeUser: async (userID) => {
      await sql`DELETE FROM directory_group_member WHERE user_id = ${userID}`
      await sql`DELETE FROM directory_user WHERE user_id = ${userID}`
    },
    groups: async () =>
      (await sql`SELECT data FROM directory_group ORDER BY id`).map((row: { data: unknown }) => read<Group>(row)),
    putGroup: async (group) => {
      const data = JSON.stringify(group)
      await sql`INSERT INTO directory_group (id, data) VALUES (${group.id}, ${data}::text::jsonb)
        ON CONFLICT (id) DO UPDATE SET data = ${data}::text::jsonb`
    },
    removeGroup: async (id) => {
      await sql`DELETE FROM directory_group WHERE id = ${id}`
    },
    members: async () =>
      (await sql`SELECT group_id, user_id FROM directory_group_member`).map((row: Record<string, unknown>) => ({
        groupID: String(row.group_id),
        userID: String(row.user_id),
      })),
    addMembers: async (groupID, userIDs) => {
      for (const userID of userIDs)
        await sql`INSERT INTO directory_group_member (group_id, user_id) VALUES (${groupID}, ${userID})
          ON CONFLICT DO NOTHING`
    },
    removeMembers: async (groupID, userIDs) => {
      for (const userID of userIDs)
        await sql`DELETE FROM directory_group_member WHERE group_id = ${groupID} AND user_id = ${userID}`
    },
    planned: async () =>
      (await sql`SELECT data FROM directory_planned ORDER BY key`).map((row: { data: unknown }) => read<Planned>(row)),
    putPlanned: async (entry) => {
      const data = JSON.stringify(entry)
      await sql`INSERT INTO directory_planned (key, data) VALUES (${entry.key}, ${data}::text::jsonb)
        ON CONFLICT (key) DO UPDATE SET data = ${data}::text::jsonb`
    },
    clearPlanned: async () => {
      await sql`DELETE FROM directory_planned`
    },
  }
}
