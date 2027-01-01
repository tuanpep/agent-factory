export * as PostgresAgentGrantStore from "./postgres"

import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { AgentGrant } from "@xone/contracts/agent-grant"
import type { SQL } from "bun"

import type { Store } from "../agent-grant-store"

const STEPS = [
  `CREATE TABLE agent_grant (
      id          TEXT COLLATE "C" PRIMARY KEY,
      agent_id    TEXT COLLATE "C" NOT NULL,
      audience    TEXT NOT NULL CHECK (audience IN ('everyone', 'team', 'person')),
      team_id     TEXT COLLATE "C",
      user_id     TEXT COLLATE "C",
      granted_by  TEXT COLLATE "C",
      expires_at  TIMESTAMPTZ,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      CHECK (
        (audience = 'everyone' AND team_id IS NULL AND user_id IS NULL) OR
        (audience = 'team' AND team_id IS NOT NULL AND user_id IS NULL) OR
        (audience = 'person' AND user_id IS NOT NULL AND team_id IS NULL)
      )
    );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS agent_grant_everyone ON agent_grant (agent_id) WHERE audience = 'everyone';`,
  `CREATE UNIQUE INDEX IF NOT EXISTS agent_grant_team ON agent_grant (agent_id, team_id) WHERE audience = 'team';`,
  `CREATE UNIQUE INDEX IF NOT EXISTS agent_grant_person ON agent_grant (agent_id, user_id) WHERE audience = 'person';`,
  `CREATE TABLE IF NOT EXISTS agent_grant_backfill (
      done BOOLEAN NOT NULL
    );`,
]

export const migration: Migrations.Plan = { scope: "agent_grant", steps: STEPS }

export async function open(url: string): Promise<Store> {
  const sql = Database.open(url)
  await Migrations.applyAll(sql, [migration]).catch(async (cause: unknown) => {
    await sql.close()
    throw cause
  })
  return { ...connect(sql), close: () => sql.close() }
}

export function connect(sql: SQL): Store {
  const columns = sql`id, agent_id, audience, team_id, user_id, granted_by, expires_at, created_at`
  return {
    async get(id) {
      const [row] = await sql<Row[]>`SELECT ${columns} FROM agent_grant WHERE id = ${id}`
      return row ? read(row) : undefined
    },
    async list() {
      const rows = await sql<Row[]>`SELECT ${columns} FROM agent_grant ORDER BY id`
      return rows.map(read)
    },
    async listByAgent(agentID) {
      const rows = await sql<Row[]>`SELECT ${columns} FROM agent_grant WHERE agent_id = ${agentID} ORDER BY id`
      return rows.map(read)
    },
    async insert(grant) {
      const audience = grant.audience
      await sql`INSERT INTO agent_grant (id, agent_id, audience, team_id, user_id, granted_by, expires_at, created_at)
        VALUES (
          ${grant.id}, ${grant.agentID}, ${audience.kind},
          ${audience.kind === "team" ? audience.teamID : null},
          ${audience.kind === "person" ? audience.userID : null},
          ${grant.grantedBy}, ${grant.expiresAt}, ${grant.createdAt}
        )`
      const [row] = await sql<Row[]>`SELECT ${columns} FROM agent_grant WHERE id = ${grant.id}`
      const stored = row ? read(row) : undefined
      if (!stored) throw new Error(`Grant '${grant.id}' was not stored`)
      return stored
    },
    async remove(id) {
      await sql`DELETE FROM agent_grant WHERE id = ${id}`
    },
    async removeByAgent(agentID) {
      await sql`DELETE FROM agent_grant WHERE agent_id = ${agentID}`
    },
    async backfilled() {
      const [row] = await sql<{ done: boolean }[]>`SELECT done FROM agent_grant_backfill LIMIT 1`
      return row?.done === true
    },
    async markBackfilled() {
      await sql`DELETE FROM agent_grant_backfill`
      await sql`INSERT INTO agent_grant_backfill (done) VALUES (true)`
    },
    close: async () => {},
  }
}

interface Row {
  id: string
  agent_id: string
  audience: "everyone" | "team" | "person"
  team_id: string | null
  user_id: string | null
  granted_by: string | null
  expires_at: Date | string | null
  created_at: Date | string
}

const iso = (value: Date | string | null): string | null => (value === null ? null : new Date(value).toISOString())

function read(row: Row): AgentGrant.Info {
  const audience =
    row.audience === "team"
      ? { kind: "team" as const, teamID: row.team_id! }
      : row.audience === "person"
        ? { kind: "person" as const, userID: row.user_id! }
        : { kind: "everyone" as const }
  return AgentGrant.Info.parse({
    id: row.id,
    agentID: row.agent_id,
    audience,
    grantedBy: row.granted_by,
    expiresAt: iso(row.expires_at),
    createdAt: new Date(row.created_at).toISOString(),
  })
}
