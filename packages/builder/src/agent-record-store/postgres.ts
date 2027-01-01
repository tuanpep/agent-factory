export * as PostgresAgentRecordStore from "./postgres"

import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { AgentRecord } from "@xone/contracts/agent-record"
import type { SQL } from "bun"

import type { Store } from "../agent-record-store"
import { Revision } from "../revision"

const STEPS = [
  `CREATE TABLE agent_record (
      agent_id            TEXT COLLATE "C" PRIMARY KEY,
      scope               TEXT NOT NULL CHECK (scope IN ('personal', 'team', 'company')),
      state               TEXT NOT NULL CHECK (state IN (
        'configuring', 'probation', 'active', 'paused', 'suspended', 'offboarding', 'offboarded'
      )),
      owner_id            TEXT COLLATE "C",
      backup_owner_id     TEXT COLLATE "C",
      team_id             TEXT COLLATE "C",
      purpose             TEXT NOT NULL DEFAULT '',
      risk_tier           TEXT CHECK (risk_tier IN ('read-only', 'assisted', 'sensitive')),
      live_tier           TEXT CHECK (live_tier IN ('read-only', 'assisted', 'sensitive')),
      acts_as             TEXT NOT NULL CHECK (acts_as IN ('user', 'agent')),
      principal_id        TEXT COLLATE "C",
      owner_confirmed_at  TIMESTAMPTZ,
      last_reviewed_at    TIMESTAMPTZ,
      review_due          TIMESTAMPTZ,
      last_used_at        TIMESTAMPTZ,
      status_reason       TEXT,
      revision            INTEGER NOT NULL CHECK (revision >= 1),
      created_at          TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      updated_at          TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );`,
  `ALTER TABLE agent_record ADD COLUMN IF NOT EXISTS status_reason TEXT;`,
  `ALTER TABLE agent_record ADD COLUMN IF NOT EXISTS live_tier TEXT CHECK (live_tier IN ('read-only', 'assisted', 'sensitive'));`,
  `ALTER TABLE agent_record ADD COLUMN IF NOT EXISTS listed BOOLEAN NOT NULL DEFAULT FALSE;`,
  `ALTER TABLE agent_record
      ADD COLUMN IF NOT EXISTS mcp_enabled BOOLEAN NOT NULL DEFAULT TRUE,
      ADD COLUMN IF NOT EXISTS a2a_enabled BOOLEAN NOT NULL DEFAULT TRUE;`,
  `ALTER TABLE agent_record ADD COLUMN IF NOT EXISTS trial BOOLEAN NOT NULL DEFAULT FALSE;`,
  `ALTER TABLE agent_record
      ADD COLUMN IF NOT EXISTS successor_id TEXT COLLATE "C",
      ADD COLUMN IF NOT EXISTS hand_over_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS ownerless_since TIMESTAMPTZ;`,
]

export const migration: Migrations.Plan = { scope: "agent_record", steps: STEPS }

/** Connects, brings the tables up to date, and returns the store. */
export async function open(url: string): Promise<Store> {
  const sql = Database.open(url)
  await Migrations.applyAll(sql, [migration]).catch(async (cause: unknown) => {
    await sql.close()
    throw cause
  })
  return { ...connect(sql), close: () => sql.close() }
}

