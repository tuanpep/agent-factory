export * as Engine from "./engine"

import type { Agent as AgentContract } from "@xone/contracts/agent"
import type { Event } from "@xone/contracts/event"
import { Id } from "@xone/contracts/id"
import type { Run } from "@xone/contracts/run"
import type { Permission as PermissionContract } from "@xone/contracts/permission"
import type { Session } from "@xone/contracts/session"
import type { Settings as SettingsContract } from "@xone/contracts/settings"
import { TokenUsage } from "@xone/contracts/token-usage"

import type { Agent } from "./agent"
import { Loop } from "./loop"
import type { Model } from "./model"
import { Permission } from "./permission"
import { PermissionPolicy } from "./permission/policy"
import { Prompts } from "./prompts"
import { Queue } from "./queue"
import type { Store } from "./store"
import { Title } from "./title"
import { Tool } from "./tool"
import { ToolSearch } from "./tool/search"
import { TaskTool } from "./tool/task"

/** Behavior a run snapshots at start. Settings updates apply to later runs, not active ones. */
export interface Behavior {
  model: Model.Info
  ruleset: PermissionContract.Ruleset
  permissionTimeoutMs: number
  compaction?: { triggerTokens: number; keepRecent: number }
  toolOutputMaxChars?: number
  repeatLimit?: number
  quotas?: SettingsContract.Info["quotas"]
  leaseMs?: number
  maxResumes?: number
  titles?: boolean
}

/** Returns up to `limit` remembered texts for an agent run, newest first. */
export type MemorySource = (input: { agent: Agent.Info; userID?: string; limit: number }) => Promise<readonly string[]>

