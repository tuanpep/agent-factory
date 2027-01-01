export * as Store from "./store"

import type { Event } from "@xone/contracts/event"
import type { Knowledge } from "@xone/contracts/knowledge"
import type { Permission } from "@xone/contracts/permission"
import type { Presentation } from "@xone/contracts/presentation"
import type { Run } from "@xone/contracts/run"
import type { Session } from "@xone/contracts/session"
import type { TaskList } from "@xone/contracts/task-list"
import { Spend } from "@xone/contracts/spend"
import { TokenUsage } from "@xone/contracts/token-usage"
import type { Toolbox } from "@xone/contracts/toolbox"
import type { Wait } from "@xone/contracts/wait"

import type { Loop } from "./loop"
import type { Model } from "./model"
import type { Tool } from "./tool"
import { Wait as Waits } from "./wait"

/** A session still has running runs; cancel or wait for them before deleting it. */
export class SessionActiveError extends Error {
  override name = "SessionActiveError"
  constructor(readonly activeRunIDs: string[]) {
    super(`The session has ${activeRunIDs.length} active run(s)`)
  }
}

/** A stored session also keeps the resolved policy pins its first run started with. */
export interface SessionRecord extends Session.Info {
  policyPins?: Run.PartPin[]
  /** Tools that wrote in turns a branch replaced: its runs ask a person before writing with them. */
  confirmTools?: string[]
  /** Set once the session took untrusted input, and never cleared: its later runs start tainted. Not client data. */
  tainted?: boolean
}

/** A follow-up message waiting for a run, and whether it came from an untrusted source. */
export interface QueuedMessage {
  text: string
  tainted: boolean
  /** Given by the store. A checkpoint that lists it in `taken` removes the message. */
  id?: number
}

export type SessionPage = Omit<Session.Page, "items"> & { items: SessionRecord[] }

/** The request identity an integration caller started a run with, and the digest of what it sent. */
export interface RequestInput {
  caller: string
  id: string
  digest: string
}

/**
 * A run as a client that chose its own thread and run IDs (AG-UI) knows it. `caller` scopes the client's IDs, so no
 * caller reaches another's.
 */
export interface ClientRun {
  caller: string
  threadID: string
  clientRunID: string
  runID: string
  /** The last event of the run that this client run does not stream: 0 for the one that started it. */
  after: number
  /** Digest of what the client sent, so a repeat is told apart from a reuse of the ID. */
  digest: string
}

/** This caller already used this request identity: nothing was created. */
export class DuplicateRequestError extends Error {
  override name = "DuplicateRequestError"
}

export interface CreateInput {
  id: string
  task: string
  /** Validated declared run input values, kept for callers and display. */
  inputs?: Record<string, unknown>
  /** Session workspace files sent with the task. */
  attachments?: string[]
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
  /** The signed-in user who started it, when there is one. */
  userID?: string
  /** The agent principal that acted, when the agent acts as itself. */
  principalID?: string
  /** The trigger that started it, when a trigger did; used for per-trigger concurrency limits. */
  triggerID?: string
  /** Server-set origin of the run, inherited by subagent runs. */
  origin?: Run.Origin
  /** Bound to the run in the same write. A taken identity throws `DuplicateRequestError`, creating nothing. */
  request?: RequestInput
  /**
   * The client run that starts it, bound in the same write. A taken client run ID throws `DuplicateRequestError`,
   * creating nothing.
   */
  client?: Omit<ClientRun, "runID">
  /** Tool definitions the compiled agent resolved, kept for recovery. */
  pins?: Toolbox.ToolPin[]
  /** The agent, prompt, skill and policy versions the compiled agent resolved, kept for recovery. */
  parts?: Run.PartPin[]
  /** The configuration the run was accepted with, stored with it in the same write. */
  snapshot?: Run.Snapshot
}

export interface Outcome {
  status: Run.Status
  /** Why it ended, recorded on the run and on `run.finished`. */
  stopReason?: Run.StopReason
  /** What an error that ended the run came from, recorded on `run.finished`. */
  failure?: Run.Failure
  answer: string
  /** Validated structured result when the agent declared an output schema. */
  output?: unknown
  /** Source passages returned by successful knowledge tool calls, oldest first, without duplicates. */
  citations?: Knowledge.Citation[]
  /** Run-level warnings, such as declared output files still missing at the end. */
  warnings?: string[]
  presentation?: Presentation.Info
  steps: number
  toolCalls: number
  toolErrors: number
  usage: TokenUsage.Info
  /** The full history the model saw, for debugging. */
  messages: Model.Message[]
}

/** Which runs to sum cost over for spending limits. */
export interface CostQuery extends Spend.Query {
  /** ISO time; runs finished before it are excluded. A run still going counts whenever it started. */
  since: string
  /** The run currently open, whose usage the caller adds itself. */
  excludeRunID?: string
}

/**
 * Limits a list to records of some agents, or leaves those agents' records out. Applied before paging, totals and
 * counts.
 */
export interface AgentScope {
  agentIDs: readonly string[]
  exclude?: boolean
}

/** These runs and everything they delegated, which is deleted with them. */
export async function withDelegated(store: Pick<Store, "children">, runs: Run.Info[]): Promise<Run.Info[]> {
  const found = new Map(runs.map((run) => [run.id, run]))
  // A map's iteration also visits what is added while it runs.
  for (const run of found.values()) for (const child of await store.children(run.id)) found.set(child.id, child)
  return [...found.values()]
}

export function inAgentScope(scope: AgentScope | undefined): (agentID: string) => boolean {
  if (!scope) return () => true
  const ids = new Set(scope.agentIDs)
  return (agentID) => ids.has(agentID) !== (scope.exclude ?? false)
}

export interface ListSessionsQuery {
  scope?: AgentScope
  /** Sessions left out of the items and counts. */
  excludeIDs?: string[]
  /** Matches title or agent name, ignoring case. */
  q?: string
  agentIDs?: string[]
  archived?: boolean
  /** ISO time; sessions updated before it are left out. */
  since?: string
  /** Only sessions created by this user. Absent lists every session, legacy unowned ones included. */
  userID?: string
  limit?: number
  offset?: number
}

