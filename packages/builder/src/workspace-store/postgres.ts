export * as PostgresWorkspaceStore from "./postgres"

import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { SQL } from "bun"

import { SecretBox } from "../secret-box"
import type {
  MemberRecord,
  Placement,
  PreferenceRecord,
  SecretRecord,
  Store,
  TeamMemberRecord,
  TeamRecord,
  WorkspaceRecord,
} from "../workspace-store"
import type { ResourceKind } from "../workspace-store"

const STEPS = [
  `CREATE TABLE workspace (
      id          TEXT COLLATE "C" PRIMARY KEY,
      slug        TEXT NOT NULL,
      name        TEXT NOT NULL,
      state       TEXT NOT NULL CHECK (state IN ('active', 'archived')),
      settings    JSON NOT NULL,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      updated_at  TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
    CREATE UNIQUE INDEX workspace_slug ON workspace (slug);
    CREATE TABLE workspace_member (
      workspace_id TEXT COLLATE "C" NOT NULL REFERENCES workspace (id),
      user_id      TEXT COLLATE "C" NOT NULL,
      role         TEXT NOT NULL CHECK (role IN ('viewer', 'builder', 'operator', 'admin')),
      created_at   TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      PRIMARY KEY (workspace_id, user_id)
    );
    CREATE INDEX workspace_member_user ON workspace_member (user_id);
    CREATE TABLE workspace_team (
      id           TEXT COLLATE "C" PRIMARY KEY,
      workspace_id TEXT COLLATE "C" NOT NULL REFERENCES workspace (id),
      name         TEXT NOT NULL,
      grant_role   TEXT NOT NULL CHECK (grant_role IN ('viewer', 'builder', 'operator', 'admin')),
      created_at   TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      updated_at   TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
    CREATE TABLE workspace_team_member (
      team_id  TEXT COLLATE "C" NOT NULL REFERENCES workspace_team (id) ON DELETE CASCADE,
      user_id  TEXT COLLATE "C" NOT NULL,
      role     TEXT NOT NULL CHECK (role IN ('lead', 'member')),
      PRIMARY KEY (team_id, user_id)
    );
    CREATE TABLE workspace_resource (
      kind         TEXT NOT NULL,
      id           TEXT COLLATE "C" NOT NULL,
      workspace_id TEXT COLLATE "C" NOT NULL REFERENCES workspace (id),
      PRIMARY KEY (kind, id)
    );
    CREATE INDEX workspace_resource_workspace ON workspace_resource (workspace_id, kind);
    CREATE TABLE workspace_secret (
      workspace_id TEXT COLLATE "C" NOT NULL REFERENCES workspace (id),
      name         TEXT NOT NULL,
      key_id       TEXT NOT NULL,
      alg          TEXT NOT NULL,
      nonce        TEXT NOT NULL,
      ciphertext   TEXT NOT NULL,
      revision     INTEGER NOT NULL DEFAULT 1,
      created_at   TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      updated_at   TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      last_used_at TIMESTAMPTZ,
      PRIMARY KEY (workspace_id, name)
    );
    CREATE TABLE workspace_preference (
      user_id          TEXT COLLATE "C" NOT NULL,
      workspace_id     TEXT COLLATE "C" NOT NULL REFERENCES workspace (id),
      pinned_agent_ids JSON NOT NULL,
      revision         INTEGER NOT NULL DEFAULT 1,
      PRIMARY KEY (user_id, workspace_id)
    );`,
  `CREATE TABLE workspace_removed_user (user_id TEXT COLLATE "C" PRIMARY KEY);`,
]

export const migration: Migrations.Plan = { scope: "workspace", steps: STEPS }

export async function open(url: string): Promise<Store> {
  const sql = Database.open(url)
  await Migrations.applyAll(sql, [migration]).catch(async (cause: unknown) => {
    await sql.close()
    throw cause
  })
  return { ...connect(sql), close: () => sql.close() }
}

