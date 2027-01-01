export * as McpEndpoint from "./mcp-endpoint"

import { z } from "zod"

import { Integration } from "./integration"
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
   * Opt in to mapping this MCP session to one Yellow Duck session: the first `ask_<agent>` call creates it and later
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

/**
 * Arguments of a 2026-07-28 call with follow-up on. That revision has no MCP session, so the caller passes back the
 * `sessionID` of an earlier result to continue its conversation.
 */
export const FollowUpInput = CallInput.extend({ sessionID: z.string().min(1).max(100).optional() })
export type FollowUpInput = z.infer<typeof FollowUpInput>

/** The input schema of an `ask_<agent>` tool when the agent declares none of its own: one required `task`
 * string.
 */
export const TASK_INPUT_SCHEMA: {
  type: "object"
  additionalProperties: boolean
  properties: Record<string, { type: "string"; description: string }>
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
  /** The display name of a bound caller's tool, whose `name` is its binding ID. */
  title?: string
  description: string
  inputSchema: typeof TASK_INPUT_SCHEMA
  /** The tool can run synchronously or as an MCP task the client polls. */
  execution: { taskSupport: "optional" | "forbidden" }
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

/** A tool as 2026-07-28 lists it: no `execution`, and with follow-up on, the `sessionID` argument. */
export function statelessTool({ execution: _, ...tool }: Tool, followUp: boolean): Omit<Tool, "execution"> {
  if (!followUp) return tool
  return {
    ...tool,
    inputSchema: {
      ...tool.inputSchema,
      properties: {
        ...tool.inputSchema.properties,
        sessionID: { type: "string", description: "The sessionID of an earlier result, to continue it." },
      },
    },
  }
}

/** Arguments of a bound agent key's tool: the task and the caller's own identity for this request. */
export const BoundCallInput = CallInput.extend({ requestID: Integration.RequestID })
export type BoundCallInput = z.infer<typeof BoundCallInput>

/**
 * The one tool of a bound agent key. It is named by the binding's ID, which stays the same through renames and never
 * collides with another binding or agent of the same display name.
 */
export function boundTool(binding: { id: string; name: string }, description: string): Tool {
  return {
    name: binding.id,
    title: binding.name,
    description,
    inputSchema: {
      ...TASK_INPUT_SCHEMA,
      properties: {
        ...TASK_INPUT_SCHEMA.properties,
        requestID: { type: "string", description: "Your ID for this request. Sending it again does not run again." },
      },
      required: ["task", "requestID"],
    },
    execution: { taskSupport: "forbidden" },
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
  stopReason: Run.StopReason.optional(),
  /** Such as why the answer did not meet the agent's completion rules. */
  warnings: z.array(z.string()).optional(),
  answer: z.string(),
  presentation: Presentation.Info.optional(),
  /** The Yellow Duck session when the MCP session is mapped to one. */
  sessionID: z.string().optional(),
})
export type RunResult = z.infer<typeof RunResult>