export interface Options {
  /** Static snapshot when `settings` is absent (mostly tests). */
  model?: Model.Info
  agents: Agent.Registry
  store: Store.Store
  /** Long-term memory entries to inject into a run's system prompt. Absent: no injection. */
  memory?: MemorySource
  /** Reads workspace attachments referenced by run input and later messages. */
  attachments?: Model.AttachmentSource
  /** The base rules. An agent's own rules are layered over them. */
  ruleset?: PermissionContract.Ruleset
  permissionTimeoutMs?: number
  compaction?: { triggerTokens: number; keepRecent: number }
  toolOutputMaxChars?: number
  repeatLimit?: number
  quotas?: SettingsContract.Info["quotas"]
  /** Live behavior provider; each new run and recovery snapshot current values for its agent. */
  settings?: (agent?: Agent.Info) => Behavior
  /** This engine's ID, recorded on each run it owns. Defaults to a new `proc_` ID. */
  owner?: string
  /** How long the owner's lease lasts: runs of an owner that has not called `heartbeat` for this long are orphans. */
  leaseMs?: number
  /** `recover` closes a run as `interrupted` once it has been resumed this many times. Defaults to 3. */
  maxResumes?: number
  /** The clock for leases, in epoch milliseconds. Tests pass their own. */
  now?: () => number
  /** How deep delegation may go: a run at this depth cannot use `task`. Defaults to 2. */
  maxDepth?: number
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

export interface StartInput {
  task: string
  /** The agent's ID. Defaults to the registry's default agent, or the session's agent. */
  agentID?: string
  /** Continue this session: the run starts from the previous run's history and uses the session's agent. */
  sessionID?: string
  parentRunID?: string
  /** The signed-in user starting it. Ignored for a subagent run, which carries its parent's. */
  userID?: string
  /** Artifact IDs uploaded to the session workspace to include as content parts in the task message. */
  attachments?: readonly string[]
}

/** What a child inherits from the run that started it. */
type Parent = { runID: string; rules?: PermissionContract.Ruleset; depth: number }
/** What `launch` needs besides the stored run. */
type Launch = {
  tools: Tool.Registry
  parent?: Parent
  history?: Model.Message[]
  attachments?: readonly string[]
  resume?: Loop.Checkpoint
  /** Usage of direct children that finished before a crash, folded back into a resumed run. */
  delegatedUsage?: TokenUsage.Info
  settings: Behavior
}

/** The title of a session until its first task names it. */
export const DEFAULT_TITLE = "New session"

/** The request cannot be served in the current state: the session's agent differs, or its last run is still going. */
export class ConflictError extends Error {
  override name = "ConflictError"
}

/** The caller named an agent or session that does not exist. Apps report it as a bad request. */
export class UnknownError extends Error {
  override name = "UnknownError"
}

/**
 * Runs live here, not in a request: `start` returns once the run is stored and the run keeps going until it ends or is
 * cancelled. Every event is stored first, then pushed to listeners, so anyone can replay a run and follow it
 * live from any point.
 */
export function create(options: Options) {
  const listeners = new Map<string, Set<Listener>>()
  const everyRun = new Set<Listener>()
  const active = new Map<
    string,
    { controller: AbortController; finishing?: true; queued: string[]; done?: Promise<Store.Outcome> }
  >()
  const maxDepth = options.maxDepth ?? 2
  const owner = options.owner ?? Id.create("process")
  const now = options.now ?? Date.now
  const heartbeat = () => options.store.heartbeat(owner, now())
  // One task at a time per run. Storing an event and telling listeners is one task, and so is catching up and
  // starting to follow, so events go out in `seq` order and a new subscriber never misses or repeats one.
  const queue = Queue.create()
  // Runs that ended while the store was failing: their outcome is recorded by a later `recover`.
  const unrecorded = new Map<string, Store.Outcome>()
  const live = (runID: string) => active.has(runID) || unrecorded.has(runID)
  // Delegation bookkeeping, kept while a run is active.
  const depths = new Map<string, number>()
  const children = new Map<string, Set<string>>()
  const childUsage = new Map<string, TokenUsage.Info>()
  const rulesets = new Map<string, PermissionContract.Ruleset>()
  const runSettings = new Map<string, Behavior>()

  function notify(event: Event.Streamed) {
    listeners.get(event.runID)?.forEach((listener) => listener(event))
    everyRun.forEach((listener) => listener(event))
  }

  /** Live-only: pushed to listeners, never stored. Queued, so it keeps its place among the stored events. */
  function publishEphemeral(runID: string, input: Event.EphemeralInput) {
    const mapped = options.redactEphemeral ? options.redactEphemeral(runID, input) : input
    if (!mapped) return
    const events = Array.isArray(mapped) ? mapped : [mapped]
    if (!events.length) return
    queue(runID, () => events.forEach((event) => notify({ ...event, runID } as Event.Ephemeral))).catch(
      (cause: unknown) => console.error(cause),
    )
  }

  function publish(runID: string, input: Event.Input) {
    return queue(runID, async () => notify(await options.store.append(runID, input)))
  }

  /** Records the outcome, then tells listeners. The run stops being live in the same task as its last event. */
  function close(runID: string, outcome: Store.Outcome) {
    // The outcome is final before the write starts, but subscribers still need to follow it.
    const run = active.get(runID)
    if (run) run.finishing = true
    return queue(runID, async () => {
      const held = options.flushEphemeral?.(runID)
      if (held) {
        const events = Array.isArray(held) ? held : [held]
        events.forEach((event) => notify({ ...event, runID } as Event.Ephemeral))
      }
      const event = await options.store.finish(runID, owner, outcome)
      active.delete(runID)
      unrecorded.delete(runID)
      if (event) notify(event)
      else console.error(`Run ${runID} was taken over by another process; its outcome here is dropped.`)
      listeners.delete(runID)
    })
  }

  // A misconfigured agent should fail at startup, not on its first run.
  options.agents.list().forEach((agent) => {
    validateTools(agent)
    checkSubagents(agent)
  })

  const initial = snapshot(options)
  const permission = Permission.create({
    ruleset: initial.ruleset,
    timeoutMs: initial.permissionTimeoutMs,
    publish,
    saved: { list: () => options.store.savedRules(), add: (rule) => options.store.saveRule(rule) },
  })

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
    if (!agent.deferred?.length) {
      Tool.registry(agent.tools)
      return
    }
    const names = [...agent.tools, ...agent.deferred, { name: ToolSearch.NAME }].map((tool) => tool.name)
    if (new Set(names).size !== names.length) throw new globalThis.Error("Duplicate tool names")
    Tool.registry([...agent.tools, ToolSearch.create(agent.deferred, () => undefined)])
  }