/** One page of runs, newest first. Filters combine. */
export interface RunPageQuery {
  scope?: AgentScope
  userID?: string
  agentID?: string
  /** Only runs started with this agent key. */
  agentKeyID?: string
  status?: Run.Info["status"]
  /** Leaves delegated runs out. */
  topLevel?: boolean
  /** Only runs that belong to no session. */
  sessionless?: boolean
  /** A run ID: only runs created before it. */
  cursor?: string
  limit?: number
}

export const RUN_PAGE_LIMIT = 50

/** Cuts `limit + 1` newest-first runs into a page and the cursor that continues it. */
export function runPage(found: Run.Info[], limit: number): Run.Page {
  const items = found.slice(0, limit)
  return { items, nextCursor: found.length > limit ? items.at(-1)!.id : null }
}

export type WriteInput = Pick<Run.Write, "id" | "runID" | "step" | "callID" | "tool" | "arguments" | "repeatable"> & {
  /** Where identical writes hold each other back: the session, or else the run at the top of the delegation tree. */
  scope: string
}

/** `refused` names the write that stands in the way: the same call already sent, or an identical unresolved one. */
export type WriteClaim = { write: Run.Write } & (
  | { kind: "refused" }
  /** `related`: another write of this tool in scope is unresolved and not safe to repeat. */
  | { kind: "ready"; related: boolean }
)

/** Sent, or confirmed to exist since, so an identical call would write twice. */
export function held(write: Run.Write): boolean {
  return (write.state === "dispatched" || write.state === "unknown") && write.reconciliation?.outcome !== "not_applied"
}

/** The states a write of this call may still be sent from. */
export const UNSENT: readonly Run.WriteState[] = ["requested", "authorized", "not_sent"]

/** The most characters stored of one tool result. */
export const RESULT_CHARS = 1_000_000
/** The most characters of tool results stored for one run. */
export const RUN_RESULT_CHARS = 4_000_000

/** A tool result kept for `read_result`, as the guards and projectors left it. Nothing else may be stored. */
export interface ResultInput {
  id: string
  runID: string
  tool: string
  trust: Tool.Trust
  content: string
}

/** `total` counts the whole result in characters; `content` holds less of it when a limit was reached. */
export type StoredResult = ResultInput & { total: number }

/** What of a result fits, given what its run has stored already. Both adapters cut alike. */
export function keptResult(content: string, used: number): string {
  const room = Math.max(0, Math.min(RESULT_CHARS, RUN_RESULT_CHARS - used))
  if (content.length <= room) return content
  // Never half of a surrogate pair.
  const last = content.charCodeAt(room - 1)
  return content.slice(0, last >= 0xd800 && last <= 0xdbff ? room - 1 : room)
}

/** `lost`: the run that asked to save is no longer running under that owner, so nothing was stored. */
export type TaskListSave =
  | { kind: "ok"; list: TaskList.Info }
  /** Saved by someone else meanwhile. `current` is what is stored now: undefined at revision 0. */
  | { kind: "conflict"; current: TaskList.Info | undefined }
  | { kind: "lost" }

/** A decision to move a pending wait to. */
export interface WaitDecision {
  status: Exclude<Wait.Status, "pending">
  action?: string
  data?: unknown
  by?: string
  via?: Wait.Via
  key?: string
}

/**
 * What a decision does to a wait, the same in every store. A wait moves once. A run that is no longer running cancels
 * it, and an answer past its expiry expires it instead. `won` says whether this call's decision is the stored one.
 */
export function decided(
  wait: Wait.Info,
  running: boolean,
  decision: WaitDecision,
  at: number,
): { won: boolean; wait: Wait.Info } {
  if (wait.status !== "pending") return { won: false, wait }
  const answered = decision.status === "resolved" || decision.status === "denied"
  const applied: WaitDecision =
    !running && decision.status !== "cancelled"
      ? { status: "cancelled" }
      : answered && at >= Date.parse(wait.expiresAt)
        ? { status: "expired" }
        : decision
  const { status, action, data, by, via, key } = applied
  return {
    won: applied === decision,
    wait: {
      ...wait,
      status,
      decision: {
        ...(action === undefined ? {} : { action }),
        ...(data === undefined ? {} : { data }),
        ...(by === undefined ? {} : { by }),
        ...(via === undefined ? {} : { via }),
        ...(key === undefined ? {} : { key }),
        at: new Date(at).toISOString(),
      },
    },
  }
}

/**
 * What `watch` hears from any process on the same store. A hint only: it may be lost, so whoever acts on one must
 * also find the same facts by reading. `resync` says some may have been missed.
 */
export type Signal =
  | { kind: "event"; runID: string }
  | { kind: "cancel"; runID: string }
  /** Live-only events of a run, passed on by the process that runs it. Never stored. */
  | { kind: "live"; runID: string; from: string; events: Event.EphemeralInput[] }
  | { kind: "resync" }

/** An outcome recorded as cancelled: no result, warnings or presentation is claimed for it. */
export function cancelled({ output: _, warnings: __, presentation: ___, ...outcome }: Outcome): Outcome {
  return { ...outcome, status: "aborted", stopReason: "cancelled", answer: "The run was cancelled." }
}

/**
 * The run store port. An event is stored before anyone hears of it; the engine keeps each run's appends in order and
 * reads a run's past between them, so a reader that replays and then follows never misses or repeats an event.
 */