export function connect(sql: SQL): Store {
  const workspaceOf = (row: Record<string, unknown>): WorkspaceRecord => ({
    id: String(row.id),
    slug: String(row.slug),
    name: String(row.name),
    state: row.state as WorkspaceRecord["state"],
    settings: (typeof row.settings === "string"
      ? JSON.parse(row.settings)
      : row.settings) as WorkspaceRecord["settings"],
    createdAt: new Date(row.created_at as string).toISOString(),
    updatedAt: new Date(row.updated_at as string).toISOString(),
  })
  return {
    list: async () => (await sql`SELECT * FROM workspace ORDER BY id`).map(workspaceOf),
    get: async (id) => {
      const rows = await sql`SELECT * FROM workspace WHERE id = ${id}`
      return rows[0] ? workspaceOf(rows[0]) : undefined
    },
    bySlug: async (slug) => {
      const rows = await sql`SELECT * FROM workspace WHERE slug = ${slug}`
      return rows[0] ? workspaceOf(rows[0]) : undefined
    },
    create: async (record) => {
      await sql`INSERT INTO workspace (id, slug, name, state, settings, created_at, updated_at)
        VALUES (${record.id}, ${record.slug}, ${record.name}, ${record.state}, ${JSON.stringify(record.settings)}, ${record.createdAt}, ${record.updatedAt})`
    },
    update: async (record) => {
      await sql`UPDATE workspace SET name = ${record.name}, state = ${record.state}, settings = ${JSON.stringify(record.settings)}, updated_at = ${record.updatedAt} WHERE id = ${record.id}`
    },
    members: async (workspaceID) =>
      (
        await sql`SELECT workspace_id, user_id, role, created_at FROM workspace_member WHERE workspace_id = ${workspaceID}`
      ).map((row: Record<string, unknown>): MemberRecord => ({
        workspaceID: String(row.workspace_id),
        userID: String(row.user_id),
        role: row.role as MemberRecord["role"],
        createdAt: new Date(row.created_at as string).toISOString(),
      })),
    membershipsForUser: async (userID) =>
      (await sql`SELECT workspace_id, user_id, role, created_at FROM workspace_member WHERE user_id = ${userID}`).map(
        (row: Record<string, unknown>): MemberRecord => ({
          workspaceID: String(row.workspace_id),
          userID: String(row.user_id),
          role: row.role as MemberRecord["role"],
          createdAt: new Date(row.created_at as string).toISOString(),
        }),
      ),
    member: async (workspaceID, userID) => {
      const rows =
        await sql`SELECT workspace_id, user_id, role, created_at FROM workspace_member WHERE workspace_id = ${workspaceID} AND user_id = ${userID}`
      const row = rows[0] as Record<string, unknown> | undefined
      return row
        ? {
            workspaceID: String(row.workspace_id),
            userID: String(row.user_id),
            role: row.role as MemberRecord["role"],
            createdAt: new Date(row.created_at as string).toISOString(),
          }
        : undefined
    },
    putMember: async (record) => {
      await sql`INSERT INTO workspace_member (workspace_id, user_id, role, created_at)
        VALUES (${record.workspaceID}, ${record.userID}, ${record.role}, ${record.createdAt})
        ON CONFLICT (workspace_id, user_id) DO UPDATE SET role = ${record.role}`
    },
    removeMember: async (workspaceID, userID) => {
      const rows =
        await sql`DELETE FROM workspace_member WHERE workspace_id = ${workspaceID} AND user_id = ${userID} RETURNING user_id`
      return rows.length > 0
    },
    removedUsers: async () =>
      (await sql`SELECT user_id FROM workspace_removed_user`).map((row: Record<string, unknown>) =>
        String(row.user_id),
      ),
    markRemoved: async (userID) => {
      await sql`INSERT INTO workspace_removed_user (user_id) VALUES (${userID}) ON CONFLICT DO NOTHING`
    },
    teams: async (workspaceID) =>
      (await sql`SELECT * FROM workspace_team WHERE workspace_id = ${workspaceID} ORDER BY id`).map(teamOf),
    team: async (id) => {
      const rows = await sql`SELECT * FROM workspace_team WHERE id = ${id}`
      return rows[0] ? teamOf(rows[0]) : undefined
    },
    createTeam: async (record) => {
      await sql`INSERT INTO workspace_team (id, workspace_id, name, grant_role, created_at, updated_at)
        VALUES (${record.id}, ${record.workspaceID}, ${record.name}, ${record.grant}, ${record.createdAt}, ${record.updatedAt})`
    },
    updateTeam: async (record) => {
      await sql`UPDATE workspace_team SET name = ${record.name}, grant_role = ${record.grant}, updated_at = ${record.updatedAt} WHERE id = ${record.id}`
    },
    teamMembers: async (teamID) =>
      (await sql`SELECT team_id, user_id, role FROM workspace_team_member WHERE team_id = ${teamID}`).map(
        (row: Record<string, unknown>): TeamMemberRecord => ({
          teamID: String(row.team_id),
          userID: String(row.user_id),
          role: row.role as TeamMemberRecord["role"],
        }),
      ),
    putTeamMember: async (record) => {
      await sql`INSERT INTO workspace_team_member (team_id, user_id, role) VALUES (${record.teamID}, ${record.userID}, ${record.role})
        ON CONFLICT (team_id, user_id) DO UPDATE SET role = ${record.role}`
    },
    removeTeamMember: async (teamID, userID) => {
      const rows =
        await sql`DELETE FROM workspace_team_member WHERE team_id = ${teamID} AND user_id = ${userID} RETURNING user_id`
      return rows.length > 0
    },
    removeTeamMembersForUser: async (workspaceID, userID) => {
      await sql`DELETE FROM workspace_team_member WHERE user_id = ${userID} AND team_id IN (SELECT id FROM workspace_team WHERE workspace_id = ${workspaceID})`
    },
    place: async (placement) => {
      await sql`INSERT INTO workspace_resource (kind, id, workspace_id) VALUES (${placement.kind}, ${placement.id}, ${placement.workspaceID})
        ON CONFLICT (kind, id) DO UPDATE SET workspace_id = ${placement.workspaceID}`
    },
    placement: async (kind, id) => {
      const rows = await sql`SELECT kind, id, workspace_id FROM workspace_resource WHERE kind = ${kind} AND id = ${id}`
      const row = rows[0] as Record<string, unknown> | undefined
      return row
        ? { kind: row.kind as ResourceKind, id: String(row.id), workspaceID: String(row.workspace_id) }
        : undefined
    },
    placements: async (kind, workspaceID) => {
      const rows =
        workspaceID === undefined
          ? await sql`SELECT kind, id, workspace_id FROM workspace_resource WHERE kind = ${kind}`
          : await sql`SELECT kind, id, workspace_id FROM workspace_resource WHERE kind = ${kind} AND workspace_id = ${workspaceID}`
      return rows.map((row: Record<string, unknown>): Placement => ({
        kind: row.kind as ResourceKind,
        id: String(row.id),
        workspaceID: String(row.workspace_id),
      }))
    },
    drop: async (kind, id) => {
      await sql`DELETE FROM workspace_resource WHERE kind = ${kind} AND id = ${id}`
    },
    listSecrets: async (workspaceID) =>
      (await sql`SELECT * FROM workspace_secret WHERE workspace_id = ${workspaceID} ORDER BY name`).map(secretOf),
    secret: async (workspaceID, name) => {
      const rows = await sql`SELECT * FROM workspace_secret WHERE workspace_id = ${workspaceID} AND name = ${name}`
      return rows[0] ? secretOf(rows[0]) : undefined
    },
    putSecret: async (record) => {
      await sql`INSERT INTO workspace_secret (workspace_id, name, key_id, alg, nonce, ciphertext, revision, created_at, updated_at, last_used_at)
        VALUES (${record.workspaceID}, ${record.name}, ${record.sealed.keyID}, ${record.sealed.alg}, ${record.sealed.nonce}, ${record.sealed.ciphertext}, ${record.revision}, ${record.createdAt}, ${record.updatedAt}, ${record.lastUsedAt ?? null})
        ON CONFLICT (workspace_id, name) DO UPDATE SET key_id = ${record.sealed.keyID}, alg = ${record.sealed.alg}, nonce = ${record.sealed.nonce}, ciphertext = ${record.sealed.ciphertext}, revision = ${record.revision}, updated_at = ${record.updatedAt}`
    },
    removeSecret: async (workspaceID, name) => {
      const rows =
        await sql`DELETE FROM workspace_secret WHERE workspace_id = ${workspaceID} AND name = ${name} RETURNING name`
      return rows.length > 0
    },
    allSecrets: async () => (await sql`SELECT * FROM workspace_secret`).map(secretOf),
    preferences: async (userID, workspaceID) => {
      const rows =
        await sql`SELECT * FROM workspace_preference WHERE user_id = ${userID} AND workspace_id = ${workspaceID}`
      const row = rows[0] as Record<string, unknown> | undefined
      if (!row) return undefined
      const pins = typeof row.pinned_agent_ids === "string" ? JSON.parse(row.pinned_agent_ids) : row.pinned_agent_ids
      return {
        userID,
        workspaceID,
        pinnedAgentIDs: pins as string[],
        revision: Number(row.revision),
      } satisfies PreferenceRecord
    },
    putPreferences: async (record) => {
      await sql`INSERT INTO workspace_preference (user_id, workspace_id, pinned_agent_ids, revision)
        VALUES (${record.userID}, ${record.workspaceID}, ${JSON.stringify(record.pinnedAgentIDs)}, ${record.revision})
        ON CONFLICT (user_id, workspace_id) DO UPDATE SET pinned_agent_ids = ${JSON.stringify(record.pinnedAgentIDs)}, revision = ${record.revision}`
    },
    close: async () => {},
  }
}

function teamOf(row: Record<string, unknown>): TeamRecord {
  return {
    id: String(row.id),
    workspaceID: String(row.workspace_id),
    name: String(row.name),
    grant: row.grant_role as TeamRecord["grant"],
    createdAt: new Date(row.created_at as string).toISOString(),
    updatedAt: new Date(row.updated_at as string).toISOString(),
  }
}

function secretOf(row: Record<string, unknown>): SecretRecord {
  return {
    workspaceID: String(row.workspace_id),
    name: String(row.name),
    sealed: {
      keyID: String(row.key_id),
      alg: row.alg as SecretBox.Sealed["alg"],
      nonce: String(row.nonce),
      ciphertext: String(row.ciphertext),
    },
    revision: Number(row.revision),
    createdAt: new Date(row.created_at as string).toISOString(),
    updatedAt: new Date(row.updated_at as string).toISOString(),
    ...(row.last_used_at ? { lastUsedAt: new Date(row.last_used_at as string).toISOString() } : {}),
  }
}
