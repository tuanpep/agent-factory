export * as PostgresStore from "./postgres"

import { Event } from "@xone/contracts/event"
import { Permission } from "@xone/contracts/permission"
import { Run } from "@xone/contracts/run"
import { Session } from "@xone/contracts/session"
import type { TaskList } from "@xone/contracts/task-list"
import { Wait } from "@xone/contracts/wait"
import { SQL } from "bun"

import type { Loop } from "../loop"
import type { Model } from "../model"
import { Store } from "../store"
import { Wait as Waits } from "../wait"
import { z } from "zod"

import { Database } from "./database"
import { Migrations } from "./migrations"

/**
 * `run.info` as generated columns can parse it: reading a field fails on a NUL or lone surrogate escape anywhere in the
 * document. Escaped backslashes are dropped first, so only real escapes match. No looked-up field holds either.
 */
const clean = (column: string) =>
  String.raw`(regexp_replace(replace(${column}::text, '\\', ''), '\\u(0000|[dD][89a-fA-F][0-9a-fA-F]{2})', '', 'g')::json)`
const INFO = clean("info")

/** One run's own spend: what its checkpoint holds while it runs, and then its usage less its children's. */
const OWN_COST = `CASE WHEN r.status = 'running'
  THEN COALESCE((SELECT (${clean("c.snapshot")}->'usage'->>'cost')::float8 FROM run_checkpoint c WHERE c.run_id = r.id), 0)
  ELSE GREATEST(0, r.cost - COALESCE((SELECT sum(k.cost) FROM run k WHERE k.parent_run_id = r.id), 0)) END`

/**
 * Model and tool text is JSON, not JSONB: JSONB refuses `\u0000`, which a fetched page or a file can hold. IDs sort by
 * creation, and only byte order (`COLLATE "C"`) keeps that whatever the database's locale.
 */
