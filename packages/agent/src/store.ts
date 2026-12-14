export * as Store from "./store"

import type { Event } from "@xone/contracts/event"
import type { Permission } from "@xone/contracts/permission"
import type { Run } from "@xone/contracts/run"
import type { Session } from "@xone/contracts/session"
import { TokenUsage } from "@xone/contracts/token-usage"

import type { Loop } from "./loop"
import type { Model } from "./model"

export interface CreateInput {
  id: string
  task: string
  agentID: string
  /** The agent's name now, kept for display after a rename. */
  agent: string
  model: string
  /** Set when another run delegated this one. */
  parentRunID?: string
  /** Set when the run continues a session. */
  sessionID?: string
  /** The process running it (`Engine` owner ID), so its lease tells a live run from an orphaned one. */
  owner: string
}

export interface Outcome {
  status: Run.Status
  answer: string
  steps: number
  toolCalls: number
  toolErrors: number
  usage: TokenUsage.Info
  /** The full history the model saw, for debugging. */
  messages: Model.Message[]
}

/**
 * The run store port. Synchronous on purpose: appending and notifying listeners happen in one tick,
 * so a reader that replays and then subscribes can never miss or repeat an event.
 */
export interface Store {
  create(input: CreateInput): Run.Info
  /** Stamps the event with the next `seq` and the time, and stores it. */
  append(runID: string, input: Event.Input): Event.Info
  finish(runID: string, outcome: Outcome): void
  get(runID: string): Run.Info | undefined
  /** Newest first. */
  list(limit?: number): Run.Info[]
  events(runID: string, after?: number): Event.Info[]
  messages(runID: string): Model.Message[] | undefined
  /** Renews the owner's lease: its runs are not orphans while `at` is recent. Times are epoch milliseconds. */
  heartbeat(owner: string, at: number): void
  /** Runs still marked running whose owner last renewed its lease before `staleBefore`, or never did. */
  orphans(staleBefore: number): string[]
  /** Re-marks a run as owned by another process, when a restart takes over an orphan. */
  adopt(runID: string, owner: string): void
  createSession(input: { id: string; agentID: string; agent: string; title: string }): Session.Info
  getSession(sessionID: string): Session.Info | undefined
  /** Newest first, by last update. */
  listSessions(limit?: number): Session.Info[]
  /** Points the session at its newest run and bumps `updatedAt`. A `title` replaces the current one. */
  touchSession(sessionID: string, lastRunID: string, title?: string): void
  /** A session's runs, oldest first. */
  runs(sessionID: string): Run.Info[]
  /** Stores what is needed to resume a run. Only the latest snapshot is kept. */
  checkpoint(runID: string, snapshot: Loop.Checkpoint): void
  lastCheckpoint(runID: string): Loop.Checkpoint | undefined
  /** Approvals kept beyond a run, oldest first. */
  savedRules(): Permission.SavedRule[]
  saveRule(rule: Permission.SavedRule): void
  /** Returns false when no rule has that ID. */
  deleteRule(id: string): boolean
}

/** In-memory adapter: tests and evals, when nothing should be kept. */
export function memory(): Store {
  const runs = new Map<
    string,
    { info: Run.Info; owner: string; events: Event.Info[]; messages?: Model.Message[]; checkpoint?: Loop.Checkpoint }
  >()
  const sessions = new Map<string, Session.Info>()
  const leases = new Map<string, number>()
  const rules = new Map<string, Permission.SavedRule>()
  const entry = (runID: string) => {
    const found = runs.get(runID)
    if (!found) throw new Error(`Unknown run ${runID}`)
    return found
  }

  return {
    create(input) {
      const info = initial(input)
      runs.set(input.id, { info, owner: input.owner, events: [] })
      return info
    },
    append(runID, input) {
      const run = entry(runID)
      const event = { ...input, runID, seq: run.events.length + 1, time: new Date().toISOString() } as Event.Info
      run.events.push(event)
      return event
    },
    finish(runID, outcome) {
      const run = entry(runID)
      run.info = finished(run.info, outcome)
      run.messages = outcome.messages
    },
    get: (runID) => runs.get(runID)?.info,
    list: (limit = 50) =>
      [...runs.values()]
        .map((run) => run.info)
        .reverse()
        .slice(0, limit),
    events: (runID, after = 0) => (runs.get(runID)?.events ?? []).filter((event) => event.seq > after),
    messages: (runID) => runs.get(runID)?.messages,
    heartbeat: (owner, at) => void leases.set(owner, at),
    orphans: (staleBefore) =>
      [...runs.values()]
        .filter((run) => run.info.status === "running" && (leases.get(run.owner) ?? -Infinity) < staleBefore)
        .map((run) => run.info.id),
    adopt: (runID, owner) => void (entry(runID).owner = owner),
    createSession(input) {
      const now = new Date().toISOString()
      const info = { ...input, createdAt: now, updatedAt: now, lastRunID: null }
      sessions.set(input.id, info)
      return info
    },
    getSession: (sessionID) => sessions.get(sessionID),
    listSessions: (limit = 50) =>
      [...sessions.values()]
        .reverse()
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .slice(0, limit),
    touchSession(sessionID, lastRunID, title) {
      const found = sessions.get(sessionID)
      if (!found) throw new Error(`Unknown session ${sessionID}`)
      sessions.set(sessionID, { ...found, title: title ?? found.title, lastRunID, updatedAt: new Date().toISOString() })
    },
    runs: (sessionID) => [...runs.values()].map((run) => run.info).filter((info) => info.sessionID === sessionID),
    checkpoint: (runID, snapshot) => void (entry(runID).checkpoint = structuredClone(snapshot)),
    lastCheckpoint: (runID) => runs.get(runID)?.checkpoint,
    savedRules: () => [...rules.values()],
    saveRule: (rule) => void rules.set(rule.id, rule),
    deleteRule: (id) => rules.delete(id),
  }
}

export function initial(input: CreateInput): Run.Info {
  return {
    id: input.id,
    task: input.task,
    agentID: input.agentID,
    agent: input.agent,
    model: input.model,
    parentRunID: input.parentRunID ?? null,
    sessionID: input.sessionID ?? null,
    status: "running",
    createdAt: new Date().toISOString(),
    finishedAt: null,
    answer: null,
    steps: 0,
    toolCalls: 0,
    toolErrors: 0,
    usage: TokenUsage.empty(),
  }
}

export function finished(info: Run.Info, outcome: Outcome): Run.Info {
  return {
    ...info,
    status: outcome.status,
    finishedAt: new Date().toISOString(),
    answer: outcome.answer,
    steps: outcome.steps,
    toolCalls: outcome.toolCalls,
    toolErrors: outcome.toolErrors,
    usage: outcome.usage,
  }
}
