export * as McpApps from "./mcp-apps"

import type { Engine } from "@xone/agent/engine"
import type { Tool } from "@xone/agent/tool"
import type { Auth } from "@xone/contracts/auth"
import type { Event } from "@xone/contracts/event"
import { McpApp } from "@xone/contracts/mcp-app"
import type { Run } from "@xone/contracts/run"

import { Access } from "./access"
import type { Builder } from "./builder"

export interface Deps {
  engine: () => Pick<Engine.Engine, "start" | "store">
  admitRun: Builder.Info["admitRun"]
  toolboxes: Pick<Builder.Info["toolboxes"], "app">
  now?: () => number
}

/**
 * What an MCP app of a finished call may see and do. Everything is derived from the stored call: the caller names
 * only a run, a call and a tool, never a toolbox, an agent or a right.
 */
export function create(deps: Deps) {
  const now = () => deps.now?.() ?? Date.now()
  const recent = new Map<string, number[]>()

  /** One's own finished call whose app may be shown now. Anyone else's run is answered like none at all. */
  async function source(runID: string, callID: string, actor: Auth.Actor) {
    const run = await deps.engine().store.get(runID)
    if (!run || run.userID !== actor.id) return undefined
    const events = await deps.engine().store.events(runID)
    const finished = events.findLast(
      (event): event is Event.Of<"tool.finished"> => event.type === "tool.finished" && event.callID === callID,
    )
    if (!finished?.app) return undefined
    const toolbox = await deps.toolboxes.app(finished.app.toolboxID, finished.app.resourceHash)
    if (!toolbox) return undefined
    const called = events.findLast(
      (event): event is Event.Of<"tool.called"> => event.type === "tool.called" && event.callID === callID,
    )
    return { run, finished, app: finished.app, toolbox, called }
  }

  return {
    /** What Chat frames. The result is the recorded one: redacted, guarded and shortened like the model's. */
    async view(runID: string, callID: string, actor: Auth.Actor) {
      const found = await source(runID, callID, actor)
      if (!found) return undefined
      const { finished, app, toolbox, called } = found
      return {
        toolboxID: app.toolboxID,
        toolboxName: toolbox.name,
        resourceHash: app.resourceHash,
        html: toolbox.html,
        arguments: record(called?.arguments),
        result: {
          content: [{ type: "text" as const, text: finished.output }],
          ...(finished.structuredContent === undefined ? {} : { structuredContent: finished.structuredContent }),
          isError: finished.isError,
        },
      }
    },

    /**
     * Starts the run that makes one call an app asked for. It passes the same admission, permission and guardrails as
     * the agent's own calls, starts tainted, and never calls a model. Undefined when there is no such app.
     */
    async call(
      runID: string,
      callID: string,
      input: McpApp.CallInput,
      actor: Auth.Actor,
    ): Promise<Run.Info | undefined> {
      const found = await source(runID, callID, actor)
      if (!found) return undefined
      const { run, finished, app } = found
      if (run.status === "running") throw new Access.ForbiddenError("An app may call tools once its run has ended")
      const target = run.snapshot?.target
      if (target?.kind !== "version") throw new Access.ForbiddenError("An app of a draft run may not call tools")

      const at = now()
      const key = `${actor.id}/${runID}/${callID}`
      const times = (recent.get(key) ?? []).filter((time) => at - time < 60_000)
      if (times.length >= McpApp.MAX_CALLS_PER_MINUTE) throw new Access.ForbiddenError("The app calls tools too often")
      recent.set(key, [...times, at])

      const { agent, start } = await deps.admitRun(
        { transport: "chat", actor },
        { agentID: run.agentID, version: target.version, task: `Requested by an app: ${input.name}`, app: true },
      )
      const allowed = (tool: Tool.Info) =>
        tool.pin?.toolboxID === app.toolboxID &&
        tool.pin.toolboxVersion === finished.pin?.toolboxVersion &&
        (tool.remoteName === input.name || tool.name === input.name) &&
        tool.ui?.visibility.includes("app") === true
      const tool = [...(agent?.tools ?? []), ...(agent?.deferred ?? [])].find(allowed)
      if (!tool) throw new Access.ForbiddenError("This app may not call that tool")
      return deps.engine().start({
        ...start,
        origin: {
          kind: "app",
          sourceRunID: runID,
          sourceCallID: callID,
          toolboxID: app.toolboxID,
          tool: tool.name,
        },
        tainted: true,
        direct: { arguments: JSON.stringify(input.arguments) },
      })
    },
  }
}

/** The recorded arguments as an object; withheld or unreadable ones are shown as none. */
function record(args: string | undefined): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(args ?? "{}")
    return value !== null && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {}
  } catch {
    return {}
  }
}