const STEPS = [
  `CREATE TABLE session (
     id          TEXT COLLATE "C" PRIMARY KEY,
     agent_id    TEXT NOT NULL,
     agent       TEXT NOT NULL,
      title       TEXT NOT NULL,
     last_run_id TEXT,
     created_at  TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
     updated_at  TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
   );
   CREATE INDEX session_updated ON session (updated_at DESC, id DESC);

   CREATE TABLE run (
     id         TEXT COLLATE "C" PRIMARY KEY,
     owner      TEXT NOT NULL,
     session_id TEXT REFERENCES session (id),
     status     TEXT NOT NULL,
     last_seq   INTEGER NOT NULL DEFAULT 0,
     info       JSON NOT NULL,
     messages   JSON
   );
   CREATE INDEX run_session ON run (session_id, id) WHERE session_id IS NOT NULL;
   CREATE INDEX run_running ON run (owner) WHERE status = 'running';

   CREATE TABLE run_event (
     run_id TEXT COLLATE "C" NOT NULL REFERENCES run (id) ON DELETE CASCADE,
     seq    INTEGER NOT NULL,
     type   TEXT NOT NULL,
     time   TEXT NOT NULL,
     data   JSON NOT NULL,
     PRIMARY KEY (run_id, seq)
   );

   CREATE TABLE run_checkpoint (
     run_id   TEXT COLLATE "C" PRIMARY KEY REFERENCES run (id) ON DELETE CASCADE,
     snapshot JSON NOT NULL
   );

   CREATE TABLE process (owner TEXT PRIMARY KEY, seen_at BIGINT NOT NULL);

   CREATE TABLE permission_rule (
     position BIGINT GENERATED ALWAYS AS IDENTITY,
     id       TEXT PRIMARY KEY,
     rule     JSON NOT NULL
    );`,
  `ALTER TABLE session ADD COLUMN pinned BOOLEAN NOT NULL DEFAULT FALSE;
   ALTER TABLE session ADD COLUMN archived BOOLEAN NOT NULL DEFAULT FALSE;
   CREATE INDEX session_listing ON session (archived, pinned DESC, updated_at DESC, id DESC);`,
  `ALTER TABLE session ADD COLUMN user_id TEXT;
   CREATE INDEX session_owner ON session (user_id);`,
  `ALTER TABLE run ADD COLUMN parts JSON;`,
  // A session pins its resolved agent version and policy versions at its first run.
  `ALTER TABLE session ADD COLUMN agent_version INTEGER CHECK (agent_version IS NULL OR agent_version >= 1);
   ALTER TABLE session ADD COLUMN policy_pins JSON;`,
  // Marks a run another process took over, whose first process may still try to add events to it.
  `ALTER TABLE run ADD COLUMN adopted BOOLEAN NOT NULL DEFAULT FALSE;`,
  // One record per logical write, so a restart knows what may already have been sent.
  `CREATE TABLE run_write (
     id     TEXT COLLATE "C" PRIMARY KEY,
     run_id TEXT COLLATE "C" NOT NULL REFERENCES run (id) ON DELETE CASCADE,
     scope  TEXT NOT NULL,
     tool   TEXT NOT NULL,
     state  TEXT NOT NULL,
     data   JSON NOT NULL
   );
   CREATE INDEX run_write_run ON run_write (run_id, id);
   CREATE INDEX run_write_scope ON run_write (scope, tool);`,
  // Pending requests, so a restart can find them and only one reply is ever accepted.
  `CREATE TABLE run_wait (
     id     TEXT COLLATE "C" PRIMARY KEY,
     run_id TEXT COLLATE "C" NOT NULL REFERENCES run (id) ON DELETE CASCADE,
     status TEXT NOT NULL,
     data   JSON NOT NULL
   );
   CREATE INDEX run_wait_run ON run_wait (run_id, id);
   CREATE INDEX run_wait_pending ON run_wait (id) WHERE status = 'pending';`,
  // What each integration request identity was bound to. No reference to the run: a deleted run is never run again.
  `CREATE TABLE run_request (
     caller     TEXT COLLATE "C" NOT NULL,
     request_id TEXT COLLATE "C" NOT NULL,
     digest     TEXT NOT NULL,
     run_id     TEXT COLLATE "C" NOT NULL,
     PRIMARY KEY (caller, request_id)
   );
   CREATE INDEX run_request_digest ON run_request (caller, digest, run_id);`,
  // Lookup fields as columns, so lists page over an index instead of reading `info`.
  `ALTER TABLE run
     ADD COLUMN user_id TEXT COLLATE "C" GENERATED ALWAYS AS (${INFO}->>'userID') STORED,
     ADD COLUMN agent_id TEXT COLLATE "C" GENERATED ALWAYS AS (${INFO}->>'agentID') STORED,
     ADD COLUMN parent_run_id TEXT COLLATE "C" GENERATED ALWAYS AS (${INFO}->>'parentRunID') STORED,
     ADD COLUMN trigger_id TEXT COLLATE "C" GENERATED ALWAYS AS (${INFO}->>'triggerID') STORED,
     ADD COLUMN key_id TEXT COLLATE "C" GENERATED ALWAYS AS (
       CASE WHEN ${INFO}->'origin'->>'kind' = 'agent_key' THEN ${INFO}->'origin'->>'keyID' END
     ) STORED,
     ADD COLUMN spent_at TEXT COLLATE "C" GENERATED ALWAYS AS (
       COALESCE(${INFO}->>'finishedAt', ${INFO}->>'createdAt')
     ) STORED;
   CREATE INDEX run_user ON run (user_id, id);
   CREATE INDEX run_user_status ON run (user_id, status, id);
   CREATE INDEX run_status ON run (status, id);
   CREATE INDEX run_agent ON run (agent_id, id);
   CREATE INDEX run_history ON run (id) WHERE session_id IS NULL AND parent_run_id IS NULL;
   CREATE INDEX run_user_history ON run (user_id, id) WHERE session_id IS NULL AND parent_run_id IS NULL;
   CREATE INDEX run_key ON run (key_id, id) WHERE key_id IS NOT NULL;
   CREATE INDEX run_parent ON run (parent_run_id, id) WHERE parent_run_id IS NOT NULL;
   CREATE INDEX run_trigger ON run (trigger_id) WHERE status = 'running' AND trigger_id IS NOT NULL;
   CREATE INDEX run_user_spent ON run (user_id, spent_at);
   CREATE INDEX run_agent_spent ON run (agent_id, spent_at);`,
  // Where a branched session came from, and the tools it asks about before writing with them again.
  `ALTER TABLE session ADD COLUMN branch JSON;`,
  // What another process asks of a run's owner, kept until the owner acts on it.
  `ALTER TABLE run ADD COLUMN cancel_requested BOOLEAN NOT NULL DEFAULT FALSE;
   CREATE TABLE run_message (
     position BIGINT GENERATED ALWAYS AS IDENTITY,
     run_id   TEXT COLLATE "C" NOT NULL REFERENCES run (id) ON DELETE CASCADE,
     content  JSON NOT NULL,
     PRIMARY KEY (run_id, position)
   );`,
  // The thread and run IDs a client chose (AG-UI), beside ours. A client run has no reference to its run: a deleted run
  // is never run again.
  `CREATE TABLE client_thread (
     caller     TEXT COLLATE "C" NOT NULL,
     thread_id  TEXT COLLATE "C" NOT NULL,
     session_id TEXT COLLATE "C" NOT NULL REFERENCES session (id) ON DELETE CASCADE,
     PRIMARY KEY (caller, thread_id)
   );
   CREATE INDEX client_thread_session ON client_thread (session_id);
   CREATE TABLE client_run (
     position      BIGINT GENERATED ALWAYS AS IDENTITY,
     caller        TEXT COLLATE "C" NOT NULL,
     thread_id     TEXT COLLATE "C" NOT NULL,
     client_run_id TEXT COLLATE "C" NOT NULL,
     run_id        TEXT COLLATE "C" NOT NULL,
     after_seq     INTEGER NOT NULL,
     digest        TEXT NOT NULL,
     PRIMARY KEY (caller, thread_id, client_run_id)
   );`,
  // Long tool results, kept for the agent to read in pages. `chars` is what counts toward a run's limit.
  `CREATE TABLE run_result (
     id     TEXT COLLATE "C" PRIMARY KEY,
     run_id TEXT COLLATE "C" NOT NULL REFERENCES run (id) ON DELETE CASCADE,
     chars  INTEGER NOT NULL,
     data   JSON NOT NULL
   );
   CREATE INDEX run_result_run ON run_result (run_id, id);`,
  // Whether a session, or a message waiting for a run, took untrusted input.
  `ALTER TABLE session ADD COLUMN tainted BOOLEAN NOT NULL DEFAULT FALSE;
   ALTER TABLE run_message ADD COLUMN tainted BOOLEAN NOT NULL DEFAULT FALSE;`,
  // A session's task list, one row once something was saved.
  `CREATE TABLE session_task_list (
     session_id TEXT COLLATE "C" PRIMARY KEY REFERENCES session (id) ON DELETE CASCADE,
     revision   INTEGER NOT NULL,
     data       JSON NOT NULL
   );`,
  // Set when a run is about to complete, so no message is accepted that it would not read.
  `ALTER TABLE run ADD COLUMN sealed BOOLEAN NOT NULL DEFAULT FALSE;`,
  // What a run and its children cost, so spending limits sum it without reading every run.
  `ALTER TABLE run ADD COLUMN cost DOUBLE PRECISION
     GENERATED ALWAYS AS (COALESCE((${INFO}->'usage'->>'cost')::float8, 0)) STORED;
   CREATE INDEX run_spent ON run (spent_at);`,
  // Money spent outside any run.
  `CREATE TABLE spend_charge (
     user_id  TEXT COLLATE "C" NOT NULL,
     cost     DOUBLE PRECISION NOT NULL,
     spent_at TIMESTAMPTZ NOT NULL
   );
   CREATE INDEX spend_charge_spent ON spend_charge (spent_at);`,
]

/** The `NOTIFY` channel of run signals. Payloads must stay under PostgreSQL's 8000 bytes. */
const CHANNEL = "xone_run"
const PAYLOAD_LIMIT = 7999

export const migration: Migrations.Plan = { scope: "run", steps: STEPS }

/** Runs, their events, checkpoints, sessions, leases and saved approvals. Brings its tables up to date first. */
export async function open(url: string): Promise<Store.Store> {
  const sql = Database.open(url)
  await Migrations.applyAll(sql, [migration]).catch(async (cause: unknown) => {
    await sql.close()
    throw cause
  })
  return { ...connect(sql), close: () => sql.close() }
}

/** Borrows a migrated pool; the caller is responsible for closing it. */
/** Binds a request identity to a run in the transaction that stores the run or its queued message. */
async function bindRequest(tx: SQL, request: Store.RequestInput, runID: string) {
  const bound: unknown[] = await tx`INSERT INTO run_request (caller, request_id, digest, run_id)
    VALUES (${request.caller}, ${request.id}, ${request.digest}, ${runID})
    ON CONFLICT DO NOTHING RETURNING run_id`
  if (!bound.length) throw new Store.DuplicateRequestError("This request ID is already bound to a run")
}

/** False when the caller's thread already uses the client run ID. */
async function insertClientRun(sql: SQL, input: Store.ClientRun) {
  const bound: unknown[] = await sql`INSERT INTO client_run
    (caller, thread_id, client_run_id, run_id, after_seq, digest)
    VALUES (${input.caller}, ${input.threadID}, ${input.clientRunID}, ${input.runID}, ${input.after}, ${input.digest})
    ON CONFLICT DO NOTHING RETURNING run_id`
  return bound.length === 1
}

