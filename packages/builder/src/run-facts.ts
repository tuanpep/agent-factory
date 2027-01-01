export * as RunFacts from "./run-facts"

import { Store } from "@xone/agent/store"
import type { AgentRecord } from "@xone/contracts/agent-record"
import type { Event } from "@xone/contracts/event"
import type { Run } from "@xone/contracts/run"
import { RunFact } from "@xone/contracts/run-fact"

import type { RunFactStore } from "./run-fact-store"

const DEFAULT_LIMIT = 1_000
const BATCH = 100

export interface Input {
  /** The run store facts are read from. */
  runs: Store.Store
  facts: RunFactStore.Store
  agent: (agentID: string) => { scope: AgentRecord.Scope; teamID: string | null } | undefined
  /** Records that a write was settled, with the fact revision that shows it. */
  settled: (by: string | null, runID: string, revision: number | null) => Promise<unknown>
}

export function create(deps: Input) {
  const { runs, facts } = deps

  /**
   * Brings the fact of a finished run up to date, appending a revision only when something changed. Answers the latest
   * one; undefined for a run that is running or gone and was never recorded.
   */
  async function refresh(runID: string): Promise<RunFact.Info | undefined> {
    const previous = (await facts.latest([runID])).get(runID)
    const run = await runs.get(runID)
    if (!run || run.status === "running" || !run.finishedAt) return previous
    const [events, waits, writes, children, test] = await Promise.all([
      runs.events(runID),
      runs.waits({ runID }),
      runs.writes(runID),
      runs.children(runID),
      isTest(run),
    ])
    // Deleted while it was being read: what came back may be partial.
    if (!(await runs.get(runID))) return previous
    const record = previous ? undefined : deps.agent(run.agentID)
    const fact = RunFact.Info.parse({
      ...project(run, events, waits, writes, children),
      workClass: test || previous?.workClass === "test" ? "test" : workClass(run.origin, run.triggerID),
      scope: previous ? previous.scope : record?.scope,
      teamID: previous ? previous.teamID : (record?.teamID ?? undefined),
      revision: (previous?.revision ?? 0) + 1,
      recordedAt: new Date().toISOString(),
    })
    if (previous && Bun.deepEquals(comparable(previous), comparable(fact))) return previous
    // Another process appended that revision first: compare with what it wrote.
    return (await facts.append(fact)) ? fact : refresh(runID)
  }

  async function isTest(run: Run.Info): Promise<boolean> {
    if (run.snapshot?.target.kind === "draft") return true
    const parent = run.parentRunID ? await runs.get(run.parentRunID) : undefined
    return parent ? isTest(parent) : false
  }

  /** The fact is caught up at the next refresh, so a failure here never fails what already happened to the run. */
  const attempt = (runID: string) =>
    refresh(runID).catch((cause: unknown) => {
      console.error(`Could not record the facts of run ${runID}.`, cause)
      return undefined
    })

  return {
    /** The run store with facts kept as runs end, writes are settled and chats are deleted. */
    wrap: (store: Store.Store): Store.Store => ({
      ...store,
      finish: async (runID, owner, outcome) => {
        const event = await store.finish(runID, owner, outcome)
        if (event) await attempt(runID)
        return event
      },
      reconcileWrite: async (id, reconciliation) => {
        const write = await store.reconcileWrite(id, reconciliation)
        if (!write) return write
        const fact = await attempt(write.runID)
        await deps.settled(reconciliation.by ?? null, write.runID, fact?.revision ?? null)
        return write
      },
      // The facts are the last chance to keep what happened, so a failure here keeps the chat.
      deleteSession: async (sessionID) => {
        for (const run of await Store.withDelegated(store, await store.runs(sessionID))) await refresh(run.id)
        return store.deleteSession(sessionID)
      },
      deleteRun: async (runID) => {
        const roots = [...(await store.getRuns([runID])).values()]
        for (const run of await Store.withDelegated(store, roots)) await refresh(run.id)
        return store.deleteRun(runID)
      },
    }),

    /** Records the finished runs that have no fact yet, a page at a time. Safe to repeat. Answers how many it added. */
    async backfill(batch = BATCH): Promise<number> {
      let cursor: string | undefined
      let added = 0
      do {
        const page = await runs.listPage({ limit: batch, ...(cursor ? { cursor } : {}) })
        const known = await facts.latest(page.items.map((run) => run.id))
        for (const run of page.items.filter((run) => run.status !== "running" && !known.has(run.id)))
          if (await attempt(run.id)) added++
        cursor = page.nextCursor ?? undefined
      } while (cursor)
      return added
    },

    async list(query: RunFact.Query = {}): Promise<RunFact.Export> {
      const { runID, limit = DEFAULT_LIMIT, ...filters } = RunFact.Query.parse(query)
      const found = runID ? await facts.revisions(runID) : await facts.list(filters, limit + 1)
      return { generatedAt: new Date().toISOString(), items: found.slice(0, limit), truncated: found.length > limit }
    },
  }
}

