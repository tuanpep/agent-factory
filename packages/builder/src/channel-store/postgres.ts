export * as PostgresChannelStore from "./postgres"

import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { SQL } from "bun"

import { ChannelStore } from "../channel-store"
import type { ActionRecord, BindingRecord, DeliveryRecord, EventRecord, SenderRecord, Store } from "../channel-store"
import type { ThreadRecord } from "../channel-store"

const STEPS = [
  `CREATE TABLE channel_binding (
      id           TEXT COLLATE "C" PRIMARY KEY,
      data         JSON NOT NULL,
      disabled_at  TIMESTAMPTZ
    );
    CREATE TABLE channel_sender (
      binding_id   TEXT COLLATE "C" NOT NULL,
      sender_id    TEXT COLLATE "C" NOT NULL,
      data         JSON NOT NULL,
      PRIMARY KEY (binding_id, sender_id)
    );
    CREATE TABLE channel_event (
      binding_id   TEXT COLLATE "C" NOT NULL,
      workspace_id TEXT COLLATE "C" NOT NULL,
      event_id     TEXT COLLATE "C" NOT NULL,
      state        TEXT NOT NULL CHECK (state IN ('received', 'dispatched', 'done')),
      received_at  TIMESTAMPTZ NOT NULL,
      data         JSON NOT NULL,
      PRIMARY KEY (binding_id, workspace_id, event_id)
    );
    CREATE INDEX channel_event_open ON channel_event (received_at) WHERE state <> 'done';
    CREATE TABLE channel_thread (
      binding_id   TEXT COLLATE "C" NOT NULL,
      workspace_id TEXT COLLATE "C" NOT NULL,
      thread_id    TEXT COLLATE "C" NOT NULL,
      data         JSON NOT NULL,
      PRIMARY KEY (binding_id, workspace_id, thread_id)
    );
    CREATE TABLE channel_action (
      id           TEXT COLLATE "C" PRIMARY KEY,
      binding_id   TEXT COLLATE "C" NOT NULL,
      wait_id      TEXT COLLATE "C" NOT NULL,
      attempt      INTEGER NOT NULL,
      intent       TEXT NOT NULL,
      data         JSON NOT NULL,
      used_at      TIMESTAMPTZ,
      UNIQUE (binding_id, wait_id, attempt, intent)
    );
    CREATE TABLE channel_delivery (
      id           TEXT COLLATE "C" PRIMARY KEY,
      binding_id   TEXT COLLATE "C" NOT NULL,
      run_id       TEXT COLLATE "C" NOT NULL,
      identity     TEXT COLLATE "C" NOT NULL,
      state        TEXT NOT NULL CHECK (state IN ('pending', 'sending', 'unconfirmed', 'delivered', 'failed')),
      next_at      TIMESTAMPTZ NOT NULL,
      revision     INTEGER NOT NULL,
      data         JSON NOT NULL,
      UNIQUE (binding_id, run_id, identity)
    );
    CREATE INDEX channel_delivery_due ON channel_delivery (next_at) WHERE state NOT IN ('delivered', 'failed');`,
]

export const migration: Migrations.Plan = { scope: "channel", steps: STEPS }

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

interface BindingRow extends Row {
  disabled_at: Date | string | null
}

/** `disabled_at` is the column, so disabling never rewrites the stored record. */
function readBinding(row: BindingRow): BindingRecord {
  const record = JSON.parse(row.data) as BindingRecord
  const disabledAt = row.disabled_at === null ? null : new Date(row.disabled_at).toISOString()
  return { ...record, binding: { ...record.binding, disabledAt } }
}

/** `used_at` is the column, so using an action is one conditional write. */
function readAction(row: Row & { used_at: Date | string | null }): ActionRecord {
  const usedAt = row.used_at === null ? null : new Date(row.used_at).toISOString()
  return { ...(JSON.parse(row.data) as ActionRecord), usedAt }
}

const read = <T>(row: Row): T => JSON.parse(row.data) as T