/** Binds the client run that starts a run, in the same transaction. */
async function bindClient(tx: SQL, input: Store.CreateInput) {
  if (input.client && !(await insertClientRun(tx, { ...input.client, runID: input.id })))
    throw new Store.DuplicateRequestError("This run ID is already bound to a run")
}

/** Deletes the matching runs and what they delegated. Refused while any of them is running. */
async function deleteRuns(tx: SQL, roots: SQL.Query<unknown>) {
  const doomed: { id: string; status: string }[] = await tx`WITH RECURSIVE doomed AS (
      SELECT id, status FROM run WHERE ${roots}
      UNION
      SELECT r.id, r.status FROM run r JOIN doomed d ON r.parent_run_id = d.id
    ) SELECT id, status FROM doomed ORDER BY id`
  const active = doomed.filter((row) => row.status === "running")
  if (active.length) throw new Store.SessionActiveError(active.map((row) => row.id))
  await tx`DELETE FROM run
    WHERE id IN (SELECT jsonb_array_elements_text(${JSON.stringify(doomed.map((row) => row.id))}::text::jsonb))`
  return doomed.length > 0
}

export function connect(sql: SQL): Store.Store {
  return {
    async create(input) {
      const info = Store.initial(input)
      const request = input.request
      if (!request && !input.client) {
        await insertRun(sql, input, info)
        return info
      }
      // A concurrent insert of the same identity waits here for the first to commit, then inserts nothing.
      await sql.begin(async (tx) => {
        if (request) await bindRequest(tx, request, input.id)
        await bindClient(tx, input)
        await insertRun(tx, input, info)
      })
      return info
    },
    async thread(caller, threadID) {
      const rows: { session_id: string }[] = await sql`SELECT session_id FROM client_thread
        WHERE caller = ${caller} AND thread_id = ${threadID}`
      return rows[0]?.session_id
    },
    async bindThread(caller, threadID, sessionID) {
      // The no-op update makes a taken thread answer with its row, also when its insert has not committed yet.
      const rows: { session_id: string }[] = await sql`INSERT INTO client_thread (caller, thread_id, session_id)
        VALUES (${caller}, ${threadID}, ${sessionID})
        ON CONFLICT (caller, thread_id) DO UPDATE SET session_id = client_thread.session_id
        RETURNING session_id`
      return rows[0]!.session_id
    },
    async clientRuns(caller, threadID) {
      const rows: { client_run_id: string; run_id: string; after_seq: number; digest: string }[] =
        await sql`SELECT client_run_id, run_id, after_seq, digest FROM client_run
          WHERE caller = ${caller} AND thread_id = ${threadID} ORDER BY position`
      return rows.map((row) => ({
        caller,
        threadID,
        clientRunID: row.client_run_id,
        runID: row.run_id,
        after: row.after_seq,
        digest: row.digest,
      }))
    },
    bindClientRun: (input) => insertClientRun(sql, input),
    async request(caller, id) {
      const rows: { run_id: string; digest: string }[] = await sql`SELECT run_id, digest FROM run_request
        WHERE caller = ${caller} AND request_id = ${id}`
      return rows[0] && { runID: rows[0].run_id, digest: rows[0].digest }
    },
    async requestRuns(caller, digest) {
      const rows: { run_id: string }[] = await sql`SELECT run_id FROM run_request
        WHERE caller = ${caller} AND digest = ${digest} ORDER BY run_id`
      return rows.map((row) => row.run_id)
    },
    continueSession: (input, previousRunID, title) =>
      sql.begin(async (tx) => {
        const claimed: unknown[] = await tx`UPDATE session
          SET last_run_id = ${input.id},
              title = COALESCE(${title === undefined ? null : printable(title)}::text, title),
              tainted = tainted OR ${input.tainted === true}::boolean,
              updated_at = clock_timestamp()
          WHERE id = ${input.sessionID} AND last_run_id IS NOT DISTINCT FROM ${previousRunID}::text
          RETURNING id`
        if (!claimed.length) return undefined
        const info = Store.initial(input)
        // Throwing rolls the session back.
        if (input.request) await bindRequest(tx, input.request, input.id)
        await bindClient(tx, input)
        await insertRun(tx, input, info)
        // What earlier runs of the session did not read is this run's to answer.
        await tx`UPDATE run_message SET run_id = ${input.id}
          WHERE run_id IN (SELECT id FROM run WHERE session_id = ${input.sessionID})`
        return info
      }),
    append: (runID, input, owner) => insertEvent(sql, runID, input, true, owner),
    finish: (runID, owner, outcome) =>
      sql.begin(async (tx) => {
        const rows: { owner: string; status: string; info: string; cancel_requested: boolean }[] =
          await tx`SELECT owner, status, info::text AS info, cancel_requested FROM run WHERE id = ${runID} FOR UPDATE`
        const row = rows[0]
        if (!row) throw new Error(`Unknown run ${runID}`)
        if (row.owner !== owner) return undefined
        if (row.status !== "running") {
          const last: EventRow[] = await tx`SELECT seq::int AS seq, time, data::text AS data FROM run_event
            WHERE run_id = ${runID} AND type = 'run.finished' ORDER BY seq DESC LIMIT 1`
          return last[0] && readEvent(runID, last[0])
        }
        const final = row.cancel_requested ? Store.cancelled(outcome) : outcome
        const info = Store.finished(readInfo(row), final)
        await tx`UPDATE run
          SET status = ${info.status}, info = ${json(info)}::text::json, messages = ${json(final.messages)}::text::json
          WHERE id = ${runID}`
        // A finished run waits for nothing.
        for (const wait of await runWaits(tx, runID, "pending"))
          await putWait(tx, Store.decided(wait, false, { status: "cancelled" }, Date.now()).wait)
        return insertEvent(tx, runID, Store.finishedEvent(final))
      }),
    async get(runID) {
      const rows: InfoRow[] = await sql`SELECT info::text AS info FROM run WHERE id = ${runID}`
      return rows[0] && readInfo(rows[0])
    },
    async getRuns(ids) {
      if (!ids.length) return new Map()
      const rows: (InfoRow & { id: string })[] = await sql`SELECT id, info::text AS info FROM run
        WHERE id IN (SELECT jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb))`
      return new Map(rows.map((row) => [row.id, readInfo(row)]))
    },
    async list(limit = 50) {
      const rows: InfoRow[] = await sql`SELECT info::text AS info FROM run ORDER BY id DESC LIMIT ${limit}`
      return rows.map(readInfo)
    },
    async listPage(query = {}) {
      const limit = query.limit ?? Store.RUN_PAGE_LIMIT
      // Only the filters asked for go into the statement, so the planner can pick the index that serves them.
      const values: (string | number)[] = []
      const bind = (value: string | number) => `$${values.push(value)}`
      const where = [
        query.userID !== undefined && `user_id = ${bind(query.userID)}`,
        query.scope !== undefined &&
          `agent_id ${query.scope.exclude ? "NOT IN" : "IN"} (SELECT jsonb_array_elements_text(${bind(JSON.stringify(query.scope.agentIDs))}::text::jsonb))`,
        query.agentID !== undefined && `agent_id = ${bind(query.agentID)}`,
        query.agentKeyID !== undefined && `key_id = ${bind(query.agentKeyID)}`,
        query.status !== undefined && `status = ${bind(query.status)}`,
        query.topLevel && "parent_run_id IS NULL",
        query.sessionless && "session_id IS NULL",
        query.cursor !== undefined && `id < ${bind(query.cursor)}`,
      ].filter(Boolean)
      const rows: InfoRow[] = await sql.unsafe(
        `SELECT info::text AS info FROM run ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
          ORDER BY id DESC LIMIT ${bind(limit + 1)}`,
        values,
      )
      return Store.runPage(rows.map(readInfo), limit)
    },
    async listByUser(userID) {
      const rows: InfoRow[] = await sql`SELECT info::text AS info FROM run
        WHERE user_id = ${userID} ORDER BY id DESC`
      return rows.map(readInfo)
    },
    async runIDsByUser(userID) {
      const rows: { id: string }[] = await sql`SELECT id FROM run WHERE user_id = ${userID} ORDER BY id DESC`
      return rows.map((row) => row.id)
    },
    async runningForTrigger(triggerID) {
      const rows: { count: number | string }[] = await sql`SELECT count(*)::int AS count FROM run
        WHERE status = 'running' AND trigger_id = ${triggerID}`
      return Number(rows[0]?.count ?? 0)
    },
    async children(parentRunID) {
      const rows: InfoRow[] = await sql`SELECT info::text AS info FROM run
        WHERE parent_run_id = ${parentRunID} ORDER BY id`
      return rows.map(readInfo)
    },
    async costSince(query) {
      const values: string[] = []
      const bind = (value: string) => `$${values.push(value)}`
      const list = (ids: readonly string[]) =>
        `(SELECT jsonb_array_elements_text(${bind(JSON.stringify(ids))}::text::jsonb))`
      const since = bind(query.since)
      const where = [
        `(r.status = 'running' OR r.spent_at >= ${since})`,
        query.excludeRunID !== undefined && `r.id <> ${bind(query.excludeRunID)}`,
        query.userID !== undefined && `r.user_id = ${bind(query.userID)}`,
        query.userIDs !== undefined && `r.user_id IN ${list(query.userIDs)}`,
        query.agentID !== undefined && !query.delegated && `r.agent_id = ${bind(query.agentID)}`,
      ].filter(Boolean)
      // Walks up from each run in the period to find the ones that agent's runs delegated.
      const tree =
        query.agentID !== undefined && query.delegated
          ? `WITH RECURSIVE chain AS (
               SELECT id AS run_id, agent_id, parent_run_id FROM run WHERE status = 'running' OR spent_at >= ${since}
               UNION
               SELECT chain.run_id, p.agent_id, p.parent_run_id FROM chain JOIN run p ON p.id = chain.parent_run_id
             )`
          : ""
      if (tree) where.push(`r.id IN (SELECT run_id FROM chain WHERE agent_id = ${bind(query.agentID!)})`)
      // A charge belongs to a person and to no agent.
      const charged =
        query.agentID === undefined
          ? ` + (SELECT COALESCE(sum(cost), 0) FROM spend_charge WHERE ${[
              `spent_at >= ${bind(query.since)}::text::timestamptz`,
              query.userID !== undefined && `user_id = ${bind(query.userID)}`,
              query.userIDs !== undefined && `user_id IN ${list(query.userIDs)}`,
            ]
              .filter(Boolean)
              .join(" AND ")})`
          : ""
      const rows: { cost: number }[] = await sql.unsafe(
        `${tree} SELECT (COALESCE(sum(${OWN_COST}), 0)${charged})::float8 AS cost FROM run r WHERE ${where.join(" AND ")}`,
        values,
      )
      return rows[0]?.cost ?? 0
    },
    async spending(since) {
      const rows: { user_id: string | null; agents: string; cost: number }[] = await sql.unsafe(
        `WITH RECURSIVE chain AS (
           SELECT id AS run_id, agent_id, parent_run_id, 0 AS depth FROM run
             WHERE status = 'running' OR spent_at >= $1
           UNION ALL
           SELECT chain.run_id, p.agent_id, p.parent_run_id, chain.depth + 1
             FROM chain JOIN run p ON p.id = chain.parent_run_id
         ), chains AS (
           SELECT run_id, json_agg(agent_id ORDER BY depth)::text AS agents FROM chain GROUP BY run_id
         )
         SELECT user_id, agents, sum(own)::float8 AS cost FROM (
           SELECT r.user_id, chains.agents, ${OWN_COST} AS own FROM run r JOIN chains ON chains.run_id = r.id
         ) spent GROUP BY user_id, agents
         UNION ALL
         SELECT user_id, '[]' AS agents, sum(cost)::float8 AS cost FROM spend_charge
           WHERE spent_at >= $2::text::timestamptz GROUP BY user_id`,
        [since, since],
      )
      return rows.map((row) => ({
        ...(row.user_id === null ? {} : { userID: row.user_id }),
        agentIDs: [...new Set(JSON.parse(row.agents) as string[])],
        cost: row.cost,
      }))
    },
    async charge({ userID, cost, at }) {
      await sql`INSERT INTO spend_charge (user_id, cost, spent_at) VALUES (${userID}, ${cost}, ${at}::text::timestamptz)`
    },
    async events(runID, after = 0) {
      const rows: EventRow[] = await sql`SELECT seq::int AS seq, time, data::text AS data FROM run_event
        WHERE run_id = ${runID} AND seq > ${after} ORDER BY run_event.seq`
      return rows.map((row) => readEvent(runID, row))
    },
    async messages(runID) {
      const rows: { messages: string | null }[] =
        await sql`SELECT messages::text AS messages FROM run WHERE id = ${runID}`
      return rows[0]?.messages ? (JSON.parse(rows[0].messages) as Model.Message[]) : undefined
    },
    async heartbeat(owner, at) {
      await sql`INSERT INTO process (owner, seen_at) VALUES (${owner}, ${String(at)}::text::bigint)
        ON CONFLICT (owner) DO UPDATE SET seen_at = EXCLUDED.seen_at`
    },
    async orphans(staleBefore) {
      const rows: { runID: string; owner: string }[] = await sql`SELECT run.id AS "runID", run.owner FROM run
        LEFT JOIN process ON process.owner = run.owner
        WHERE run.status = 'running'
          AND (process.seen_at IS NULL OR process.seen_at < ${String(staleBefore)}::text::bigint)
        ORDER BY run.id`
      return rows.map(({ runID, owner }) => ({ runID, owner }))
    },
    async adopt(runID, from, to) {
      const rows: unknown[] = await sql`UPDATE run SET owner = ${to}, adopted = TRUE
          WHERE id = ${runID} AND owner = ${from} AND status = 'running' RETURNING id`
      return rows.length === 1
    },
    requestCancel: (runID, liveSince) =>
      sql.begin(async (tx) => {
        if (!(await lockAttended(tx, runID, liveSince))) return false
        await tx`UPDATE run SET cancel_requested = TRUE WHERE id = ${runID}`
        await tx`SELECT pg_notify(${CHANNEL}, ${json({ kind: "cancel", runID })}::text)::text`
        return true
      }),
    async cancelRequested(runIDs) {
      if (!runIDs.length) return []
      const rows: { id: string }[] = await sql`SELECT id FROM run WHERE status = 'running' AND cancel_requested
        AND id IN (SELECT jsonb_array_elements_text(${JSON.stringify(runIDs)}::text::jsonb))`
      return rows.map((row) => row.id)
    },
    sendMessage: (runID, message, liveSince, tainted, request) =>
      sql.begin(async (tx) => {
        // The row lock makes a racing `finish` either wait for this message or be seen.
        const run = await lockAttended(tx, runID, liveSince)
        if (!run || run.cancel_requested || run.sealed) return false
        // Throwing rolls the transaction back.
        if (request) await bindRequest(tx, request, runID)
        await tx`INSERT INTO run_message (run_id, content, tainted)
          VALUES (${runID}, ${json(message)}::text::json, ${tainted === true}::boolean)`
        if (tainted)
          await tx`UPDATE session SET tainted = TRUE WHERE id = (SELECT session_id FROM run WHERE id = ${runID})`
        return true
      }),
    queuedMessages: (runID, owner, last) =>
      sql.begin(async (tx) => {
        // The row lock orders this with `sendMessage`, so a sealed run has read everything it accepted.
        if (!(await lockRun(tx, runID, owner))) return []
        const rows: { position: string | number; content: string; tainted: boolean }[] =
          await tx`SELECT position, content::text AS content, tainted FROM run_message
            WHERE run_id = ${runID} ORDER BY position`
        const sealed = last === true && !rows.length
        await tx`UPDATE run SET sealed = ${sealed}::boolean WHERE id = ${runID} AND sealed <> ${sealed}::boolean`
        return rows.map((row) => ({
          id: Number(row.position),
          text: JSON.parse(row.content) as string,
          tainted: row.tainted,
        }))
      }),
    async watch(listener) {
      const subscription = await sql.listen(
        CHANNEL,
        (payload) => {
          const signal = readSignal(payload)
          if (signal) listener(signal)
        },
        // Runs again after a reconnect, when anything sent meanwhile is gone.
        () => listener({ kind: "resync" }),
      )
      return () => subscription.unlisten()
    },
    async relay(signal) {
      const payload = json(signal)
      // Live-only events are lossy anyway: what does not fit is not sent.
      if (Buffer.byteLength(payload) <= PAYLOAD_LIMIT) await sql.notify(CHANNEL, payload)
    },
    async createSession(input) {
      const rows: SessionRow[] = await sql`INSERT INTO session
        (id, agent_id, agent, agent_version, policy_pins, title, user_id, branch, tainted)
        VALUES (${input.id}, ${input.agentID}, ${input.agent}, ${input.agentVersion ?? null}::integer,
          ${input.policyPins === undefined ? null : json(input.policyPins)}::text::json,
          ${printable(input.title)}, ${input.userID ?? null},
          ${
            input.branchedFrom
              ? json({ branchedFrom: input.branchedFrom, confirmTools: input.confirmTools ?? [] })
              : null
          }::text::json, ${input.tainted === true}::boolean)
        RETURNING id, agent_id, agent, agent_version, policy_pins::text AS policy_pins, branch::text AS branch, user_id, title, pinned,
          archived, created_at, updated_at, last_run_id, branch::text AS branch, tainted`
      return readSession(rows[0]!)
    },
    async getSession(sessionID) {
      const rows: SessionRow[] = await sql`SELECT id, agent_id, agent, agent_version,
        policy_pins::text AS policy_pins, branch::text AS branch, user_id, title, pinned, archived, created_at, updated_at, last_run_id, tainted
        FROM session WHERE id = ${sessionID}`
      return rows[0] && readSession(rows[0])
    },
    async taintSession(sessionID) {
      await sql`UPDATE session SET tainted = TRUE WHERE id = ${sessionID}`
    },
    async updateSession(sessionID, input) {
      const rows: SessionRow[] = await sql`UPDATE session SET
        title = COALESCE(${input.title === undefined ? null : printable(input.title)}::text, title),
        pinned = COALESCE(${input.pinned ?? null}::boolean, pinned),
        archived = COALESCE(${input.archived ?? null}::boolean, archived),
        updated_at = clock_timestamp()
        WHERE id = ${sessionID}
        RETURNING id, agent_id, agent, agent_version, policy_pins::text AS policy_pins, branch::text AS branch, user_id, title, pinned,
          archived, created_at, updated_at, last_run_id, tainted`
      return rows[0] && readSession(rows[0])
    },
    deleteSession: (sessionID) =>
      sql.begin(async (tx) => {
        const locked: unknown[] = await tx`SELECT id FROM session WHERE id = ${sessionID} FOR UPDATE`
        if (!locked.length) return false
        await deleteRuns(tx, tx`session_id = ${sessionID}`)
        await tx`DELETE FROM session WHERE id = ${sessionID}`
        return true
      }),
    deleteRun: (runID) => sql.begin((tx) => deleteRuns(tx, tx`id = ${runID}`)),
    getTaskList: (sessionID) => readTaskList(sql, sessionID),
    saveTaskList: (sessionID, expectedRevision, value, run) =>
      sql.begin(async (tx): Promise<Store.TaskListSave> => {
        if (run && !(await lockRun(tx, run.runID, run.owner))) return { kind: "lost" }
        const list = { ...value, revision: expectedRevision + 1 }
        // One statement each way: of two writers at one revision, the second waits for the first and changes nothing.
        const saved: unknown[] =
          expectedRevision === 0
            ? await tx`INSERT INTO session_task_list (session_id, revision, data)
                VALUES (${sessionID}, ${list.revision}, ${json(value)}::text::json)
                ON CONFLICT (session_id) DO NOTHING RETURNING revision`
            : await tx`UPDATE session_task_list SET revision = ${list.revision}, data = ${json(value)}::text::json
                WHERE session_id = ${sessionID} AND revision = ${expectedRevision} RETURNING revision`
        if (saved.length) return { kind: "ok", list }
        return { kind: "conflict", current: await readTaskList(tx, sessionID) }
      }),
    async renameSession(sessionID, from, to) {
      const rows: unknown[] = await sql`UPDATE session SET title = ${printable(to)}
        WHERE id = ${sessionID} AND title = ${printable(from)} RETURNING id`
      return rows.length === 1
    },
    async listSessions(query = {}) {
      const term = query.q?.trim().toLowerCase() ?? ""
      const agentIDs = JSON.stringify(query.agentIDs ?? [])
      const hasAgents = (query.agentIDs?.length ?? 0) > 0
      const archived = query.archived === undefined ? null : query.archived
      const since = query.since ?? null
      const owner = query.userID ?? null
      const scopeIDs = JSON.stringify(query.scope?.agentIDs ?? [])
      const unscoped = query.scope === undefined
      const exclude = query.scope?.exclude ?? false
      const excludedIDs = JSON.stringify(query.excludeIDs ?? [])
      const owned = () => sql`( ${owner}::text IS NULL OR user_id = ${owner} )
        AND ( ${unscoped} OR (agent_id IN (SELECT jsonb_array_elements_text(${scopeIDs}::text::jsonb))) <> ${exclude} )
        AND id NOT IN (SELECT jsonb_array_elements_text(${excludedIDs}::text::jsonb))`
      const where = () => sql`( ${archived}::boolean IS NULL OR archived = ${archived ?? false} )
        AND ( ${!term} OR strpos(lower(title), ${term}) > 0 OR strpos(lower(agent), ${term}) > 0 )
        AND ( ${!hasAgents} OR agent_id IN (SELECT jsonb_array_elements_text(${agentIDs}::text::jsonb)) )
        AND ( ${since}::timestamptz IS NULL OR updated_at >= ${since}::timestamptz )
        AND ${owned()}`
      const offset = query.offset ?? 0
      const limit = query.limit ?? 50
      // The three read-only queries are independent, so run them together instead of serially.
      const [totalRows, countRows, rows] = await Promise.all([
        sql<{ total: number }[]>`SELECT count(*)::int AS total FROM session WHERE ${where()}`,
        sql<{ active: number; archived: number }[]>`SELECT
          count(*) FILTER (WHERE NOT archived)::int AS active,
          count(*) FILTER (WHERE archived)::int AS archived FROM session WHERE ${owned()}`,
        sql<
          SessionRow[]
        >`SELECT id, agent_id, agent, agent_version, policy_pins::text AS policy_pins, branch::text AS branch, user_id, title,
          pinned, archived, created_at, updated_at, last_run_id, tainted FROM session WHERE ${where()}
          ORDER BY pinned DESC, updated_at DESC, id DESC LIMIT ${limit} OFFSET ${offset}`,
      ])
      const totalRow = totalRows[0]
      const countRow = countRows[0]
      return {
        items: rows.map(readSession),
        total: totalRow?.total ?? 0,
        counts: { active: countRow?.active ?? 0, archived: countRow?.archived ?? 0 },
      }
    },
    async runs(sessionID) {
      const rows: InfoRow[] = await sql`SELECT info::text AS info FROM run WHERE session_id = ${sessionID} ORDER BY id`
      return rows.map(readInfo)
    },
    async checkpoint(runID, snapshot, owner) {
      await sql.begin(async (tx) => {
        if (owner !== undefined && !(await lockRun(tx, runID, owner))) throw new Waits.Superseded()
        await putCheckpoint(tx, runID, snapshot)
        if (snapshot.taken?.length)
          await tx`DELETE FROM run_message WHERE position IN
            (SELECT jsonb_array_elements_text(${JSON.stringify(snapshot.taken)}::text::jsonb)::bigint)`
      })
    },
    async lastCheckpoint(runID) {
      const rows: { snapshot: string }[] =
        await sql`SELECT snapshot::text AS snapshot FROM run_checkpoint WHERE run_id = ${runID}`
      return rows[0] && (JSON.parse(rows[0].snapshot) as Loop.Checkpoint)
    },
    requestWrite: (owner, { scope, ...input }) =>
      sql.begin(async (tx) => {
        if (!(await lockRun(tx, input.runID, owner))) return undefined
        const others = await holding(tx, scope, input.tool)
        const related = others.some((other) => !other.repeatable && other.reconciliation === undefined)
        const same = (await runWrites(tx, input.runID)).find(
          (write) =>
            write.step === input.step &&
            write.callID === input.callID &&
            write.tool === input.tool &&
            write.arguments === input.arguments,
        )
        if (same && !Store.UNSENT.includes(same.state)) return { kind: "refused" as const, write: same }
        const blocker = input.repeatable ? undefined : others.find((other) => other.arguments === input.arguments)
        if (blocker) return { kind: "refused" as const, write: blocker }
        if (same) return { kind: "ready" as const, write: await putWrite(tx, same, { state: "requested" }), related }
        const now = new Date().toISOString()
        const write: Run.Write = { ...input, state: "requested", createdAt: now, updatedAt: now }
        await tx`INSERT INTO run_write (id, run_id, scope, tool, state, data) VALUES (${write.id}, ${write.runID},
          ${scope}, ${write.tool}, ${write.state}, ${json(write)}::text::json)`
        return { kind: "ready" as const, write, related }
      }),
    moveWrite: (owner, id, from, to, detail) =>
      sql.begin(async (tx) => {
        const found = await ownedWrite(tx, id, owner)
        if (!found || !from.includes(found.write.state)) return undefined
        return putWrite(tx, found.write, { state: to, ...(detail === undefined ? {} : { detail }) })
      }),
    dispatchWrite: (owner, id) =>
      sql.begin(async (tx) => {
        const found = await ownedWrite(tx, id, owner)
        if (!found || found.write.state !== "authorized") return undefined
        const { write, scope } = found
        const others = (await holding(tx, scope, write.tool)).filter((other) => other.id !== id)
        const blocker = write.repeatable ? undefined : others.find((other) => other.arguments === write.arguments)
        if (blocker) return { kind: "refused" as const, write: blocker }
        const sent = await putWrite(tx, write, { state: "dispatched" })
        return { kind: "ready" as const, write: sent, related: false }
      }),
    writes: (runID) => runWrites(sql, runID),
    saveResult: (owner, { id, runID, ...input }) =>
      sql.begin(async (tx) => {
        // The run's row lock also makes concurrent saves of one run take turns at its limit.
        if (!(await lockRun(tx, runID, owner))) return undefined
        const rows: { used: number }[] =
          await tx`SELECT COALESCE(sum(chars), 0)::int AS used FROM run_result WHERE run_id = ${runID}`
        const content = Store.keptResult(input.content, rows[0]!.used)
        const total = input.content.length
        if (content)
          await tx`INSERT INTO run_result (id, run_id, chars, data)
            VALUES (${id}, ${runID}, ${content.length}, ${json({ ...input, content, total })}::text::json)`
        return { kept: content.length, total }
      }),
    async readResult(runID, id) {
      const rows: { run_id: string; data: string }[] =
        await sql`SELECT run_result.run_id, run_result.data::text AS data FROM run_result
          JOIN run AS owned ON owned.id = run_result.run_id
          JOIN run AS reader ON reader.id = ${runID}
          WHERE run_result.id = ${id} AND (owned.id = reader.id OR owned.session_id = reader.session_id)`
      const row = rows[0]
      return row && { ...(JSON.parse(row.data) as Omit<Store.StoredResult, "id" | "runID">), id, runID: row.run_id }
    },
    async hasResults(runID) {
      const rows: unknown[] = await sql`SELECT 1 FROM run AS reader
        JOIN run AS owned ON owned.id = reader.id OR owned.session_id = reader.session_id
        JOIN run_result ON run_result.run_id = owned.id
        WHERE reader.id = ${runID} LIMIT 1`
      return rows.length === 1
    },
    reconcileWrite: (id, reconciliation) =>
      sql.begin(async (tx) => {
        const rows: { data: string; status: string }[] = await tx`SELECT run_write.data::text AS data, run.status
          FROM run_write JOIN run ON run.id = run_write.run_id WHERE run_write.id = ${id} FOR UPDATE`
        const row = rows[0]
        if (!row) return undefined
        const write = readWrite(row)
        if (write.reconciliation) return undefined
        if (write.state !== "unknown" && !(write.state === "dispatched" && row.status !== "running")) return undefined
        return putWrite(tx, write, { reconciliation })
      }),
    openWait: (owner, wait, checkpoint) =>
      sql.begin(async (tx) => {
        if (!(await lockRun(tx, wait.runID, owner))) return false
        await tx`INSERT INTO run_wait (id, run_id, status, data)
          VALUES (${wait.id}, ${wait.runID}, ${wait.status}, ${json(wait)}::text::json)`
        if (checkpoint) await putCheckpoint(tx, wait.runID, checkpoint)
        return true
      }),
    async getWait(id) {
      const rows: { data: string }[] = await sql`SELECT data::text AS data FROM run_wait WHERE id = ${id}`
      return rows[0] && readWait(rows[0])
    },
    async waits(query = {}) {
      if (query.runID !== undefined) return runWaits(sql, query.runID, query.status)
      // The pending ones are looked up often, across every run.
      const rows: { data: string }[] =
        query.status === "pending"
          ? await sql`SELECT data::text AS data FROM run_wait WHERE status = 'pending' ORDER BY id`
          : await sql`SELECT data::text AS data FROM run_wait
              WHERE (${query.status ?? null}::text IS NULL OR status = ${query.status ?? null}::text) ORDER BY id`
      return rows.map(readWait)
    },
    decideWait: (id, decision, at, owner) =>
      sql.begin(async (tx) => {
        const found: { run_id: string }[] = await tx`SELECT run_id FROM run_wait WHERE id = ${id}`
        if (!found[0]) return undefined
        // The run's row is locked first, as `finish` does, so decisions and the run's end take turns.
        const runs: { owner: string; status: string }[] =
          await tx`SELECT owner, status FROM run WHERE id = ${found[0].run_id} FOR UPDATE`
        const rows: { data: string }[] = await tx`SELECT data::text AS data FROM run_wait WHERE id = ${id}`
        const run = runs[0]
        if (!run || !rows[0]) return undefined
        const wait = readWait(rows[0])
        const running = run.status === "running"
        if (owner !== undefined && !(running && run.owner === owner)) return { won: false, wait }
        const result = Store.decided(wait, running, decision, at)
        if (result.wait !== wait) await putWait(tx, result.wait)
        return result
      }),
    async holds(runID, owner) {
      const rows: unknown[] =
        await sql`SELECT 1 FROM run WHERE id = ${runID} AND owner = ${owner} AND status = 'running'`
      return rows.length === 1
    },
    async savedRules() {
      const rows: { rule: string }[] = await sql`SELECT rule::text AS rule FROM permission_rule ORDER BY position`
      return rows.map((row) => Permission.SavedRule.parse(JSON.parse(row.rule)))
    },
    async saveRule(rule) {
      await sql`INSERT INTO permission_rule (id, rule) VALUES (${rule.id}, ${json(rule)}::text::json)
        ON CONFLICT (id) DO UPDATE SET rule = EXCLUDED.rule`
    },
    async deleteRule(id) {
      const rows: unknown[] = await sql`DELETE FROM permission_rule WHERE id = ${id} RETURNING id`
      return rows.length > 0
    },
    close: async () => {},
  }
}

