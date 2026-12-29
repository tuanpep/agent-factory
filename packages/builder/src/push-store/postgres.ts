export * as PostgresPushStore from "./postgres"

import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { SQL } from "bun"

import { PushStore } from "../push-store"
import type { ConfigRecord, DeliveryRecord, Store } from "../push-store"

const STEPS = [
  `CREATE TABLE push_config (
      task_id      TEXT COLLATE "C" NOT NULL,
      id           TEXT COLLATE "C" NOT NULL,
      created_at   TIMESTAMPTZ NOT NULL,
      data         JSON NOT NULL,
      PRIMARY KEY (task_id, id)
    );
    CREATE TABLE push_delivery (
      id           TEXT COLLATE "C" PRIMARY KEY,
      task_id      TEXT COLLATE "C" NOT NULL,
      config_id    TEXT COLLATE "C" NOT NULL,
      identity     TEXT COLLATE "C" NOT NULL,
      final        BOOLEAN NOT NULL,
      state        TEXT NOT NULL CHECK (state IN ('pending', 'delivered', 'failed', 'superseded')),
      next_at      TIMESTAMPTZ NOT NULL,
      revision     INTEGER NOT NULL,
      data         JSON NOT NULL,
      UNIQUE (task_id, config_id, identity),
      FOREIGN KEY (task_id, config_id) REFERENCES push_config (task_id, id) ON DELETE CASCADE
    );
    CREATE INDEX push_delivery_due ON push_delivery (next_at) WHERE state = 'pending';`,
]

export const migration: Migrations.Plan = { scope: "push", steps: STEPS }

export async function open(url: string): Promise<Store> {
  const sql = Database.open(url)
  await Migrations.applyAll(sql, [migration]).catch(async (cause: unknown) => {
    await sql.close()
    throw cause
  })
  return { ...connect(sql), close: () => sql.close() }
}

interface Row {
  data: string
}

const read = <T>(row: Row): T => JSON.parse(row.data) as T

