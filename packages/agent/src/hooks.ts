export * as Hooks from "./hooks"

import type { Model } from "./model"
import type { Tool } from "./tool"

/** Where a hook is called from. */
export interface Context {
  runID: string
  agent: string
  step: number
  signal?: AbortSignal
}

/** `deny` answers the call with `message` instead of running it; `rewrite` replaces its arguments (parsed again). */
export type ToolDecision =
  { action: "allow" } | { action: "deny"; message: string } | { action: "rewrite"; arguments: string }

/**
 * Code that runs around the loop without changing it: guardrails, output checks, redaction, logging, budgets.
 * Every member is optional. Returning nothing leaves things as they are. Hooks run in order; the first
 * `deny` wins, and each rewrite or replacement is passed to the next hook.
 */
export interface Info {
  name: string
  beforeModel?(request: Model.Request, context: Context): Model.Request | void | Promise<Model.Request | void>
  afterModel?(response: Model.Response, context: Context): void | Promise<void>
  beforeTool?(call: Model.ToolCall, context: Context): ToolDecision | void | Promise<ToolDecision | void>
  afterTool?(
    call: Model.ToolCall,
    outcome: Tool.Outcome,
    context: Context,
  ): Tool.Outcome | void | Promise<Tool.Outcome | void>
  /** Called when the model gives a final answer. `{ continue }` sends that text to the model and keeps going. */
  onStop?(answer: string, context: Context): { continue: string } | void | Promise<{ continue: string } | void>
  /** Called by the engine once a run has ended, to drop per-run state. Errors are logged, never fail the run. */
  onRunEnd?(context: { runID: string; agent: string }): void | Promise<void>
}

/**
 * A hook that throws fails the run (fail closed): a guardrail that crashed must not be skipped. The loop reports
 * the message as the run's failure.
 */
export class Failure extends globalThis.Error {
  override name = "HookFailure"
}

export type BeforeTool = {
  /** The call after every rewrite, to be parsed and run. */
  call: Model.ToolCall
  /** Hooks that rewrote the arguments, in order. */
  rewrote: string[]
  /** Set when a hook refused the call: later hooks did not run. */
  denied?: { hook: string; message: string }
}

export async function beforeModel(hooks: Info[], request: Model.Request, context: Context): Promise<Model.Request> {
  let current = request
  for (const hook of hooks) {
    if (!hook.beforeModel) continue
    const next = await guarded(hook, () => hook.beforeModel!(current, context))
    if (next) current = next
  }
  return current
}

export async function afterModel(hooks: Info[], response: Model.Response, context: Context) {
  for (const hook of hooks) {
    if (hook.afterModel) await guarded(hook, () => hook.afterModel!(response, context))
  }
}

export async function beforeTool(hooks: Info[], call: Model.ToolCall, context: Context): Promise<BeforeTool> {
  const result: BeforeTool = { call, rewrote: [] }
  for (const hook of hooks) {
    if (!hook.beforeTool) continue
    const decision = await guarded(hook, () => hook.beforeTool!(result.call, context))
    if (!decision || decision.action === "allow") continue
    if (decision.action === "deny") return { ...result, denied: { hook: hook.name, message: decision.message } }
    result.call = { ...result.call, arguments: decision.arguments }
    result.rewrote.push(hook.name)
  }
  return result
}

export async function afterTool(
  hooks: Info[],
  call: Model.ToolCall,
  outcome: Tool.Outcome,
  context: Context,
): Promise<{ outcome: Tool.Outcome; replacedBy: string[] }> {
  const result = { outcome, replacedBy: [] as string[] }
  for (const hook of hooks) {
    if (!hook.afterTool) continue
    const next = await guarded(hook, () => hook.afterTool!(call, result.outcome, context))
    if (!next) continue
    result.outcome = next
    result.replacedBy.push(hook.name)
  }
  return result
}

/** The first hook that asks to continue wins. */
export async function onStop(hooks: Info[], answer: string, context: Context) {
  for (const hook of hooks) {
    if (!hook.onStop) continue
    const decision = await guarded(hook, () => hook.onStop!(answer, context))
    if (decision) return { hook: hook.name, text: decision.continue }
  }
  return undefined
}

async function guarded<T>(hook: Info, run: () => T | Promise<T>): Promise<T> {
  return Promise.resolve()
    .then(run)
    .catch((cause: unknown): never => {
      throw new Failure(`Hook ${hook.name} failed: ${cause instanceof Error ? cause.message : String(cause)}`)
    })
}