async function insertRun(sql: SQL, input: Store.CreateInput, info: Run.Info) {
  await sql`INSERT INTO run (id, owner, session_id, status, info, parts)
    VALUES (${input.id}, ${input.owner}, ${input.sessionID ?? null}, ${info.status}, ${json(info)}::text::json,
      ${info.parts ? json(info.parts) : null}::text::json)`
}

async function readTaskList(sql: SQL, sessionID: string): Promise<TaskList.Info | undefined> {
  const rows: { revision: number; data: string }[] =
    await sql`SELECT revision, data::text AS data FROM session_task_list WHERE session_id = ${sessionID}`
  return rows[0] && { ...(JSON.parse(rows[0].data) as TaskList.Value), revision: rows[0].revision }
}

async function runWaits(sql: SQL, runID: string, status?: Wait.Status) {
  const rows: { data: string }[] = await sql`SELECT data::text AS data FROM run_wait
    WHERE run_id = ${runID} AND (${status ?? null}::text IS NULL OR status = ${status ?? null}::text) ORDER BY id`
  return rows.map(readWait)
}

async function putWait(sql: SQL, wait: Wait.Info) {
  await sql`UPDATE run_wait SET status = ${wait.status}, data = ${json(wait)}::text::json WHERE id = ${wait.id}`
}