  /** The agent's tools, plus `tool_search` for deferred tools and `task` when it may delegate. */
  function toolsFor(agent: Agent.Info): Tool.Registry {
    let activate: (tools: Tool.Info[]) => void = () => undefined
    const base = Tool.registry(
      agent.deferred?.length
        ? [...agent.tools, ToolSearch.create(agent.deferred, (tools) => activate(tools))]
        : agent.tools,
    )
    activate = (tools) => base.add(tools)
    if (!agent.subagents?.length) return base
    const task = TaskTool.create({
      agents: agent.subagents.map((id) => options.agents.get(id)!),
      delegate,
    })
    return withTask(base, task)
  }

  /** Runs a child and returns what the parent's model should read. Throws `Tool.Error` for any non-success. */
  async function delegate(call: TaskTool.Call) {
    const depth = depths.get(call.runID) ?? 0
    if (depth >= maxDepth) {
      throw new Tool.Error(
        `Delegation is limited to ${maxDepth} levels and this run is at level ${depth}. Do the work yourself.`,
      )
    }
    const { info: child, done } = await begin(
      { task: call.prompt, agentID: call.agentID, parentRunID: call.runID },
      runSettings.get(call.runID),
    )
    const stop = () => active.get(child.id)?.controller.abort()
    // The parent may have been cancelled while the child was being stored.
    if (call.signal?.aborted) stop()
    call.signal?.addEventListener("abort", stop, { once: true })
    await publish(call.runID, {
      type: "subagent.started",
      step: call.step,
      callID: call.callID,
      childRunID: child.id,
      agent: child.agent,
    }).catch((cause: unknown) => {
      stop()
      throw cause
    })
    const outcome = await done
    call.signal?.removeEventListener("abort", stop)
    childUsage.set(call.runID, TokenUsage.add(childUsage.get(call.runID) ?? TokenUsage.empty(), outcome.usage))
    await publish(call.runID, {
      type: "subagent.finished",
      step: call.step,
      callID: call.callID,
      childRunID: child.id,
      status: outcome.status,
      usage: outcome.usage,
    })
    if (outcome.status !== "completed") {
      throw new Tool.Error(`Subagent '${child.agent}' ended as ${outcome.status}: ${outcome.answer}`)
    }
    return outcome.answer
  }

  async function createSession(input: Session.CreateInput = {}, userID?: string) {
    const agent = input.agentID === undefined ? options.agents.default() : options.agents.get(input.agentID)
    if (!agent) throw unknownAgent(input.agentID)
    return options.store.createSession({
      id: Id.create("session"),
      agentID: agent.id,
      agent: agent.name,
      title: input.title ?? DEFAULT_TITLE,
      ...(userID ? { userID } : {}),
    })
  }

  async function start(input: StartInput) {
    return (await begin(input)).info
  }

