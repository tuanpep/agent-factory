export * as Engine from "./engine"

import type { Agent as AgentContract } from "@xone/contracts/agent"
import type { Event } from "@xone/contracts/event"
import { Id } from "@xone/contracts/id"
import { Memory } from "@xone/contracts/memory"
import type { Run } from "@xone/contracts/run"
import type { Permission as PermissionContract } from "@xone/contracts/permission"
import type { Session } from "@xone/contracts/session"
import type { Settings as SettingsContract } from "@xone/contracts/settings"
import { Spend } from "@xone/contracts/spend"
import { TokenUsage } from "@xone/contracts/token-usage"

import type { Agent } from "./agent"
import { Connection } from "./connection"
import { Delegation } from "./delegation"
import { Completion } from "./completion"
import type { ContextSelect } from "./context-select"
import type { Guard } from "./guard"
import { Input } from "./input"
import { Loop } from "./loop"
import type { Model } from "./model"
import { SwitchGate } from "./switch-gate"
import { Output } from "./output"
import { Permission } from "./permission"
import { PermissionPolicy } from "./permission/policy"
import { Prompts } from "./prompts"
import { Queue } from "./queue"
import { Redact } from "./redact"
import { Screen } from "./screen"
import { Store } from "./store"
import { Title } from "./title"
import { Tool } from "./tool"
import { ToolSearch } from "./tool/search"
import { TaskTool } from "./tool/task"
import { TasksTool } from "./tool/tasks"
import { Wait } from "./wait"
import type { Wait as WaitContract } from "@xone/contracts/wait"
import type { TaskList } from "@xone/contracts/task-list"

/** Behavior a run snapshots at start. Settings updates apply to later runs, not active ones. */
export interface Behavior {
  model: Model.Info
  ruleset: PermissionContract.Ruleset
  permissionTimeoutMs: number
  /** What an unattended run does when a tool asks for approval or a question. Defaults to `reject`. */
  unattendedOnAsk?: SettingsContract.Info["unattended"]["onAsk"]
  /** How long a background ask of an agent with an owner waits. Defaults to 24 hours. */
  unattendedWaitMs?: number
  compaction?: { triggerTokens?: number; keepRecent: number; model?: Model.Info }
  /** The model's context window, when known. See `Loop.Options.context`. */
  context?: ContextSelect.Window
  toolOutputMaxChars?: number
  repeatLimit?: number
  quotas?: SettingsContract.Info["quotas"]
  runLimits?: SettingsContract.Info["runLimits"]
  leaseMs?: number
  maxResumes?: number
  titles?: boolean
}

/** One remembered text; shared entries are agent-wide and injected before personal ones with a label. */
export interface MemoryEntry {
  /** Names the entry in the record of what a request held. */
  id?: string
  text: string
  shared?: boolean
  /** Pinned entries are always injected, ignoring the character budget. */
  pinned?: boolean
}

/** Returns remembered entries for an agent run within its character budget, shared entries first. */
export type MemorySource = (input: {
  agent: Agent.Info
  userID?: string
  /** The run the memories are for. */
  runID?: string
  task: string
  budgetChars: number
  mode: Memory.RecallMode
}) => Promise<readonly (string | MemoryEntry)[]>

export interface Options {
  /** Static snapshot when `settings` is absent (mostly tests). */
  model?: Model.Info
  agents: Agent.Registry
  store: Store.Store
  /** Long-term memory entries to inject into a run's system prompt. Absent: no injection. */
  memory?: MemorySource
  /** Reads workspace attachments referenced by run input and later messages. */
  attachments?: Model.AttachmentSource
  /** Files currently in a run's session workspace, for declared output file checks. */
  workspaceFiles?: (runID: string) => Promise<readonly { filename: string; mediaType?: string }[]>
  /** The base rules. An agent's own rules are layered over them. */
  ruleset?: PermissionContract.Ruleset
  permissionTimeoutMs?: number
  unattendedOnAsk?: SettingsContract.Info["unattended"]["onAsk"]
  unattendedWaitMs?: number
  compaction?: { triggerTokens?: number; keepRecent: number; model?: Model.Info }
  context?: ContextSelect.Window
  toolOutputMaxChars?: number
  repeatLimit?: number
  quotas?: SettingsContract.Info["quotas"]
  /** The teams and who is on them, for spending limits a team pays. Read at each check. */
  spendTeams?: () => readonly Spend.Team[]
  runLimits?: SettingsContract.Info["runLimits"]
  /** Live behavior provider; each new run and recovery snapshot current values for its agent. */
  settings?: (agent?: Agent.Info) => Behavior
  /** How often a waiting call reads its wait again, for replies another process accepted. Defaults to a second. */
  waitPollMs?: number
  /**
   * How often the store is read for what a lost signal would have told: cancel requests for runs going on here, and
   * new events of runs followed here that go on elsewhere. Defaults to a second.
   */
  followPollMs?: number
  /** This engine's ID, recorded on each run it owns. Defaults to a new `proc_` ID. */
  owner?: string
  /** How long the owner's lease lasts: runs of an owner that has not called `heartbeat` for this long are orphans. */
  leaseMs?: number
  /** `recover` closes a run as `interrupted` once it has been resumed this many times. Defaults to 3. */
  maxResumes?: number
  /**
   * Why a run's user, agent or other authority may no longer make tool calls, or undefined while it still may. Asked
   * before each approval and again right before each call is sent. `approvedBy` is who allowed the call.
   */
  authorize?: (run: Run.Info, approvedBy?: string) => Promise<string | undefined>
  /**
   * Whether this person may answer a wait of this run, by who they are now. Unset: the wait's `actor` or an admin.
   * The builder passes the same rule `authorizeCall` uses.
   */
  mayAnswer?: (run: Run.Info, responder: Responder) => boolean | Promise<boolean>
  /**
   * Which of these knowledge bases an account may search, for the prompt of a run that acts alone as it (see
   * `actingAlone`). Unset: such a run's prompt names none.
   */
  readableKnowledge?: (baseIDs: readonly string[], userID: string) => Promise<readonly string[]>
  /** True when background asks of this agent wait for a person instead of following `unattendedOnAsk`. */
  ownedWait?: (agentID: string) => boolean
  /**
   * Why this agent may not start a run. `child` is set for a delegated run and names the person it is for; `target` is
   * the definition the run would use.
   */
  agentRefusal?: (
    agentID: string,
    child?: { userID?: string },
    target?: Run.Target,
  ) => string | undefined | Promise<string | undefined>
  /**
   * The agent with the delegation targets this run's person may use now. Asked when a run starts and when it is taken
   * up again. The stored snapshot keeps what the definition itself names, so a target added here never stops a resume.
   */
  delegates?: (agent: Agent.Info, run: { userID?: string }) => Agent.Info | Promise<Agent.Info>
  /** Rules that hold now, whatever the run started with. Only ever narrows what its tools may do. */
  floor?: (agent: Agent.Info) => PermissionContract.Ruleset
  /** The host's checks before an approved provider switch. Unset: no run switches. See `SwitchGate`. */
  approveSwitch?: SwitchGate.Approve
  /** Content guards applied at the loop's stages in list order. */
  guards?: readonly Guard.Guard[]
  /**
   * Secret values that must never be recorded or shown, for one run. Also read by the default memory-write guard.
   * Include every value the run's store redacts: a result is checked against its schema after this redaction.
   */
  knownSecrets?: (runID: string) => readonly string[]
  /** Secret values that must not be stored in what these people write outside a run, such as a task list edit. */
  secretsOf?: (userIDs: readonly string[]) => Promise<readonly string[]>
  /** The clock for leases, in epoch milliseconds. Tests pass their own. */
  now?: () => number
  /** How deep delegation may go: a run at this depth cannot use `task`. Defaults to 2. */
  maxDepth?: number
  /** How many children of one run go at once; further `task` calls wait. Defaults to 4. */
  maxParallelChildren?: number
  /**
   * Name a session from its first task with one extra model call, started beside the run. Off by default, so a
   * scripted model's replies all go to runs. The session keeps the start of the task as its title when this fails.
   */
  titles?: boolean
  /** Redacts a live-only event before listeners see it; returning undefined drops it. */
  redactEphemeral?: (
    runID: string,
    event: Event.EphemeralInput,
  ) => Event.EphemeralInput | Event.EphemeralInput[] | undefined
  /** Flushes any text held back by `redactEphemeral` when the run closes. */
  flushEphemeral?: (runID: string) => Event.EphemeralInput | Event.EphemeralInput[] | undefined
}

/** Stored events and live-only ones (text deltas). Live-only events have no `seq`. */
export type Listener = (event: Event.Streamed) => void

/** How a run selects an agent release from a registry that versions agents. */
export type AgentSelector =
  | number
  | "draft"
  | {
      label?: string
      version?: number
      draft?: boolean
      /** Policy versions to keep while the rest of the agent follows its labels. */
      policyPins?: Run.PartPin[]
    }

type ResolvingRegistry = Agent.Registry & {
  get(id: string, selector?: AgentSelector): Agent.Info | undefined
  /** Compiles an agent for a selector and returns it, resolving pinned policies when present. */
  resolveAgent?(id: string, selector?: AgentSelector): Promise<Agent.Info | undefined> | Agent.Info | undefined
}

export interface StartInput {
  task?: string
  /** Declared input values already validated at the caller boundary, rendered into the first user message. */
  inputs?: Record<string, unknown>
  /** The agent's ID. Defaults to the registry's default agent, or the session's agent. */
  agentID?: string
  /** Resolve the agent through this label when starting a session or run; `production` by default. */
  label?: string
  /** Run this exact agent version instead of following a label. */
  version?: number
  /** Run the stored agent draft (Studio Test). */
  draft?: boolean
  /** Continue this session: the run starts from the previous run's history and uses the session's agent. */
  sessionID?: string
  parentRunID?: string
  /** The signed-in user starting it. Ignored for a subagent run, which carries its parent's. */
  userID?: string
  /** The agent principal that acts. A subagent run carries its parent's. */
  principalID?: string
  /** The trigger starting it, recorded so per-trigger concurrency limits can count running runs. */
  triggerID?: string
  /** Where the run started from. Server-set; a subagent run inherits its parent's origin. */
  origin?: Run.Origin
  /**
   * What to do when the session's last run is still going: `queue` (the default) adds a plain text message to it,
   * `refuse` throws `BusyError`. Losing the race to continue a session is a `BusyError` either way.
   */
  whenBusy?: "refuse" | "queue"
  /**
   * The integration request behind this start, bound in the same write as the run it creates, or as the message it
   * queues on a running one: a second start with the same identity throws `Store.DuplicateRequestError`.
   */
  request?: Store.RequestInput
  /**
   * The client run that starts it (AG-UI), bound in the same write: a second start with the same ID throws
   * `Store.DuplicateRequestError`.
   */
  client?: Omit<Store.ClientRun, "runID">
  /** Artifact IDs uploaded to the session workspace to include as content parts in the task message. */
  attachments?: readonly string[]
  /** A branch's first run: the history's attachment IDs, mapped to their copies in the branch's workspace. */
  copiedAttachments?: ReadonlyMap<string, string>
  /** Start tainted because the task came from an untrusted source such as a webhook body. */
  tainted?: boolean
  /** With `draft`: refuse the run unless the saved draft is still at this revision. */
  expectedDraftRevision?: number
  /**
   * Verified metadata of the attached files. When given, the run's input is checked against the agent it resolves to,
   * and refused before anything is stored or called.
   */
  files?: readonly Input.FileInfo[]
  /** The caller's span, recorded on `run.started`. A subagent run gets none. */
  traceLink?: Run.TraceLink
  /** With an `app` origin: the arguments of the one call that origin names. */
  direct?: { arguments: string }
}

/** What a child inherits from the run that started it. */
type Parent = { runID: string; rules?: PermissionContract.Ruleset; depth: number }
/** What `launch` needs besides the stored run. */
type Launch = {
  tools: Tool.Registry
  parent?: Parent
  history?: Model.Message[]
  attachments?: readonly string[]
  /** Start tainted because the task came from an untrusted source such as a webhook body. */
  tainted?: boolean
  traceLink?: Run.TraceLink
  resume?: Loop.Checkpoint
  /**
   * Usage of direct children that finished before a crash, folded back into a resumed run, the IDs it covers, and how
   * many children the run has started in all.
   */
  delegated?: { usage: TokenUsage.Info; children: Set<string>; started: number }
  settings: Behavior
  recovery?: Recovery
  /** Tools the run asks a person about before writing with them. A child run inherits its parent's. */
  confirmTools?: readonly string[]
  /** The run takes over its parent's conversation. */
  handoff?: boolean
  /** The arguments of an app run's one call. Unset when it is resumed from its checkpoint. */
  direct?: { arguments: string }
  /** Gives back the place a new run already holds under the run limits. */
  freeSlot?: () => void
  /** The run does nothing until this resolves, and fails if it rejects. */
  after?: Promise<void>
}

/**
 * The version and policies a session's next turn keeps, whatever its request names. They are the ones it started with,
 * or, once it was handed to another agent, the ones that agent took it with. Undefined when it keeps none.
 */
export function sessionPin(
  session: Store.SessionRecord,
  previous: Run.Info | undefined,
): { version?: number; policyPins?: Run.PartPin[] } | undefined {
  if ((previous?.agentID ?? session.agentID) === session.agentID) {
    return session.agentVersion === undefined && !session.policyPins?.length
      ? undefined
      : { version: session.agentVersion, policyPins: session.policyPins }
  }
  const target = previous?.snapshot?.target
  return target?.kind === "version"
    ? { version: target.version, policyPins: previous?.parts?.filter((part) => part.kind === "policy") }
    : undefined
}

/** A background child being followed to its end. `outcome` is set once `done` resolves. */
type Followed = Loop.BackgroundChild & { done: Promise<void>; outcome?: Tool.Outcome }

/** The final facts of a run, enough to reconnect a resumed child to its parent's `task` call. */
type Ending = {
  status: Run.Status
  stopReason?: Run.StopReason
  answer: string
  usage: TokenUsage.Info
  output?: unknown
  warnings?: string[]
}

/** Engine-wide guards run first, then the agent's own compiled guardrails. */
function mergedGuards(engine: readonly Guard.Guard[] | undefined, agent: readonly Guard.Guard[] | undefined) {
  return [...(engine ?? []), ...(agent ?? [])]
}

/** What taking an orphan did: started to resume it, found it already final, or closed it. */
type Taken =
  | { kind: "resumed"; done: Promise<Store.Outcome> }
  | { kind: "final"; ending: Ending }
  | { kind: "closed"; ending: Ending }
  | { kind: "skipped" }

/** How a run that is not continued ends. */
type Closing = {
  status: "failed" | "interrupted" | "aborted"
  stopReason: Run.StopReason
  failure?: Run.Failure
  answer: string
}

const PROCESS_ENDED: Closing = {
  status: "interrupted",
  stopReason: "process_ended",
  answer: "The run stopped because its process ended.",
}
const CANCELLED_RUN: Closing = { status: "aborted", stopReason: "cancelled", answer: "The run was cancelled." }

/** One `recover` sweep's shared state, so a resumed parent and the sweep continue the same child once. */
type Recovery = {
  resume: boolean
  maxResumes: number
  leaseMs: number
  resumed: string[]
  interrupted: string[]
  refused: { runID: string; errors: Agent.RecoveryErrors }[]
  /** Left as they were: another worker has to continue them. */
  incompatible: string[]
  seen: Set<string>
}

/** Who answers or lists waits. */
export interface Responder {
  id: string
  admin: boolean
  /** Recorded with the decision, when the reply came through another caller than the sites or the HTTP API. */
  via?: WaitContract.Via
}

/** `closed` names the decision already made; `invalid` says what is wrong with the reply. */
export type Answer =
  | { kind: "accepted"; wait: WaitContract.Info }
  | { kind: "closed"; wait: WaitContract.Info }
  | { kind: "invalid"; error: string }
  | { kind: "missing" }

/** How long live-only events are gathered before they are passed to other processes, and how long one may be. */
const RELAY_MS = 50
const RELAY_CHARS = 1000

/** The title of a session until its first task names it. */
export const DEFAULT_TITLE = "New session"

/** The request cannot be served in the current state: the session's agent differs, or its last run is still going. */
export class ConflictError extends Error {
  override name = "ConflictError"
}

/**
 * The session is busy: its last run is still going, or another request continued it first. Nothing was stored for
 * this request.
 */
