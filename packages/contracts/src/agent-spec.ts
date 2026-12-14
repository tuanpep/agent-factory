export * as AgentSpec from "./agent-spec"

import { z } from "zod"

import { Agent } from "./agent"
import { Id } from "./id"
import { JsonSchema } from "./json-schema"
import { Permission } from "./permission"
import { Provider } from "./provider"

/** One tool pack of the catalog, with the tools it offers (all when unset) and its options. */
export const PackRef = z.strictObject({
  pack: z.string().min(1),
  tools: z.array(z.string().min(1)).optional(),
  /** Checked against the pack's option schema when the agent compiles. */
  options: z.record(z.string(), z.unknown()).optional(),
})
export type PackRef = z.infer<typeof PackRef>

export const HttpRef = z.strictObject({ http: Id.HttpTool })
export type HttpRef = z.infer<typeof HttpRef>

export const McpRef = z.strictObject({ mcp: Id.McpServer, tools: z.array(z.string().min(1)).optional() })
export type McpRef = z.infer<typeof McpRef>

export const ToolRef = z.union([PackRef, HttpRef, McpRef])
export type ToolRef = z.infer<typeof ToolRef>

/** A hook preset from the catalog (`plan_mode`, `trace`, ...) with its options. New kinds need code. */
export const HookRef = z.strictObject({
  kind: z.string().min(1),
  options: z.record(z.string(), z.unknown()).optional(),
})
export type HookRef = z.infer<typeof HookRef>

/** Unset fields fall back to the settings. */
export const Limits = z.object({
  maxSteps: z.number().int().positive().optional(),
  repeatLimit: z.number().int().positive().optional(),
  toolOutputMaxChars: z.number().int().positive().optional(),
  budget: z.object({ maxTokens: z.number().int().positive().optional() }).optional(),
})
export type Limits = z.infer<typeof Limits>

/** A typed final answer: the agent gets a `finish` tool with this JSON Schema (strict-mode subset). */
export const Output = z.object({
  description: z.string().optional(),
  schema: JsonSchema.StrictObject,
})
export type Output = z.infer<typeof Output>

export const Model = Provider.ModelRef.extend({
  maxTokens: z.number().int().positive().optional(),
  temperature: z.number().min(0).max(2).optional(),
})
export type Model = z.infer<typeof Model>

/** An agent as pure data: what the web app edits, the server stores and `compile` turns into an engine agent. */
export const Info = z.object({
  id: Id.Agent,
  /** Unique, and renaming breaks nothing because everything refers to the ID. */
  name: z.string().regex(/^[a-z0-9][a-z0-9_-]*$/i, "Use letters, digits, - and _"),
  description: z.string().default(""),
  prompt: z.string().default(""),
  /** Null: the settings' default model. */
  model: Model.nullable().default(null),
  tools: z.array(ToolRef).default([]),
  /** Agents this one may delegate to. */
  subagents: z.array(Id.Agent).default([]),
  /** Capped by the policy ceiling in the settings. */
  permission: Permission.Ruleset.default({}),
  limits: Limits.default({}),
  mode: Agent.Mode.default("primary"),
  output: Output.nullable().default(null),
  hooks: z.array(HookRef).default([]),
  /** Skill IDs, or `"*"` for all enabled skills. */
  skills: z.union([z.literal("*"), z.array(Id.Skill)]).default([]),
  /** Instruction block IDs, prepended to the prompt in order. */
  instructions: z.array(Id.Instruction).default([]),
  /** Example tasks shown on the console. */
  starters: z.array(z.string().min(1)).default([]),
})
export type Info = z.infer<typeof Info>

/** Create or replace a draft. The ID comes from the server or the path. */
export const Input = Info.omit({ id: true })
export type Input = z.infer<typeof Input>

/** One problem in a spec, at a path the form can point to such as `["tools", 0, "options", "folder"]`. */
export const FieldError = z.object({
  path: z.array(z.union([z.string(), z.number()])),
  message: z.string(),
})
export type FieldError = z.infer<typeof FieldError>

export const Validation = z.object({ ok: z.boolean(), errors: z.array(FieldError) })
export type Validation = z.infer<typeof Validation>