  /** Stores the run and sets it going. `done` settles when it has ended, and never rejects. */
  async function begin(input: StartInput, inheritedSettings?: Behavior) {
    // Taken now: while the run is being stored its parent can end, and with it what the child must inherit.
    const parent: Parent | undefined =
      input.parentRunID === undefined
        ? undefined
        : {
            runID: input.parentRunID,
            rules: rulesets.get(input.parentRunID),
            depth: depths.get(input.parentRunID) ?? 0,
          }
    const userID = input.parentRunID === undefined ? input.userID : (await options.store.get(input.parentRunID))?.userID
    const session = input.sessionID === undefined ? undefined : await options.store.getSession(input.sessionID)
    if (input.sessionID !== undefined && !session) throw new UnknownError(`Unknown session '${input.sessionID}'`)
    if (session && input.agentID !== undefined && input.agentID !== session.agentID) {
      throw new ConflictError(`Session '${session.id}' uses agent '${session.agent}', not '${input.agentID}'`)
    }
    const agentID = session?.agentID ?? input.agentID
    const agent = agentID === undefined ? options.agents.default() : options.agents.get(agentID)
    if (!agent) throw unknownAgent(agentID)
    const own = snapshot(options, agent)
    // A child keeps its parent's run behavior, but always resolves the model its own provider selection names.
    const settings = inheritedSettings ? { ...inheritedSettings, model: own.model } : own
    const tools = toolsFor(agent)
    const previous = session?.lastRunID ? await options.store.get(session.lastRunID) : undefined
    if (previous?.status === "running") {
      const running = active.get(previous.id)
      if (!running || running.finishing || !running.done) throw stillRunning()
      // A message for a running session waits for the loop to append it before the next step.
      running.queued.push(input.task)
      return { info: previous, done: running.done }
    }
    // The previous run's final messages carry the whole conversation so far; the new run brings its own system prompt.
    const history = previous ? ((await conversation(previous.id)) ?? []) : []
    // Hold a lease before owning a run, so no other process takes it for an orphan.
    await heartbeat()
    const pins = [...agent.tools, ...(agent.deferred ?? [])].flatMap((tool) => (tool.pin ? [tool.pin] : []))
    const run = {
      id: Id.create("run"),
      task: input.task,
      agentID: agent.id,
      agent: agent.name,
      parentRunID: input.parentRunID,
      model: settings.model.id,
      owner,
      ...(userID ? { userID } : {}),
      ...(pins.length ? { pins } : {}),
    }
    // Until the model names it, a session is called after the start of its first task.
    const collapsed = input.task.replace(/\s+/g, " ").trim()
    const fallback =
      session?.title === DEFAULT_TITLE && collapsed !== "" ? collapsed.slice(0, Title.MAX_LENGTH) : undefined
    const info = session
      ? await options.store.continueSession({ ...run, sessionID: session.id }, session.lastRunID, fallback)
      : await options.store.create(run)
    // Another request continued the session since it was read.
    if (!info) throw stillRunning()
    if (session && fallback && settings.titles)
      void nameSession(session.id, fallback, info.task, settings.model).catch((cause: unknown) => console.error(cause))
    return {
      info,
      done: launch(info, agent, {
        tools,
        parent,
        history,
        ...(input.attachments?.length ? { attachments: input.attachments } : {}),
        settings,
      }),
    }
  }

  /** Replaces the fallback title with the model's. Best effort: any failure, or a title set meanwhile, keeps what is there. */
  async function nameSession(sessionID: string, fallback: string, task: string, model: Model.Info) {
    const title = await Title.generate(model, task)
    if (title && title !== fallback) await options.store.renameSession(sessionID, fallback, title)
  }