function readWait(row: { data: string }) {
  return Wait.Info.parse(JSON.parse(row.data))
}

async function putCheckpoint(sql: SQL, runID: string, snapshot: Loop.Checkpoint) {
  await sql`INSERT INTO run_checkpoint (run_id, snapshot) VALUES (${runID}, ${json(snapshot)}::text::json)
    ON CONFLICT (run_id) DO UPDATE SET snapshot = EXCLUDED.snapshot`
}

/** Holds the run's row, so no `adopt` or `finish` lands between the ownership check and the write. */
async function lockRun(sql: SQL, runID: string, owner: string) {
  const rows: unknown[] = await sql`SELECT id FROM run
    WHERE id = ${runID} AND owner = ${owner} AND status = 'running' FOR UPDATE`
  return rows.length === 1
}

/** Locks the run's row when it is running and its owner's lease was renewed since `liveSince`. */
async function lockAttended(sql: SQL, runID: string, liveSince: number) {
  const rows: { cancel_requested: boolean; sealed: boolean }[] = await sql`SELECT run.cancel_requested, run.sealed
    FROM run
    JOIN process ON process.owner = run.owner
    WHERE run.id = ${runID} AND run.status = 'running' AND process.seen_at >= ${String(liveSince)}::text::bigint
    FOR UPDATE OF run`
  return rows[0]
}

