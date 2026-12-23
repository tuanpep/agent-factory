export * as SwitchGate from "./switch-gate"

import type { Run } from "@xone/contracts/run"
import type { Settings } from "@xone/contracts/settings"
import type { Agent } from "./agent"
import type { Model } from "./model"
import type { Store } from "./store"

/** Money and tokens a run may still spend. Absent means no limit of that kind. */
export interface Remaining {
  cost?: number
  tokens?: number
}

/**
 * The checks only the host can make, against its current settings: access, data destination, the approved pair, tool
 * and schema support and whether the call fits in `remaining`. Returns why not, or undefined to allow.
 */
export type Approve = (input: {
  run: Run.Info
  agent: Agent.Info
  target: Model.Target
  request: Model.Request
  remaining?: Remaining
}) => Promise<string | undefined>

export interface Options {
  store: Store.Store
  run: Run.Info
  agent: Agent.Info
  quotas?: Settings.Info["quotas"]
  /** Unset: no run ever switches. */
  approve?: Approve
  /** Why the run may no longer act at all. */
  authorize?: (run: Run.Info) => Promise<string | undefined>
  now?: () => Date
}

/** Gives every call of one run's model its say on switching: see `Model.Request.switching` and `blockSwitch`. */
export function bind(model: Model.Info, options: Options): Model.Info {
  const gated = (request: Model.Request): Model.Request => ({
    ...request,
    blockSwitch: () => unknownWrite(options),
    ...(options.approve ? { switching: switching(options, options.approve) } : {}),
  })
  return {
    id: model.id,
    ...(model.provider ? { provider: model.provider } : {}),
    generate: (request) => model.generate(gated(request)),
    ...(model.stream ? { stream: (request, onDelta) => model.stream!(gated(request), onDelta) } : {}),
  }
}

function switching(options: Options, approve: Approve): Model.Switching {
  const { run, agent, store } = options
  const allowed = async (target: Model.Target, request: Model.Request, remaining?: Remaining) => {
    if (request.signal?.aborted) return "cancelled"
    if ((await options.authorize?.(run)) !== undefined) return "access_revoked"
    return approve({ run, agent, target, request, ...(remaining ? { remaining } : {}) })
  }
  return {
    async held() {
      const events = await store.events(run.id)
      const made = events.findLast((event) => event.type === "model.switched" && event.approved)
      return made?.type === "model.switched" ? { model: made.to, provider: made.toProvider } : undefined
    },
    revoked: (target, request) => allowed(target, request),
    async refuse(target, request) {
      // The parent's request to delegate is already output, and its work.
      if (run.parentRunID !== null) return "delegated"
      const events = await store.events(run.id)
      // What a process that died had already received is not recorded anywhere.
      if (events.some((event) => event.type === "run.resumed")) return "resumed"
      if (events.some((event) => event.type === "step.finished")) return "run_has_output"
      if (await unknownWrite(options)) return "write_unknown"
      return allowed(target, request, await remaining(options))
    },
  }
}

/** Whether this run or an earlier one of its session holds a write that may or may not have happened. */
async function unknownWrite({ store, run }: Options) {
  const ids = run.sessionID === null ? [run.id] : (await store.runs(run.sessionID)).map((entry) => entry.id)
  const writes = await Promise.all([...new Set([run.id, ...ids])].map((id) => store.writes(id)))
  return writes
    .flat()
    .some((write) => (write.state === "dispatched" || write.state === "unknown") && !write.reconciliation)
}

/**
 * What is left before this run's first output, so it has spent nothing that is known: its own budget, and the user's
 * and agent's quotas over what their other runs cost.
 */
async function remaining(options: Options): Promise<Remaining> {
  const { run, agent, store, quotas } = options
  const now = options.now?.() ?? new Date()
  const left: number[] = agent.budget?.maxCost === undefined ? [] : [agent.budget.maxCost]
  for (const scope of ["user", "agent"] as const) {
    if (scope === "user" && run.userID === undefined) continue
    for (const window of ["daily", "monthly"] as const) {
      const max = quotas?.[scope]?.[window]
      if (max === undefined) continue
      const since = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), window === "daily" ? now.getUTCDate() : 1),
      ).toISOString()
      const spent = await store.costSince({
        since,
        excludeRunID: run.id,
        ...(scope === "user" ? { userID: run.userID } : { agentID: run.agentID }),
      })
      left.push(max - spent)
    }
  }
  return {
    ...(left.length ? { cost: Math.min(...left) } : {}),
    ...(agent.budget?.maxTokens === undefined ? {} : { tokens: agent.budget.maxTokens }),
  }
}