  function stillRunning() {
    return new ConflictError("The session's previous run is still running: wait for the previous run to finish")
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

  function unknownAgent(id: string | undefined) {
    const known = options.agents
      .list()
      .map((candidate) => (candidate.id === candidate.name ? candidate.id : `${candidate.id} (${candidate.name})`))
      .join(", ")
    return new UnknownError(`Unknown agent '${id}'. Available agents: ${known}.`)
  }

  /** Runs the loop for a stored run and closes it when the loop ends. */
  function launch(
    info: Run.Info,
    agent: Agent.Info,
    { tools, parent, history, attachments, resume, delegatedUsage, settings }: Launch,
  ) {
    const own = PermissionPolicy.merge(settings.ruleset, agent.permission)
    // A child may never be allowed more than the run that started it.
    const rules = parent?.rules ? PermissionPolicy.strictest(parent.rules, own) : own
    rulesets.set(info.id, rules)
    runSettings.set(info.id, settings)
    depths.set(info.id, parent ? parent.depth + 1 : 0)
    if (delegatedUsage) childUsage.set(info.id, delegatedUsage)
    // A parent that ended meanwhile is not in `active`: `delegate` stops the child itself.
    if (parent && active.has(parent.runID)) {
      children.set(parent.runID, (children.get(parent.runID) ?? new Set()).add(info.id))
    }
    const controller = new AbortController()
    const queued: string[] = []
    // Cancelling must also answer a pending approval, or the loop would wait on it, and stop the children.
    controller.signal.addEventListener(
      "abort",
      () => {
        permission.release(info.id)
        children.get(info.id)?.forEach((child) => active.get(child)?.controller.abort())
      },
      { once: true },
    )
    const systemPrompt = async () => {
      if (!options.memory || agent.memory?.scope === "none") return agent.prompt
      const entries = await options
        .memory({ agent, ...(info.userID === undefined ? {} : { userID: info.userID }), limit: Prompts.MEMORY_ENTRIES })
        .catch((cause: unknown) => {
          console.error(`Could not load memories for agent '${agent.id}':`, cause)
          return []
        })
      const section = Prompts.memory(entries)
      return section ? (agent.prompt.trim() ? `${agent.prompt}\n\n${section}` : section) : agent.prompt
    }
    const done = systemPrompt()
      .then((prompt) =>
        Loop.execute({
          runID: info.id,
          task: info.task,
          agent: agent.name,
          agentID: info.agentID,
          ...(info.userID === undefined ? {} : { userID: info.userID }),
          ...(agent.memory === undefined ? {} : { memory: agent.memory }),
          model: settings.model,
          tools,
          permission: permission.scoped(rules, agent.id, agent.noRemember, settings.permissionTimeoutMs, info.userID),
          maxSteps: agent.maxSteps,
          compaction: settings.compaction,
          toolOutputMaxChars: settings.toolOutputMaxChars,
          repeatLimit: settings.repeatLimit,
          quotas: settings.quotas,
          quotaSpent: ({ scope, since }) => {
            if (scope === "user" && info.userID === undefined) return Promise.resolve(0)
            return options.store.costSince({
              since,
              excludeRunID: info.id,
              ...(scope === "user" ? { userID: info.userID } : { agentID: info.agentID }),
            })
          },
          systemPrompt: prompt,
          budget: agent.budget,
          delegatedUsage: () => childUsage.get(info.id) ?? TokenUsage.empty(),
          history,
          ...(attachments ? { attachmentIDs: attachments } : {}),
          ...(options.attachments ? { attachments: options.attachments } : {}),
          resume,
          checkpoint: (snapshot) => options.store.checkpoint(info.id, snapshot),
          publishEphemeral: (event) => publishEphemeral(info.id, event),
          publish: (event) => publish(info.id, event),
          takeQueued: () => queued.splice(0),
          signal: controller.signal,
        }),
      )
      // The loop turns failures into an outcome. What is left is the store failing at the very start.
      .catch((cause: unknown): Store.Outcome => ({
        status: "failed",
        answer: `The run failed: ${cause instanceof Error ? cause.message : String(cause)}`,
        steps: info.steps,
        toolCalls: info.toolCalls,
        toolErrors: info.toolErrors,
        usage: info.usage,
        messages: resume?.messages ?? [],
      }))
      .then(async (outcome) => {
        permission.release(info.id)
        // Children finish before their parent's tool call returns, so their usage is complete here.
        const total = {
          ...outcome,
          usage: TokenUsage.add(outcome.usage, childUsage.get(info.id) ?? TokenUsage.empty()),
        }
        ;[depths, children, childUsage, rulesets, runSettings].forEach((map) => map.delete(info.id))
        if (parent) children.get(parent.runID)?.delete(info.id)
        await close(info.id, total).catch((cause: unknown) => {
          console.error(`Could not record the end of run ${info.id}; trying again later.`, cause)
          unrecorded.set(info.id, total)
          active.delete(info.id)
        })
        return total
      })
    active.set(info.id, { controller, queued, done })
    return done
  }

  return {
    get model() {
      return snapshot(options).model
    },
    /** The model an agent runs with under the current settings and its provider selection. */
    modelFor: (agent: Agent.Info): Model.Info => snapshot(options, agent).model,
    agents: options.agents,
    store: options.store,
    permission,
    start,
    createSession,
    getSession: (sessionID: string) => options.store.getSession(sessionID),
    listSessions: (query: Session.ListQuery = {}, userID?: string) => {
      const since = sessionSince(query.time)
      return options.store.listSessions({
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
    },
    updateSession: (sessionID: string, input: Session.UpdateInput) => options.store.updateSession(sessionID, input),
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
      }))
    },