const Signal = z.union([
  z.object({ kind: z.enum(["event", "cancel"]), runID: z.string() }),
  z.object({
    kind: z.literal("live"),
    runID: z.string(),
    from: z.string(),
    events: z.array(z.object({ type: z.literal("text.delta"), step: z.number().int(), delta: z.string() })),
  }),
])

/** Anyone with access to the database can notify, so a payload that is not a signal is ignored. */
function readSignal(payload: string): Store.Signal | undefined {
  try {
    return Signal.parse(JSON.parse(payload))
  } catch {
    return undefined
  }
}

async function ownedWrite(sql: SQL, id: string, owner: string) {
  const rows: { run_id: string; scope: string }[] = await sql`SELECT run_id, scope FROM run_write WHERE id = ${id}`
  const row = rows[0]
  if (!row || !(await lockRun(sql, row.run_id, owner))) return undefined
  // Read after the lock, which may have waited for another transition.
  const found: { data: string }[] = await sql`SELECT data::text AS data FROM run_write WHERE id = ${id}`
  return found[0] && { write: readWrite(found[0]), scope: row.scope }
}

/** The held writes of one tool in scope. The lock makes runs of one scope take turns until the transaction ends. */
async function holding(sql: SQL, scope: string, tool: string) {
  await sql`SELECT pg_advisory_xact_lock(hashtextextended(${scope}, 0))`
  const rows: { data: string }[] = await sql`SELECT data::text AS data FROM run_write
    WHERE scope = ${scope} AND tool = ${tool} AND state IN ('dispatched', 'unknown') ORDER BY id`
  return rows.map(readWrite).filter(Store.held)
}

