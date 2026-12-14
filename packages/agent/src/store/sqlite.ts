export * as SqliteStore from "./sqlite"

import { Database } from "bun:sqlite"
import { mkdirSync } from "node:fs"
import path from "node:path"

import { Event } from "@xone/contracts/event"
import { Permission } from "@xone/contracts/permission"
import { Run } from "@xone/contracts/run"
import { Session } from "@xone/contracts/session"

import type { Loop } from "../loop"
import type { Model } from "../model"
import { Store } from "../store"

/**
 * Runs, their events, sessions and checkpoints in one SQLite file. Several processes can share it: WAL mode lets one
 * process write while others read. Events are append-only; the runs row is a summary of them.
 */
export function open(file: string): Store.Store {
  if (file !== ":memory:") mkdirSync(path.dirname(file), { recursive: true })
  const db = new Database(file, { create: true, strict: true })
  db.run("PRAGMA journal_mode = WAL")
  db.run("PRAGMA busy_timeout = 5000")
  db.run(`CREATE TABLE IF NOT EXISTS run (
    id TEXT PRIMARY KEY,
    owner INTEGER NOT NULL,
    info TEXT NOT NULL,
    messages TEXT
  )`)
  // Databases made before agents existed lack these columns; their info JSON lacks the fields too.
  const columns = db
    .query<{ name: string }, []>("SELECT name FROM pragma_table_info('run')")
    .all()
    .map((c) => c.name)
  if (!columns.includes("agent")) db.run(`ALTER TABLE run ADD COLUMN agent TEXT NOT NULL DEFAULT '${LEGACY_AGENT}'`)
  if (!columns.includes("parent_run_id")) db.run("ALTER TABLE run ADD COLUMN parent_run_id TEXT")
  if (!columns.includes("session_id")) db.run("ALTER TABLE run ADD COLUMN session_id TEXT")
  if (!columns.includes("checkpoint")) db.run("ALTER TABLE run ADD COLUMN checkpoint TEXT")
  db.run(`CREATE TABLE IF NOT EXISTS session (
    id TEXT PRIMARY KEY,
    agent TEXT NOT NULL,
    title TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    last_run_id TEXT
  )`)
  db.run(`CREATE TABLE IF NOT EXISTS event (
    run_id TEXT NOT NULL REFERENCES run(id),
    seq INTEGER NOT NULL,
    data TEXT NOT NULL,
    PRIMARY KEY (run_id, seq)
  )`)

  db.run(`CREATE TABLE IF NOT EXISTS permission_rule (
    id TEXT PRIMARY KEY,
    agent TEXT,
    tool TEXT NOT NULL,
    pattern TEXT NOT NULL,
    action TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`)

  const insertRun = db.query(
    "INSERT INTO run (id, owner, agent, parent_run_id, session_id, info) VALUES ($id, $owner, $agent, $parent, $session, $info)",
  )
  const updateRun = db.query("UPDATE run SET info = $info, messages = $messages WHERE id = $id")
  const selectRun = db.query<RunRow & { messages: string | null; checkpoint: string | null }, { id: string }>(
    "SELECT info, agent, parent_run_id, session_id, messages, checkpoint FROM run WHERE id = $id",
  )
  const selectRuns = db.query<RunRow, { limit: number }>(
    "SELECT info, agent, parent_run_id, session_id FROM run ORDER BY id DESC LIMIT $limit",
  )
  const selectRunning = db.query<RunRow & { id: string; owner: number }, Record<string, never>>(
    "SELECT id, owner, info, agent, parent_run_id, session_id FROM run",
  )
  const selectSessionRuns = db.query<RunRow, { session: string }>(
    "SELECT info, agent, parent_run_id, session_id FROM run WHERE session_id = $session ORDER BY id",
  )
  const updateOwner = db.query("UPDATE run SET owner = $owner WHERE id = $id")
  const updateCheckpoint = db.query("UPDATE run SET checkpoint = $checkpoint WHERE id = $id")
  const insertSession = db.query(
    "INSERT INTO session (id, agent, title, created_at, updated_at) VALUES ($id, $agent, $title, $now, $now)",
  )
  const selectSession = db.query<SessionRow, { id: string }>("SELECT * FROM session WHERE id = $id")
  const selectSessions = db.query<SessionRow, { limit: number }>(
    "SELECT * FROM session ORDER BY updated_at DESC, id DESC LIMIT $limit",
  )
  const updateSession = db.query(
    "UPDATE session SET last_run_id = $run, title = COALESCE($title, title), updated_at = $now WHERE id = $id",
  )
  const selectRules = db.query<RuleRow, Record<string, never>>("SELECT * FROM permission_rule ORDER BY id")
  const insertRule = db.query(
    "INSERT OR REPLACE INTO permission_rule (id, agent, tool, pattern, action, created_at) VALUES ($id, $agent, $tool, $pattern, $action, $createdAt)",
  )
  const deleteRule = db.query("DELETE FROM permission_rule WHERE id = $id")
  const lastSeq = db.query<{ seq: number | null }, { run: string }>(
    "SELECT MAX(seq) AS seq FROM event WHERE run_id = $run",
  )
  const insertEvent = db.query("INSERT INTO event (run_id, seq, data) VALUES ($run, $seq, $data)")
  const selectEvents = db.query<{ data: string }, { run: string; after: number }>(
    "SELECT data FROM event WHERE run_id = $run AND seq > $after ORDER BY seq",
  )

  // The columns are the source for agent and parent, so rows written before they existed still read.
  const readInfo = (row: RunRow) =>
    Run.Info.parse({
      ...JSON.parse(row.info),
      agent: row.agent,
      parentRunID: row.parent_run_id,
      sessionID: row.session_id,
    })
  const readSession = (row: SessionRow) =>
    Session.Info.parse({
      id: row.id,
      agent: row.agent,
      title: row.title,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      lastRunID: row.last_run_id,
    })

  return {
    create(input) {
      const info = Store.initial(input)
      insertRun.run({
        id: input.id,
        owner: input.owner,
        agent: input.agent,
        parent: input.parentRunID ?? null,
        session: input.sessionID ?? null,
        info: JSON.stringify(info),
      })
      return info
    },
    append(runID, input) {
      // One transaction, so two writers can never take the same seq.
      return db
        .transaction(() => {
          const seq = (lastSeq.get({ run: runID })?.seq ?? 0) + 1
          const event = { ...input, runID, seq, time: new Date().toISOString() } as Event.Info
          insertEvent.run({ run: runID, seq, data: JSON.stringify(event) })
          return event
        })
        .immediate()
    },
    finish(runID, outcome) {
      const row = selectRun.get({ id: runID })
      if (!row) throw new Error(`Unknown run ${runID}`)
      updateRun.run({
        id: runID,
        info: JSON.stringify(Store.finished(readInfo(row), outcome)),
        messages: JSON.stringify(outcome.messages),
      })
    },
    get(runID) {
      const row = selectRun.get({ id: runID })
      return row ? readInfo(row) : undefined
    },
    list: (limit = 50) => selectRuns.all({ limit }).map((row) => readInfo(row)),
    events: (runID, after = 0) =>
      selectEvents.all({ run: runID, after }).map((row) => Event.Info.parse(JSON.parse(row.data))),
    messages(runID) {
      const row = selectRun.get({ id: runID })
      return row?.messages ? (JSON.parse(row.messages) as Model.Message[]) : undefined
    },
    orphans: (isAlive) =>
      selectRunning
        .all({})
        .filter((row) => readInfo(row).status === "running" && !isAlive(row.owner))
        .map((row) => row.id),
    adopt: (runID, owner) => void updateOwner.run({ id: runID, owner }),
    createSession(input) {
      insertSession.run({ ...input, now: new Date().toISOString() })
      return readSession(selectSession.get({ id: input.id })!)
    },
    getSession(sessionID) {
      const row = selectSession.get({ id: sessionID })
      return row ? readSession(row) : undefined
    },
    listSessions: (limit = 50) => selectSessions.all({ limit }).map(readSession),
    touchSession(sessionID, lastRunID, title) {
      const result = updateSession.run({
        id: sessionID,
        run: lastRunID,
        title: title ?? null,
        now: new Date().toISOString(),
      })
      if (result.changes === 0) throw new Error(`Unknown session ${sessionID}`)
    },
    runs: (sessionID) => selectSessionRuns.all({ session: sessionID }).map((row) => readInfo(row)),
    checkpoint: (runID, snapshot) => void updateCheckpoint.run({ id: runID, checkpoint: JSON.stringify(snapshot) }),
    lastCheckpoint(runID) {
      const row = selectRun.get({ id: runID })
      return row?.checkpoint ? (JSON.parse(row.checkpoint) as Loop.Checkpoint) : undefined
    },
    savedRules: () =>
      selectRules.all({}).map((row) =>
        Permission.SavedRule.parse({
          id: row.id,
          agent: row.agent,
          tool: row.tool,
          pattern: row.pattern,
          action: row.action,
          createdAt: row.created_at,
        }),
      ),
    saveRule: (rule) => void insertRule.run(rule),
    deleteRule: (id) => deleteRule.run({ id }).changes > 0,
  }
}

interface RunRow {
  info: string
  agent: string
  parent_run_id: string | null
  session_id: string | null
}

interface RuleRow {
  id: string
  agent: string | null
  tool: string
  pattern: string
  action: string
  created_at: string
}

interface SessionRow {
  id: string
  agent: string
  title: string
  created_at: string
  updated_at: string
  last_run_id: string | null
}

/** The agent name given to runs stored before runs recorded one. */
const LEGACY_AGENT = "default"
