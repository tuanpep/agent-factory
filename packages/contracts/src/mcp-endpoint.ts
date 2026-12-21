export * as McpEndpoint from "./mcp-endpoint"

import { z } from "zod"

import { Presentation } from "./presentation"
import { Run } from "./run"

/** Every served agent is one MCP tool named `ask_` plus the agent's name. */
export const TOOL_PREFIX = "ask_"

/** The MCP tool name for an agent. Agent names are unique, so the tool names are too. */
export function toolName(agent: string) {
  return `${TOOL_PREFIX}${agent}`
}

/** Query of the streamable HTTP endpoint. */
export const Query = z.object({
  /**
   * The agent label to serve. Agent labels are not part of this server yet, so every label serves the same
   * agents; `production` is the default.
   */
  label: z.string().trim().min(1).max(64).default("production"),
  /**
   * Opt in to mapping this MCP session to one Xone session: the first `ask_<agent>` call creates it and later
   * calls in the same MCP session continue that conversation. Accepts `true`/`1` to enable.
   */
  session: z
    .enum(["true", "false", "1", "0"])
    .default("false")
    .transform((value) => value === "true" || value === "1"),
})
export type Query = z.infer<typeof Query>

/** Arguments of one `ask_<agent>` call: the task, validated once at the boundary. */
export const CallInput = z.object({
  task: z.string().trim().min(1, "Describe a task").max(100_000, "Use a task of at most 100000 characters"),
})
export type CallInput = z.infer<typeof CallInput>

/** The input schema of an `ask_<agent>` tool when the agent declares none of its own: one required `task`
 * string.
 */
export const TASK_INPUT_SCHEMA: {
  type: "object"
  additionalProperties: boolean
  properties: Record<string, object>
  required: string[]
} = {
  type: "object",
  additionalProperties: false,
  properties: {
    task: { type: "string", description: "What the agent should do." },
  },
  required: ["task"],
}

/** One served tool as MCP clients see it in `tools/list`. */
export type Tool = {
  name: string
  description: string
  inputSchema: typeof TASK_INPUT_SCHEMA
  /** The tool can run synchronously or as an MCP task the client polls. */
  execution: { taskSupport: "optional" }
}

/** The MCP tool for one agent: its name, description and the shared `task` input schema. */
export function tool(agent: { name: string; description: string }): Tool {
  return {
    name: toolName(agent.name),
    description: agent.description,
    inputSchema: TASK_INPUT_SCHEMA,
    execution: { taskSupport: "optional" },
  }
}

/**
 * What a call answers in `structuredContent`: the finished run. `Run.Info` has no separate structured output
 * yet, so this is the run's answer and presentation.
 */
export const RunResult = z.object({
  runID: z.string(),
  agent: z.string(),
  status: Run.Info.shape.status,
  answer: z.string(),
  presentation: Presentation.Info.optional(),
  /** The Xone session when the MCP session is mapped to one. */
  sessionID: z.string().optional(),
})
export type RunResult = z.infer<typeof RunResult>