export function connect(sql: SQL): Store {
  const json = (value: unknown) => JSON.stringify(value)
  return {
    async createBinding(record) {
      await sql`INSERT INTO channel_binding (id, data, disabled_at) VALUES (${record.binding.id},
        ${json(record)}::text::json, ${record.binding.disabledAt}::timestamptz)`
    },
    async binding(id) {
      const rows: BindingRow[] = await sql`SELECT data::text AS data, disabled_at FROM channel_binding WHERE id = ${id}`
      return rows[0] && readBinding(rows[0])
    },
    async listBindings() {
      const rows: BindingRow[] = await sql`SELECT data::text AS data, disabled_at FROM channel_binding ORDER BY id`
      return rows.map(readBinding)
    },
    async setDisabled(id, disabledAt) {
      const rows: BindingRow[] = await sql`UPDATE channel_binding
        SET disabled_at = CASE WHEN ${disabledAt}::timestamptz IS NULL THEN NULL
          ELSE COALESCE(disabled_at, ${disabledAt}::timestamptz) END
        WHERE id = ${id} RETURNING data::text AS data, disabled_at`
      return rows[0] && readBinding(rows[0])
    },
    replaceSecrets: (id, expected, next) =>
      Database.transaction(sql, async (tx) => {
        const rows: Row[] = await tx`SELECT data::text AS data FROM channel_binding WHERE id = ${id} FOR UPDATE`
        const stored = rows[0] && read<BindingRecord>(rows[0])
        if (!stored || !ChannelStore.sameSecrets(stored, expected)) return false
        await tx`UPDATE channel_binding
          SET data = ${json({ ...stored, inbound: next.inbound, outbound: next.outbound })}::text::json WHERE id = ${id}`
        return true
      }),

    async addSender(sender) {
      const rows: unknown[] = await sql`INSERT INTO channel_sender (binding_id, sender_id, data)
        VALUES (${sender.bindingID}, ${sender.senderID}, ${json(sender)}::text::json)
        ON CONFLICT DO NOTHING RETURNING sender_id`
      return rows.length > 0
    },
    async sender(bindingID, senderID) {
      const rows: Row[] = await sql`SELECT data::text AS data FROM channel_sender
        WHERE binding_id = ${bindingID} AND sender_id = ${senderID}`
      return rows[0] && read<SenderRecord>(rows[0])
    },
    async listSenders(bindingID) {
      const rows: Row[] = await sql`SELECT data::text AS data FROM channel_sender
        WHERE binding_id = ${bindingID} ORDER BY sender_id`
      return rows.map((row) => read<SenderRecord>(row))
    },
    async removeSender(bindingID, senderID) {
      const rows: unknown[] = await sql`DELETE FROM channel_sender
        WHERE binding_id = ${bindingID} AND sender_id = ${senderID} RETURNING sender_id`
      return rows.length > 0
    },

    async claimEvent(event) {
      const inserted: unknown[] = await sql`INSERT INTO channel_event
        (binding_id, workspace_id, event_id, state, received_at, data)
        VALUES (${event.bindingID}, ${event.workspaceID}, ${event.eventID}, ${event.state},
          ${event.receivedAt}::timestamptz, ${json(event)}::text::json)
        ON CONFLICT DO NOTHING RETURNING event_id`
      if (inserted.length) return { created: true, event }
      const rows: Row[] = await sql`SELECT data::text AS data FROM channel_event WHERE binding_id = ${event.bindingID}
        AND workspace_id = ${event.workspaceID} AND event_id = ${event.eventID}`
      return { created: false, event: read<EventRecord>(rows[0]!) }
    },
    async event(key) {
      const rows: Row[] = await sql`SELECT data::text AS data FROM channel_event WHERE binding_id = ${key.bindingID}
        AND workspace_id = ${key.workspaceID} AND event_id = ${key.eventID}`
      return rows[0] && read<EventRecord>(rows[0])
    },
    async saveEvent(event) {
      await sql`UPDATE channel_event SET state = ${event.state}, data = ${json(event)}::text::json
        WHERE binding_id = ${event.bindingID} AND workspace_id = ${event.workspaceID}
          AND event_id = ${event.eventID} AND state <> 'done'`
    },
    async openEvents() {
      const rows: Row[] = await sql`SELECT data::text AS data FROM channel_event
        WHERE state <> 'done' ORDER BY received_at, event_id`
      return rows.map((row) => read<EventRecord>(row))
    },

    async claimThread(thread) {
      await sql`INSERT INTO channel_thread (binding_id, workspace_id, thread_id, data)
        VALUES (${thread.bindingID}, ${thread.workspaceID}, ${thread.threadID}, ${json(thread)}::text::json)
        ON CONFLICT DO NOTHING`
      const rows: Row[] = await sql`SELECT data::text AS data FROM channel_thread
        WHERE binding_id = ${thread.bindingID} AND workspace_id = ${thread.workspaceID}
          AND thread_id = ${thread.threadID}`
      return read<ThreadRecord>(rows[0]!)
    },
    async thread(bindingID, workspaceID, threadID) {
      const rows: Row[] = await sql`SELECT data::text AS data FROM channel_thread
        WHERE binding_id = ${bindingID} AND workspace_id = ${workspaceID} AND thread_id = ${threadID}`
      return rows[0] && read<ThreadRecord>(rows[0])
    },

    async claimAction(action) {
      await sql`INSERT INTO channel_action (id, binding_id, wait_id, attempt, intent, data, used_at)
        VALUES (${action.id}, ${action.bindingID}, ${action.waitID}, ${action.attempt}, ${action.intent},
          ${json(action)}::text::json, ${action.usedAt}::timestamptz)
        ON CONFLICT (binding_id, wait_id, attempt, intent) DO NOTHING`
      const rows: (Row & { used_at: Date | null })[] = await sql`SELECT data::text AS data, used_at FROM channel_action
        WHERE binding_id = ${action.bindingID} AND wait_id = ${action.waitID} AND attempt = ${action.attempt}
          AND intent = ${action.intent}`
      return readAction(rows[0]!)
    },
    async action(id) {
      const rows: (Row & { used_at: Date | null })[] =
        await sql`SELECT data::text AS data, used_at FROM channel_action WHERE id = ${id}`
      return rows[0] && readAction(rows[0])
    },
    async useAction(id, at) {
      const rows: unknown[] = await sql`UPDATE channel_action SET used_at = ${at}::timestamptz
        WHERE id = ${id} AND used_at IS NULL RETURNING id`
      return rows.length > 0
    },

    async enqueue(delivery) {
      await sql`INSERT INTO channel_delivery (id, binding_id, run_id, identity, state, next_at, revision, data)
        VALUES (${delivery.id}, ${delivery.bindingID}, ${delivery.runID}, ${delivery.identity}, ${delivery.state},
          ${delivery.nextAt}::timestamptz, ${delivery.revision}, ${json(delivery)}::text::json)
        ON CONFLICT (binding_id, run_id, identity) DO NOTHING`
    },
    async due(now) {
      const rows: Row[] = await sql`SELECT data::text AS data FROM channel_delivery
        WHERE state NOT IN ('delivered', 'failed') AND next_at <= ${now}::timestamptz ORDER BY id`
      return rows.map((row) => read<DeliveryRecord>(row))
    },
    async deliveries(bindingID) {
      const rows: Row[] = await sql`SELECT data::text AS data FROM channel_delivery
        WHERE binding_id = ${bindingID} ORDER BY id`
      return rows.map((row) => read<DeliveryRecord>(row))
    },
    async saveDelivery(delivery) {
      const next = { ...delivery, revision: delivery.revision + 1 }
      const rows: unknown[] = await sql`UPDATE channel_delivery SET state = ${next.state},
          next_at = ${next.nextAt}::timestamptz, revision = ${next.revision}, data = ${json(next)}::text::json
        WHERE id = ${delivery.id} AND revision = ${delivery.revision} RETURNING id`
      return rows.length ? next : undefined
    },
    close: async () => {},
  }
}
