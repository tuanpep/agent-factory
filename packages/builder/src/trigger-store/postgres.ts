export * as PostgresTriggerStore from "./postgres"

import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { Integration } from "@xone/contracts/integration"
import { Trigger } from "@xone/contracts/trigger"
import { SQL } from "bun"

import { Revision } from "../revision"
import { TriggerStore } from "../trigger-store"
import type { Store, TriggerRecord } from "../trigger-store"

const STEPS = [
  `CREATE TABLE trigger (
      id           TEXT COLLATE "C" PRIMARY KEY,
      agent_id     TEXT COLLATE "C" NOT NULL,
      kind         TEXT NOT NULL CHECK (kind IN ('cron', 'webhook')),
      enabled      BOOLEAN NOT NULL DEFAULT true,
      info         JSON NOT NULL,
      secret_hash  TEXT COLLATE "C",
      next_run_at  TIMESTAMPTZ,
      last_run_at  TIMESTAMPTZ,
      revision     INTEGER NOT NULL DEFAULT 1,
      created_at   TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      updated_at   TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
    CREATE INDEX trigger_agent ON trigger (agent_id, created_at, id);
    CREATE INDEX trigger_due ON trigger (next_run_at) WHERE kind = 'cron' AND enabled;

    CREATE TABLE agent_api_key (
      id           TEXT COLLATE "C" PRIMARY KEY,
      agent_id     TEXT COLLATE "C" NOT NULL,
      name         TEXT NOT NULL,
      created_by   TEXT COLLATE "C" NOT NULL,
      token_hash   TEXT COLLATE "C" NOT NULL UNIQUE,
      created_at   TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      last_used_at TIMESTAMPTZ,
      revoked_at   TIMESTAMPTZ
    );
    CREATE INDEX agent_api_key_agent ON agent_api_key (agent_id, created_at DESC, id DESC);`,
  `ALTER TABLE agent_api_key
      ADD COLUMN run_as TEXT COLLATE "C",
      ADD COLUMN expires_at TIMESTAMPTZ;`,
  // Revoked bindings stay: a caller that was ever bound keeps being governed by them.
  `CREATE TABLE integration_binding (
      id           TEXT COLLATE "C" PRIMARY KEY,
      agent_id     TEXT COLLATE "C" NOT NULL,
      caller_kind  TEXT NOT NULL,
      caller_id    TEXT COLLATE "C" NOT NULL,
      info         JSON NOT NULL,
      revoked_at   TIMESTAMPTZ
    );
    CREATE UNIQUE INDEX integration_binding_live ON integration_binding (caller_kind, caller_id)
      WHERE revoked_at IS NULL;
    CREATE INDEX integration_binding_agent ON integration_binding (agent_id, id);`,
]

export const migration: Migrations.Plan = { scope: "trigger", steps: STEPS }

export async function open(url: string): Promise<Store> {
  const sql = Database.open(url)
  await Migrations.applyAll(sql, [migration]).catch(async (cause: unknown) => {
    await sql.close()
    throw cause
  })
  return { ...connect(sql), close: () => sql.close() }
}

interface TriggerRow {
  id: string
  info: string
  secret_hash: string | null
  next_run_at: Date | string | null
  last_run_at: Date | string | null
  revision: number
}

interface KeyRow {
  id: string
  agent_id: string
  name: string
  run_as: string | null
  created_by: string
  created_at: Date | string
  expires_at: Date | string | null
  last_used_at: Date | string | null
  revoked_at: Date | string | null
}

function iso(value: Date | string) {
  return new Date(value).toISOString()
}

function readTrigger(row: TriggerRow): TriggerRecord {
  return {
    trigger: Trigger.Info.parse(JSON.parse(row.info)),
    secretHash: row.secret_hash,
    nextRunAt: row.next_run_at === null ? null : iso(row.next_run_at),
    lastRunAt: row.last_run_at === null ? null : iso(row.last_run_at),
  }
}

/** `revoked_at` is the column, so revoking never rewrites the stored record. */
function readBinding(row: { info: string; revoked_at: Date | string | null }): Integration.Binding {
  return Integration.Binding.parse({
    ...JSON.parse(row.info),
    revokedAt: row.revoked_at === null ? null : iso(row.revoked_at),
  })
}