    /** Start and wait: for tests. Aborting `signal` cancels the run. */
    async run(input: StartInput & { signal?: AbortSignal }) {
      const { info, done } = await begin(input)
      const stop = () => active.get(info.id)?.controller.abort()
      if (input.signal?.aborted) stop()
      input.signal?.addEventListener("abort", stop, { once: true })
      const outcome = await done
      return { runID: info.id, ...outcome }
    },

    /**
     * Replays stored events after `after`, then follows live ones. Resolves, once the replay is done, to an
     * unsubscribe function.
     */
    async subscribe(runID: string, after: number, listener: Listener): Promise<() => void> {
      // The long part is read while the run goes on; only what came meanwhile is read in its queue, which holds it up.
      const past = await options.store.events(runID, after)
      past.forEach(listener)
      return queue(runID, async () => {
        const missed = await options.store.events(runID, past.at(-1)?.seq ?? after)
        missed.forEach(listener)
        if (!live(runID)) return () => {}
        const set = listeners.get(runID) ?? new Set()
        listeners.set(runID, set.add(listener))
        return () => void set.delete(listener)
      })
    },

    /** Every run's events, live only. Returns an unsubscribe function. */
    subscribeAll(listener: Listener) {
      everyRun.add(listener)
      return () => everyRun.delete(listener)
    },

    /** True until the run's last event is out. */
    isActive: live,

    cancel(runID: string) {
      const run = active.get(runID)
      if (!run || run.finishing) return false
      run.controller.abort()
      return true
    },

    /** Queues a follow-up message for a running run to append before its next step. False when it is not running. */
    send(runID: string, message: string) {
      const run = active.get(runID)
      if (!run || run.finishing) return false
      run.queued.push(message)
      return true
    },

    /** Renews this engine's lease. Apps call it every few seconds, well within `leaseMs`. */
    heartbeat,

