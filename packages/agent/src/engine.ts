export * as Engine from "./engine"

import type { Agent as AgentContract } from "@xone/contracts/agent"
import type { Event } from "@xone/contracts/event"
import { Identifier } from "@xone/contracts/identifier"
import type { Run } from "@xone/contracts/run"
import type { Permission as PermissionContract } from "@xone/contracts/permission"
import type { Session } from "@xone/contracts/session"
import { TokenUsage } from "@xone/contracts/token-usage"

import type { Agent } from "./agent"
import type { Hooks } from "./hooks"
import { Loop } from "./loop"
import type { Model } from "./model"
import { Permission } from "./permission"
import { PermissionPolicy } from "./permission/policy"
import type { Store } from "./store"
import { Tool } from "./tool"
import { TaskTool } from "./tool/task"

export interface Options {
  /** The default model: used by agents that name no model. */
  model: Model.Info
  /** Models agents may pick by name through `Agent.Info.model`. */
  models?: Record<string, Model.Info>
  /** The pool of tools. Each agent sees the part of it that it names. */
  tools: Tool.Registry
  agents: Agent.Registry
  store: Store.Store
  /** The base rules. An agent's own rules are layered over them. */
  ruleset: PermissionContract.Ruleset
  permissionTimeoutMs: number
  compaction?: { triggerTokens: number; keepRecent: number }
  toolOutputMaxChars?: number
  repeatLimit?: number
  /** Recorded on each run so a restart can find runs whose process died. Defaults to this process. */
  owner?: number
  /** Run for every agent, before the agent's own hooks. */
  hooks?: Hooks.Info[]
  /** Price per million tokens by model ID, for cost budgets. */
  pricing?: Record<string, { inputPerMTok: number; outputPerMTok: number }>
  /** How deep delegation may go: a run at this depth cannot use `task`. Defaults to 2. */
  maxDepth?: number
}

/** Stored events and live-only ones (text deltas). Live-only events have no `seq`. */
export type Listener = (event: Event.Streamed) => void

export interface StartInput {
  task: string
  /** Defaults to the registry's default agent, or the session's agent. */
  agent?: string
  /** Continue this session: the run starts from the previous run's history and uses the session's agent. */
  sessionID?: string
  parentRunID?: string
}

/** The title of a session until its first task names it. */
export const DEFAULT_TITLE = "New session"
const TITLE_MAX = 80

/** The request cannot be served in the current state: the session's agent differs, or its last run is still going. */
export class ConflictError extends Error {
  override name = "ConflictError"
}

/** The caller named an agent or model that is not registered. Apps report it as a bad request. */
export class UnknownError extends Error {
  override name = "UnknownError"
}

/**
 * Runs live here, not in a request: `start` returns at once and the run keeps going until it ends or is
 * cancelled. Every event is stored first, then pushed to listeners, so anyone can replay a run and follow it
 * live from any point.
 */