async function runWrites(sql: SQL, runID: string) {
  const rows: { data: string }[] =
    await sql`SELECT data::text AS data FROM run_write WHERE run_id = ${runID} ORDER BY id`
  return rows.map(readWrite)
}

async function putWrite(sql: SQL, write: Run.Write, patch: Partial<Run.Write>) {
  const next: Run.Write = { ...write, ...patch, updatedAt: new Date().toISOString() }
  await sql`UPDATE run_write SET state = ${next.state}, data = ${json(next)}::text::json WHERE id = ${next.id}`
  return next
}

function readWrite(row: { data: string }) {
  return Run.Write.parse(JSON.parse(row.data))
}

/** Takes the next `seq` and stores the event in one statement; the run's row lock makes other writers wait. */
/**
 * `guarded` refuses an adopted run that has finished, and `owner` a run it no longer owns. The row lock makes a racing
 * `finish` or `adopt` commit first and be seen.
 */
async function insertEvent(
  sql: SQL,
  runID: string,
  input: Event.Input,
  guarded = false,
  owner?: string,
): Promise<Event.Info> {
  const time = new Date().toISOString()
  const rows: { seq: number }[] = await sql`WITH next AS (
      UPDATE run SET last_seq = last_seq + 1
      WHERE id = ${runID} AND NOT (${guarded}::boolean AND adopted AND status <> 'running')
        AND (${owner ?? null}::text IS NULL OR owner = ${owner ?? null}::text) RETURNING last_seq
    )
    INSERT INTO run_event (run_id, seq, type, time, data)
    SELECT ${runID}::text, next.last_seq, ${input.type}::text, ${time}::text, ${json(input)}::text::json FROM next
    RETURNING run_event.seq::int AS seq,
      pg_notify(${CHANNEL}, json_build_object('kind', 'event', 'runID', run_id)::text)::text AS notified`
  if (!rows[0]) {
    const found: { owner: string }[] = await sql`SELECT owner FROM run WHERE id = ${runID}`
    if (owner !== undefined && found[0] && found[0].owner !== owner) throw new Waits.Superseded()
    throw new Error(`Unknown run ${runID}, or it was taken over and has finished`)
  }
  return { ...input, runID, seq: rows[0].seq, time } as Event.Info
}