function readKey(row: KeyRow): Trigger.Key {
  return {
    id: row.id as Trigger.Key["id"],
    agentID: row.agent_id as Trigger.Key["agentID"],
    name: row.name,
    runAs: (row.run_as ?? row.created_by) as Trigger.Key["runAs"],
    createdBy: row.created_by as Trigger.Key["createdBy"],
    createdAt: iso(row.created_at),
    expiresAt: row.expires_at === null ? null : iso(row.expires_at),
    lastUsedAt: row.last_used_at === null ? null : iso(row.last_used_at),
    revokedAt: row.revoked_at === null ? null : iso(row.revoked_at),
  }
}

export function connect(sql: SQL): Store {
  const triggerColumns = sql`id, info::text AS info, secret_hash, next_run_at, last_run_at, revision::int AS revision`
  const keyColumns = sql`id, agent_id, name, run_as, created_by, created_at, expires_at, last_used_at, revoked_at`
  const currentTrigger = async (id: string): Promise<Revision.Entry<TriggerRecord> | undefined> => {
    const rows = await sql<TriggerRow[]>`SELECT ${triggerColumns} FROM trigger WHERE id = ${id}`
    return rows[0] ? { value: readTrigger(rows[0]), revision: rows[0].revision } : undefined
  }
  const listTriggers = async (agentID: string) => {
    const rows = await sql<TriggerRow[]>`SELECT ${triggerColumns}
      FROM trigger WHERE agent_id = ${agentID} ORDER BY created_at, id`
    return rows.map((row) => readTrigger(row).trigger)
  }
  const listKeys = async (agentID: string) => {
    const rows = await sql<KeyRow[]>`SELECT ${keyColumns}
      FROM agent_api_key WHERE agent_id = ${agentID} ORDER BY created_at DESC, id DESC`
    return rows.map(readKey)
  }
  return {
    list: listTriggers,
    async get(id) {
      const rows = await sql<TriggerRow[]>`SELECT ${triggerColumns} FROM trigger WHERE id = ${id}`
      return rows[0] ? readTrigger(rows[0]).trigger : undefined
    },
    record: currentTrigger,
    async create(record) {
      const { trigger } = record
      const rows: { revision: number }[] = await sql`INSERT INTO trigger
        (id, agent_id, kind, enabled, info, secret_hash, next_run_at, created_at, updated_at)
        VALUES (${trigger.id}, ${trigger.agentID}, ${trigger.kind}, ${trigger.enabled},
          ${JSON.stringify(trigger)}::text::json, ${record.secretHash}, ${record.nextRunAt}::timestamptz,
          ${trigger.createdAt}::timestamptz, ${trigger.updatedAt}::timestamptz)
        RETURNING revision::int AS revision`
      return { value: record, revision: rows[0]!.revision }
    },
    async update(record, expectedRevision) {
      const { trigger } = record
      const rows: { revision: number }[] = await sql`UPDATE trigger SET
          agent_id = ${trigger.agentID}, kind = ${trigger.kind}, enabled = ${trigger.enabled},
          info = ${JSON.stringify(trigger)}::text::json, secret_hash = ${record.secretHash},
          next_run_at = ${record.nextRunAt}::timestamptz, updated_at = ${trigger.updatedAt}::timestamptz,
          revision = revision + 1
        WHERE id = ${trigger.id} AND revision = ${expectedRevision}
        RETURNING revision::int AS revision`
      if (rows[0]) return { value: record, revision: rows[0].revision }
      throw new Revision.ConflictError(`Trigger ${trigger.id} changed while saving`, await currentTrigger(trigger.id))
    },
    async remove(id) {
      const rows: unknown[] = await sql`DELETE FROM trigger WHERE id = ${id} RETURNING id`
      return rows.length > 0
    },
    async due(now) {
      const rows = await sql<TriggerRow[]>`SELECT ${triggerColumns} FROM trigger
        WHERE kind = 'cron' AND enabled AND next_run_at IS NOT NULL AND next_run_at <= ${now}::timestamptz
        ORDER BY next_run_at, id`
      return rows.map((row) => {
        const record = readTrigger(row)
        return { trigger: record.trigger, dueAt: record.nextRunAt!, lastRunAt: record.lastRunAt ?? null }
      })
    },
    async claim(triggerID, dueAt, nextRunAt, at) {
      const rows: unknown[] = await sql`UPDATE trigger SET
          next_run_at = ${nextRunAt}::timestamptz, last_run_at = ${at}::timestamptz
        WHERE id = ${triggerID} AND kind = 'cron' AND enabled AND next_run_at = ${dueAt}::timestamptz
        RETURNING id`
      return rows.length > 0
    },
    async removeForAgent(agentID) {
      await Database.transaction(sql, async (tx) => {
        await tx`DELETE FROM trigger WHERE agent_id = ${agentID}`
        await tx`DELETE FROM agent_api_key WHERE agent_id = ${agentID}`
        await tx`DELETE FROM integration_binding WHERE agent_id = ${agentID}`
      })
    },

    async reachable(now) {
      const triggers: { agent_id: string }[] = await sql`SELECT DISTINCT agent_id FROM trigger WHERE enabled`
      const keys: { agent_id: string }[] = await sql`SELECT DISTINCT agent_id FROM agent_api_key
        WHERE revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ${now}::timestamptz)`
      return { triggers: triggers.map((row) => row.agent_id), keys: keys.map((row) => row.agent_id) }
    },
    listKeys,
    async getKey(id) {
      const rows = await sql<KeyRow[]>`SELECT ${keyColumns} FROM agent_api_key WHERE id = ${id}`
      return rows[0] ? readKey(rows[0]) : undefined
    },
    async createKey(key, tokenHash) {
      await sql`INSERT INTO agent_api_key
        (id, agent_id, name, run_as, created_by, token_hash, created_at, expires_at, last_used_at, revoked_at)
        VALUES (${key.id}, ${key.agentID}, ${key.name}, ${key.runAs}, ${key.createdBy}, ${tokenHash},
          ${key.createdAt}::timestamptz, ${key.expiresAt}::timestamptz,
          ${key.lastUsedAt}::timestamptz, ${key.revokedAt}::timestamptz)`
      return key
    },
    async keyByHash(tokenHash) {
      const rows = await sql<KeyRow[]>`SELECT ${keyColumns} FROM agent_api_key WHERE token_hash = ${tokenHash}`
      return rows[0] ? readKey(rows[0]) : undefined
    },
    async revokeKey(agentID, keyID, at) {
      const rows = await sql<KeyRow[]>`UPDATE agent_api_key
        SET revoked_at = COALESCE(revoked_at, ${at}::timestamptz)
        WHERE id = ${keyID} AND agent_id = ${agentID}
        RETURNING ${keyColumns}`
      return rows[0] ? readKey(rows[0]) : undefined
    },
    async touchKey(id, at) {
      await sql`UPDATE agent_api_key SET last_used_at = ${at}::timestamptz
        WHERE id = ${id} AND revoked_at IS NULL`
    },
    async listBindings(agentID) {
      const rows = await sql<{ info: string; revoked_at: Date | null }[]>`SELECT info::text AS info, revoked_at
        FROM integration_binding WHERE agent_id = ${agentID} ORDER BY id DESC`
      return rows.map(readBinding)
    },
    async bindingOf(caller) {
      const rows = await sql<{ info: string; revoked_at: Date | null }[]>`SELECT info::text AS info, revoked_at
        FROM integration_binding WHERE caller_kind = ${caller.kind} AND caller_id = ${TriggerStore.callerID(caller)}
        ORDER BY (revoked_at IS NULL) DESC, id DESC LIMIT 1`
      return rows[0] && readBinding(rows[0])
    },
    async createBinding(binding) {
      const rows: unknown[] = await sql`INSERT INTO integration_binding
        (id, agent_id, caller_kind, caller_id, info, revoked_at)
        VALUES (${binding.id}, ${binding.agentID}, ${binding.caller.kind}, ${TriggerStore.callerID(binding.caller)},
          ${JSON.stringify(binding)}::text::json, ${binding.revokedAt}::timestamptz)
        ON CONFLICT (caller_kind, caller_id) WHERE revoked_at IS NULL DO NOTHING
        RETURNING id`
      return rows.length > 0
    },
    async revokeBinding(agentID, bindingID, at) {
      const rows = await sql<{ info: string; revoked_at: Date | null }[]>`UPDATE integration_binding
        SET revoked_at = COALESCE(revoked_at, ${at}::timestamptz)
        WHERE id = ${bindingID} AND agent_id = ${agentID}
        RETURNING info::text AS info, revoked_at`
      return rows[0] && readBinding(rows[0])
    },
    close: async () => {},
  }
}