export class BusyError extends ConflictError {
  override name = "BusyError"
}

/** The caller named an agent or session that does not exist. Apps report it as a bad request. */
export class UnknownError extends Error {
  override name = "UnknownError"
}

/**
 * A message for a session whose run is still going joins that run, which keeps the agent, inputs and files it was
 * accepted with. So it can only be plain text.
 */
export class QueuedInputError extends ConflictError {
  override name = "QueuedInputError"
  constructor() {
    super(
      "The session's previous run is still running, so a new message can only be plain text: wait for it to finish to choose a version, pass inputs or attach files",
    )
  }
}

/** As many runs as the platform allows are going on already. Nothing was stored or called. */
export class RunLimitError extends Error {
  override name = "RunLimitError"
  constructor(
    readonly scope: "user" | "total",
    readonly limit: number,
  ) {
    const count = `${limit} ${limit === 1 ? "run" : "runs"} in progress, the most allowed at once`
    super(
      scope === "user"
        ? `You already have ${count}. Wait for one to finish or cancel one, then try again.`
        : `The server already has ${count}. Try again after one finishes.`,
    )
  }
}

/** The run's input does not satisfy the agent it resolved to. Nothing was stored or called. */
export class InputError extends Error {
  override name = "InputError"
}

/** The saved draft is not at the revision the caller asked to run. */
export class StaleDraftError extends Error {
  override name = "StaleDraftError"
  constructor(
    readonly expected: number,
    readonly current: number | undefined,
  ) {
    super(
      current === undefined
        ? `The draft is not at revision ${expected}; reload it and try again`
        : `The draft is at revision ${current}, not ${expected}; reload it and try again`,
    )
  }
}

/**
 * Runs live here, not in a request: `start` returns once the run is stored and the run keeps going until it ends or is
 * cancelled. Every event is stored first, then pushed to listeners, so anyone can replay a run and follow it
 * live from any point.
 */