export function connect(sql: SQL): Store {
  const json = (value: unknown) => JSON.stringify(value)
  return {
    putConfig: (record, limit) =>
      Database.transaction(sql, async (tx) => {
        // Counting and inserting must not interleave with another new setting of the same task.
        await tx`SELECT pg_advisory_xact_lock(hashtext('xone.push'), hashtext(${record.taskID}))`
        const others: { total: number }[] = await tx`SELECT count(*)::int AS total FROM push_config
          WHERE task_id = ${record.taskID} AND id <> ${record.id}`
        const existing: unknown[] = await tx`SELECT id FROM push_config
          WHERE task_id = ${record.taskID} AND id = ${record.id}`
        if (!existing.length && others[0]!.total >= limit) return false
        await tx`INSERT INTO push_config (task_id, id, created_at, data)
          VALUES (${record.taskID}, ${record.id}, ${record.createdAt}::timestamptz, ${json(record)}::text::json)
          ON CONFLICT (task_id, id) DO UPDATE SET created_at = EXCLUDED.created_at, data = EXCLUDED.data`
        return true
      }),
    async config(taskID, id) {
      const rows: Row[] = await sql`SELECT data::text AS data FROM push_config WHERE task_id = ${taskID} AND id = ${id}`
      return rows[0] && read<ConfigRecord>(rows[0])
    },
    async configs(taskID) {
      const rows: Row[] = await sql`SELECT data::text AS data FROM push_config WHERE task_id = ${taskID}
        ORDER BY created_at, id`
      return rows.map((row) => read<ConfigRecord>(row))
    },
    async sealedConfigs() {
      const rows: Row[] = await sql`SELECT data::text AS data FROM push_config WHERE data ->> 'sealed' IS NOT NULL`
      return rows.map((row) => read<ConfigRecord>(row))
    },
    async removeConfig(taskID, id) {
      await sql`DELETE FROM push_config WHERE task_id = ${taskID} AND id = ${id}`
    },
    async removeTask(taskID) {
      await sql`DELETE FROM push_config WHERE task_id = ${taskID}`
    },
    replaceSealed: (taskID, id, expected, next) =>
      Database.transaction(sql, async (tx) => {
        const rows: Row[] = await tx`SELECT data::text AS data FROM push_config
          WHERE task_id = ${taskID} AND id = ${id} FOR UPDATE`
        const stored = rows[0] && read<ConfigRecord>(rows[0])
        if (!stored || !PushStore.sameSealed(stored.sealed, expected)) return false
        await tx`UPDATE push_config SET data = ${json({ ...stored, sealed: next })}::text::json
          WHERE task_id = ${taskID} AND id = ${id}`
        return true
      }),

    enqueue: (delivery) =>
      Database.transaction(sql, async (tx) => {
        // Locking the setting serializes enqueues for it, so nothing is queued after a final delivery.
        const config: unknown[] = await tx`SELECT id FROM push_config
          WHERE task_id = ${delivery.taskID} AND id = ${delivery.configID} FOR UPDATE`
        if (!config.length) return
        const taken: unknown[] = await tx`SELECT id FROM push_delivery
          WHERE task_id = ${delivery.taskID} AND config_id = ${delivery.configID}
            AND (final OR identity = ${delivery.identity}) LIMIT 1`
        if (taken.length) return
        const pending: Row[] = await tx`SELECT data::text AS data FROM push_delivery
          WHERE task_id = ${delivery.taskID} AND config_id = ${delivery.configID} AND state = 'pending' FOR UPDATE`
        for (const entry of pending.map((row) => read<DeliveryRecord>(row))) {
          const next: DeliveryRecord = { ...entry, state: "superseded", revision: entry.revision + 1 }
          await tx`UPDATE push_delivery SET state = ${next.state}, revision = ${next.revision},
              data = ${json(next)}::text::json WHERE id = ${entry.id}`
        }
        await tx`INSERT INTO push_delivery
          (id, task_id, config_id, identity, final, state, next_at, revision, data)
          VALUES (${delivery.id}, ${delivery.taskID}, ${delivery.configID}, ${delivery.identity}, ${delivery.final},
            ${delivery.state}, ${delivery.nextAt}::timestamptz, ${delivery.revision}, ${json(delivery)}::text::json)`
      }),
    async due(now, limit) {
      const rows: Row[] = await sql`SELECT data::text AS data FROM push_delivery
        WHERE state = 'pending' AND next_at <= ${now}::timestamptz ORDER BY next_at, id LIMIT ${limit}`
      return rows.map((row) => read<DeliveryRecord>(row))
    },
    async deliveries(taskID) {
      const rows: Row[] = await sql`SELECT data::text AS data FROM push_delivery WHERE task_id = ${taskID} ORDER BY id`
      return rows.map((row) => read<DeliveryRecord>(row))
    },
    async saveDelivery(delivery) {
      const next = { ...delivery, revision: delivery.revision + 1 }
      const rows: unknown[] = await sql`UPDATE push_delivery SET state = ${next.state},
          next_at = ${next.nextAt}::timestamptz, revision = ${next.revision}, data = ${json(next)}::text::json
        WHERE id = ${delivery.id} AND revision = ${delivery.revision} RETURNING id`
      return rows.length ? next : undefined
    },
    async watched() {
      const rows: { task_id: string }[] = await sql`SELECT DISTINCT c.task_id FROM push_config c
        WHERE NOT EXISTS (SELECT 1 FROM push_delivery d
          WHERE d.task_id = c.task_id AND d.config_id = c.id AND d.final)`
      return rows.map((row) => row.task_id)
    },
    async prune() {
      await sql`DELETE FROM push_config c WHERE EXISTS (SELECT 1 FROM push_delivery d
        WHERE d.task_id = c.task_id AND d.config_id = c.id AND d.final AND d.state IN ('delivered', 'failed'))`
    },
    close: async () => {},
  }
}