const comparable = ({ revision: _, recordedAt: __, ...fact }: RunFact.Info) => JSON.parse(JSON.stringify(fact))

function workClass(origin: Run.Origin | undefined, triggerID: string | undefined): RunFact.WorkClass {
  if (!origin) return triggerID ? "background" : "interactive"
  if (origin.kind === "cron" || origin.kind === "webhook" || origin.kind === "agent_key") return "background"
  // An MCP grant is a person's signed-in app; a bare key is not a person.
  return (origin.kind === "mcp" || origin.kind === "a2a") && origin.keyID ? "background" : "interactive"
}

function originOf(origin: Run.Origin): RunFact.Origin {
  return {
    kind: origin.kind,
    ...("triggerID" in origin ? { triggerID: origin.triggerID } : {}),
    ...("keyID" in origin && origin.keyID ? { keyID: origin.keyID } : {}),
    ...("grantID" in origin && origin.grantID ? { grantID: origin.grantID } : {}),
  }
}

/** Every field is picked by name: a field added to a run, event or write never reaches a fact by itself. */
function project(
  run: Run.Info,
  events: Event.Info[],
  waits: Awaited<ReturnType<Store.Store["waits"]>>,
  writes: Run.Write[],
  children: Run.Info[],
) {
  const called = events.flatMap((event) => (event.type === "tool.called" ? [event] : []))
  // A tool name that resolved to nothing is whatever the model wrote.
  const names = new Set([
    "ask_user",
    ...(run.pins ?? []).map((pin) => pin.toolName),
    ...called.filter((event) => event.effect).map((event) => event.tool),
    ...writes.map((write) => write.tool),
    ...waits.map((wait) => wait.tool),
  ])
  const named = (tool: string) => (names.has(tool) ? tool : "unknown")
  const key = (event: { step: number; callID: string }) => `${event.step}:${event.callID}`
  const finished = new Map(
    events.flatMap((event) => (event.type === "tool.finished" ? [[key(event), event] as const] : [])),
  )
  const delegated = new Map(
    events.flatMap((event) => (event.type === "subagent.started" ? [[key(event), event.childRunID] as const] : [])),
  )
  const target = run.snapshot?.target
  return {
    runID: run.id,
    parentRunID: run.parentRunID ?? undefined,
    sessionID: run.sessionID ?? undefined,
    agentID: run.agentID,
    target: target && {
      kind: target.kind,
      number: target.kind === "version" ? target.version : target.revision,
      hash: target.hash,
    },
    userID: run.userID,
    accountID: run.principalID ?? run.userID,
    origin: run.origin && originOf(run.origin),
    model: run.model,
    status: run.status,
    stopReason: run.stopReason,
    startedAt: run.createdAt,
    finishedAt: run.finishedAt,
    steps: run.steps,
    toolCalls: run.toolCalls,
    toolErrors: run.toolErrors,
    usage: run.usage,
    own: Store.ownUsage([run, ...children]).get(run.id),
    actions: called.map((event) => {
      const result = finished.get(key(event))
      const pin = event.pin ?? result?.pin
      return {
        step: event.step,
        tool: named(event.tool),
        effect: event.effect,
        toolboxID: pin?.toolboxID,
        toolboxVersion: pin?.toolboxVersion,
        approval: result?.approval,
        notRun: result?.notRun,
        outcome: result ? (result.isError ? "error" : "ok") : "unknown",
        time: event.time,
        durationMs: result?.durationMs,
        effectID: result?.write?.effectID,
        childRunID: delegated.get(key(event)),
      }
    }),
    approvals: waits.map((wait) => ({
      id: wait.id,
      step: wait.step,
      tool: wait.tool,
      kind: wait.kind,
      status: wait.status,
      decidedBy: wait.decision?.by,
      askedAt: wait.createdAt,
      decidedAt: wait.decision?.at,
    })),
    writes: writes.map((write) => ({
      id: write.id,
      step: write.step,
      tool: write.tool,
      state: write.state,
      repeatable: write.repeatable,
      reconciliation: write.reconciliation,
      createdAt: write.createdAt,
      updatedAt: write.updatedAt,
    })),
  }
}
