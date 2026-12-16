export * as AgentSpec from "./agent-spec"

import { z } from "zod"

import { Agent } from "./agent"
import { Id } from "./id"
import { Permission } from "./permission"
import { Registry } from "./registry"

/** One tool pack of the catalog, with the tools it offers (all when unset) and its options. */
export const PackRef = z.strictObject({
  pack: z.string().min(1),
  tools: z.array(z.string().min(1)).optional(),
  /** Checked against the pack's option schema when the agent compiles. */
  options: z.record(z.string(), z.unknown()).optional(),
})
export type PackRef = z.infer<typeof PackRef>

/** An MCP server from the registry, with the tools it offers (all when unset), named without the server's prefix. */
export const McpRef = z.strictObject({
  mcp: Id.McpServer,
  tools: z.array(z.string().min(1)).optional(),
})
export type McpRef = z.infer<typeof McpRef>

/** One published version of a toolbox, with the operations it offers (all when unset), named by operation. */
export const ToolboxRef = z.strictObject({
  toolbox: Id.Toolbox,
  version: z.number().int().positive(),
  tools: z.array(z.string().min(1)).optional(),
  /** When true, the model gets one `tool_search` tool and matched tool definitions are activated on demand. */
  discover: z.boolean().optional(),
})
export type ToolboxRef = z.infer<typeof ToolboxRef>

export const ToolRef = z.union([PackRef, McpRef, ToolboxRef])
export type ToolRef = z.infer<typeof ToolRef>

/** Unset fields fall back to the settings. */
export const Limits = z.object({
  maxSteps: z.number().int().positive().optional(),
  budget: z.object({ maxTokens: z.number().int().positive().optional() }).optional(),
})
export type Limits = z.infer<typeof Limits>

/** An agent as pure data: what the server stores and `compile` turns into an engine agent. Unknown keys are dropped. */
export const Info = z.object({
  id: Id.Agent,
  /** Unique, and renaming breaks nothing because everything refers to the ID. */
  name: z.string().regex(/^[a-z0-9][a-z0-9_-]*$/i, "Use letters, digits, - and _"),
  description: z.string().default(""),
  category: Registry.Category,
  /** Prompt blocks from the registry, put before `prompt` in this order. */
  prompts: z.array(Id.Prompt).default([]),
  prompt: z.string().default(""),
  tools: z.array(ToolRef).default([]),
  /** Skills from the registry the model may load. */
  skills: z.array(Id.Skill).default([]),
  /** Agents this one may delegate to. */
  subagents: z.array(Id.Agent).default([]),
  /** Policies from the registry, merged in this order before `permission`. */
  policies: z.array(Id.Policy).default([]),
  /** The agent's own rules, applied last. Everything is capped by the policy ceiling. */
  permission: Permission.Ruleset.default({}),
  limits: Limits.default({}),
  mode: Agent.Mode.default("primary"),
})
export type Info = z.infer<typeof Info>

/** Create or replace an agent. The ID comes from the server or the path. */
export const Input = Info.omit({ id: true })
export type Input = z.infer<typeof Input>

/** One problem in a spec, at a path such as `["tools", 0, "options", "folder"]`. */
export const FieldError = z.object({
  path: z.array(z.union([z.string(), z.number()])),
  message: z.string(),
})
export type FieldError = z.infer<typeof FieldError>

/** A stored agent with what keeps it from running, if anything. */
export const Detail = z.object({ spec: Info, errors: z.array(FieldError) })
export type Detail = z.infer<typeof Detail>