    /**
     * Handles runs left `running` by a process whose lease expired. Renews this engine's own lease first. Apps call
     * it at startup and then periodically, since a process that just died still holds a valid lease for a while.
     *
     * By default each is closed as `interrupted`, so its stream ends. With `resume`, an orphan that has a
     * checkpoint (and is not a subagent run: its parent's checkpoint predates it and would repeat the delegation)
     * is continued in this process instead: the store's owner becomes this engine, and the loop picks up from the
     * checkpoint with the same agent and model. `maxSteps` counts all of a run's steps, those before the
     * checkpoint included, so a resumed run never gets more steps than a fresh one. A run already resumed
     * `maxResumes` times is closed instead: it may be what kills the process. The loop publishes the events.
     */
    async recover(recovery: { resume?: boolean } = {}) {
      await heartbeat()
      for (const [runID, outcome] of [...unrecorded]) await close(runID, outcome)
      const resumed: string[] = []
      const interrupted: string[] = []
      const refused: { runID: string; errors: { path: (string | number)[]; message: string }[] }[] = []
      const current = snapshot(options)
      const leaseMs = current.leaseMs ?? options.leaseMs ?? 30_000
      const maxResumes = current.maxResumes ?? options.maxResumes ?? 3
      for (const { runID, owner: stale } of await options.store.orphans(now() - leaseMs)) {
        // Everything is read before the run is claimed, so a failing read leaves it an orphan for the next sweep.
        const info = (await options.store.get(runID))!
        const resumes = (await options.store.events(runID)).filter((event) => event.type === "run.resumed").length
        const exhausted = resumes >= maxResumes
        const checkpoint = await options.store.lastCheckpoint(runID)
        const messages = (await options.store.messages(runID)) ?? checkpoint?.messages ?? []
        const resumable = recovery.resume && !exhausted && checkpoint !== undefined && info.parentRunID === null
        // A resumed parent's in-memory child totals are gone; recover the children that finished before the crash.
        const delegatedUsage = resumable
          ? (await options.store.children(runID)).reduce(
              (sum, child) => TokenUsage.add(sum, child.usage),
              TokenUsage.empty(),
            )
          : undefined
        // Another process may have found the same orphan, and only one may continue or close it.
        if (!(await options.store.adopt(runID, stale, owner))) continue
        if (resumable) {
          const resolved = options.agents.recover ? options.agents.recover(info) : options.agents.get(info.agentID)
          if (resolved && "errors" in resolved) {
            const errors = resolved.errors
            const outcome: Store.Outcome = {
              status: "failed",
              answer: `The run cannot resume: ${errors.map((error) => `${error.path.join(".")}: ${error.message}`).join("; ")}`,
              steps: info.steps,
              toolCalls: info.toolCalls,
              toolErrors: info.toolErrors,
              usage: info.usage,
              messages,
            }
            unrecorded.set(runID, outcome)
            await close(runID, outcome)
            refused.push({ runID, errors })
            continue
          }
          if (resolved) {
            void launch(info, resolved, {
              tools: toolsFor(resolved),
              resume: checkpoint,
              ...(delegatedUsage ? { delegatedUsage } : {}),
              settings: snapshot(options, resolved),
            })
            resumed.push(runID)
            continue
          }
        }
        const outcome: Store.Outcome = {
          status: "interrupted",
          answer:
            recovery.resume && exhausted
              ? `The run stopped: its process ended ${resumes + 1} times, so it was not resumed again.`
              : "The run stopped because its process ended.",
          steps: info.steps,
          toolCalls: info.toolCalls,
          toolErrors: info.toolErrors,
          usage: info.usage,
          messages,
        }
        // It is this process's now, so no sweep would find it again.
        unrecorded.set(runID, outcome)
        await close(runID, outcome)
        interrupted.push(runID)
      }
      return { resumed, interrupted, ...(refused.length ? { refused } : {}) }
    },
  }
}
export type Engine = ReturnType<typeof create>

function snapshot(options: Options, agent?: Agent.Info): Behavior {
  if (options.settings) return options.settings(agent)
  if (!options.model || !options.ruleset || options.permissionTimeoutMs === undefined)
    throw new globalThis.Error("Engine needs model, ruleset and permissionTimeoutMs, or a settings provider")
  return {
    model: options.model,
    ruleset: options.ruleset,
    permissionTimeoutMs: options.permissionTimeoutMs,
    compaction: options.compaction,
    toolOutputMaxChars: options.toolOutputMaxChars,
    repeatLimit: options.repeatLimit,
    quotas: options.quotas,
    leaseMs: options.leaseMs,
    maxResumes: options.maxResumes,
    titles: options.titles,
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
    lookup: (name) => (mine(name) ? extra : base).lookup(name),
    prepare: (name, raw) => (mine(name) ? extra : base).prepare(name, raw),
    execute: (prepared, context) => (mine(prepared.tool.name) ? extra : base).execute(prepared, context),
  }
}