export function create(options: Options) {
  const listeners = new Map<string, Set<Listener>>()
  const everyRun = new Set<Listener>()
  const active = new Map<string, { controller: AbortController; done: Promise<Store.Outcome> }>()
  const maxDepth = options.maxDepth ?? 2
  // Delegation bookkeeping, kept while a run is active.
  const depths = new Map<string, number>()
  const children = new Map<string, Set<string>>()
  const childUsage = new Map<string, TokenUsage.Info>()
  const rulesets = new Map<string, PermissionContract.Ruleset>()
  // The step of each call that has been announced, per run, so `subagent.*` events can name it.
  const callSteps = new Map<string, Map<string, number>>()

  /** Live-only: pushed to listeners, never stored. */
  function publishEphemeral(runID: string, input: Event.EphemeralInput) {
    const event = { ...input, runID } as Event.Ephemeral
    listeners.get(runID)?.forEach((listener) => listener(event))
    everyRun.forEach((listener) => listener(event))
  }

  function publish(runID: string, input: Event.Input) {
    if (input.type === "tool.called") {
      callSteps.set(runID, (callSteps.get(runID) ?? new Map<string, number>()).set(input.callID, input.step))
    }
    const event = options.store.append(runID, input)
    listeners.get(runID)?.forEach((listener) => listener(event))
    everyRun.forEach((listener) => listener(event))
    return event
  }

  function close(runID: string, outcome: Store.Outcome) {
    options.store.finish(runID, outcome)
    publish(runID, {
      type: "run.finished",
      status: outcome.status,
      answer: outcome.answer,
      steps: outcome.steps,
      toolCalls: outcome.toolCalls,
      toolErrors: outcome.toolErrors,
      usage: outcome.usage,
      output: outcome.output,
    })
    listeners.delete(runID)
  }

  // A misconfigured agent should fail at startup, not on its first run.
  options.agents.list().forEach((agent) => {
    options.tools.select(agent.tools)
    modelFor(agent)
    checkSubagents(agent)
  })

  const permission = Permission.create({
    ruleset: options.ruleset,
    timeoutMs: options.permissionTimeoutMs,
    publish,
    saved: { list: () => options.store.savedRules(), add: (rule) => options.store.saveRule(rule) },
  })

  function modelFor(agent: Agent.Info) {
    if (agent.model === undefined) return options.model
    const found = options.models?.[agent.model]
    if (!found) throw new UnknownError(`Agent '${agent.name}' uses unknown model '${agent.model}'`)
    return found
  }

  function checkSubagents(agent: Agent.Info) {
    agent.subagents?.forEach((name) => {
      const found = options.agents.get(name)
      if (!found) throw new UnknownError(`Agent '${agent.name}' lists unknown subagent '${name}'`)
      if (found.mode === "primary") {
        throw new globalThis.Error(`Agent '${agent.name}' lists '${name}' as a subagent, but its mode is 'primary'`)
      }
    })
    if (agent.subagents?.length && selectTools(agent).names().includes(TaskTool.NAME)) {
      throw new globalThis.Error(`Agent '${agent.name}' has subagents, so it cannot also have a tool named 'task'`)
    }
  }

  function selectTools(agent: Agent.Info) {
    return options.tools.select(agent.tools)
  }

  /** The agent's tools, plus `task` when it may delegate. */
  function toolsFor(agent: Agent.Info): Tool.Registry {
    const base = selectTools(agent)
    if (!agent.subagents?.length) return base
    const task = TaskTool.create({
      agents: agent.subagents.map((name) => options.agents.get(name)!),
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
    const child = start({ task: call.prompt, agent: call.agent, parentRunID: call.runID })
    const step = callSteps.get(call.runID)?.get(call.callID) ?? 0
    publish(call.runID, {
      type: "subagent.started",
      step,
      callID: call.callID,
      childRunID: child.id,
      agent: call.agent,
    })
    const stop = () => active.get(child.id)?.controller.abort()
    if (call.signal?.aborted) stop()
    call.signal?.addEventListener("abort", stop, { once: true })
    const outcome = await active.get(child.id)!.done
    call.signal?.removeEventListener("abort", stop)
    childUsage.set(call.runID, TokenUsage.add(childUsage.get(call.runID) ?? TokenUsage.empty(), outcome.usage))
    publish(call.runID, {
      type: "subagent.finished",
      step,
      callID: call.callID,
      childRunID: child.id,
      status: outcome.status,
      usage: outcome.usage,
    })
    if (outcome.status !== "completed") {
      throw new Tool.Error(`Subagent '${call.agent}' ended as ${outcome.status}: ${outcome.answer}`)
    }
    const output = outcome.output
    return output === undefined ? outcome.answer : JSON.stringify(output)
  }

  function createSession(input: Session.CreateInput = {}) {
    const agent = input.agent === undefined ? options.agents.default() : options.agents.get(input.agent)
    if (!agent) throw unknownAgent(input.agent)
    return options.store.createSession({
      id: Identifier.ascending("session"),
      agent: agent.name,
      title: input.title ?? DEFAULT_TITLE,
    })
  }

  function start(input: StartInput) {
    const session = input.sessionID === undefined ? undefined : options.store.getSession(input.sessionID)
    if (input.sessionID !== undefined && !session) throw new UnknownError(`Unknown session '${input.sessionID}'`)
    if (session && input.agent !== undefined && input.agent !== session.agent) {
      throw new ConflictError(`Session '${session.id}' uses agent '${session.agent}', not '${input.agent}'`)
    }
    const name = session?.agent ?? input.agent
    const agent = name === undefined ? options.agents.default() : options.agents.get(name)
    if (!agent) throw unknownAgent(name)
    const previous = session?.lastRunID ? options.store.get(session.lastRunID) : undefined
    if (previous?.status === "running") {
      throw new ConflictError("The session's previous run is still running: wait for the previous run to finish")
    }
    // The previous run's final messages carry the whole conversation so far; the new run brings its own system prompt.
    const history = previous ? (conversation(previous.id) ?? []) : []
    const model = modelFor(agent)
    const info = options.store.create({
      id: Identifier.ascending("run"),
      task: input.task,
      agent: agent.name,
      parentRunID: input.parentRunID,
      sessionID: session?.id,
      model: model.id,
      owner: options.owner ?? process.pid,
    })
    if (session) {
      options.store.touchSession(
        session.id,
        info.id,
        session.title === DEFAULT_TITLE ? input.task.replace(/\s+/g, " ").trim().slice(0, TITLE_MAX) : undefined,
      )
    }
    launch(info, agent, model, { history })
    return info
  }

  /** The messages a follow-up continues from, without any system prompt. */
  function conversation(runID: string) {
    const messages = options.store.messages(runID) ?? options.store.lastCheckpoint(runID)?.messages
    return messages?.filter((message) => message.role !== "system")
  }

  function unknownAgent(name: string | undefined) {
    const known = options.agents
      .list()
      .map((candidate) => candidate.name)
      .join(", ")
    return new UnknownError(`Unknown agent '${name}'. Available agents: ${known}.`)
  }

  /** Runs the loop for a stored run and closes it when the loop ends. */
  function launch(
    info: Run.Info,
    agent: Agent.Info,
    model: Model.Info,
    extra: { history?: Model.Message[]; resume?: Loop.Checkpoint },
  ) {
    const parentRunID = info.parentRunID ?? undefined
    const parentRules = parentRunID === undefined ? undefined : rulesets.get(parentRunID)
    const own = PermissionPolicy.merge(options.ruleset, agent.permission)
    // A child may never be allowed more than the run that started it.
    const rules = parentRules ? PermissionPolicy.strictest(parentRules, own) : own
    rulesets.set(info.id, rules)
    depths.set(info.id, parentRunID === undefined ? 0 : (depths.get(parentRunID) ?? 0) + 1)
    if (parentRunID !== undefined) {
      children.set(parentRunID, (children.get(parentRunID) ?? new Set()).add(info.id))
    }
    const hooks = [...(options.hooks ?? []), ...(agent.hooks ?? [])]
    const controller = new AbortController()
    // Cancelling must also answer a pending approval, or the loop would wait on it, and stop the children.
    controller.signal.addEventListener(
      "abort",
      () => {
        permission.release(info.id)
        children.get(info.id)?.forEach((child) => active.get(child)?.controller.abort())
      },
      { once: true },
    )
    const done = Loop.execute({
      runID: info.id,
      task: info.task,
      agent: agent.name,
      model,
      tools: toolsFor(agent),
      permission: permission.scoped(rules, agent.name),
      maxSteps: agent.maxSteps,
      compaction: options.compaction,
      toolOutputMaxChars: options.toolOutputMaxChars,
      repeatLimit: options.repeatLimit,
      systemPrompt: agent.prompt,
      hooks,
      output: agent.output,
      budget: agent.budget,
      price: options.pricing?.[model.id],
      history: extra.history,
      resume: extra.resume,
      checkpoint: (snapshot) => options.store.checkpoint(info.id, snapshot),
      publishEphemeral: (event) => publishEphemeral(info.id, event),
      publish: (event) => publish(info.id, event),
      signal: controller.signal,
    }).then((outcome) => {
      active.delete(info.id)
      permission.release(info.id)
      // Children finish before their parent's tool call returns, so their usage is complete here.
      const total = { ...outcome, usage: TokenUsage.add(outcome.usage, childUsage.get(info.id) ?? TokenUsage.empty()) }
      ;[depths, children, childUsage, rulesets, callSteps].forEach((map) => map.delete(info.id))
      hooks.forEach((hook) =>
        Promise.resolve()
          .then(() => hook.onRunEnd?.({ runID: info.id, agent: agent.name }))
          .catch((cause: unknown) => console.error(`[hook:${hook.name}] onRunEnd failed`, cause)),
      )
      if (parentRunID !== undefined) children.get(parentRunID)?.delete(info.id)
      close(info.id, total)
      return total
    })
    active.set(info.id, { controller, done })
  }

  return {
    model: options.model,
    tools: options.tools,
    agents: options.agents,
    store: options.store,
    permission,
    start,
    createSession,
    getSession: (sessionID: string) => options.store.getSession(sessionID),
    listSessions: (limit?: number) => options.store.listSessions(limit),
    /** A session's runs, oldest first. */
    sessionRuns: (sessionID: string) => options.store.runs(sessionID),

    /** What clients may know about each agent. */
    summaries(): AgentContract.Summary[] {
      return options.agents.list().map((agent) => ({
        name: agent.name,
        description: agent.description,
        mode: agent.mode,
        model: agent.model ?? options.model.id,
        tools: toolsFor(agent).names(),
      }))
    },

    /** Start and wait: for evals. Aborting `signal` cancels the run. */
    async run(input: StartInput & { signal?: AbortSignal }) {
      const info = start(input)
      input.signal?.addEventListener("abort", () => active.get(info.id)?.controller.abort(), { once: true })
      const outcome = await active.get(info.id)!.done
      return { runID: info.id, ...outcome }
    },

    /**
     * Replays stored events after `after`, then follows live ones. Returns an unsubscribe function.
     * Safe without locks: appending and notifying happen in one synchronous step.
     */
    subscribe(runID: string, after: number, listener: Listener) {
      options.store.events(runID, after).forEach(listener)
      if (!active.has(runID)) return () => {}
      const set = listeners.get(runID) ?? new Set()
      listeners.set(runID, set.add(listener))
      return () => set.delete(listener)
    },

    /** Every run's events, live only. Returns an unsubscribe function. */
    subscribeAll(listener: Listener) {
      everyRun.add(listener)
      return () => everyRun.delete(listener)
    },

    isActive: (runID: string) => active.has(runID),

    cancel(runID: string) {
      const run = active.get(runID)
      run?.controller.abort()
      return run !== undefined
    },

    /**
     * Handles runs left `running` by a process that died.
     *
     * By default each is closed as `interrupted`, so its stream ends. With `resume`, an orphan that has a
     * checkpoint (and is not a subagent run: its parent's checkpoint predates it and would repeat the delegation)
     * is continued in this process instead: the store's owner becomes this process, and the loop picks up from the
     * checkpoint with the same agent and model. `maxSteps` counts all of a run's steps, those before the
     * checkpoint included, so a resumed run never gets more steps than a fresh one. The loop publishes the
     * events; the engine adds none.
     */
    recover(isAlive: (owner: number) => boolean = alive, recovery: { resume?: boolean } = {}) {
      const resumed: string[] = []
      const interrupted: string[] = []
      options.store.orphans(isAlive).forEach((runID) => {
        const info = options.store.get(runID)!
        const checkpoint = recovery.resume ? options.store.lastCheckpoint(runID) : undefined
        const agent = options.agents.get(info.agent)
        if (checkpoint && agent && info.parentRunID === null) {
          options.store.adopt(runID, options.owner ?? process.pid)
          launch(info, agent, modelFor(agent), { resume: checkpoint })
          resumed.push(runID)
          return
        }
        close(runID, {
          status: "interrupted",
          answer: "The run stopped because its process ended.",
          steps: info.steps,
          toolCalls: info.toolCalls,
          toolErrors: info.toolErrors,
          usage: info.usage,
          messages: options.store.messages(runID) ?? options.store.lastCheckpoint(runID)?.messages ?? [],
        })
        interrupted.push(runID)
      })
      return { resumed, interrupted }
    },
  }
}
export type Engine = ReturnType<typeof create>

/** The registry with one more tool that is not part of the engine's pool. */
function withTask(base: Tool.Registry, task: Tool.Info): Tool.Registry {
  const extra = Tool.registry([task])
  const mine = (name: string) => name === task.name
  return {
    names: () => [...base.names(), task.name],
    select: (names) => withTask(base.select(names), task),
    definitions: () => [...base.definitions(), ...extra.definitions()],
    prepare: (name, raw) => (mine(name) ? extra : base).prepare(name, raw),
    execute: (prepared, context) => (mine(prepared.tool.name) ? extra : base).execute(prepared, context),
  }
}

function alive(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