/** Sent as text and cast in SQL, so the driver never guesses a type: it would send a list as a PostgreSQL array. */
function json(value: unknown) {
  return JSON.stringify(value)
}

/** TEXT cannot hold a NUL, and a title comes from whatever the task says. */
function printable(text: string) {
  return text.replaceAll("\0", "")
}

function readInfo(row: InfoRow) {
  return Run.Info.parse(JSON.parse(row.info))
}

function readEvent(runID: string, row: EventRow) {
  return Event.Info.parse({ ...JSON.parse(row.data), runID, seq: row.seq, time: row.time })
}

function readSession(row: SessionRow) {
  const info = Session.Info.parse({
    id: row.id,
    agentID: row.agent_id,
    agent: row.agent,
    ...(row.agent_version === null ? {} : { agentVersion: row.agent_version }),
    ...(row.user_id ? { userID: row.user_id } : {}),
    title: row.title,
    pinned: row.pinned,
    archived: row.archived,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
    lastRunID: row.last_run_id,
  })
  const branch = row.branch ? (JSON.parse(row.branch) as { branchedFrom: unknown; confirmTools: string[] }) : undefined
  return {
    ...info,
    ...(row.policy_pins === null ? {} : { policyPins: Run.PartPin.array().parse(JSON.parse(row.policy_pins)) }),
    ...(branch
      ? { branchedFrom: Session.BranchedFrom.parse(branch.branchedFrom), confirmTools: branch.confirmTools }
      : {}),
    ...(row.tainted ? { tainted: true } : {}),
  }
}

interface InfoRow {
  info: string
}

interface EventRow {
  seq: number
  time: string
  data: string
}

interface SessionRow {
  tainted: boolean
  id: string
  agent_id: string
  agent: string
  agent_version: number | null
  policy_pins: string | null
  branch: string | null
  user_id: string | null
  title: string
  pinned: boolean
  archived: boolean
  created_at: Date | string
  updated_at: Date | string
  last_run_id: string | null
}