export interface Store {
  /** Throws `DuplicateRequestError`, creating nothing, when `input.request` names an identity already bound. */
  create(input: CreateInput): Promise<Run.Info>
  /** What a caller's request identity was bound to. It outlives the run, so a deleted run is never run again. */
  request(caller: string, id: string): Promise<{ runID: string; digest: string } | undefined>
  /** The runs a caller started with this payload, oldest first. */
  requestRuns(caller: string, digest: string): Promise<string[]>
  /**
   * Creates a run that continues a session and makes it the session's last run, in one step. Undefined, creating
   * nothing, when the session's last run is no longer `previousRunID`: someone else continued it first. A `title`
   * replaces the session's. A `tainted` input marks the session in the same step.
   */
  continueSession(
    input: CreateInput & { sessionID: string; tainted?: boolean },
    previousRunID: string | null,
    title?: string,
  ): Promise<Run.Info | undefined>
  /**
   * Stamps the event with the next `seq` and the time, and stores it. Refused on a run that was adopted and has
   * finished: the process it was taken from may still be running it, and must add nothing after `run.finished`.
   * With `owner`, throws `Wait.Superseded` unless it still owns the run, so a process that lost a run publishes
   * nothing into it.
   */
  append(runID: string, input: Event.Input, owner?: string): Promise<Event.Info>
  /**
   * Records the outcome and appends `run.finished`, in one step. Finishing a finished run changes nothing and answers
   * with the event it already has, so a caller may retry. Undefined when `owner` does not own the run: another
   * process took it over. A run that `requestCancel` accepted is recorded as `cancelled`, whatever the outcome says.
   */
  finish(runID: string, owner: string, outcome: Outcome): Promise<Event.Info | undefined>
  get(runID: string): Promise<Run.Info | undefined>
  /** Batched lookup by ID: only the runs that exist, keyed by ID. */
  getRuns(ids: string[]): Promise<Map<string, Run.Info>>
  /** Newest first. */
  list(limit?: number): Promise<Run.Info[]>
  /** Newest first by ID, at most `limit` (`RUN_PAGE_LIMIT`) of the runs matching the query. */
  listPage(query?: RunPageQuery): Promise<Run.Page>
  /** Every run started by this user, newest first. For totals; lists use `listPage`. */
  listByUser(userID: string): Promise<Run.Info[]>
  /** The IDs of `listByUser`, without reading the runs. */
  runIDsByUser(userID: string): Promise<string[]>
  /** How many runs a trigger currently has in flight, for per-trigger concurrency limits. */
  runningForTrigger(triggerID: string): Promise<number>
  /** Direct child runs this run delegated, oldest first. */
  children(parentRunID: string): Promise<Run.Info[]>
  /**
   * What the runs matching the query spent: those finished at or after `since`, and those still running, which count
   * what their last checkpoint holds, so a limit sees what other processes are spending. A run's spend is its own,
   * without what it delegated.
   */
  costSince(query: CostQuery): Promise<number>
  /** The same spend as `costSince`, of every run, grouped by who spent it. */
  spending(since: string): Promise<Spend.Entry[]>
  /** Adds money a person spent outside any run, such as a proposal written for them. It counts against their limits. */
  charge(input: { userID: string; cost: number; at: string }): Promise<void>
  events(runID: string, after?: number): Promise<Event.Info[]>
  messages(runID: string): Promise<Model.Message[] | undefined>
  /** Renews the owner's lease: its runs are not orphans while `at` is recent. Times are epoch milliseconds. */
  heartbeat(owner: string, at: number): Promise<void>
  /**
   * Runs still marked running whose owner last renewed its lease before `staleBefore`, or never did. Each comes with
   * that owner, read together: `adopt` needs the one that was stale, not whoever owns the run by then.
   */
  orphans(staleBefore: number): Promise<{ runID: string; owner: string }[]>
  /**
   * Takes over an orphan: compare-and-swap. The run becomes `to`'s only if it is still running and `from` still owns
   * it, so when two processes find the same orphan only one wins. Returns whether this call took it.
   */
  adopt(runID: string, from: string, to: string): Promise<boolean>
  /**
   * Asks the process that owns a run to cancel it. True when the run is running and its owner renewed its lease at or
   * after `liveSince`: from then on it ends as cancelled, also if another process takes it over.
   */
  requestCancel(runID: string, liveSince: number): Promise<boolean>
  /** Which of these running runs `requestCancel` accepted. */
  cancelRequested(runIDs: readonly string[]): Promise<string[]>
  /**
   * Keeps a follow-up message for the run's owner to take, on the same conditions as `requestCancel`. A `tainted`
   * message marks the run's session in the same step. A `request` identity is bound to the run in the same step too:
   * a taken one throws `DuplicateRequestError`, keeping nothing.
   */
  sendMessage(
    runID: string,
    message: string,
    liveSince: number,
    tainted?: boolean,
    request?: RequestInput,
  ): Promise<boolean>
  /**
   * The run's waiting messages, oldest first. Nothing unless `owner` holds the running run. They stay until a
   * checkpoint lists them as taken, and ones a run leaves behind pass to the session's next run. With `last`, the run
   * is about to complete: when nothing waits, `sendMessage` refuses it from then on, until a read without `last`.
   */
  queuedMessages(runID: string, owner: string, last?: boolean): Promise<Required<QueuedMessage>[]>
  /** Hears the signals of every process on this store, this one's included. Returns what stops listening. */
  watch(listener: (signal: Signal) => void): Promise<() => Promise<void>>
  /** Passes live-only events on to watchers. Best effort. */
  relay(signal: Extract<Signal, { kind: "live" }>): Promise<void>
  /** The session a caller's thread continues, while that session exists. */
  thread(caller: string, threadID: string): Promise<string | undefined>
  /** Gives a thread its session, once: answers the session it has, which is another when it already had one. */
  bindThread(caller: string, threadID: string, sessionID: string): Promise<string>
  /** A thread's client runs, oldest first. They outlive their runs, so a deleted run is never run again. */
  clientRuns(caller: string, threadID: string): Promise<ClientRun[]>
  /** Binds another client run ID to a run. False, changing nothing, when the ID is taken. */
  bindClientRun(input: ClientRun): Promise<boolean>
  createSession(input: {
    id: string
    agentID: string
    agent: string
    /** The agent version resolved when the session started. */
    agentVersion?: number
    /** The policy versions resolved when the session started, so a promotion never changes its permissions. */
    policyPins?: Run.PartPin[]
    title: string
    userID?: string
    branchedFrom?: Session.BranchedFrom
    confirmTools?: string[]
    tainted?: boolean
  }): Promise<SessionRecord>
  getSession(sessionID: string): Promise<SessionRecord | undefined>
  /** Marks a session as having taken untrusted input. There is no way back. */
  taintSession(sessionID: string): Promise<void>
  updateSession(sessionID: string, input: Session.UpdateInput): Promise<SessionRecord | undefined>
  /** Deletes the session, its runs and every run they delegated. Refused while one of them is running. */
  deleteSession(sessionID: string): Promise<boolean>
  /** Deletes one run, with what it delegated. Refused while any of them is running. */
  deleteRun(runID: string): Promise<boolean>
  /** Undefined while nothing was ever saved, which is revision 0. */
  getTaskList(sessionID: string): Promise<TaskList.Info | undefined>
  /**
   * Compare-and-swap: replaces the session's task list only while its revision is still `expectedRevision`, and stores
   * it at the next one. Clearing is saving an empty list. With `run`, nothing is stored unless that owner holds that
   * running run. Deleted with its session, and throws for a session that does not exist.
   */
  saveTaskList(
    sessionID: string,
    expectedRevision: number,
    value: TaskList.Value,
    run?: { runID: string; owner: string },
  ): Promise<TaskListSave>
  /**
   * Compare-and-swap: gives the session the title `to` only while its title is still `from`, so a title a person or
   * another process set meanwhile is kept. Does not touch `updatedAt`. Returns whether it renamed.
   */
  renameSession(sessionID: string, from: string, to: string): Promise<boolean>
  /** Pinned first, then newest by last update. Answers one page, the matching total and archive counts. */
  listSessions(query?: ListSessionsQuery): Promise<SessionPage>
  /** A session's runs, oldest first. */
  runs(sessionID: string): Promise<Run.Info[]>
  /**
   * Stores what is needed to resume a run. Only the latest snapshot is kept. With `owner`, throws `Wait.Superseded`
   * and stores nothing unless it holds the running run.
   */
  checkpoint(runID: string, snapshot: Loop.Checkpoint, owner?: string): Promise<void>
  lastCheckpoint(runID: string): Promise<Loop.Checkpoint | undefined>
  /**
   * Stores a write as `requested`, in one step with the checks. The same call with the same arguments keeps its
   * record. A write that is not `repeatable` is refused while an identical one in scope is `held`. Undefined when
   * `owner` no longer holds the running run, like every write transition.
   */
  requestWrite(owner: string, input: WriteInput): Promise<WriteClaim | undefined>
  /** Compare-and-swap on the state. Undefined when the write is in none of `from`, or `owner` lost the run. */
  moveWrite(
    owner: string,
    id: string,
    from: readonly Run.WriteState[],
    to: Run.WriteState,
    detail?: string,
  ): Promise<Run.Write | undefined>
  /** `authorized` to `dispatched`, once: the only permission to send. Checks `held` again in the same step. */
  dispatchWrite(owner: string, id: string): Promise<WriteClaim | undefined>
  /** A run's writes, oldest first. */
  writes(runID: string): Promise<Run.Write[]>
  /**
   * Stores a tool result within `RESULT_CHARS` and `RUN_RESULT_CHARS`, and answers how many of its characters were
   * kept (0: nothing is stored). Undefined when `owner` no longer holds the running run. Deleted with its run.
   */
  saveResult(owner: string, input: ResultInput): Promise<{ kept: number; total: number } | undefined>
  /** A result stored by this run or by another run of its session. Undefined for any other. */
  readResult(runID: string, id: string): Promise<StoredResult | undefined>
  /** True when `readResult` could find something for this run. */
  hasResults(runID: string): Promise<boolean>
  /**
   * Records what was learned, once, beside the original outcome. Only for an `unknown` write, or a `dispatched` one
   * whose run has ended. Not a transition of the outcome, so it needs no lease.
   */
  reconcileWrite(id: string, reconciliation: Run.Reconciliation): Promise<Run.Write | undefined>
  /**
   * Stores a pending wait and the checkpoint to continue from, in one step, before anyone is asked. False, storing
   * nothing, when `owner` no longer holds the running run.
   */
  openWait(owner: string, wait: Wait.Info, checkpoint?: Loop.Checkpoint): Promise<boolean>
  getWait(id: string): Promise<Wait.Info | undefined>
  /** Waits, oldest first. */
  waits(query?: { runID?: string; status?: Wait.Status }): Promise<Wait.Info[]>
  /**
   * Moves a pending wait to its one terminal state, by `decided`, in one step against the run's state and `at`
   * (epoch milliseconds). With `owner`, nothing changes unless it holds the run: a process that lost a run may not
   * close what its successor waits on. Undefined for an unknown wait.
   */
  decideWait(
    id: string,
    decision: WaitDecision,
    at: number,
    owner?: string,
  ): Promise<{ won: boolean; wait: Wait.Info } | undefined>
  /** True while `owner` owns the run and it is running. */
  holds(runID: string, owner: string): Promise<boolean>
  /** Approvals kept beyond a run, oldest first. */
  savedRules(): Promise<Permission.SavedRule[]>
  saveRule(rule: Permission.SavedRule): Promise<void>
  /** Returns false when no rule has that ID. */
  deleteRule(id: string): Promise<boolean>
  close(): Promise<void>
}

