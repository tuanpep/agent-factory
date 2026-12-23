export * as AgentPreviewEstimate from "./agent-preview"

import type { Agent } from "@xone/agent/agent"
import { Compaction } from "@xone/agent/compaction"
import type { Model } from "@xone/agent/model"
import { Output } from "@xone/agent/output"
import { Prompts } from "@xone/agent/prompts"
import { Tool } from "@xone/agent/tool"
import { ToolSearch } from "@xone/agent/tool/search"
import { TaskTool } from "@xone/agent/tool/task"

/**
 * The estimate of a run's first request, built the way the engine builds it from the same agent. The engine keeps its
 * `ask_user` definition private, so that one tool is not counted; recalled memory, history, the task and attachments
 * are not known before a run.
 */
export function context(agent: Agent.Info): { promptTokens: number; toolTokens: number; totalTokens: number } {
  const prompt = agent.prompt.trim() ? agent.prompt : Prompts.DEFAULT_SYSTEM
  const system = prompt.includes(Prompts.UNTRUSTED_DATA) ? prompt : `${prompt.trimEnd()}\n${Prompts.UNTRUSTED_DATA}`
  const promptTokens = Compaction.estimate([{ role: "system", content: system }])
  const toolTokens = Compaction.estimate([{ role: "system", content: JSON.stringify(definitions(agent)) }])
  return { promptTokens, toolTokens, totalTokens: promptTokens + toolTokens }
}

function definitions(agent: Agent.Info): Model.ToolDefinition[] {
  const tools = [
    ...agent.tools,
    ...(agent.deferred?.length ? [ToolSearch.create(agent.deferred, () => undefined)] : []),
    ...(agent.children?.length
      ? [TaskTool.create({ agents: [...agent.children], delegate: () => Promise.resolve("") })]
      : []),
  ]
  return [
    ...Tool.registry(tools).definitions(),
    ...(agent.output?.schema ? [Output.definition(agent.output.schema)] : []),
  ]
}