/** Borrows a migrated pool; the caller is responsible for closing it. */
export function connect(sql: SQL): Store {
  const columns = sql`agent_id, scope, state, owner_id, backup_owner_id, team_id, purpose, risk_tier, live_tier, acts_as,
    principal_id, owner_confirmed_at, last_reviewed_at, review_due, last_used_at, status_reason, listed,
    mcp_enabled, a2a_enabled, trial, successor_id, hand_over_at, ownerless_since, revision`
  return {
    async get(agentID) {
      const [row] = await sql<Row[]>`SELECT ${columns} FROM agent_record WHERE agent_id = ${agentID}`
      return row ? read(row) : undefined
    },
    async list() {
      const rows = await sql<Row[]>`SELECT ${columns} FROM agent_record ORDER BY agent_id`
      return rows.map(read)
    },
    async insertIfAbsent(record) {
      await sql`INSERT INTO agent_record (
          agent_id, scope, state, owner_id, backup_owner_id, team_id, purpose, risk_tier, live_tier, acts_as, principal_id,
          owner_confirmed_at, last_reviewed_at, review_due, last_used_at, status_reason, listed, mcp_enabled,
          a2a_enabled, trial, successor_id, hand_over_at, ownerless_since, revision
        ) VALUES (
          ${record.agentID}, ${record.scope}, ${record.state}, ${record.ownerID}, ${record.backupOwnerID},
          ${record.teamID}, ${record.purpose}, ${record.riskTier}, ${record.liveTier}, ${record.actsAs}, ${record.principalID},
          ${record.ownerConfirmedAt}, ${record.lastReviewedAt}, ${record.reviewDue}, ${record.lastUsedAt},
          ${record.statusReason}, ${record.listed}, ${record.mcp}, ${record.a2a}, ${record.trial}, ${record.successorID},
          ${record.handOverAt}, ${record.ownerlessSince}, ${record.revision}
        ) ON CONFLICT (agent_id) DO NOTHING`
      const [row] = await sql<Row[]>`SELECT ${columns} FROM agent_record WHERE agent_id = ${record.agentID}`
      const stored = row ? read(row) : undefined
      if (!stored) throw new Error(`Agent record '${record.agentID}' was not stored`)
      return stored
    },
    async save(record, expectedRevision) {
      const [row] = await sql<Row[]>`UPDATE agent_record SET
          scope = ${record.scope},
          state = ${record.state},
          owner_id = ${record.ownerID},
          backup_owner_id = ${record.backupOwnerID},
          team_id = ${record.teamID},
          purpose = ${record.purpose},
          risk_tier = ${record.riskTier},
          live_tier = ${record.liveTier},
          acts_as = ${record.actsAs},
          principal_id = ${record.principalID},
          owner_confirmed_at = ${record.ownerConfirmedAt},
          last_reviewed_at = ${record.lastReviewedAt},
          review_due = ${record.reviewDue},
          last_used_at = ${record.lastUsedAt},
          status_reason = ${record.statusReason},
          listed = ${record.listed},
          trial = ${record.trial},
          mcp_enabled = ${record.mcp},
          a2a_enabled = ${record.a2a},
          successor_id = ${record.successorID},
          hand_over_at = ${record.handOverAt},
          ownerless_since = ${record.ownerlessSince},
          revision = revision + 1,
          updated_at = clock_timestamp()
        WHERE agent_id = ${record.agentID} AND revision = ${expectedRevision}
        RETURNING ${columns}`
      if (!row) {
        const [latest] = await sql<Row[]>`SELECT ${columns} FROM agent_record WHERE agent_id = ${record.agentID}`
        const current = latest ? read(latest) : undefined
        throw new Revision.ConflictError(
          `Agent record '${record.agentID}' changed while saving`,
          current ? { value: current, revision: current.revision } : undefined,
        )
      }
      return read(row)
    },
    async remove(agentID) {
      await sql`DELETE FROM agent_record WHERE agent_id = ${agentID}`
    },
    close: async () => {},
  }
}

interface Row {
  agent_id: string
  scope: string
  state: string
  owner_id: string | null
  backup_owner_id: string | null
  team_id: string | null
  purpose: string
  risk_tier: string | null
  live_tier: string | null
  acts_as: string
  principal_id: string | null
  owner_confirmed_at: Date | string | null
  last_reviewed_at: Date | string | null
  review_due: Date | string | null
  last_used_at: Date | string | null
  status_reason: string | null
  listed: boolean | null
  trial: boolean | null
  mcp_enabled: boolean
  a2a_enabled: boolean
  successor_id: string | null
  hand_over_at: Date | string | null
  ownerless_since: Date | string | null
  revision: number
}

const iso = (value: Date | string | null): string | null => (value === null ? null : new Date(value).toISOString())

function read(row: Row): AgentRecord.Info {
  return AgentRecord.Info.parse({
    agentID: row.agent_id,
    scope: row.scope,
    state: row.state,
    ownerID: row.owner_id,
    backupOwnerID: row.backup_owner_id,
    teamID: row.team_id,
    purpose: row.purpose,
    riskTier: row.risk_tier,
    liveTier: row.live_tier,
    actsAs: row.acts_as,
    principalID: row.principal_id,
    ownerConfirmedAt: iso(row.owner_confirmed_at),
    lastReviewedAt: iso(row.last_reviewed_at),
    reviewDue: iso(row.review_due),
    lastUsedAt: iso(row.last_used_at),
    statusReason: row.status_reason ?? null,
    listed: row.listed === true,
    trial: row.trial === true,
    mcp: row.mcp_enabled,
    a2a: row.a2a_enabled,
    successorID: row.successor_id,
    handOverAt: iso(row.hand_over_at),
    ownerlessSince: iso(row.ownerless_since),
    revision: row.revision,
  })
}