/**
 * Each run's own usage: its recorded usage minus any direct child runs already folded into it. A parent records its
 * children's totals, and each child also records its own, so aggregates must count every run's own share once.
 * `runs` must include the direct children of every run whose own usage is read.
 */
export function ownUsage(runs: readonly Run.Info[]): Map<string, TokenUsage.Info> {
  const folded = new Map<string, TokenUsage.Info>()
  for (const run of runs) {
    if (!run.parentRunID) continue
    folded.set(run.parentRunID, TokenUsage.add(folded.get(run.parentRunID) ?? TokenUsage.empty(), run.usage))
  }
  return new Map(runs.map((run) => [run.id, TokenUsage.subtract(run.usage, folded.get(run.id) ?? TokenUsage.empty())]))
}

/** In-memory adapter: tests and evals, when nothing should be kept. */
export function memory(): Store {
  const runs = new Map<
    string,
    {
      info: Run.Info
      owner: string
      adopted?: true
      events: Event.Info[]
      messages?: Model.Message[]
      checkpoint?: Loop.Checkpoint
      cancelRequested?: true
      inbox?: Required<QueuedMessage>[]
      /** It is completing, so it takes no more messages. */
      sealed?: boolean
    }
  >()
  const watchers = new Set<(signal: Signal) => void>()
  let messageID = 0
  const charges: { userID: string; cost: number; at: string }[] = []
  const spentSince = (since: string, excludeRunID?: string): Spend.Entry[] => {
    const own = ownUsage([...runs.values()].map((run) => run.info))
    const outside = charges.flatMap(({ userID, cost, at }) => (at < since ? [] : [{ userID, agentIDs: [], cost }]))
    const ran = [...runs.values()].flatMap(({ info, checkpoint }) => {
      const running = info.status === "running"
      if (info.id === excludeRunID || (!running && (info.finishedAt ?? info.createdAt) < since)) return []
      const agentIDs = [info.agentID]
      for (let parent = info.parentRunID; parent; parent = runs.get(parent)?.info.parentRunID ?? null) {
        const agentID = runs.get(parent)?.info.agentID
        if (agentID && !agentIDs.includes(agentID)) agentIDs.push(agentID)
      }
      const cost = running ? (checkpoint?.usage.cost ?? 0) : Math.max(0, own.get(info.id)?.cost ?? 0)
      return [{ ...(info.userID === undefined ? {} : { userID: info.userID }), agentIDs, cost }]
    })
    return [...ran, ...outside]
  }
  const signal = (sent: Signal) => watchers.forEach((watcher) => queueMicrotask(() => watcher(structuredClone(sent))))
  const sessions = new Map<string, SessionRecord>()
  const requests = new Map<string, { runID: string; digest: string; caller: string }>()
  const requestKey = (caller: string, id: string) => JSON.stringify([caller, id])
  const threads = new Map<string, string>()
  const clients: ClientRun[] = []
  const threadRuns = (caller: string, threadID: string) =>
    clients.filter((found) => found.caller === caller && found.threadID === threadID)
  const bindClient = (input: ClientRun) => {
    if (threadRuns(input.caller, input.threadID).some((found) => found.clientRunID === input.clientRunID)) return false
    clients.push(structuredClone(input))
    return true
  }
  const leases = new Map<string, number>()
  const rules = new Map<string, Permission.SavedRule>()
  const effects = new Map<string, { write: Run.Write; scope: string }>()
  const waiting = new Map<string, Wait.Info>()
  const results = new Map<string, StoredResult>()
  const taskLists = new Map<string, TaskList.Info>()
  /** Whether a result of run `owned` may be read by `runID`. */
  const visible = (runID: string, owned: string) => {
    const session = runs.get(runID)?.info.sessionID
    return runID === owned || (Boolean(session) && runs.get(owned)?.info.sessionID === session)
  }
  /** A finished run waits for nothing. */
  const closeWaits = (runID: string) =>
    waiting.forEach((wait, id) => {
      if (wait.runID !== runID || wait.status !== "pending") return
      waiting.set(id, decided(wait, false, { status: "cancelled" }, Date.now()).wait)
    })
  const holds = (runID: string, owner: string) => {
    const run = runs.get(runID)
    return run !== undefined && run.owner === owner && run.info.status === "running"
  }
  const holding = (scope: string, tool: string) =>
    [...effects.values()].filter((other) => other.scope === scope && other.write.tool === tool && held(other.write))
  const set = (id: string, patch: Partial<Run.Write>) => {
    const found = effects.get(id)!
    found.write = { ...found.write, ...patch, updatedAt: new Date().toISOString() }
    return structuredClone(found.write)
  }
  const entry = (runID: string) => {
    const found = runs.get(runID)
    if (!found) throw new Error(`Unknown run ${runID}`)
    return found
  }
  const bindRequest = (request: RequestInput, runID: string) => {
    const key = requestKey(request.caller, request.id)
    if (requests.has(key)) throw new DuplicateRequestError("This request ID is already bound to a run")
    requests.set(key, { runID, digest: request.digest, caller: request.caller })
  }
  const insert = (input: CreateInput) => {
    // Checked first, so a refusal leaves no request identity bound.
    const client = input.client
    if (client && threadRuns(client.caller, client.threadID).some((found) => found.clientRunID === client.clientRunID))
      throw new DuplicateRequestError("This run ID is already bound to a run")
    if (input.request) bindRequest(input.request, input.id)
    const info = initial(input)
    runs.set(input.id, { info, owner: input.owner, events: [] })
    if (client) bindClient({ ...client, runID: input.id })
    return info
  }
  const push = (runID: string, input: Event.Input) => {
    const events = entry(runID).events
    const event = { ...input, runID, seq: events.length + 1, time: new Date().toISOString() } as Event.Info
    events.push(event)
    signal({ kind: "event", runID })
    return event
  }
  function taint(sessionID: string) {
    const found = sessions.get(sessionID)
    if (found) sessions.set(sessionID, { ...found, tainted: true })
  }
  /** The running run whose owner holds a lease renewed since then. */
  const attended = (runID: string, liveSince: number) => {
    const run = runs.get(runID)
    if (!run || run.info.status !== "running" || (leases.get(run.owner) ?? -Infinity) < liveSince) return undefined
    return run
  }

  function withDelegatedIDs(roots: { info: Run.Info }[]) {
    const ids = new Set<string>(roots.map((run) => run.info.id))
    for (const id of ids) runs.forEach((run) => run.info.parentRunID === id && ids.add(run.info.id))
    return ids
  }

  function refuseActive(ids: Set<string>) {
    const active = [...ids].filter((id) => runs.get(id)!.info.status === "running")
    if (active.length) throw new SessionActiveError(active)
  }

  function forgetRun(id: string) {
    runs.delete(id)
    waiting.forEach((wait, waitID) => {
      if (wait.runID === id) waiting.delete(waitID)
    })
    effects.forEach(({ write }, effectID) => {
      if (write.runID === id) effects.delete(effectID)
    })
    results.forEach((result, resultID) => {
      if (result.runID === id) results.delete(resultID)
    })
  }

  return {
    create: async (input) => insert(input),
    thread: async (caller, threadID) => threads.get(requestKey(caller, threadID)),
    async bindThread(caller, threadID, sessionID) {
      const key = requestKey(caller, threadID)
      const found = threads.get(key)
      if (found !== undefined) return found
      threads.set(key, sessionID)
      return sessionID
    },
    clientRuns: async (caller, threadID) => structuredClone(threadRuns(caller, threadID)),
    bindClientRun: async (input) => bindClient(input),
    request: async (caller, id) => {
      const found = requests.get(requestKey(caller, id))
      return found && { runID: found.runID, digest: found.digest }
    },
    requestRuns: async (caller, digest) =>
      [...requests.values()]
        .filter((entry) => entry.caller === caller && entry.digest === digest)
        .map((entry) => entry.runID),
    async continueSession(input, previousRunID, title) {
      const found = sessions.get(input.sessionID)
      if (!found || found.lastRunID !== previousRunID) return undefined
      // Stored first: a taken request identity leaves the session as it was.
      const info = insert(input)
      // What earlier runs of the session did not read is this run's to answer.
      const left = [...runs.values()].flatMap((run) =>
        run.info.sessionID === found.id ? (run.inbox?.splice(0) ?? []) : [],
      )
      entry(input.id).inbox = left.toSorted((a, b) => a.id - b.id)
      sessions.set(found.id, {
        ...found,
        title: title ?? found.title,
        lastRunID: input.id,
        ...(input.tainted ? { tainted: true } : {}),
        updatedAt: new Date().toISOString(),
      })
      return info
    },
    async append(runID, input, owner) {
      const run = entry(runID)
      if (owner !== undefined && run.owner !== owner) throw new Waits.Superseded()
      if (run.adopted && run.info.status !== "running") throw new Error(`Run ${runID} was taken over and has finished`)
      return push(runID, input)
    },
    async finish(runID, owner, outcome) {
      const run = entry(runID)
      if (run.owner !== owner) return undefined
      if (run.info.status !== "running") return run.events.findLast((event) => event.type === "run.finished")
      const final = run.cancelRequested ? cancelled(outcome) : outcome
      run.info = finished(run.info, final)
      run.messages = final.messages
      closeWaits(runID)
      return push(runID, finishedEvent(final))
    },
    get: async (runID) => runs.get(runID)?.info,
    getRuns: async (ids) => {
      const found = new Map<string, Run.Info>()
      for (const id of ids) {
        const run = runs.get(id)
        if (run) found.set(id, run.info)
      }
      return found
    },
    list: async (limit = 50) =>
      [...runs.values()]
        .map((run) => run.info)
        .reverse()
        .slice(0, limit),
    listPage: async (query = {}) => {
      const limit = query.limit ?? RUN_PAGE_LIMIT
      const inScope = inAgentScope(query.scope)
      const found = [...runs.values()]
        .map((run) => run.info)
        .filter(
          (info) =>
            inScope(info.agentID) &&
            (query.userID === undefined || info.userID === query.userID) &&
            (query.agentID === undefined || info.agentID === query.agentID) &&
            (query.agentKeyID === undefined ||
              (info.origin?.kind === "agent_key" && info.origin.keyID === query.agentKeyID)) &&
            (query.status === undefined || info.status === query.status) &&
            (!query.topLevel || info.parentRunID === null) &&
            (!query.sessionless || info.sessionID === null) &&
            (query.cursor === undefined || info.id < query.cursor),
        )
        .toSorted((a, b) => (a.id < b.id ? 1 : -1))
      return runPage(found.slice(0, limit + 1), limit)
    },
    runIDsByUser: async (userID) =>
      [...runs.values()]
        .filter((run) => run.info.userID === userID)
        .map((run) => run.info.id)
        .reverse(),
    listByUser: async (userID) =>
      [...runs.values()]
        .filter((run) => run.info.userID === userID)
        .map((run) => run.info)
        .reverse(),
    runningForTrigger: async (triggerID) =>
      [...runs.values()].filter((run) => run.info.status === "running" && run.info.triggerID === triggerID).length,
    children: async (parentRunID) =>
      [...runs.values()].map((run) => run.info).filter((run) => run.parentRunID === parentRunID),
    costSince: async (query) => Spend.total(spentSince(query.since, query.excludeRunID), query),
    spending: async (since) => spentSince(since),
    charge: async (input) => void charges.push(structuredClone(input)),
    events: async (runID, after = 0) => (runs.get(runID)?.events ?? []).filter((event) => event.seq > after),
    messages: async (runID) => runs.get(runID)?.messages,
    heartbeat: async (owner, at) => void leases.set(owner, at),
    orphans: async (staleBefore) =>
      [...runs.values()]
        .filter((run) => run.info.status === "running" && (leases.get(run.owner) ?? -Infinity) < staleBefore)
        .map((run) => ({ runID: run.info.id, owner: run.owner })),
    async adopt(runID, from, to) {
      const run = runs.get(runID)
      if (!run || run.owner !== from || run.info.status !== "running") return false
      run.owner = to
      run.adopted = true
      return true
    },
    async requestCancel(runID, liveSince) {
      const run = attended(runID, liveSince)
      if (!run) return false
      run.cancelRequested = true
      signal({ kind: "cancel", runID })
      return true
    },
    cancelRequested: async (runIDs) =>
      runIDs.filter((runID) => {
        const run = runs.get(runID)
        return run?.cancelRequested === true && run.info.status === "running"
      }),
    async sendMessage(runID, message, liveSince, tainted, request) {
      const run = attended(runID, liveSince)
      if (!run || run.cancelRequested || run.sealed) return false
      if (request) bindRequest(request, runID)
      ;(run.inbox ??= []).push({ text: message, tainted: tainted === true, id: ++messageID })
      if (tainted && run.info.sessionID !== null) taint(run.info.sessionID)
      return true
    },
    async queuedMessages(runID, owner, last) {
      if (!holds(runID, owner)) return []
      const run = entry(runID)
      run.sealed = last === true && !run.inbox?.length
      return structuredClone(run.inbox ?? [])
    },
    async watch(listener) {
      watchers.add(listener)
      return async () => void watchers.delete(listener)
    },
    relay: async (sent) => signal(sent),
    async createSession(input) {
      const now = new Date().toISOString()
      const { agentVersion, policyPins, tainted, ...fields } = input
      const info: SessionRecord = {
        ...fields,
        ...(tainted ? { tainted: true } : {}),
        ...(agentVersion === undefined ? {} : { agentVersion }),
        ...(policyPins === undefined ? {} : { policyPins: structuredClone(policyPins) }),
        pinned: false,
        archived: false,
        createdAt: now,
        updatedAt: now,
        lastRunID: null,
      }
      sessions.set(input.id, info)
      return structuredClone(info)
    },
    async getSession(sessionID) {
      const found = sessions.get(sessionID)
      return found && structuredClone(found)
    },
    taintSession: async (sessionID) => taint(sessionID),
    async updateSession(sessionID, input) {
      const found = sessions.get(sessionID)
      if (!found) return undefined
      const next: SessionRecord = { ...found, ...input, updatedAt: new Date().toISOString() }
      sessions.set(sessionID, next)
      return structuredClone(next)
    },
    async deleteSession(sessionID) {
      // The session's runs and what they delegated.
      const doomed = withDelegatedIDs([...runs.values()].filter((run) => run.info.sessionID === sessionID))
      refuseActive(doomed)
      if (!sessions.delete(sessionID)) return false
      threads.forEach((found, key) => found === sessionID && threads.delete(key))
      taskLists.delete(sessionID)
      doomed.forEach(forgetRun)
      return true
    },
    async deleteRun(runID) {
      const found = runs.get(runID)
      if (!found) return false
      const doomed = withDelegatedIDs([found])
      refuseActive(doomed)
      doomed.forEach(forgetRun)
      return true
    },
    getTaskList: async (sessionID) => structuredClone(taskLists.get(sessionID)),
    async saveTaskList(sessionID, expectedRevision, value, run) {
      if (run && !holds(run.runID, run.owner)) return { kind: "lost" }
      const current = taskLists.get(sessionID)
      if ((current?.revision ?? 0) !== expectedRevision) return { kind: "conflict", current: structuredClone(current) }
      if (!sessions.has(sessionID)) throw new Error(`Unknown session ${sessionID}`)
      const list = { ...structuredClone(value), revision: expectedRevision + 1 }
      taskLists.set(sessionID, list)
      return { kind: "ok", list: structuredClone(list) }
    },
    async renameSession(sessionID, from, to) {
      const found = sessions.get(sessionID)
      if (!found || found.title !== from) return false
      sessions.set(sessionID, { ...found, title: to })
      return true
    },
    async listSessions(query = {}) {
      const inScope = inAgentScope(query.scope)
      const excluded = new Set(query.excludeIDs)
      const all = [...sessions.values()].filter(
        (session) =>
          !excluded.has(session.id) &&
          (query.userID === undefined || session.userID === query.userID) &&
          inScope(session.agentID),
      )
      const counts = { active: 0, archived: 0 }
      all.forEach((session) => (session.archived ? counts.archived++ : counts.active++))
      const term = query.q?.trim().toLowerCase()
      const agentIDs = query.agentIDs ?? []
      const matching = all
        .filter(
          (session) =>
            (query.archived === undefined || session.archived === query.archived) &&
            (!term || session.title.toLowerCase().includes(term) || session.agent.toLowerCase().includes(term)) &&
            (!agentIDs.length || agentIDs.includes(session.agentID)) &&
            (!query.since || session.updatedAt >= query.since),
        )
        .toSorted(
          (a, b) =>
            Number(b.pinned) - Number(a.pinned) || b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id),
        )
      const offset = query.offset ?? 0
      const limit = query.limit ?? 50
      return { items: matching.slice(offset, offset + limit), total: matching.length, counts }
    },
    runs: async (sessionID) => [...runs.values()].map((run) => run.info).filter((info) => info.sessionID === sessionID),
    async checkpoint(runID, snapshot, owner) {
      if (owner !== undefined && !holds(runID, owner)) throw new Waits.Superseded()
      entry(runID).checkpoint = structuredClone(snapshot)
      const taken = new Set(snapshot.taken)
      if (taken.size) runs.forEach((run) => (run.inbox &&= run.inbox.filter((message) => !taken.has(message.id))))
    },
    lastCheckpoint: async (runID) => runs.get(runID)?.checkpoint,
    async saveResult(owner, input) {
      if (!holds(input.runID, owner)) return undefined
      const used = [...results.values()]
        .filter((result) => result.runID === input.runID)
        .reduce((sum, result) => sum + result.content.length, 0)
      const content = keptResult(input.content, used)
      const total = input.content.length
      if (content) results.set(input.id, { ...input, content, total })
      return { kept: content.length, total }
    },
    async readResult(runID, id) {
      const found = results.get(id)
      return found && visible(runID, found.runID) ? { ...found } : undefined
    },
    hasResults: async (runID) => [...results.values()].some((result) => visible(runID, result.runID)),
    async requestWrite(owner, { scope, ...input }) {
      if (!holds(input.runID, owner)) return undefined
      const others = holding(scope, input.tool)
      const related = others.some((other) => !other.write.repeatable && other.write.reconciliation === undefined)
      const same = [...effects.values()].find(
        ({ write }) =>
          write.runID === input.runID &&
          write.step === input.step &&
          write.callID === input.callID &&
          write.tool === input.tool &&
          write.arguments === input.arguments,
      )
      if (same && !UNSENT.includes(same.write.state)) return { kind: "refused", write: structuredClone(same.write) }
      const blocker = input.repeatable ? undefined : others.find((other) => other.write.arguments === input.arguments)
      if (blocker) return { kind: "refused", write: structuredClone(blocker.write) }
      if (same) return { kind: "ready", write: set(same.write.id, { state: "requested" }), related }
      const now = new Date().toISOString()
      const write: Run.Write = { ...input, state: "requested", createdAt: now, updatedAt: now }
      effects.set(write.id, { write, scope })
      return { kind: "ready", write: structuredClone(write), related }
    },
    async moveWrite(owner, id, from, to, detail) {
      const found = effects.get(id)
      if (!found || !holds(found.write.runID, owner) || !from.includes(found.write.state)) return undefined
      return set(id, { state: to, ...(detail === undefined ? {} : { detail }) })
    },
    async dispatchWrite(owner, id) {
      const found = effects.get(id)
      if (!found || !holds(found.write.runID, owner) || found.write.state !== "authorized") return undefined
      const { write, scope } = found
      const others = holding(scope, write.tool).filter((other) => other.write.id !== id)
      const blocker = write.repeatable ? undefined : others.find((other) => other.write.arguments === write.arguments)
      if (blocker) return { kind: "refused", write: structuredClone(blocker.write) }
      return { kind: "ready", write: set(id, { state: "dispatched" }), related: false }
    },
    writes: async (runID) =>
      [...effects.values()].filter(({ write }) => write.runID === runID).map(({ write }) => structuredClone(write)),
    async reconcileWrite(id, reconciliation) {
      const found = effects.get(id)
      if (!found || found.write.reconciliation) return undefined
      const ended = runs.get(found.write.runID)?.info.status !== "running"
      if (found.write.state !== "unknown" && !(found.write.state === "dispatched" && ended)) return undefined
      return set(id, { reconciliation })
    },
    async openWait(owner, wait, checkpoint) {
      if (!holds(wait.runID, owner)) return false
      waiting.set(wait.id, structuredClone(wait))
      if (checkpoint) entry(wait.runID).checkpoint = structuredClone(checkpoint)
      return true
    },
    getWait: async (id) => structuredClone(waiting.get(id)),
    waits: async (query = {}) =>
      [...waiting.values()]
        .filter(
          (wait) =>
            (query.runID === undefined || wait.runID === query.runID) &&
            (query.status === undefined || wait.status === query.status),
        )
        .map((wait) => structuredClone(wait)),
    async decideWait(id, decision, at, owner) {
      const found = waiting.get(id)
      if (!found) return undefined
      if (owner !== undefined && !holds(found.runID, owner)) return { won: false, wait: structuredClone(found) }
      const result = decided(found, runs.get(found.runID)?.info.status === "running", decision, at)
      waiting.set(id, result.wait)
      return structuredClone(result)
    },
    holds: async (runID, owner) => holds(runID, owner),
    savedRules: async () => [...rules.values()],
    saveRule: async (rule) => void rules.set(rule.id, rule),
    deleteRule: async (id) => rules.delete(id),
    close: async () => {},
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
    ...(input.userID ? { userID: input.userID } : {}),
    ...(input.principalID ? { principalID: input.principalID } : {}),
    ...(input.triggerID ? { triggerID: input.triggerID } : {}),
    ...(input.origin ? { origin: input.origin } : {}),
    ...(input.request ? { request: { caller: input.request.caller, id: input.request.id } } : {}),
    ...(input.inputs === undefined ? {} : { inputs: input.inputs }),
    ...(input.attachments?.length ? { attachments: input.attachments } : {}),
    ...(input.pins?.length ? { pins: input.pins } : {}),
    ...(input.parts?.length ? { parts: input.parts } : {}),
    ...(input.snapshot ? { snapshot: input.snapshot } : {}),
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
    ...(outcome.stopReason ? { stopReason: outcome.stopReason } : {}),
    finishedAt: new Date().toISOString(),
    answer: outcome.answer,
    ...(outcome.output !== undefined ? { output: outcome.output } : {}),
    ...(outcome.citations?.length ? { citations: outcome.citations } : {}),
    ...(outcome.warnings?.length ? { warnings: outcome.warnings } : {}),
    ...(outcome.status === "completed" && outcome.presentation && { presentation: outcome.presentation }),
    steps: outcome.steps,
    toolCalls: outcome.toolCalls,
    toolErrors: outcome.toolErrors,
    usage: outcome.usage,
  }
}

/** The last event of a run, from its outcome. */
export function finishedEvent(outcome: Outcome): Event.Input {
  return {
    type: "run.finished",
    status: outcome.status,
    ...(outcome.stopReason ? { stopReason: outcome.stopReason } : {}),
    ...(outcome.status === "failed" && outcome.failure ? { failure: outcome.failure } : {}),
    answer: outcome.answer,
    ...(outcome.output !== undefined ? { output: outcome.output } : {}),
    ...(outcome.citations?.length ? { citations: outcome.citations } : {}),
    ...(outcome.warnings?.length ? { warnings: outcome.warnings } : {}),
    ...(outcome.status === "completed" && outcome.presentation && { presentation: outcome.presentation }),
    steps: outcome.steps,
    toolCalls: outcome.toolCalls,
    toolErrors: outcome.toolErrors,
    usage: outcome.usage,
  }
}