export function create(options: Options) {
  /** Who follows each run, whichever process runs it, with the last stored `seq` each was given. */
  const followers = new Map<string, Set<{ listener: Listener; seq: number }>>()
  const everyRun = new Set<Listener>()
  const active = new Map<string, { controller: AbortController; finishing?: true; done?: Promise<Store.Outcome> }>()
  const maxDepth = options.maxDepth ?? 2
  const owner = options.owner ?? Id.create("process")
  const now = options.now ?? Date.now
  const heartbeat = () => options.store.heartbeat(owner, now())
  // One task at a time per run. Storing an event and telling listeners is one task, and so is catching up and
  // starting to follow, so events go out in `seq` order and a new subscriber never misses or repeats one.
  const queue = Queue.create()
  const agentRegistry = options.agents as ResolvingRegistry
  // Runs that ended while the store was failing: their outcome is recorded by a later `recover`.
  const unrecorded = new Map<string, Store.Outcome>()
  const live = (runID: string) => active.has(runID) || unrecorded.has(runID)
  // One entry per top-level run being stored or going on here. A delegated run works in its parent's place, so a
  // parent never waits for a place its own child needs.
  const slots = new Set<{ userID?: string }>()
  const occupy = (userID: string | undefined) => {
    const slot = { userID }
    slots.add(slot)
    return () => void slots.delete(slot)
  }
  /** The place each live top-level run holds. A waiting run gives it back until it continues. */
  const heldSlots = new Map<string, () => void>()
  const holdSlot = (runID: string, free: (() => void) | undefined) => {
    if (free) heldSlots.set(runID, free)
  }
  const pauseSlot = (runID: string) => {
    heldSlots.get(runID)?.()
    heldSlots.delete(runID)
  }
  const resumeSlot = (runID: string, userID: string | undefined) => {
    if (heldSlots.has(runID) || !active.has(runID)) return
    heldSlots.set(runID, occupy(userID))
  }
  const slotRun = (runID: string) => {
    let id: string | undefined = runID
    while (id) {
      const parent: string | null | undefined = runInfos.get(id)?.parentRunID
      if (!parent) return id
      id = parent
    }
    return runID
  }
  /** Checks the limits and takes a place in one step, so starts that race cannot both take the last one. */
  function takeSlot(userID: string | undefined, limits: Behavior["runLimits"]) {
    if (
      limits?.perUser !== undefined &&
      userID !== undefined &&
      [...slots].filter((slot) => slot.userID === userID).length >= limits.perUser
    )
      throw new RunLimitError("user", limits.perUser)
    if (limits?.total !== undefined && slots.size >= limits.total) throw new RunLimitError("total", limits.total)
    return occupy(userID)
  }
  // Orphans being taken over: adopted, perhaps, but not yet going on here.
  const taking = new Map<string, Promise<Taken>>()
  // Delegation bookkeeping, kept while a run is active.
  const depths = new Map<string, number>()
  /** The live runs that this process took over, or that such a run delegated to: nobody is listening for their asks. */
  const takenOver = new Set<string>()
  const children = new Map<string, Set<string>>()
  const childUsage = new Map<string, TokenUsage.Info>()
  const rulesets = new Map<string, PermissionContract.Ruleset>()
  /** Where each live run's writes hold each other back: its session, or the run that started the delegation. */
  const scopes = new Map<string, string>()
  /** The tools each live run of a branch must ask about before writing. See `Store.SessionRecord.confirmTools`. */
  const confirms = new Map<string, readonly string[]>()
  /** The completion rules each live run publishes under, and the runs whose writes are refused for a correction. */
  const completions = new Map<string, Completion.Rules>()
  const correcting = new Set<string>()
  /** Today's rules of each live run. See `rulesNow`. */
  const currentRules = new Map<string, () => PermissionContract.Ruleset | undefined>()
  const runSettings = new Map<string, Behavior>()
  // Final outcomes of `handoff` task calls, read by the loop to end the parent run.
  const handoffs = new Map<string, Map<string, Loop.Handoff>>()
  /** The run each live run handed its conversation to; empty while that run is being stored. */
  const successors = new Map<string, string>()
  const pool = Delegation.pool(options.maxParallelChildren ?? 4)
  /** Each live run's background children whose answers its loop has not taken, by child run ID. */
  const backgrounds = new Map<string, Map<string, Followed>>()
  /** Runs whose loop has ended while background children still ran: a child taken over now is stopped at once. */
  const stopping = new Set<string>()
  /** The stored run, limits, approvals never remembered and child count of each live run. */
  const runInfos = new Map<string, Run.Info>()
  const budgets = new Map<string, Agent.Budget | undefined>()
  const forgets = new Map<string, string[]>()
  const delegations = new Map<string, number>()
  /** What each live run had used, and whether it had read untrusted content, at its last checkpoint. */
  const ownSpend = new Map<string, TokenUsage.Info>()
  const taintedRuns = new Set<string>()
  const spentBy = (runID: string) =>
    TokenUsage.add(ownSpend.get(runID) ?? TokenUsage.empty(), childUsage.get(runID) ?? TokenUsage.empty())

  /** Gives a follower of the run what it has not had yet. */
  function forward(event: Event.Streamed) {
    followers.get(event.runID)?.forEach((follower) => {
      if ("seq" in event) {
        if (event.seq <= follower.seq) return
        follower.seq = event.seq
      }
      follower.listener(event)
    })
    if (event.type === "run.finished") followers.delete(event.runID)
  }

  function notify(event: Event.Streamed) {
    forward(event)
    everyRun.forEach((listener) => listener(event))
  }

  /** Reads what another process stored since each follower's last event. Call it in the run's queue. */
  async function catchUp(runID: string) {
    const set = followers.get(runID)
    if (!set?.size) return
    const after = Math.min(...[...set].map((follower) => follower.seq))
    ;(await options.store.events(runID, after)).forEach(forward)
  }

  /** Tells of an event this process just stored. */
  async function tell(event: Event.Info) {
    // Another process may have run this until now: whatever it stored that nobody here was told goes first.
    if ([...(followers.get(event.runID) ?? [])].some((follower) => follower.seq < event.seq - 1))
      await catchUp(event.runID)
    notify(event)
  }

  // What others ask of the runs going on here, and what they do to the runs followed here.
  let pollTimer: ReturnType<typeof setTimeout> | undefined
  let closed = false
  const watching = options.store
    .watch((signal) => {
      if (closed) return
      if (signal.kind === "resync") return void poll()
      if (signal.kind === "cancel") return void abortRequested([signal.runID])
      queue(signal.runID, async () => {
        if (active.has(signal.runID)) return
        if (signal.kind === "event") return catchUp(signal.runID)
        if (signal.from !== owner)
          signal.events.forEach((event) => forward({ ...event, runID: signal.runID } as Event.Ephemeral))
      }).catch((cause: unknown) => console.error(cause))
    })
    .catch((cause: unknown) => {
      console.error("Could not listen for other processes; reading the store on a timer instead.", cause)
      return async () => {}
    })

  async function abortRequested(runIDs: string[]) {
    const here = runIDs.filter((runID) => active.has(runID) && !active.get(runID)!.controller.signal.aborted)
    if (!here.length) return
    await options.store
      .cancelRequested(here)
      .then((found) => found.forEach(cancel))
      .catch((cause: unknown) => console.error("Could not look for cancel requests.", cause))
  }

  async function poll() {
    await abortRequested([...active.keys()])
    await Promise.all(
      [...followers.keys()]
        .filter((runID) => !active.has(runID))
        .map((runID) => queue(runID, () => catchUp(runID)).catch((cause: unknown) => console.error(cause))),
    )
  }

  /** Polls while there is a run going on or followed here. */
  function schedulePoll() {
    if (closed || pollTimer !== undefined || (!active.size && !followers.size)) return
    pollTimer = setTimeout(() => {
      void poll().finally(() => {
        pollTimer = undefined
        schedulePoll()
      })
    }, options.followPollMs ?? 1000)
  }

  // Live-only events waiting to be passed to other processes, a batch at a time to spare the store.
  const relaying = new Map<string, { events: Event.EphemeralInput[]; timer: ReturnType<typeof setTimeout> }>()

  /** Call it in the run's queue. */
  async function flushRelay(runID: string) {
    const batch = relaying.get(runID)
    if (!batch) return
    relaying.delete(runID)
    clearTimeout(batch.timer)
    for (const event of batch.events)
      await options.store
        .relay({ kind: "live", runID, from: owner, events: [event] })
        .catch((cause: unknown) => console.error(`Could not pass on live events of run ${runID}.`, cause))
  }

  /** Call it in the run's queue. */
  function relay(runID: string, event: Event.EphemeralInput) {
    const batch = relaying.get(runID) ?? {
      events: [],
      timer: setTimeout(() => {
        queue(runID, () => flushRelay(runID)).catch((cause: unknown) => console.error(cause))
      }, RELAY_MS),
    }
    relaying.set(runID, batch)
    // Deltas of one step are joined, in pieces small enough for a signal.
    const last = batch.events.at(-1)
    if (last?.step === event.step && last.delta.length + event.delta.length <= RELAY_CHARS) last.delta += event.delta
    else
      for (let at = 0; at < event.delta.length; at += RELAY_CHARS)
        batch.events.push({ ...event, delta: event.delta.slice(at, at + RELAY_CHARS) })
  }

  /** Live-only: pushed to listeners, never stored. Queued, so it keeps its place among the stored events. */
  function publishEphemeral(runID: string, input: Event.EphemeralInput) {
    const mapped = options.redactEphemeral ? options.redactEphemeral(runID, input) : input
    if (!mapped) return
    const events = Array.isArray(mapped) ? mapped : [mapped]
    if (!events.length) return
    queue(runID, () =>
      events.forEach((event) => {
        notify({ ...event, runID } as Event.Ephemeral)
        relay(runID, event)
      }),
    ).catch((cause: unknown) => console.error(cause))
  }

  function publish(runID: string, input: Event.Input) {
    return queue(runID, async () => {
      // Before the event, so another process gets them in the order they happened.
      await flushRelay(runID)
      await tell(await options.store.append(runID, input, owner))
    })
  }

  /** Records the outcome, then tells listeners. The run stops being live in the same task as its last event. */
  function close(runID: string, outcome: Store.Outcome) {
    // The outcome is final before the write starts, but subscribers still need to follow it.
    const run = active.get(runID)
    if (run) run.finishing = true
    return queue(runID, async () => {
      // Another close got here first and published the run's one `run.finished`.
      if (!live(runID)) return
      const held = options.flushEphemeral?.(runID)
      if (held) {
        const events = Array.isArray(held) ? held : [held]
        events.forEach((event) => {
          notify({ ...event, runID } as Event.Ephemeral)
          relay(runID, event)
        })
      }
      await flushRelay(runID)
      const event = await options.store.finish(runID, owner, outcome)
      active.delete(runID)
      unrecorded.delete(runID)
      if (event) await tell(event)
      // Its followers stay: they follow it where it goes on now.
      else console.error(`Run ${runID} was taken over by another process; its outcome here is dropped.`)
      return event
    })
  }

  // A misconfigured agent should fail at startup, not on its first run.
  options.agents.list().forEach((agent) => {
    validateTools(agent)
    checkSubagents(agent)
  })

  const storedWaits = Wait.create({
    store: options.store,
    owner,
    now,
    ...(options.waitPollMs === undefined ? {} : { pollMs: options.waitPollMs }),
  })
  const waits: Wait.Waits = {
    ...storedWaits,
    async open(opening, binding) {
      const stored = await storedWaits.open(opening, binding)
      pauseSlot(slotRun(opening.runID))
      return stored
    },
    async settle(wait, local) {
      const closed = await storedWaits.settle(wait, local)
      const root = slotRun(wait.runID)
      const pending = await options.store.waits({ status: "pending" })
      const still = pending.some((item) => slotRun(item.runID) === root && Date.parse(item.expiresAt) > now())
      if (!still) resumeSlot(root, runInfos.get(root)?.userID)
      return closed
    },
  }
  const holds = Wait.holds(waits, publish, now)
  const secretsOf = (runID: string) => options.knownSecrets?.(runID) ?? []
  const initial = snapshot(options)
  const permission = Permission.create({
    waits,
    now,
    screen: (runID, value) => Redact.text(value, secretsOf(runID)),
    ruleset: initial.ruleset,
    timeoutMs: initial.permissionTimeoutMs,
    publish,
    saved: { list: () => options.store.savedRules(), add: (rule) => options.store.saveRule(rule) },
  })
  const connection = Connection.create({ timeoutMs: initial.permissionTimeoutMs, publish, waits, now })

  function checkSubagents(agent: Agent.Info) {
    agent.subagents?.forEach((id) => {
      const found = options.agents.get(id)
      if (!found) throw new UnknownError(`Agent '${agent.name}' lists unknown subagent '${id}'`)
      if (found.mode === "primary") {
        throw new globalThis.Error(
          `Agent '${agent.name}' lists '${found.name}' as a subagent, but its mode is 'primary'`,
        )
      }
    })
    if (
      agent.subagents?.length &&
      [...agent.tools, ...(agent.deferred ?? [])].some((tool) => tool.name === TaskTool.NAME)
    ) {
      throw new globalThis.Error(`Agent '${agent.name}' has subagents, so it cannot also have a tool named 'task'`)
    }
  }

  /** Rejects duplicate names, a built-in `ask_user` collision and a `tool_search` collision with deferred tools. */
  function validateTools(agent: Agent.Info) {
    if ([...agent.tools, ...(agent.deferred ?? [])].some((tool) => tool.name === Loop.ASK_USER))
      throw new globalThis.Error(`'${Loop.ASK_USER}' is a built-in tool and cannot be defined by an agent`)
    if (agent.taskList && [...agent.tools, ...(agent.deferred ?? [])].some((tool) => tool.name === TasksTool.NAME))
      throw new globalThis.Error(`'${TasksTool.NAME}' is the built-in tool of an agent's task list`)
    if (
      agent.output?.schema !== undefined &&
      [...agent.tools, ...(agent.deferred ?? [])].some((tool) => tool.name === Output.SUBMIT_RESULT)
    )
      throw new globalThis.Error(`'${Output.SUBMIT_RESULT}' is reserved for runs with a structured output schema`)
    if (!agent.deferred?.length) {
      Tool.registry(agent.tools)
      return
    }
    const names = [...agent.tools, ...agent.deferred, { name: ToolSearch.NAME }].map((tool) => tool.name)
    if (new Set(names).size !== names.length) throw new globalThis.Error("Duplicate tool names")
    Tool.registry([...agent.tools, ToolSearch.create(agent.deferred, () => undefined)])
  }

  /** The agent's prompt, naming only the knowledge bases `account` may search. */
  async function namingReadable(agent: Agent.Info, account: string) {
    const section = agent.promptSections?.find((candidate) => candidate.bases)
    if (!section?.bases) return agent
    const ids = await options
      .readableKnowledge?.(
        section.bases.map((base) => base.id),
        account,
      )
      .catch((cause: unknown): string[] => {
        console.error(`Could not check the knowledge bases of agent '${agent.id}':`, cause)
        return []
      })
    const bases = section.bases.filter((base) => ids?.includes(base.id))
    const text = bases.length ? Prompts.knowledgeSection(bases) : ""
    return {
      prompt: text
        ? agent.prompt.replace(section.text, () => text)
        : agent.prompt.replace(`\n\n${section.text}`, "").replace(section.text, ""),
      promptSections: agent.promptSections!.flatMap((candidate) =>
        candidate !== section ? [candidate] : text ? [{ ...section, text, bases }] : [],
      ),
    }
  }

  /**
   * The agent's tools, plus `tool_search` for deferred tools and `task` when it may delegate. A tool made for an MCP
   * app only is never among them; a run for an app gets that one tool and nothing else.
   */
  function toolsFor(agent: Agent.Info, origin?: Run.Origin): Tool.Registry {
    if (origin?.kind === "app")
      return Tool.registry(
        [...agent.tools, ...(agent.deferred ?? [])]
          .filter((tool) => tool.name === origin.tool && tool.pin?.toolboxID === origin.toolboxID)
          .filter((tool) => tool.ui?.visibility.includes("app"))
          .slice(0, 1),
      )
    const offered = (tool: Tool.Info) => !tool.ui || tool.ui.visibility.includes("model")
    const tools = agent.tools.filter(offered)
    const deferred = agent.deferred?.filter(offered)
    const base = deferred?.length ? deferredRegistry(tools, deferred) : Tool.registry(tools)
    // A target the parent cannot resolve is left out, so naming it is refused as invalid arguments.
    const roster = (agent.subagents ?? []).flatMap((id) => childOf(agent, id) ?? [])
    if (!roster.length) return base
    const task = TaskTool.create({
      agents: roster.map((child) => ({
        id: child.id,
        name: child.name,
        description: child.description,
        handoff: Delegation.compatible(agent, child),
        background: isReadAgent(child) && Delegation.bounded(agent.budget, child.budget),
        ...(child.input?.schema ? { inputs: child.input.schema } : {}),
      })),
      delegate: (call) => delegate(call, agent),
    })
    return withTask(base, task)
  }

  async function offeredTo(agent: Agent.Info, userID: string | undefined) {
    return options.delegates ? options.delegates(agent, userID === undefined ? {} : { userID }) : agent
  }

  /** The delegation target captured with the parent, or the registry's when it captured none. */
  function childOf(parent: Agent.Info, id: string): Agent.Info | undefined {
    return parent.children ? parent.children.find((child) => child.id === id) : options.agents.get(id)
  }

  /**
   * Runs a child and returns what the parent's model should read. Throws `Tool.Error` for any non-success. Everything
   * that can refuse a call is checked before a run is stored, so a refused transfer leaves the session as it was.
   */
  async function delegate(call: TaskTool.Call, parent: Agent.Info) {
    const depth = depths.get(call.runID) ?? 0
    if (depth >= maxDepth) {
      throw new Tool.Error(
        `Delegation is limited to ${maxDepth} levels and this run is at level ${depth}. Do the work yourself.`,
      )
    }
    if (successors.has(call.runID)) {
      throw new Tool.Error("This conversation was already handed to another agent. Do not call further agents.")
    }
    const target = childOf(parent, call.agentID)!
    const handoff = call.mode === "handoff"
    const beside = call.mode === "background"
    if (beside && !isReadAgent(target)) {
      throw new Tool.Error(
        `'${target.name}' cannot run in the background: only an agent whose tools all read may. Use 'delegate'.`,
      )
    }
    if (beside && !Delegation.bounded(budgets.get(call.runID), target.budget)) {
      throw new Tool.Error(
        `'${target.name}' cannot run in the background: this run has a budget and '${target.name}' has none of its own. Use 'delegate'.`,
      )
    }
    if (handoff && backgrounds.get(call.runID)?.size) {
      throw new Tool.Error("Cannot hand off this conversation while a background agent's answer is still to come.")
    }
    if (handoff && !Delegation.compatible(parent, target)) {
      throw new Tool.Error(
        `'${target.name}' cannot take over this conversation: it does not promise the same result. Use 'delegate'.`,
      )
    }
    const inputs = call.inputs === undefined ? undefined : childInputs(target, call.prompt, call.inputs)
    const count = delegations.get(call.runID) ?? 0
    if (parent.maxDelegations !== undefined && count >= parent.maxDelegations) {
      throw new Tool.Error(
        `This run may call other agents ${parent.maxDelegations} times and has done so. Do the rest yourself.`,
      )
    }
    delegations.set(call.runID, count + 1)
    if (handoff) successors.set(call.runID, "")
    // Nothing was started, so the call does not count and the conversation stays.
    const withdraw = () => {
      delegations.set(call.runID, (delegations.get(call.runID) ?? 1) - 1)
      if (handoff) successors.delete(call.runID)
    }
    const key = `${call.step}:${call.callID}`
    const claimed = await pool.claim(
      {
        parent: call.runID,
        key,
        limit: budgets.get(call.runID),
        own: target.budget,
        spent: () => spentBy(call.runID),
      },
      call.signal,
    )
    if (claimed === "exhausted" || claimed === "cancelled") {
      withdraw()
      throw new Tool.Error(
        claimed === "cancelled" ? Loop.CANCELLED : "Not run: this run has no budget left to give another agent.",
      )
    }
    const limits = budgets.get(call.runID)
    const short =
      beside &&
      (["maxTokens", "maxCost"] as const).some(
        (limit) => limits?.[limit] !== undefined && claimed.budget![limit]! < target.budget![limit]!,
      )
    if (short) {
      pool.release(call.runID, key)
      withdraw()
      throw new Tool.Error(
        `Not run: what is left of this run's budget does not cover '${target.name}' in the background. Use 'delegate'.`,
      )
    }
    // Linked to this call before the child may do anything, so a restart finds it instead of delegating again.
    const announce = (child: Run.Info) => {
      if (handoff) successors.set(call.runID, child.id)
      return publish(call.runID, {
        type: "subagent.started",
        step: call.step,
        callID: call.callID,
        childRunID: child.id,
        agent: child.agent,
        ...(beside ? { background: true as const } : {}),
      })
    }
    const captured = parent.children?.find((child) => child.id === call.agentID)
    const { info: child, done } = await begin(
      {
        task: call.prompt,
        ...(inputs ? { inputs } : {}),
        agentID: call.agentID,
        parentRunID: call.runID,
        ...(taintedRuns.has(call.runID) ? { tainted: true } : {}),
      },
      runSettings.get(call.runID),
      {
        announce,
        ...(handoff ? { handoff: true } : {}),
        ...(captured ? { agent: captured } : {}),
        ...(claimed.budget ? { budget: claimed.budget } : {}),
      },
    ).catch((cause: unknown) => {
      pool.release(call.runID, key)
      withdraw()
      throw cause instanceof ConflictError ? new Tool.Error(cause.message) : cause
    })
    const stop = () => active.get(child.id)?.controller.abort()
    // The parent may have been cancelled while the child was being stored.
    if (call.signal?.aborted) stop()
    const link = { childRunID: child.id, agent: child.agent, callID: call.callID, step: call.step }
    const ended = async (outcome: Store.Outcome) => {
      await childEnded(call.runID, link, endingOf(outcome), { key, counted: false, recorded: false })
      return resultOf(endingOf(outcome), target)
    }
    if (beside) {
      // Not tied to this call's signal: the run's own cancel stops its children.
      follow(
        call.runID,
        link,
        done!.then(async (outcome) => childOutcome(child.agent, await ended(outcome))),
      )
      return Prompts.backgroundStarted(child.agent, child.id)
    }
    call.signal?.addEventListener("abort", stop, { once: true })
    // A delegated run is always a new one, started here.
    const outcome = await done!
    call.signal?.removeEventListener("abort", stop)
    const result = await ended(outcome)
    if (handoff) markHandoff(call.runID, call.callID, result)
    const answered = childOutcome(child.agent, result)
    if (answered.isError) throw new Tool.Error(answered.output)
    return answered.output
  }

  /** Charges a child that ended to its parent, gives its place back and records it. */
  async function childEnded(
    runID: string,
    link: Loop.BackgroundChild,
    ending: Ending,
    /** `key` is its claim on the pool; `counted` and `recorded` say what an earlier process already did. */
    { key, counted, recorded }: { key: string; counted: boolean; recorded: boolean },
  ) {
    // Charged and given back in one step, so a waiting sibling never sees the budget twice.
    if (!counted) childUsage.set(runID, TokenUsage.add(childUsage.get(runID) ?? TokenUsage.empty(), ending.usage))
    pool.release(runID, key)
    if (recorded) return
    await publish(runID, {
      type: "subagent.finished",
      step: link.step,
      callID: link.callID,
      childRunID: link.childRunID,
      status: ending.status,
      usage: ending.usage,
    })
  }

  function childOutcome(agent: string, result: Loop.Handoff): Tool.Outcome {
    return result.status === "completed"
      ? { output: delegatedAnswer(result), isError: false }
      : Tool.failure(`Subagent '${agent}' ended as ${result.status}: ${result.answer}`)
  }

  function follow(runID: string, link: Loop.BackgroundChild, ending: Promise<Tool.Outcome>) {
    const followed: Followed = {
      ...link,
      done: ending
        .catch((cause: unknown) => {
          console.error(`Could not follow background run ${link.childRunID}.`, cause)
          return Tool.failure(`Subagent '${link.agent}' ended, but its answer is not available.`)
        })
        .then((outcome) => {
          followed.outcome = outcome
        }),
    }
    backgrounds.set(runID, (backgrounds.get(runID) ?? new Map()).set(link.childRunID, followed))
  }

  /** Follows a child an earlier process started in the background, continuing it where it can be. */
  function followStored(
    runID: string,
    parent: Agent.Info,
    link: Loop.BackgroundChild,
    recovery: Recovery | undefined,
    seeded: ReadonlySet<string> | undefined,
  ) {
    if (backgrounds.get(runID)?.has(link.childRunID)) return
    follow(
      runID,
      link,
      (async () => {
        const ending = await continueChild(link.childRunID, recovery)
        if (!ending) return Tool.failure(`Subagent '${link.agent}' ended, but its answer is not available.`)
        const recorded = (await options.store.events(runID)).some(
          (event) => event.type === "subagent.finished" && event.childRunID === link.childRunID,
        )
        const child = await options.store.get(link.childRunID)
        await childEnded(runID, link, ending, {
          key: link.childRunID,
          counted: seeded?.has(link.childRunID) === true,
          recorded,
        })
        return childOutcome(link.agent, resultOf(ending, child?.agentID ? childOf(parent, child.agentID) : undefined))
      })(),
    )
  }

  /** The loop's view of a run's background children. See `Loop.Background`. */
  function backgroundOf(runID: string): Loop.Background {
    const link = ({ childRunID, agent, callID, step }: Followed) => ({ childRunID, agent, callID, step })
    return {
      started(step, callID) {
        const found = [...(backgrounds.get(runID)?.values() ?? [])].find(
          (entry) => entry.step === step && entry.callID === callID,
        )
        return found && link(found)
      },
      async results(wanted, wait) {
        const mine = backgrounds.get(runID)
        const followed = wanted.flatMap((child) => mine?.get(child.childRunID) ?? [])
        if (wait) await Promise.all(followed.map((entry) => entry.done))
        return followed.flatMap((entry) => {
          if (!entry.outcome) return []
          mine!.delete(entry.childRunID)
          return [{ child: link(entry), outcome: entry.outcome }]
        })
      },
    }
  }

  /** Before a run is closed: its background children end first, so its usage holds theirs. */
  async function endBackground(runID: string, stop: boolean) {
    const left = [...(backgrounds.get(runID)?.values() ?? [])]
    if (!left.length) return
    if (stop) {
      stopping.add(runID)
      children.get(runID)?.forEach((child) => active.get(child)?.controller.abort())
    }
    await Promise.all(left.map((entry) => entry.done))
  }

  /** The inputs a `task` call passes on: only fields the child declares, checked against its schema. */
  function childInputs(child: Agent.Info, task: string, inputs: Record<string, unknown>) {
    const declared = (child.input?.schema as { properties?: Record<string, unknown> } | undefined)?.properties
    const undeclared = Object.keys(inputs).filter((name) => !declared || !Object.hasOwn(declared, name))
    if (undeclared.length) {
      throw new Tool.Error(`'${child.name}' does not declare the input fields: ${undeclared.join(", ")}`)
    }
    // Files are the caller's to attach, so only the fields are checked here.
    const checked = Input.validate({ ...(child.input?.schema ? { schema: child.input.schema } : {}) }, { task, inputs })
    if ("errors" in checked) {
      throw new Tool.Error(
        `Invalid inputs for '${child.name}': ${checked.errors.map((error) => error.message).join("; ")}`,
      )
    }
    return checked.inputs
  }

  /**
   * What a finished child gives its parent. An agent with a result schema gives the validated result, never its free
   * text, and one that completed without it did not succeed.
   */
  function resultOf(ending: Ending, child: Agent.Info | undefined): Loop.Handoff {
    const { status, stopReason, answer, output, warnings } = ending
    const final = { status, ...(stopReason ? { stopReason } : {}), answer, ...(warnings ? { warnings } : {}) }
    if (status !== "completed" || child?.output?.schema === undefined) return final
    return output === undefined
      ? { status: "failed", stopReason: "error", answer: "It finished without a validated result." }
      : { ...final, answer: JSON.stringify(output), structured: true }
  }

  function delegatedAnswer({ stopReason, answer }: Loop.Handoff) {
    return stopReason === "output_limit" ? `${answer}\n[${Loop.CUT_OFF_WARNING}]` : answer
  }

  function markHandoff(runID: string, callID: string, outcome: Loop.Handoff) {
    const answers = handoffs.get(runID) ?? new Map<string, Loop.Handoff>()
    answers.set(callID, outcome)
    handoffs.set(runID, answers)
  }

  /**
   * Continues an unanswered `task` call from the child run linked to it by `subagent.started`. A child still
   * running is resumed from its own checkpoint when possible; a child that already ended is read as stored instead
   * of delegating again. Returns undefined when there is no linked child, leaving the default resume handling.
   */
  async function resumeTask(
    runID: string,
    parent: Agent.Info,
    call: Model.ToolCall,
    step: number,
    recovery: Recovery | undefined,
    seeded: ReadonlySet<string> | undefined,
  ): Promise<Tool.Outcome | undefined> {
    if (call.name !== TaskTool.NAME) return undefined
    const events = await options.store.events(runID)
    const started = events.findLast(
      (event): event is Extract<Event.Info, { type: "subagent.started" }> =>
        event.type === "subagent.started" && event.step === step && event.callID === call.id,
    )
    if (!started) return undefined
    const link = { childRunID: started.childRunID, agent: started.agent, callID: call.id, step }
    // It started in the background and the run was never told so: it is, and the child is followed, not awaited.
    if (started.background) {
      followStored(runID, parent, link, recovery, seeded)
      return { output: Prompts.backgroundStarted(link.agent, link.childRunID), isError: false }
    }
    const ending = await continueChild(started.childRunID, recovery)
    if (!ending) return undefined
    const recorded = events.some(
      (event) =>
        event.type === "subagent.finished" &&
        event.step === step &&
        event.callID === call.id &&
        event.childRunID === started.childRunID,
    )
    // A child that already finished before the parent crashed was folded into its seeded delegated usage.
    const counted = seeded?.has(started.childRunID) === true
    await childEnded(runID, link, ending, { key: started.childRunID, counted, recorded })
    const child = await options.store.get(started.childRunID)
    const result = resultOf(ending, child?.agentID ? childOf(parent, child.agentID) : undefined)
    if (isHandoffCall(call)) markHandoff(runID, call.id, result)
    return childOutcome(started.agent, result)
  }

  function isHandoffCall(call: Model.ToolCall): boolean {
    try {
      const parsed = JSON.parse(call.arguments) as { mode?: unknown } | null
      return parsed?.mode === "handoff"
    } catch {
      return false
    }
  }

  /** Gets a child to its final result: awaits it when live, adopts and resumes it when orphaned, or closes it. */
  async function continueChild(childRunID: string, recovery: Recovery | undefined): Promise<Ending | undefined> {
    // A sweep may be taking it over right now: what it comes to is read below.
    await taking.get(childRunID)?.catch(() => undefined)
    const live = active.get(childRunID)
    if (live?.done) return endingOf(await live.done)
    const info = await options.store.get(childRunID)
    if (!info) return undefined
    if (info.status !== "running") return endingOfInfo(info)
    const current = snapshot(options)
    const leaseMs = recovery?.leaseMs ?? current.leaseMs ?? options.leaseMs ?? 30_000
    const owners = await options.store.orphans(now() - leaseMs)
    const found = owners.find((entry) => entry.runID === childRunID)
    if (!found) {
      if (taking.has(childRunID)) return continueChild(childRunID, recovery)
      const raced = active.get(childRunID)
      if (raced?.done) return endingOf(await raced.done)
      const latest = await options.store.get(childRunID)
      return latest && latest.status !== "running" ? endingOfInfo(latest) : undefined
    }
    const ctx = recovery ?? newRecovery(true, current.maxResumes ?? options.maxResumes ?? 3, leaseMs)
    const taken = await takeOrphan(childRunID, found.owner, ctx)
    if (taken.kind === "resumed") return endingOf(await taken.done)
    if (taken.kind === "final" || taken.kind === "closed") return taken.ending
    return undefined
  }

  function newRecovery(resume: boolean, maxResumes: number, leaseMs: number): Recovery {
    return {
      resume,
      maxResumes,
      leaseMs,
      resumed: [],
      interrupted: [],
      refused: [],
      incompatible: [],
      seen: new Set(),
    }
  }

  async function agentsOf(run: Run.Info) {
    const agents = [{ id: run.agentID, name: run.agent }]
    for (let next = run.parentRunID; next;) {
      const parent = await options.store.get(next)
      if (parent && !agents.some((agent) => agent.id === parent.agentID))
        agents.push({ id: parent.agentID, name: parent.agent })
      next = parent?.parentRunID ?? null
    }
    return agents
  }

  function endingOf({ status, stopReason, answer, usage, output, warnings }: Store.Outcome): Ending {
    return {
      status,
      ...(stopReason ? { stopReason } : {}),
      answer,
      usage,
      ...(output === undefined ? {} : { output }),
      ...(warnings ? { warnings } : {}),
    }
  }

  function endingOfInfo(info: Run.Info): Ending {
    return {
      status: info.status as Run.Status,
      ...(info.stopReason ? { stopReason: info.stopReason } : {}),
      answer: info.answer ?? "",
      usage: info.usage,
      ...(info.output === undefined ? {} : { output: info.output }),
      ...(info.warnings ? { warnings: info.warnings } : {}),
    }
  }

  async function createSession(input: Session.CreateInput = {}, userID?: string) {
    const fallback = input.agentID === undefined ? options.agents.default() : undefined
    const agentID = input.agentID ?? fallback?.id
    const selector = selectorOf(input)
    const agent = fallback && selector === undefined ? fallback : await resolveAgentBy(agentID, selector)
    if (!agent) throw unknownAgent(agentID, selector)
    const pins = sessionPinsOf(agent)
    const session = await options.store.createSession({
      id: Id.create("session"),
      agentID: agent.id,
      agent: agent.name,
      title: input.title ?? DEFAULT_TITLE,
      ...(userID ? { userID } : {}),
      ...pins,
    })
    return shown(session)
  }

  /**
   * A person's save of a session's task list, screened as a run would show it to the model. Answers a conflict when the
   * list changed since `edit.revision`, and undefined for a session that does not exist.
   */
  async function editTaskList(
    sessionID: string,
    { revision, objective, items }: TaskList.EditInput,
    editorID?: string,
  ): Promise<Store.TaskListSave | undefined> {
    const session = await options.store.getSession(sessionID)
    if (!session) return undefined
    const current = await options.store.getTaskList(sessionID)
    if ((current?.revision ?? 0) !== revision) return { kind: "conflict", current }
    // Clearing takes no screening, so it stays possible when the agent is gone or a guard refuses everything.
    const cleared = !objective && !items.length
    const value = cleared ? { objective, items } : await screenEdit(session, { objective, items }, editorID)
    // What untrusted input put in the list may still be in it after an edit.
    const tainted = !cleared && current?.tainted === true
    return options.store.saveTaskList(sessionID, revision, { ...value, by: "person", tainted })
  }

  async function screenEdit(session: Store.SessionRecord, list: TasksTool.Input, editorID: string | undefined) {
    const previous = session.lastRunID ? await options.store.get(session.lastRunID) : undefined
    const held = sessionPin(session, previous)
    const selector: AgentSelector | undefined =
      previous?.snapshot?.target?.kind === "draft"
        ? { draft: true, ...(held?.policyPins?.length ? { policyPins: held.policyPins } : {}) }
        : held && {
            ...(held.version === undefined ? {} : { version: held.version }),
            ...(held.policyPins?.length ? { policyPins: held.policyPins } : {}),
          }
    const agent = await resolveAgentBy(previous?.agentID ?? session.agentID, selector)
    if (!agent)
      throw new ConflictError("The agent of this conversation is no longer available: its list can only be cleared")
    const people = [session.userID, editorID].filter((id) => id !== undefined)
    const secrets = [
      ...((await options.secretsOf?.(people)) ?? []),
      ...(previous ? (options.knownSecrets?.(previous.id) ?? []) : []),
    ].toSorted((a, b) => b.length - a.length)
    const screened = await TasksTool.screen(
      { guards: mergedGuards(options.guards, agent.guards), secrets: () => secrets },
      list,
      "input",
      {
        runID: previous?.id ?? session.id,
        agentID: agent.id,
        ...(editorID === undefined ? {} : { userID: editorID }),
      },
    )
    if ("refusal" in screened) throw new InputError(screened.refusal)
    return screened.value
  }

  async function start(input: StartInput) {
    return (await begin(input)).info
  }

  /**
   * Stores the run and sets it going, or queues the message on the session's running one, which `joined` says. `done`
   * settles when the run has ended, and never rejects.
   */
  async function begin(
    input: StartInput,
    inheritedSettings?: Behavior,
    mode?: {
      handoff?: boolean
      agent?: Agent.Info
      /** What the delegating run lets this child use, in place of the child's own budget. */
      budget?: Agent.Budget
      announce?: (info: Run.Info) => Promise<void>
    },
  ) {
    if (input.task === undefined && input.inputs === undefined)
      throw new globalThis.Error("A run needs a task or inputs")
    const task = Input.render(input.task, input.inputs)
    // Taken now: while the run is being stored its parent can end, and with it what the child must inherit.
    const parent: Parent | undefined =
      input.parentRunID === undefined
        ? undefined
        : {
            runID: input.parentRunID,
            rules: rulesets.get(input.parentRunID),
            depth: depths.get(input.parentRunID) ?? 0,
          }
    const parentRun = input.parentRunID === undefined ? undefined : await options.store.get(input.parentRunID)
    const userID = input.parentRunID === undefined ? input.userID : parentRun?.userID
    const principalID = input.parentRunID === undefined ? input.principalID : parentRun?.principalID
    const origin = input.parentRunID === undefined ? input.origin : parentRun?.origin
    const sessionID = mode?.handoff ? (input.sessionID ?? parentRun?.sessionID ?? undefined) : input.sessionID
    const session = sessionID === undefined ? undefined : await options.store.getSession(sessionID)
    if (sessionID !== undefined && !session) throw new UnknownError(`Unknown session '${sessionID}'`)
    const previous = session?.lastRunID ? await options.store.get(session.lastRunID) : undefined
    // A handoff child becomes the session's latest run, so follow-ups keep its agent.
    const sessionAgentID = previous?.agentID ?? session?.agentID
    if (!mode?.handoff && session && input.agentID !== undefined && input.agentID !== sessionAgentID) {
      const name = options.agents.get(sessionAgentID ?? session.agentID)?.name ?? session.agent
      throw new ConflictError(`Session '${session.id}' uses agent '${name}', not '${input.agentID}'`)
    }
    const held = mode?.handoff || !session ? undefined : sessionPin(session, previous)
    // An explicit draft replaces the session's version pin, never the reverse; its policy pins still hold.
    const selector: AgentSelector | undefined = held
      ? {
          ...(input.draft ? { draft: true } : held.version === undefined ? {} : { version: held.version }),
          ...(held.policyPins?.length ? { policyPins: held.policyPins } : {}),
        }
      : mode?.handoff
        ? undefined
        : selectorOf(input)
    const agentID = mode?.handoff ? input.agentID : (input.agentID ?? sessionAgentID)
    const registryDefault = agentID === undefined ? options.agents.default() : undefined
    const resolvedID = agentID ?? registryDefault?.id
    // Resolved once: what is validated here is what runs, whatever labels or drafts move from now on.
    const selected = mode?.agent ?? (await resolveAgentBy(resolvedID, selector))
    if (!selected) throw unknownAgent(resolvedID, selector)
    const blocked = await options.agentRefusal?.(
      selected.id,
      input.parentRunID === undefined ? undefined : { ...(userID === undefined ? {} : { userID }) },
      selected.target,
    )
    if (blocked) throw new ConflictError(blocked)
    const revision = selected.target?.kind === "draft" ? selected.target.revision : undefined
    if (input.expectedDraftRevision !== undefined && input.expectedDraftRevision !== revision)
      throw new StaleDraftError(input.expectedDraftRevision, revision)
    if (input.files) checkInput(selected, input, input.files)
    // Before the first await: a provider edit must not change which model a delegation target gets.
    pinChildModels(selected)
    // A message joining a running session starts nothing, so nothing is selected for it.
    const routed =
      // A router may ask a model, and a run for an app never does.
      selected.route && origin?.kind !== "app" && (mode?.handoff || previous?.status !== "running")
        ? await selected.route(selected, { userID, origin, inputs: input.inputs })
        : selected
    const agent = shaped(mode?.budget ? { ...routed, budget: mode.budget } : routed, origin)
    const offered = await offeredTo(agent, userID)
    pinChildModels(offered)
    const own = snapshot(options, agent)
    // A child keeps its parent's run behavior, but always resolves the model its own provider selection names.
    const settings = inheritedSettings ? { ...inheritedSettings, model: own.model, context: own.context } : own
    const tools = toolsFor(offered, origin)
    if (!mode?.handoff && previous?.status === "running") {
      // A client run streams the run it started, so it cannot join one.
      if (input.whenBusy === "refuse" || input.client) throw stillRunning()
      // A trigger's text runs with the joined run's authority, so it only joins a run of its own user.
      if (input.triggerID !== undefined && previous.userID !== userID) throw stillRunning()
      // Marked before the message is queued, so no later turn can miss it.
      if (input.tainted && isPlainText(input)) await options.store.taintSession(session!.id)
      const running = active.get(previous.id)
      if (running && (running.finishing || !running.done)) throw stillRunning()
      if (!isPlainText(input)) throw new QueuedInputError()
      // A message for a running session waits for the loop to append it before the next step.
      const tainted = input.tainted === true
      if (running) await heartbeat()
      // Through the store also for a run here, so the message outlasts this process.
      const sent = await options.store.sendMessage(previous.id, task, await liveSince(), tainted, input.request)
      if (!sent) throw stillRunning()
      return { info: previous, done: running?.done, joined: true }
    }
    // The previous run's final messages carry the whole conversation so far; the new run brings its own system prompt.
    const history = mode?.handoff
      ? await handoffConversation(input.parentRunID)
      : previous
        ? ((await conversation(previous.id)) ?? [])
        : await inheritedConversation(session?.branchedFrom, input.copiedAttachments)
    // Read again after the previous run: what it was sent while it ran has marked the session by now.
    const tainted =
      input.tainted === true ||
      (previous ? (await options.store.getSession(session!.id))?.tainted : session?.tainted) === true
    // Hold a lease before owning a run, so no other process takes it for an orphan.
    await heartbeat()
    const pins = toolPins(agent)
    const snapshotted = snapshotOf(agent, input.label)
    const parts = agent.parts ?? []
    const run = {
      id: Id.create("run"),
      task,
      agentID: agent.id,
      agent: agent.name,
      parentRunID: input.parentRunID,
      model: settings.model.id,
      owner,
      ...(userID ? { userID } : {}),
      ...(principalID ? { principalID } : {}),
      ...(input.triggerID ? { triggerID: input.triggerID } : {}),
      ...(origin ? { origin } : {}),
      ...(input.request ? { request: input.request } : {}),
      ...(input.client ? { client: input.client } : {}),
      ...(input.inputs === undefined ? {} : { inputs: input.inputs }),
      ...(input.attachments?.length ? { attachments: [...input.attachments] } : {}),
      ...(pins.length ? { pins } : {}),
      ...(parts.length ? { parts } : {}),
      ...(snapshotted ? { snapshot: snapshotted } : {}),
    }
    // Until the model names it, a session is called after the start of its first task.
    const collapsed = task.replace(/\s+/g, " ").trim()
    const fallback =
      session?.title === DEFAULT_TITLE && collapsed !== "" ? collapsed.slice(0, Title.MAX_LENGTH) : undefined
    const freeSlot = parent ? undefined : takeSlot(userID, own.runLimits)
    const info = await (
      session
        ? options.store.continueSession(
            { ...run, sessionID: session.id, ...(input.tainted ? { tainted: true } : {}) },
            session.lastRunID,
            fallback,
          )
        : options.store.create(run)
    ).catch((cause: unknown) => {
      freeSlot?.()
      throw cause
    })
    // Another request continued the session since it was read.
    if (!info) {
      freeSlot?.()
      throw stillRunning()
    }
    // A task that cannot fit the window stops before any model call, the title's included.
    const roomy =
      !settings.context ||
      Loop.fits({
        context: settings.context,
        task,
        tools,
        systemPrompt: agent.prompt.trim() ? agent.prompt : Prompts.DEFAULT_SYSTEM,
        ...(agent.output === undefined ? {} : { output: agent.output }),
      })
    if (session && fallback && settings.titles && roomy)
      void nameSession(session.id, fallback, info, agent, settings.model).catch((cause: unknown) =>
        console.error(cause),
      )
    // Live at once, so whoever hears of it can follow it, but it does nothing until it has been announced.
    const announced = mode?.announce ? Promise.withResolvers<void>() : undefined
    const done = launch(info, offered, {
      tools,
      parent,
      history,
      ...(session?.confirmTools ? { confirmTools: session.confirmTools } : {}),
      ...(input.attachments?.length ? { attachments: input.attachments } : {}),
      ...(tainted ? { tainted: true } : {}),
      ...(input.traceLink && !parent ? { traceLink: input.traceLink } : {}),
      settings,
      ...(freeSlot ? { freeSlot } : {}),
      ...(input.direct ? { direct: input.direct } : {}),
      ...(mode?.handoff ? { handoff: true } : {}),
      ...(announced ? { after: announced.promise } : {}),
    })
    await mode?.announce?.(info).then(announced!.resolve, (cause: unknown) => {
      announced!.reject(cause)
      throw cause
    })
    return { info, done, joined: false }
  }

  function checkInput(agent: Agent.Info, input: StartInput, files: readonly Input.FileInfo[]) {
    const checked = Input.validate(agent.input, {
      ...(input.task === undefined ? {} : { task: input.task }),
      ...(input.inputs === undefined ? {} : { inputs: input.inputs }),
      files,
    })
    if ("errors" in checked)
      throw new InputError(
        checked.errors.map((error) => `${error.path.join(".") || "input"}: ${error.message}`).join("; "),
      )
  }

  /**
   * A captured delegation target that names a provider but no model would take the provider's first model when it is
   * delegated to. Choose it now, with the rest of the run's configuration.
   */
  function pinChildModels(agent: Agent.Info, seen = new Set<Agent.Info>()) {
    agent.children?.forEach((child) => {
      if (seen.has(child)) return
      seen.add(child)
      child.model ??= snapshot(options, child).model.id
      pinChildModels(child, seen)
    })
  }

  /** Replaces the fallback title with the model's. Best effort: any failure, or a title set meanwhile, keeps what is there. */
  async function nameSession(
    sessionID: string,
    fallback: string,
    info: Run.Info,
    agent: Agent.Info,
    model: Model.Info,
  ) {
    const generated = await Title.generate(model, info.task)
    const title = generated && (await screenTitle(generated, info, agent))
    if (title && title !== fallback) await options.store.renameSession(sessionID, fallback, title)
  }

  /** The title is model text like any answer. A guard that stops it keeps the fallback. */
  async function screenTitle(title: string, info: Run.Info, agent: Agent.Info) {
    const policy = {
      guards: mergedGuards(options.guards, agent.guards),
      secrets: () => options.knownSecrets?.(info.id) ?? [],
    }
    const context = {
      runID: info.id,
      agentID: info.agentID,
      ...(info.userID === undefined ? {} : { userID: info.userID }),
    }
    const guards = policy.guards.filter((guard) => guard.stages.includes("output") && !guard.answerOnly)
    const outcome = await Screen.text(policy, guards, "output", title, context)
    if (outcome.action === "block" || outcome.action === "trip") return undefined
    // Not cleaned again: that would strip the `***` a redaction leaves at the end.
    return Screen.scrub(policy, outcome.content, context)
  }

  function stillRunning() {
    return new BusyError("The session's previous run is still running: wait for the previous run to finish")
  }

  function sessionSince(time: Session.TimeRange | undefined): string | undefined {
    if (!time || time === "any") return undefined
    const now = new Date()
    if (time === "today") return new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString()
    const days = time === "week" ? 7 : 30
    return new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString()
  }

  /** The messages a follow-up continues from, without any system prompt. */
  async function conversation(runID: string) {
    const messages = (await options.store.messages(runID)) ?? (await options.store.lastCheckpoint(runID))?.messages
    return messages?.filter((message) => message.role !== "system")
  }

  /** The conversation a branch starts from: the one its last inherited turn ended with. */
  async function inheritedConversation(
    from: Session.BranchedFrom | undefined,
    copied: ReadonlyMap<string, string> | undefined,
  ) {
    const last = from?.inheritedRunIDs.at(-1)
    const messages = (last ? await conversation(last) : undefined) ?? []
    return messages.map((message) =>
      message.role === "user" && typeof message.content !== "string"
        ? {
            ...message,
            content: message.content.map((part) =>
              part.type === "text" ? part : { ...part, artifactID: copied?.get(part.artifactID) ?? part.artifactID },
            ),
          }
        : message,
    )
  }

  /**
   * A new session that holds the turns before `runID`, for running that turn again or with another message. The source
   * is left as it was. `attachments` are the source workspace files the branch needs copies of.
   */
  async function branchSession(sessionID: string, runID: string, userID?: string) {
    const source = await options.store.getSession(sessionID)
    if (!source) throw new UnknownError(`Unknown session '${sessionID}'`)
    const own = await options.store.runs(sessionID)
    const turnIDs = [...(source.branchedFrom?.inheritedRunIDs ?? []), ...own.map((run) => run.id)]
    const index = turnIDs.indexOf(runID)
    const found = await options.store.getRuns(turnIDs)
    const turn = found.get(runID)
    // A handoff child's task is the delegating agent's, not a message anyone sent.
    if (index === -1 || !turn || turn.parentRunID !== null) throw new UnknownError("No such turn in this session")
    if (own.some((run) => run.status === "running")) throw stillRunning()
    const target = turn.snapshot?.target
    if (target?.kind === "draft") throw new ConflictError("A draft test run cannot be branched")
    const inheritedRunIDs = turnIDs.slice(0, index)
    const previous = inheritedRunIDs.at(-1)
    if (previous && !found.has(previous))
      throw new ConflictError("The conversation before this turn was deleted, so it cannot be branched")
    const history = previous ? ((await conversation(previous)) ?? []) : []
    const attachments = new Set([
      ...history.flatMap((message) =>
        message.role === "user" && typeof message.content !== "string"
          ? message.content.flatMap((part) => (part.type === "text" ? [] : [part.artifactID]))
          : [],
      ),
      ...(turn.attachments ?? []),
    ])
    const confirmTools = new Set([...(source.confirmTools ?? []), ...(await writtenTools(turnIDs.slice(index)))])
    const pins =
      target?.kind === "version"
        ? { agentVersion: target.version, policyPins: turn.parts?.filter((part) => part.kind === "policy") }
        : turn.agentID === source.agentID
          ? { agentVersion: source.agentVersion, policyPins: source.policyPins }
          : {}
    const session = await options.store.createSession({
      id: Id.create("session"),
      agentID: turn.agentID,
      agent: turn.agent,
      title: source.title,
      ...(userID ? { userID } : {}),
      ...(pins.agentVersion === undefined ? {} : { agentVersion: pins.agentVersion }),
      ...(pins.policyPins?.length ? { policyPins: pins.policyPins } : {}),
      branchedFrom: { sessionID, runID, inheritedRunIDs },
      ...(confirmTools.size ? { confirmTools: [...confirmTools] } : {}),
      ...(source.tainted ? { tainted: true } : {}),
    })
    return { session: shown(session), turn, attachments: [...attachments] }
  }

  /** The tools whose writes these runs, or the runs they delegated to, may have carried out. */
  async function writtenTools(runIDs: readonly string[]): Promise<string[]> {
    const nested = await Promise.all(
      runIDs.map(async (runID) => {
        const [writes, children] = await Promise.all([options.store.writes(runID), options.store.children(runID)])
        const tools = writes
          .filter((write) => write.state === "succeeded" || Store.held(write))
          .map((write) => write.tool)
        return [...tools, ...(await writtenTools(children.map((child) => child.id)))]
      }),
    )
    return nested.flat()
  }

  /** A handoff child continues the parent's conversation without the pending handoff tool call. */
  async function handoffConversation(runID: string | undefined) {
    if (!runID) return []
    const messages = (await conversation(runID)) ?? []
    const last = messages.at(-1)
    return last?.role === "assistant" && last.toolCalls?.length ? messages.slice(0, -1) : messages
  }

  /** Whether a child's own tools, including any delegated ones, only read. */
  function isReadAgent(agent: Agent.Info, seen: Set<string> = new Set()): boolean {
    if (seen.has(agent.id)) return false
    const direct = [...agent.tools, ...(agent.deferred ?? [])]
    if (!direct.every((tool) => Tool.effectOf(tool) === "read")) return false
    if (!agent.subagents?.length) return true
    const next = new Set(seen).add(agent.id)
    return agent.subagents.every((id) => {
      const child = childOf(agent, id)
      return child !== undefined && isReadAgent(child, next)
    })
  }

  function unknownAgent(id: string | undefined, selector?: AgentSelector) {
    const detail =
      selector === undefined
        ? ""
        : typeof selector === "number"
          ? ` at version ${selector}`
          : selector === "draft" || ("draft" in selector && selector.draft)
            ? " draft"
            : selector.version !== undefined
              ? ` at version ${selector.version}`
              : selector.label !== undefined
                ? ` at label '${selector.label}'`
                : ""
    const known = options.agents
      .list()
      .map((candidate) => (candidate.id === candidate.name ? candidate.id : `${candidate.id} (${candidate.name})`))
      .join(", ")
    return new UnknownError(`Unknown agent '${id}'${detail}. Available agents: ${known}.`)
  }

  /** The registry selector named by a session or run start, if any. */
  function selectorOf(input: { label?: string; version?: number; draft?: boolean }): AgentSelector | undefined {
    if (input.draft) return "draft"
    if (input.version !== undefined) return { version: input.version }
    if (input.label !== undefined) return { label: input.label }
    return undefined
  }

  /** Resolves an agent once, preferring the registry's resolver, which also captures its delegation targets. */
  async function resolveAgentBy(id: string | undefined, selector?: AgentSelector): Promise<Agent.Info | undefined> {
    if (id === undefined) return undefined
    return agentRegistry.resolveAgent ? agentRegistry.resolveAgent(id, selector) : agentRegistry.get(id, selector)
  }

  /** The agent version and resolved policy pins a session keeps from this compilation. */
  function sessionPinsOf(agent: Agent.Info): { agentVersion?: number; policyPins?: Run.PartPin[] } {
    const parts = agent.parts ?? []
    const agentPin = parts.find((pin) => pin.kind === "agent")
    const policyPins = parts.filter((pin) => pin.kind === "policy")
    return {
      ...(agentPin ? { agentVersion: agentPin.version } : {}),
      ...(policyPins.length ? { policyPins } : {}),
    }
  }

  /**
   * Today's rules for a run. A run keeps its release's rules, as it keeps its prompt and tools; only a draft, which is
   * not a release, is read again. Base rules changed since the run started also apply where they are stricter,
   * and a child is never looser than its parent. Undefined when the agent, or a parent's, is gone.
   */
  function rulesNow(
    agent: Agent.Info,
    started: PermissionContract.Ruleset,
    parentRunID: string | undefined,
  ): PermissionContract.Ruleset | undefined {
    const registry = options.agents as ResolvingRegistry
    const draft = agent.target?.kind === "draft"
    const registered = (draft ? undefined : registry.get(agent.id)) ?? registry.get(agent.id, "draft")
    if (!registered) return undefined
    const base = snapshot(options, registered).ruleset
    const merged = PermissionPolicy.merge(base, (draft ? registered : agent).permission)
    const changed = Object.entries(base).filter(([key, rule]) => JSON.stringify(rule) !== JSON.stringify(started[key]))
    const own = [...changed, ...Object.entries(options.floor?.(agent) ?? {})].reduce<PermissionContract.Ruleset>(
      (rules, [key, rule]) => {
        const held = rules[key] ?? rules["*"] ?? "allow"
        return { ...rules, ...PermissionPolicy.strictest({ [key]: held }, { [key]: rule }) }
      },
      merged,
    )
    const parent = parentRunID === undefined ? undefined : currentRules.get(parentRunID)
    if (!parent) return own
    const inherited = parent()
    return inherited && PermissionPolicy.strictest(inherited, own)
  }

  /** What a run may do now. See `Loop.Options.authority`. */
  async function authorityOf(run: Run.Info, approvedBy?: string) {
    const refusal = (await options.authorize?.(run, approvedBy)) ?? (await refusedAbove(run))
    if (refusal !== undefined) return { refusal }
    const ruleset = currentRules.get(run.id)?.()
    return ruleset ? { ruleset } : { refusal: "The agent of this run is no longer available." }
  }

  /** A child acts with the authority of the runs that started it, so it loses it when any of them does. */
  async function refusedAbove(run: Run.Info): Promise<string | undefined> {
    const parent = run.parentRunID === null ? undefined : runInfos.get(run.parentRunID)
    return parent && ((await options.authorize?.(parent)) ?? (await refusedAbove(parent)))
  }

  /** The task list of a session, as the run holding it may read and save it. */
  function tasksOf(sessionID: string, runID: string): Loop.Tasks {
    return {
      get: () => options.store.getTaskList(sessionID),
      save: (revision, value) => options.store.saveTaskList(sessionID, revision, value, { runID, owner }),
    }
  }

  /** Runs the loop for a stored run and closes it when the loop ends. */
  function launch(info: Run.Info, compiled: Agent.Info, launched: Launch) {
    const { tools, parent, history, attachments, tainted, resume, delegated, settings, recovery, handoff, after } =
      launched
    // A resumed run was accepted before, so it takes its place without being checked.
    const freeSlot = launched.freeSlot ?? (parent ? undefined : occupy(info.userID))
    holdSlot(info.id, freeSlot)
    // A child taken over after a restart shares its parent's budget again, and gets no more than it was given before.
    const { maxSteps: _, ...given } = info.snapshot?.limits ?? { maxSteps: 0, ...compiled.budget }
    const shared =
      parent && recovery
        ? pool.take({
            parent: parent.runID,
            key: info.id,
            limit: budgets.get(parent.runID),
            own: given,
            spent: () => spentBy(parent.runID),
          })
        : undefined
    const agent = shared ? { ...compiled, budget: shared } : compiled
    const own = PermissionPolicy.merge(settings.ruleset, agent.permission)
    // A child may never be allowed more than the run that started it.
    const rules = parent?.rules ? PermissionPolicy.strictest(parent.rules, own) : own
    const detached = recovery !== undefined || (parent !== undefined && takenOver.has(parent.runID))
    if (detached) takenOver.add(info.id)
    // A caller that could only be asked by the process that is gone cannot answer now, whatever the settings say.
    const ownedWait = options.ownedWait?.(info.agentID) === true
    const unattendedOnAsk =
      detached && lostCaller(info.origin)
        ? "reject"
        : isUnattendedOrigin(info.origin)
          ? ownedWait
            ? "wait"
            : (settings.unattendedOnAsk ?? "reject")
          : undefined
    const askTimeoutMs =
      ownedWait && isUnattendedOrigin(info.origin)
        ? (settings.unattendedWaitMs ?? 86_400_000)
        : settings.permissionTimeoutMs
    // An A2A run's approvals and account connections wait for a person only when its caller was admitted so.
    const approvalsOnAsk =
      info.origin?.kind !== "a2a"
        ? unattendedOnAsk
        : info.origin.asksWait && info.origin.canAnswer !== false
          ? undefined
          : "reject"
    rulesets.set(info.id, rules)
    // A conversation's runs share one scope, as do an integration caller's, so an unresolved write is not sent again by
    // its next run.
    const scope = (parent && scopes.get(parent.runID)) ?? info.sessionID ?? info.request?.caller ?? info.id
    scopes.set(info.id, scope)
    const confirm = (parent && confirms.get(parent.runID)) ?? launched.confirmTools ?? []
    confirms.set(info.id, confirm)
    currentRules.set(info.id, () => rulesNow(agent, settings.ruleset, parent?.runID))
    runSettings.set(info.id, settings)
    depths.set(info.id, parent ? parent.depth + 1 : 0)
    if (delegated) {
      childUsage.set(info.id, delegated.usage)
      delegations.set(info.id, delegated.started)
    }
    runInfos.set(info.id, info)
    budgets.set(info.id, agent.budget)
    // A delegated child's answer is not published, so no rules apply to it. A handoff's answer is.
    const handedOff = parent && (handoff || successors.get(parent.runID) === info.id)
    const completion = !parent
      ? agent.completion
      : handedOff
        ? Completion.inherit(completions.get(parent.runID), agent.completion)
        : undefined
    if (completion) completions.set(info.id, completion)
    // A child started or taken over while its parent corrects an answer may write nothing either.
    if (resume?.completion?.correction || (parent && correcting.has(parent.runID))) correcting.add(info.id)
    if (resume) {
      ownSpend.set(info.id, resume.usage)
      if (resume.tainted) taintedRuns.add(info.id)
    }
    // An approval the parent may not remember is not remembered for its children either.
    const noRemember = [...new Set([...((parent && forgets.get(parent.runID)) ?? []), ...(agent.noRemember ?? [])])]
    forgets.set(info.id, noRemember)
    // A parent that ended meanwhile is not in `active`: `delegate` stops the child itself.
    if (parent && active.has(parent.runID)) {
      children.set(parent.runID, (children.get(parent.runID) ?? new Set()).add(info.id))
    }
    const controller = new AbortController()
    // Cancelling must also answer a pending approval, or the loop would wait on it, and stop the children.
    controller.signal.addEventListener(
      "abort",
      () => {
        permission.release(info.id)
        connection.release(info.id)
        holds.release(info.id)
        children.get(info.id)?.forEach((child) => active.get(child)?.controller.abort())
      },
      { once: true },
    )
    // A child taken over after its parent was cancelled.
    if (parent && (active.get(parent.runID)?.controller.signal.aborted || stopping.has(parent.runID)))
      controller.abort()
    const guards = mergedGuards(options.guards, agent.guards)
    const account = actingAlone(info)
    // Such a run has no personal memory. What the agent shares stays.
    const memory = account ? { ...(agent.memory ?? Memory.DEFAULT_SETTINGS), scope: "none" as const } : agent.memory
    const systemPrompt = async () => {
      const instructions = account ? await namingReadable(agent, account) : agent
      const prompt = instructions.prompt.trim() ? instructions.prompt : Prompts.DEFAULT_SYSTEM
      const sections = instructions.promptSections
      const sharedAccess = memory?.shared?.access ?? "none"
      if (!options.memory || (memory?.scope === "none" && sharedAccess === "none")) return { prompt, sections }
      const recall = memory?.recall
      const budgetChars = recall?.budgetChars ?? Memory.DEFAULT_BUDGET_CHARS
      const mode = recall?.mode ?? Memory.DEFAULT_RECALL.mode
      const loaded = await options
        .memory({
          agent: account ? { ...agent, memory } : agent,
          ...(account || info.userID === undefined ? {} : { userID: info.userID }),
          task: info.task,
          runID: info.id,
          budgetChars,
          mode,
        })
        .catch((cause: unknown) => {
          console.error(`Could not load memories for agent '${agent.id}':`, cause)
          return []
        })
      const entries = loaded.map((entry) => (typeof entry === "string" ? { text: entry } : entry))
      const ordered = [...entries.filter((entry) => entry.shared), ...entries.filter((entry) => !entry.shared)]
      const lines = Prompts.memoryLines(
        ordered.map((entry) => ({
          text: entry.shared ? `[shared] ${entry.text}` : entry.text,
          ...(entry.id ? { id: entry.id } : {}),
          ...(entry.pinned ? { pinned: true } : {}),
        })),
        budgetChars,
      )
      if (!lines.length) return { prompt, sections }
      return {
        sections,
        prompt: `${prompt}\n\n${Prompts.memorySection(lines.map((entry) => entry.line))}`,
        preferences: lines.map(({ line, entry }) => {
          const { id, pinned } = entry as { id?: string; pinned?: boolean }
          return { line, ...(id ? { id } : {}), ...(pinned ? { pinned } : {}) }
        }),
      }
    }
    // The run's own agent, then those whose runs delegated to it: their limits count this run too.
    let lineage: Promise<{ id: string; name: string }[]> | undefined
    const limits = async () =>
      settings.quotas
        ? Spend.limits({
            quotas: settings.quotas,
            ...(info.userID === undefined ? {} : { userID: info.userID }),
            agents: await (lineage ??= agentsOf(info)),
            ...(options.spendTeams ? { teams: options.spendTeams() } : {}),
          })
        : []
    let superseded = false
    const done = Promise.resolve(after)
      .then(systemPrompt)
      .then(async (loaded) => {
        const pending = await options.store.waits({ runID: info.id, status: "pending" })
        if (pending.some((wait) => Date.parse(wait.expiresAt) > now())) pauseSlot(slotRun(info.id))
        return loaded
      })
      .then(({ prompt, sections, preferences }) =>
        Loop.execute({
          ...(settings.context ? { context: settings.context } : {}),
          ...(preferences ? { preferences } : {}),
          ...(sections ? { promptSections: sections } : {}),
          runID: info.id,
          task: info.task,
          agent: agent.name,
          agentID: info.agentID,
          ...(launched.traceLink ? { traceLink: launched.traceLink } : {}),
          ...(info.userID === undefined ? {} : { userID: info.userID }),
          ...(memory === undefined ? {} : { memory }),
          ...(account === undefined ? {} : { accountID: account }),
          ...(agent.knowledgeBases === undefined ? {} : { knowledgeBases: agent.knowledgeBases }),
          model: SwitchGate.bind(settings.model, {
            store: options.store,
            run: info,
            agent,
            limits,
            ...(options.approveSwitch ? { approve: options.approveSwitch } : {}),
            ...(options.authorize ? { authorize: (run: Run.Info) => options.authorize!(run) } : {}),
          }),
          tools,
          permission: permission.scoped(
            rules,
            agent.id,
            noRemember,
            askTimeoutMs,
            info.userID,
            approvalsOnAsk,
            // Said outright: left out, questions would follow the approvals.
            unattendedOnAsk ?? "wait",
          ),
          // A token client has no page to connect an account on, so its connect asks count as unattended.
          connection: connection.scoped(
            askTimeoutMs,
            info.userID,
            info.origin?.kind === "api" ? (settings.unattendedOnAsk ?? "reject") : approvalsOnAsk,
          ),
          authority: (approvedBy) => authorityOf(info, approvedBy),
          writes: {
            request: async (input) => {
              const claim = await options.store.requestWrite(owner, { ...input, runID: info.id, scope })
              // A branch replaced turns that wrote with this tool, so a person decides before it writes again.
              return claim?.kind === "ready" && confirm.includes(input.tool) ? { ...claim, related: true } : claim
            },
            move: (id, from, to, detail) => options.store.moveWrite(owner, id, from, to, detail),
            dispatch: (id) => options.store.dispatchWrite(owner, id),
            list: () => options.store.writes(info.id),
          },
          ...(agent.taskList && info.sessionID ? { tasks: tasksOf(info.sessionID, info.id) } : {}),
          results: {
            save: (input) => options.store.saveResult(owner, { ...input, runID: info.id }),
            read: (id) => options.store.readResult(info.id, id),
            any: () => options.store.hasResults(info.id),
          },
          maxSteps: agent.maxSteps,
          compaction: settings.compaction,
          toolOutputMaxChars: settings.toolOutputMaxChars,
          repeatLimit: settings.repeatLimit,
          limits,
          quotaSpent: (query) => options.store.costSince({ ...query, excludeRunID: info.id }),
          systemPrompt: prompt,
          budget: agent.budget,
          ...(agent.output === undefined ? {} : { output: agent.output }),
          ...(completion ? { completion } : {}),
          writesOff: () => correcting.has(info.id),
          ...(options.workspaceFiles ? { workspaceFiles: () => options.workspaceFiles!(info.id).catch(() => []) } : {}),
          delegatedUsage: () => childUsage.get(info.id) ?? TokenUsage.empty(),
          background: backgroundOf(info.id),
          reservedUsage: () => ({
            ...TokenUsage.empty(),
            ...pool.reserved(
              info.id,
              // A claim is keyed by its call, or by the child's run once that was taken over.
              [...(backgrounds.get(info.id)?.values() ?? [])].flatMap((child) => [
                `${child.step}:${child.callID}`,
                child.childRunID,
              ]),
            ),
          }),
          history,
          ...(tainted ? { tainted: true } : {}),
          ...(info.origin?.kind === "app" ? { direct: { tool: info.origin.tool, ...launched.direct } } : {}),
          ...(attachments ? { attachmentIDs: attachments } : {}),
          ...(options.attachments ? { attachments: options.attachments } : {}),
          resume,
          checkpoint: (snapshot) => {
            ownSpend.set(info.id, snapshot.usage)
            if (snapshot.tainted) taintedRuns.add(info.id)
            if (snapshot.completion?.correction) correcting.add(info.id)
            return options.store.checkpoint(info.id, snapshot, owner)
          },
          publishEphemeral: (event) => publishEphemeral(info.id, event),
          publish: (event) => publish(info.id, event),
          takeQueued: async (last) => {
            // A run that handed its conversation over leaves what is sent to it for its successor.
            const from = successors.has(info.id)
              ? []
              : [info.id, ...[...successors].flatMap(([parent, child]) => (child === info.id ? [parent] : []))]
            const stored = await Promise.all(
              from.map((runID) =>
                options.store.queuedMessages(runID, owner, last).catch((cause: unknown) => {
                  console.error(`Could not read the messages sent to run ${runID}.`, cause)
                  return []
                }),
              ),
            )
            return stored.flat().toSorted((a, b) => a.id - b.id)
          },
          ...(resume ? { storedWaits: () => options.store.waits({ runID: info.id }) } : {}),
          closeWait: (id) => options.store.decideWait(id, { status: "cancelled" }, now(), owner),
          hold: (input, binding) =>
            holds.ask(
              {
                ...input,
                runID: info.id,
                ...(info.userID === undefined ? {} : { actor: info.userID }),
                timeoutMs: askTimeoutMs,
                ...(unattendedOnAsk === "reject" ? { unattended: true } : {}),
              },
              binding,
              controller.signal,
            ),
          effectOf: (prepared) => {
            if (prepared.tool.name !== TaskTool.NAME) return Tool.effectOf(prepared.tool)
            const input = prepared.input as { agent?: string; mode?: string }
            if (input.mode === "handoff") return "unsafe"
            const candidates = agent.children ?? options.agents.list()
            const chosen = candidates.find((candidate) => candidate.name === input.agent)
            return chosen && isReadAgent(chosen) ? "read" : Tool.effectOf(prepared.tool)
          },
          ...(resume
            ? { resumeCall: (call, step) => resumeTask(info.id, agent, call, step, recovery, delegated?.children) }
            : {}),
          handoff: (callID) => handoffs.get(info.id)?.get(callID),
          ...(guards.length ? { guards } : {}),
          ...(agent.transforms ? { transforms: agent.transforms } : {}),
          ...(agent.presentAnswer ? { presentAnswer: agent.presentAnswer } : {}),
          ...(options.knownSecrets ? { knownSecrets: () => options.knownSecrets!(info.id) } : {}),
          signal: controller.signal,
        }),
      )
      // The loop turns failures into an outcome. What is left is the store failing at the very start.
      .catch((cause: unknown): Store.Outcome => {
        superseded = cause instanceof Loop.Superseded
        return {
          status: "failed",
          stopReason: "error",
          failure: { kind: "internal" },
          answer: `The run failed: ${cause instanceof Error ? cause.message : String(cause)}`,
          ...(resume?.citations?.length ? { citations: resume.citations } : {}),
          steps: info.steps,
          toolCalls: info.toolCalls,
          toolErrors: info.toolErrors,
          usage: info.usage,
          messages: resume?.messages ?? [],
        }
      })
      .then(async (outcome) => {
        // Whoever took a superseded run continues its children, so they are not cancelled here.
        await endBackground(info.id, !superseded)
        permission.release(info.id)
        connection.release(info.id)
        holds.release(info.id)
        // Children finish before their parent's tool call returns, so their usage is complete here.
        // An accepted cancel wins over whatever the loop decided, up to here: `close` commits the outcome.
        const total = {
          ...(controller.signal.aborted && outcome.status !== "aborted" ? Store.cancelled(outcome) : outcome),
          usage: TokenUsage.add(outcome.usage, childUsage.get(info.id) ?? TokenUsage.empty()),
        }
        ;[
          depths,
          children,
          childUsage,
          rulesets,
          scopes,
          currentRules,
          runSettings,
          handoffs,
          successors,
          runInfos,
          budgets,
          forgets,
          delegations,
          ownSpend,
          taintedRuns,
          completions,
          correcting,
          takenOver,
          backgrounds,
          stopping,
        ].forEach((map) => map.delete(info.id))
        pool.clear(info.id)
        // Before the last event is out, so whoever hears the run ended may start another.
        pauseSlot(info.id)
        freeSlot?.()
        if (parent) children.get(parent.runID)?.delete(info.id)
        const event = await close(info.id, total).catch((cause: unknown) => {
          console.error(`Could not record the end of run ${info.id}; trying again later.`, cause)
          unrecorded.set(info.id, total)
          active.delete(info.id)
          return undefined
        })
        // Another process's cancel may have arrived too late to stop the loop: the store recorded it.
        return event?.type === "run.finished" && event.status === "aborted" && total.status !== "aborted"
          ? Store.cancelled(total)
          : total
      })
    active.set(info.id, { controller, done })
    // Taken over beside the run, not when it first asks for their answers.
    resume?.background?.forEach((child) => followStored(info.id, agent, child, recovery, delegated?.children))
    schedulePoll()
    return done
  }

  /** Whether the parent still awaits the task call linked to this child, so resuming the child has a receiver. */
  async function parentAwaitsChild(parentID: string, childRunID: string): Promise<boolean> {
    const events = await options.store.events(parentID)
    const started = events.findLast(
      (event): event is Extract<Event.Info, { type: "subagent.started" }> =>
        event.type === "subagent.started" && event.childRunID === childRunID,
    )
    if (!started) return false
    const checkpoint = await options.store.lastCheckpoint(parentID)
    if (checkpoint?.background?.some((child) => child.childRunID === childRunID)) return true
    const answered = events.some(
      (event) =>
        // A background call is answered before its child ends, so only the checkpoint says whether that was kept.
        (!started.background &&
          event.type === "tool.finished" &&
          event.step === started.step &&
          event.callID === started.callID) ||
        (event.type === "subagent.finished" &&
          event.step === started.step &&
          event.callID === started.callID &&
          event.childRunID === childRunID),
    )
    if (answered) return false
    if (!checkpoint || checkpoint.steps !== started.step) return false
    const index = checkpoint.messages.findLastIndex((message) => message.role === "assistant")
    const last = checkpoint.messages[index]
    if (last?.role !== "assistant") return false
    const results = new Set(
      checkpoint.messages.slice(index + 1).flatMap((message) => (message.role === "tool" ? [message.callID] : [])),
    )
    return (last.toolCalls ?? []).some(
      (call) => call.id === started.callID && call.name === TaskTool.NAME && !results.has(call.id),
    )
  }

  /** Takes one orphan once per sweep, resuming it from its checkpoint or closing it as interrupted. */
  function takeOrphan(runID: string, stale: string, recovery: Recovery): Promise<Taken> {
    const prior = taking.get(runID)
    if (prior) return prior
    const pending = takeOrphanNow(runID, stale, recovery).finally(() => taking.delete(runID))
    taking.set(runID, pending)
    return pending
  }

  /**
   * Whether this process understands everything stored of a run and of what it delegated. Reading throws for stored
   * forms this version cannot parse, which leaves the run as it is too.
   */
  async function understands(runID: string): Promise<boolean> {
    const checkpoint = await options.store.lastCheckpoint(runID)
    if ((checkpoint?.format ?? 0) > Loop.CHECKPOINT_FORMAT) return false
    await options.store.waits({ runID })
    await options.store.writes(runID)
    for (const child of await options.store.children(runID))
      if (child.status === "running" && !(await understands(child.id))) return false
    return true
  }

  function markResumed(recovery: Recovery, runID: string) {
    recovery.seen.add(runID)
    if (!recovery.resumed.includes(runID) && !recovery.interrupted.includes(runID)) recovery.resumed.push(runID)
  }

  async function takeOrphanNow(runID: string, stale: string, recovery: Recovery): Promise<Taken> {
    const current = async (): Promise<Taken> => {
      const latest = await options.store.get(runID)
      return latest && latest.status !== "running"
        ? { kind: "final", ending: endingOfInfo(latest) }
        : { kind: "skipped" }
    }
    const live = active.get(runID)
    if (live?.done) {
      markResumed(recovery, runID)
      return { kind: "resumed", done: live.done }
    }
    if (recovery.seen.has(runID)) return current()
    // Everything is read before the run is claimed, so a failing read leaves it an orphan for the next sweep.
    const info = await options.store.get(runID)
    if (!info) return { kind: "skipped" }
    if (info.status !== "running") return { kind: "final", ending: endingOfInfo(info) }
    const parentID = info.parentRunID
    const parentInfo = parentID === null ? undefined : await options.store.get(parentID)
    // A running parent that is not here is another worker's to continue, and its child with it.
    if (parentID !== null && !active.has(parentID) && parentInfo?.status === "running") return { kind: "skipped" }
    if (!(await understands(runID))) {
      recovery.incompatible.push(runID)
      return { kind: "skipped" }
    }
    // A run restarted while it only waited for a reply has not done anything that could have ended its process.
    const resumes = (await options.store.events(runID)).filter(
      (event) => event.type === "run.resumed" && !event.waiting,
    ).length
    const exhausted = resumes >= recovery.maxResumes
    const parentActive = () => parentID !== null && active.has(parentID) && !active.get(parentID)?.finishing
    const linked = parentID === null || (parentActive() && (await parentAwaitsChild(parentID, runID)))
    // Draft definitions are not retained, so a draft run cannot be restored and is closed instead.
    const draft = info.snapshot?.target.kind === "draft"
    // Another process was asked to cancel it and ended first.
    const cancelRequested = (await options.store.cancelRequested([runID])).length > 0
    const resumable =
      !cancelRequested &&
      !draft &&
      recovery.resume &&
      !exhausted &&
      (await options.store.lastCheckpoint(runID)) !== undefined &&
      (parentID === null || (parentActive() && linked))
    // Whoever gave the run its authority must still have it before it costs or changes anything more.
    const refusal = resumable ? await options.authorize?.(info) : undefined
    const resolved =
      resumable && refusal === undefined
        ? options.agents.recover
          ? await options.agents.recover(info)
          : options.agents.get(info.agentID)
        : undefined
    // Another process may have found the same orphan, and only one may continue or close it.
    if (!(await options.store.adopt(runID, stale, owner))) {
      const raced = active.get(runID)
      if (raced?.done) {
        markResumed(recovery, runID)
        return { kind: "resumed", done: raced.done }
      }
      return current()
    }
    recovery.seen.add(runID)
    const refuse = async (errors: Agent.RecoveryErrors): Promise<Taken> => {
      const outcome = await closeAdopted(
        info,
        {
          status: "failed",
          stopReason: "error",
          failure: { kind: "resume" },
          answer: `The run cannot resume: ${errors.map((error) => `${error.path.join(".")}: ${error.message}`).join("; ")}`,
        },
        recovery,
      )
      recovery.refused.push({ runID, errors })
      return { kind: "closed", ending: endingOf(outcome) }
    }
    if (refusal !== undefined) return refuse([{ path: ["access"], message: refusal }])
    if (resolved && "errors" in resolved) return refuse(resolved.errors)
    if (resumable && resolved) {
      // A spec that names a provider but no model ran on the provider's first one, which may have changed since.
      const agent =
        info.snapshot && resolved.provider && !resolved.model ? { ...resolved, model: info.model } : resolved
      const own = snapshot(options, agent)
      if (info.snapshot && own.model.id !== info.model)
        return refuse([{ path: ["model"], message: `Model '${info.model}' is no longer available` }])
      // Best effort: the run is this process's now, so a failure here must not leave it unattended.
      await recoverWrites(info).catch((cause: unknown) =>
        console.error(`Could not check run ${runID}'s writes.`, cause),
      )
      // Read again now that nobody else can change them: the process this was taken from may have got further.
      const [checkpoint, children] = await Promise.all([
        options.store.lastCheckpoint(runID),
        // The in-memory child totals are gone; recover the children that finished before the crash.
        options.store.children(runID),
      ]).catch(async (cause: unknown) => {
        recovery.seen.delete(runID)
        await release(runID)
        throw cause
      })
      const finished = children.filter((child) => child.status !== "running")
      const offered = await offeredTo(shaped(agent, info.origin), info.userID)
      pinChildModels(offered)
      if (checkpoint) await recallHandoffs(offered, checkpoint, children)
      const parent: Parent | undefined =
        parentID === null
          ? undefined
          : {
              runID: parentID,
              rules: rulesets.get(parentID),
              depth: depths.get(parentID) ?? 0,
            }
      const inherited = parentID === null ? undefined : runSettings.get(parentID)
      const confirmTools = info.sessionID ? (await options.store.getSession(info.sessionID))?.confirmTools : undefined
      const done = launch(info, offered, {
        ...(confirmTools ? { confirmTools } : {}),
        tools: toolsFor(offered, info.origin),
        ...(parent ? { parent } : {}),
        resume: checkpoint,
        delegated: {
          usage: usageOf(finished),
          children: new Set(finished.map((child) => child.id)),
          started: children.length,
        },
        settings: inherited ? { ...inherited, model: own.model } : own,
        recovery,
      })
      recovery.resumed.push(runID)
      return { kind: "resumed", done }
    }
    const closing: Closing =
      cancelRequested || parentInfo?.status === "aborted"
        ? CANCELLED_RUN
        : {
            ...PROCESS_ENDED,
            ...(recovery.resume && draft
              ? { answer: "The run stopped because its process ended. Draft runs are not resumed." }
              : recovery.resume && exhausted
                ? { answer: `The run stopped: its process ended ${resumes + 1} times, so it was not resumed again.` }
                : {}),
          }
    const outcome = await closeAdopted(info, closing, recovery)
    recovery.interrupted.push(runID)
    return { kind: "closed", ending: endingOf(outcome) }
  }

  /**
   * A run that had handed its conversation over before the process ended must not go on as if it still held it. The
   * loop asks for each call's outcome on resume, answered calls included.
   */
  async function recallHandoffs(agent: Agent.Info, checkpoint: Loop.Checkpoint, children: readonly Run.Info[]) {
    const calls = checkpoint.messages.findLast((message) => message.role === "assistant")?.toolCalls ?? []
    for (const child of children) {
      const runID = child.parentRunID!
      const started = (await options.store.events(runID)).find(
        (event): event is Extract<Event.Info, { type: "subagent.started" }> =>
          event.type === "subagent.started" && event.childRunID === child.id && event.step === checkpoint.steps,
      )
      const call = started && calls.find((call) => call.id === started.callID)
      if (!call || !isHandoffCall(call)) continue
      successors.set(runID, child.id)
      if (child.status !== "running" && child.agentID)
        markHandoff(runID, call.id, resultOf(endingOfInfo(child), childOf(agent, child.agentID)))
    }
  }

  const usageOf = (runs: readonly Run.Info[]) =>
    runs.reduce((sum, run) => TokenUsage.add(sum, run.usage), TokenUsage.empty())

  /**
   * Ends a run this process holds without continuing it. What it delegated ends first, so the usage it records holds
   * theirs, and what it spent up to its last checkpoint is kept.
   */
  async function closeAdopted(info: Run.Info, closing: Closing, recovery?: Recovery): Promise<Store.Outcome> {
    const outcome = await closingOutcome(info, closing, recovery).catch(async (cause: unknown) => {
      recovery?.seen.delete(info.id)
      await release(info.id)
      throw cause
    })
    // It is this process's now, so no sweep would find it again.
    unrecorded.set(info.id, outcome)
    await recoverWrites(info).catch((cause: unknown) =>
      console.error(`Could not check run ${info.id}'s writes.`, cause),
    )
    await closeWrites(info).catch((cause: unknown) => console.error(`Could not settle run ${info.id}'s writes.`, cause))
    await close(info.id, outcome)
    return outcome
  }

  /** Gives up a run this process took and could not go on with, to an owner that holds no lease. */
  const release = (runID: string) => options.store.adopt(runID, owner, Id.create("process"))

  async function closingOutcome(info: Run.Info, closing: Closing, recovery?: Recovery): Promise<Store.Outcome> {
    const delegated = await options.store.children(info.id)
    for (const child of delegated.filter((child) => child.status === "running"))
      await closeChild(child, closing.status === "aborted" ? CANCELLED_RUN : PROCESS_ENDED, recovery)
    const checkpoint = await options.store.lastCheckpoint(info.id)
    return {
      ...closing,
      ...(checkpoint?.citations?.length ? { citations: checkpoint.citations } : {}),
      steps: checkpoint?.steps ?? info.steps,
      toolCalls: checkpoint?.toolCalls ?? info.toolCalls,
      toolErrors: checkpoint?.toolErrors ?? info.toolErrors,
      usage: TokenUsage.add(checkpoint?.usage ?? info.usage, usageOf(await options.store.children(info.id))),
      messages: Completion.withoutRejected(
        (await options.store.messages(info.id)) ?? checkpoint?.messages ?? [],
        checkpoint?.completion,
      ),
    }
  }

  /** Ends what a run being closed had delegated. A child another live process holds is left to its own sweep. */
  async function closeChild(child: Run.Info, closing: Closing, recovery?: Recovery) {
    const live = active.get(child.id)
    if (live?.done) {
      live.controller.abort()
      return void (await live.done)
    }
    const stale = await staleOwner(child.id)
    if (stale === undefined || !(await options.store.adopt(child.id, stale, owner))) return
    recovery?.seen.add(child.id)
    await closeAdopted(child, closing, recovery)
    recovery?.interrupted.push(child.id)
  }

  /** The owner of a running run whose lease has expired. */
  async function staleOwner(runID: string): Promise<string | undefined> {
    return (await options.store.orphans(await liveSince())).find((entry) => entry.runID === runID)?.owner
  }

  /** A lease renewed since then is still held. */
  async function liveSince() {
    return now() - (snapshot(options).leaseMs ?? options.leaseMs ?? 30_000)
  }

  function cancel(runID: string) {
    const run = active.get(runID)
    if (!run || run.finishing) return false
    run.controller.abort()
    return true
  }

  /**
   * Cancels an orphan that no process has recovered yet: it is taken over and ended, with its children and pending
   * waits, without being continued. False when the run has ended or a live process holds it.
   */
  async function cancelOrphan(runID: string): Promise<boolean> {
    await heartbeat()
    // A sweep in this process may be taking it over, or have just started it.
    await taking.get(runID)?.catch(() => undefined)
    const stale = await staleOwner(runID)
    if (stale === undefined) return cancel(runID)
    const info = await options.store.get(runID)
    if (!info || !(await options.store.adopt(runID, stale, owner))) return cancel(runID)
    await closeAdopted(info, CANCELLED_RUN)
    return true
  }

  /**
   * Cancels a run whichever process has it: `cancel` here, `cancelOrphan` when its process is gone, and otherwise the
   * process that holds it is asked through the store. False when the run has ended.
   */
  async function cancelAnywhere(runID: string): Promise<boolean> {
    if (!active.has(runID)) return (await cancelOrphan(runID)) || options.store.requestCancel(runID, await liveSince())
    if (!cancel(runID)) return false
    // Another process may have taken it over after the lease here lapsed, before this loop noticed.
    await options.store.requestCancel(runID, await liveSince())
    return true
  }

  /** `send`, or through the store to the process that runs it. */
  async function sendAnywhere(runID: string, message: string) {
    const target = successors.get(runID) || runID
    return active.has(target) ? send(target, message) : options.store.sendMessage(target, message, await liveSince())
  }

  /** Queues a follow-up message for a run going on here. False when it is not running here, or is completing. */
  async function send(runID: string, message: string) {
    const target = successors.get(runID) || runID
    const run = active.get(target)
    if (!run || run.finishing) return false
    await heartbeat()
    return options.store.sendMessage(target, message, await liveSince())
  }

  /**
   * Right after a run is adopted, by the process that now holds it: what was sent and never answered becomes
   * `unknown`, and each such write is looked up where its tool can ask the service.
   */
  async function recoverWrites(info: Run.Info) {
    const writes = await options.store.writes(info.id)
    const open = writes.filter((write) => write.state === "dispatched" || write.state === "unknown")
    if (!open.length) return
    await Promise.all(open.map((write) => options.store.moveWrite(owner, write.id, ["dispatched"], "unknown")))
    const unchecked = open.filter((write) => !write.reconciliation)
    if (!unchecked.length || info.snapshot?.target.kind === "draft") return
    // Access may have been taken away since: then nothing is asked, and a person reviews it.
    if ((await options.authorize?.(info)) !== undefined) return
    const resolved = options.agents.recover ? await options.agents.recover(info) : options.agents.get(info.agentID)
    if (!resolved || "errors" in resolved) return
    const tools = [...resolved.tools, ...(resolved.deferred ?? [])]
    await Promise.all(
      unchecked.map(async (write) => {
        const tool = tools.find((candidate) => candidate.name === write.tool)
        const found = await tool
          ?.lookup?.(write.id, { runID: info.id, signal: AbortSignal.timeout(tool.timeoutMs ?? 10_000) })
          // A lookup that fails says nothing, so the write stays unknown.
          .catch(() => undefined)
        if (!found) return
        await options.store.reconcileWrite(write.id, {
          outcome: "applied",
          source: "lookup",
          ...(await evidence(info, found)),
          at: new Date().toISOString(),
        })
      }),
    )
  }

  /** For a run that is closed instead of resumed: its calls that were sent still get their result. */
  async function closeWrites(info: Run.Info) {
    const writes = await options.store.writes(info.id)
    if (!writes.length) return
    const events = await options.store.events(info.id)
    for (const write of writes) {
      if (Store.UNSENT.includes(write.state)) {
        await options.store.moveWrite(owner, write.id, ["requested", "authorized"], "not_sent")
        continue
      }
      const answered = events.some(
        (event) => event.type === "tool.finished" && event.step === write.step && event.callID === write.callID,
      )
      if (answered) continue
      await publish(info.id, {
        type: "tool.finished",
        step: write.step,
        callID: write.callID,
        tool: write.tool,
        ...Loop.writeResult(write),
        durationMs: 0,
        approval: "allowed",
        write: {
          effectID: write.id,
          state: write.state,
          ...(write.reconciliation ? { reconciliation: write.reconciliation } : {}),
        },
      })
    }
  }

  /** A service's or a reviewer's words about a write, with known secrets hidden. A link that held one is dropped. */
  async function evidence(info: Run.Info, found: { reference?: string; url?: string }) {
    const policy = { guards: [], secrets: () => options.knownSecrets?.(info.id) ?? [] }
    const context = { runID: info.id }
    const url = found.url === undefined ? undefined : await Screen.scrub(policy, found.url, context)
    return {
      ...(found.reference === undefined
        ? {}
        : { reference: (await Screen.scrub(policy, found.reference, context)).slice(0, 500) }),
      ...(url === found.url && url !== undefined && /^https?:\/\//i.test(url) ? { url } : {}),
    }
  }

  /** Records a person's finding about an unknown write. Undefined when the run has no such write awaiting one. */
  async function reviewWrite(runID: string, writeID: string, input: Run.ReviewInput, by: string) {
    const info = await options.store.get(runID)
    if (!info || !(await options.store.writes(runID)).some((write) => write.id === writeID)) return undefined
    return options.store.reconcileWrite(writeID, {
      outcome: input.outcome,
      source: "person",
      ...(await evidence(info, input)),
      by,
      at: new Date().toISOString(),
    })
  }

  /** Whether this person may answer a wait, by what they are now. */
  async function mayAnswer(wait: WaitContract.Info, responder: Responder) {
    if (wait.role === "admin") return responder.admin
    if (options.mayAnswer) {
      const run = runInfos.get(wait.runID) ?? (await options.store.get(wait.runID))
      if (run) return options.mayAnswer(run, responder)
    }
    return responder.admin || (wait.actor !== undefined && wait.actor === responder.id)
  }

  const isOpen = (wait: WaitContract.Info) => wait.status === "pending" && Date.parse(wait.expiresAt) > now()

  /** Pending waits this person may answer, oldest first. */
  async function pendingWaits(responder: Responder, runID?: string) {
    const found = await options.store.waits({ status: "pending", ...(runID === undefined ? {} : { runID }) })
    const allowed = await Promise.all(found.map(async (wait) => isOpen(wait) && (await mayAnswer(wait, responder))))
    return found.filter((_, index) => allowed[index])
  }

  /** A wait of any status, for someone who may answer it. */
  async function getWait(waitID: string, responder: Responder) {
    const wait = await options.store.getWait(waitID)
    return wait && (await mayAnswer(wait, responder)) ? wait : undefined
  }

  /** The reply's data as it may be stored. An edit that holds a secret cannot be kept at all. */
  function storable(wait: WaitContract.Info, data: unknown) {
    const secrets = secretsOf(wait.runID)
    const edit = (data as { edit?: { arguments: string } } | undefined)?.edit
    const safe = Redact.value(data, secrets) as { edit?: unknown } | undefined
    return edit && Redact.text(edit.arguments, secrets) !== edit.arguments ? { ...safe, edit: { hidden: true } } : safe
  }

  /**
   * Accepts one reply to a pending wait. The decision is stored before the waiting call hears of it, so a lost
   * response or a restart shows the same decision, and no retry can continue the run twice. Replying again with the
   * stored decision answers with it. `key` names the delivery that carried the reply and is stored with the decision,
   * so a caller that cannot name the wait again can still tell that its delivery was taken.
   */
  async function answer(
    waitID: string,
    reply: WaitContract.Reply,
    responder: Responder,
    key?: string,
  ): Promise<Answer> {
    const judged = await judge(waitID, reply, responder)
    if (judged.kind !== "open") return judged
    const { wait, refusal, given, data, same } = judged
    const result = await options.store.decideWait(
      waitID,
      {
        status: refusal ? "denied" : "resolved",
        action: reply.action,
        ...(data === undefined ? {} : { data }),
        by: responder.id,
        ...(responder.via ? { via: responder.via } : {}),
        ...(key === undefined ? {} : { key }),
      },
      now(),
    )
    if (!result) return { kind: "missing" }
    if (!result.won) return { kind: same(result.wait) ? "accepted" : "closed", wait: result.wait }
    waits.wake(wait.id, given)
    return { kind: "accepted", wait: result.wait }
  }

  /** What `answer` would say to this reply, deciding nothing. `accepted` can still lose to another reply. */
  async function checkAnswer(waitID: string, reply: WaitContract.Reply, responder: Responder): Promise<Answer> {
    const judged = await judge(waitID, reply, responder)
    return judged.kind === "open" ? { kind: "accepted", wait: judged.wait } : judged
  }

  /** `open`: a valid reply to a pending wait. */
  async function judge(waitID: string, reply: WaitContract.Reply, responder: Responder) {
    const wait = await getWait(waitID, responder)
    if (!wait) return { kind: "missing" as const }
    if (reply.attempt !== undefined && reply.attempt !== wait.attempt) return { kind: "closed" as const, wait }
    if (!wait.actions.includes(reply.action))
      return { kind: "invalid" as const, error: `Action '${reply.action}' is not allowed` }
    const refusal = reply.action === "reject" || reply.action === "rejected"
    const given = reply.data ?? {}
    const checker = Output.compile(wait.schema)
    if ("error" in checker) return { kind: "invalid" as const, error: checker.error }
    // A refusal needs none of what a yes must carry.
    const checked = refusal && wait.kind !== "approval" ? { ok: true as const } : checker.parse(given)
    if (!checked.ok) return { kind: "invalid" as const, error: checked.error }
    const data = storable(wait, refusal && wait.kind !== "approval" ? undefined : given)
    const same = (stored: WaitContract.Info) =>
      stored.decision?.action === reply.action &&
      stored.decision.by === responder.id &&
      JSON.stringify(stored.decision.data) === JSON.stringify(data)
    if (wait.status !== "pending") return { kind: same(wait) ? ("accepted" as const) : ("closed" as const), wait }
    return { kind: "open" as const, wait, refusal, given, data, same }
  }

  /**
   * Answers every wait for one account connection, only `userID`'s when given: those stored, whichever process waits
   * on them, then those held here.
   */
  async function connected(
    filter: { toolboxID: string; authSchemeID: string; userID?: string },
    connectionID?: string,
  ) {
    const found = await options.store.waits({ status: "pending" })
    for (const wait of found) {
      if (wait.kind !== "connection" || (filter.userID !== undefined && wait.actor !== filter.userID)) continue
      if (wait.request.toolboxID !== filter.toolboxID || wait.request.authSchemeID !== filter.authSchemeID) continue
      const result = await options.store.decideWait(
        wait.id,
        { status: "resolved", action: "connected", ...(connectionID ? { data: { connectionID } } : {}) },
        now(),
      )
      if (result?.won) waits.wake(wait.id)
    }
    connection.connected(filter, connectionID)
  }

  return {
    pendingWaits,
    getWait,
    answer,
    checkAnswer,
    connected,
    /**
     * Stops watching stored waits without deciding them, so the next process can continue them, and stops listening
     * for other processes.
     */
    async close() {
      waits.detach()
      closed = true
      clearTimeout(pollTimer)
      relaying.forEach((batch) => clearTimeout(batch.timer))
      await (
        await watching
      )()
    },
    writes: (runID: string) => options.store.writes(runID),
    reviewWrite,
    get model() {
      return snapshot(options).model
    },
    /** The model an agent runs with under the current settings and its provider selection. */
    modelFor: (agent: Agent.Info): Model.Info => snapshot(options, agent).model,
    agents: options.agents,
    store: options.store,
    permission,
    connection,
    start,
    createSession,
    branchSession,
    editTaskList,
    getSession: async (sessionID: string) => {
      const session = await options.store.getSession(sessionID)
      return session && shown(session)
    },
    listSessions: async (
      query: Session.ListQuery = {},
      userID?: string,
      scope?: Store.AgentScope,
      excludeIDs?: string[],
    ) => {
      const since = sessionSince(query.time)
      const page = await options.store.listSessions({
        ...(scope ? { scope } : {}),
        ...(excludeIDs?.length ? { excludeIDs } : {}),
        ...(query.q ? { q: query.q.trim() } : {}),
        ...(query.agentIDs
          ? {
              agentIDs: query.agentIDs
                .split(",")
                .map((id) => id.trim())
                .filter(Boolean),
            }
          : {}),
        ...(query.archived === undefined ? {} : { archived: query.archived === "true" }),
        ...(since ? { since } : {}),
        ...(userID ? { userID } : {}),
        ...(query.limit === undefined ? {} : { limit: query.limit }),
        ...(query.offset === undefined ? {} : { offset: query.offset }),
      })
      return { ...page, items: page.items.map(shown) }
    },
    updateSession: async (sessionID: string, input: Session.UpdateInput) => {
      const session = await options.store.updateSession(sessionID, input)
      return session && shown(session)
    },
    deleteSession: (sessionID: string) => options.store.deleteSession(sessionID),
    /** A session's runs, oldest first. */
    sessionRuns: (sessionID: string) => options.store.runs(sessionID),

    /** Tool names for one agent whose direct subagents are available in the registry. */
    toolNames: (agent: Agent.Info) => toolsFor(agent).names(),

    /** What clients may know about each agent. */
    summaries(): AgentContract.Summary[] {
      return options.agents.list().map((agent) => ({
        id: agent.id,
        name: agent.name,
        description: agent.description,
        mode: agent.mode,
        model: snapshot(options, agent).model.id,
        tools: toolsFor(agent).names(),
        ...(agent.input === undefined ? {} : { input: agent.input }),
      }))
    },

    /** `start`, also saying whether the message `joined` the session's running run instead of creating one. */
    async begin(input: StartInput) {
      const { info, joined } = await begin(input)
      return { info, joined }
    },

    /** Start and wait: for tests. Aborting `signal` cancels the run. */
    async run(input: StartInput & { signal?: AbortSignal }) {
      const { info, done } = await begin(input)
      const stop = () => active.get(info.id)?.controller.abort()
      if (input.signal?.aborted) stop()
      input.signal?.addEventListener("abort", stop, { once: true })
      // Only a message that joined a run of another process has nothing to wait for here.
      if (!done) throw stillRunning()
      const outcome = await done
      return { runID: info.id, ...outcome }
    },

    /**
     * Replays stored events after `after`, then follows live ones, whichever process runs it. Resolves, once the
     * replay is done, to an unsubscribe function.
     */
    async subscribe(runID: string, after: number, listener: Listener): Promise<() => void> {
      // The long part is read while the run goes on; only what came meanwhile is read in its queue, which holds it up.
      // Listening before reading what is there, so nothing stored from now on goes unheard.
      await watching
      const past = await options.store.events(runID, after)
      past.forEach(listener)
      return queue(runID, async () => {
        // Read before the events: a run that ends in between has its last event among them.
        const running = live(runID) || (await options.store.get(runID))?.status === "running"
        const missed = await options.store.events(runID, past.at(-1)?.seq ?? after)
        missed.forEach(listener)
        const last = missed.at(-1) ?? past.at(-1)
        if (!running || last?.type === "run.finished") return () => {}
        const follower = { listener, seq: last?.seq ?? after }
        const set = followers.get(runID) ?? new Set()
        followers.set(runID, set.add(follower))
        schedulePoll()
        return () => {
          set.delete(follower)
          if (!set.size && followers.get(runID) === set) followers.delete(runID)
        }
      })
    },

    /** Every run's events, live only. Returns an unsubscribe function. */
    subscribeAll(listener: Listener) {
      everyRun.add(listener)
      return () => everyRun.delete(listener)
    },

    /** True until the run's last event is out. */
    isActive: live,

    /** True while someone here follows the run and its last event is not out. */
    isFollowing: (runID: string) => followers.has(runID),

    /** Cancels a run going on in this process, and its children. */
    cancel,
    cancelOrphan,
    cancelAnywhere,

    /** Queues a follow-up message for a running run to append before its next step. */
    send,
    sendAnywhere,

    /** Renews this engine's lease. Apps call it every few seconds, well within `leaseMs`. */
    heartbeat,

    /**
     * Handles runs left `running` by a process whose lease expired. Renews this engine's own lease first. Apps call
     * it at startup and then periodically, since a process that just died still holds a valid lease for a while.
     *
     * By default each is closed as `interrupted`, so its stream ends. With `resume`, an orphan that has a
     * checkpoint (including a subagent run while its parent is resumed) is continued in this process instead: the
     * store's owner becomes this engine, and the loop picks up from the checkpoint with the same agent and model.
     * `maxSteps` counts all of a run's steps, those before the checkpoint included, so a resumed run never gets
     * more steps than a fresh one. A run already resumed `maxResumes` times is closed instead: it may be what kills
     * the process. The loop publishes the events; a resumed child's answer returns to the parent's `task` call.
     */
    async recover(recovery: { resume?: boolean } = {}) {
      await heartbeat()
      for (const [runID, outcome] of [...unrecorded]) await close(runID, outcome)
      const current = snapshot(options)
      const leaseMs = current.leaseMs ?? options.leaseMs ?? 30_000
      const maxResumes = current.maxResumes ?? options.maxResumes ?? 3
      const ctx = newRecovery(recovery.resume === true, maxResumes, leaseMs)
      const orphans = await options.store.orphans(now() - leaseMs)
      const infos = new Map<string, Run.Info>()
      for (const { runID } of orphans) {
        const info = await options.store.get(runID)
        if (info) infos.set(runID, info)
      }
      const depthOf = (runID: string, trail: Set<string> = new Set()): number => {
        if (trail.has(runID)) return 0
        const parentID = infos.get(runID)?.parentRunID
        if (!parentID || !infos.has(parentID)) return 0
        return 1 + depthOf(parentID, new Set(trail).add(runID))
      }
      const ordered = [...orphans].sort((left, right) => depthOf(left.runID) - depthOf(right.runID))
      // One run this process cannot read or restore stays an orphan, and must not stop the others.
      for (const { runID, owner: stale } of ordered)
        await takeOrphan(runID, stale, ctx).catch((cause: unknown) => {
          console.error(`Could not recover run ${runID}; it is left for a later sweep or another worker.`, cause)
          ctx.incompatible.push(runID)
        })
      return {
        resumed: ctx.resumed,
        interrupted: ctx.interrupted,
        ...(ctx.refused.length ? { refused: ctx.refused } : {}),
        ...(ctx.incompatible.length ? { incompatible: ctx.incompatible } : {}),
      }
    },
  }
}
export type Engine = ReturnType<typeof create>

/**
 * An agent as a run for an MCP app uses it: its tools, guards and permissions, without anything that would call a
 * model or act beyond the one call.
 */
function shaped(agent: Agent.Info, origin: Run.Origin | undefined): Agent.Info {
  if (origin?.kind !== "app") return agent
  const {
    completion: _completion,
    output: _output,
    subagents: _subagents,
    knowledgeBases: _knowledgeBases,
    memory: _memory,
    taskList: _taskList,
    presentAnswer: _presentAnswer,
    route: _route,
    input: _input,
    ...kept
  } = agent
  return kept
}

/** A session as callers of the engine see it: whether it is tainted stays between the engine and the store. */
function shown({ tainted: _, ...session }: Store.SessionRecord) {
  return session
}

/** Whether a request carries nothing but a message, so it can be queued on a running run. */
function isPlainText(input: StartInput) {
  return (
    input.version === undefined &&
    input.label === undefined &&
    input.draft !== true &&
    input.inputs === undefined &&
    !input.attachments?.length &&
    !input.files?.length
  )
}

/** The toolbox definitions an agent's tools were compiled from, recorded on its runs. */
export function toolPins(agent: Agent.Info) {
  return [...agent.tools, ...(agent.deferred ?? [])].flatMap((tool) => (tool.pin ? [tool.pin] : []))
}

/** What to store with a new run so that it can later be restored as it was accepted. */
function snapshotOf(agent: Agent.Info, label: string | undefined): Run.Snapshot | undefined {
  if (!agent.target) return undefined
  const dependencies: Run.Dependency[] = []
  const seen = new Set<Agent.Info>()
  const visit = (parent: Agent.Info) => {
    if (seen.has(parent)) return
    seen.add(parent)
    parent.children?.forEach((child) => {
      if (child.target?.kind !== "version") return
      const pins = toolPins(child)
      dependencies.push({
        parentID: parent.id,
        agentID: child.id,
        version: child.target.version,
        hash: child.target.hash,
        model: child.model!,
        ...(pins.length ? { pins } : {}),
        ...(child.parts?.length ? { parts: child.parts } : {}),
      })
      visit(child)
    })
  }
  visit(agent)
  return {
    target: label && agent.target.kind === "version" ? { ...agent.target, label } : agent.target,
    limits: { maxSteps: agent.maxSteps, ...agent.budget },
    ...(agent.routed ? { route: agent.routed } : {}),
    ...(dependencies.length ? { dependencies } : {}),
  }
}

function snapshot(options: Options, agent?: Agent.Info): Behavior {
  if (options.settings) return options.settings(agent)
  if (!options.model || !options.ruleset || options.permissionTimeoutMs === undefined)
    throw new globalThis.Error("Engine needs model, ruleset and permissionTimeoutMs, or a settings provider")
  return {
    model: options.model,
    ruleset: options.ruleset,
    permissionTimeoutMs: options.permissionTimeoutMs,
    unattendedOnAsk: options.unattendedOnAsk,
    unattendedWaitMs: options.unattendedWaitMs,
    compaction: options.compaction,
    context: options.context,
    toolOutputMaxChars: options.toolOutputMaxChars,
    repeatLimit: options.repeatLimit,
    quotas: options.quotas,
    runLimits: options.runLimits,
    leaseMs: options.leaseMs,
    maxResumes: options.maxResumes,
    titles: options.titles,
  }
}

/**
 * The account a run acts as when no person is there: an agent that acts as itself, started by a schedule, a webhook
 * or an agent key. `userID` then only records who set that up, so nothing of theirs is read or written for the run.
 */
export function actingAlone(run: Pick<Run.Info, "principalID" | "origin">): string | undefined {
  return startedUnattended(run.origin) ? run.principalID : undefined
}

/** Nobody is there to lend their own access. A run an agent key started through MCP or A2A counts. */
export function startedUnattended(origin: Run.Origin | undefined): boolean {
  if (origin?.kind === "mcp" || origin?.kind === "a2a") return origin.keyID !== undefined
  return isUnattendedOrigin(origin)
}

/** Runs from cron, webhook or agent-key origins have no person waiting to answer a pause. */
function isUnattendedOrigin(origin: Run.Origin | undefined): boolean {
  return origin?.kind === "cron" || origin?.kind === "webhook" || origin?.kind === "agent_key"
}

/**
 * Whether a taken-over run's caller can no longer be asked. An MCP client is asked over its connection, which ended
 * with that process. An A2A task outlives it, so only a caller that never could answer is refused its questions. A run stored without
 * the fact is left to wait.
 */
function lostCaller(origin: Run.Origin | undefined): boolean {
  if (origin?.kind === "mcp") return origin.canAnswer !== undefined
  return origin?.kind === "a2a" && origin.canAnswer === false
}

/**
 * The registry of an agent with hidden tools. Every hidden definition is listed, marked `deferred`, in a fixed order,
 * so loading one changes nothing ahead of the conversation; a call reaches only those `tool_search` has loaded.
 */
function deferredRegistry(tools: Tool.Info[], deferred: Tool.Info[]): Tool.Registry {
  const offered = new Set(tools.map((tool) => tool.name))
  const hidden = Tool.registry(deferred.filter((tool) => !offered.has(tool.name)))
    .definitions()
    .map((definition) => ({ ...definition, deferred: true }))
  const names = new Set(hidden.map((definition) => definition.name))
  const loaded = new Map<string, string[]>()
  const base: Tool.Registry = Tool.registry([
    ...tools,
    ToolSearch.create(deferred, (found, callID) => {
      base.add(found)
      loaded.set(
        callID,
        found.map((tool) => tool.name),
      )
    }),
  ])
  return {
    ...base,
    definitions: () => [...base.definitions().filter((definition) => !names.has(definition.name)), ...hidden],
    load: (wanted) => base.add(deferred.filter((tool) => wanted.includes(tool.name))),
    takeLoaded(callID) {
      const found = loaded.get(callID)
      loaded.delete(callID)
      return found
    },
  }
}

/** The registry with one more tool that is not part of the engine's pool. */
function withTask(base: Tool.Registry, task: Tool.Info): Tool.Registry {
  const extra = Tool.registry([task])
  const mine = (name: string) => name === task.name
  return {
    names: () => [...base.names(), task.name],
    definitions: () => [...base.definitions(), ...extra.definitions()],
    add: (tools) => base.add(tools),
    load: (names) => base.load?.(names),
    takeLoaded: (callID) => base.takeLoaded?.(callID),
    lookup: (name) => (mine(name) ? extra : base).lookup(name),
    prepare: (name, raw, context) => (mine(name) ? extra : base).prepare(name, raw, context),
    execute: (prepared, context) => (mine(prepared.tool.name) ? extra : base).execute(prepared, context),
  }
}
