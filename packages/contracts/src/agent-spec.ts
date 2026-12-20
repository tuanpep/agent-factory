export * as AgentSpec from "./agent-spec"

import { z } from "zod"

import { Agent } from "./agent"
import { Id } from "./id"
import { Memory } from "./memory"
import { Permission } from "./permission"
import { Registry } from "./registry"
import { Toolbox } from "./toolbox"

/** How a tool resolves one auth scheme: the org connection, or the connection of the run's user. */
export const AuthMode = z.union([
  z.enum(["shared", "per-user"]),
  z.strictObject({ mode: z.literal("per-user"), allowShared: z.literal(true) }),
])
export type AuthMode = z.infer<typeof AuthMode>

/** An MCP server from the registry, with the tools it offers (all when unset), named without the server's prefix. */
export const McpRef = z.strictObject({
  mcp: Id.McpServer,
  tools: z.array(z.string().min(1)).optional(),
})
export type McpRef = z.infer<typeof McpRef>

/** One toolbox version or range, with the operations it offers (all when unset), named by operation. */
export const ToolboxRef = z.strictObject({
  toolbox: Id.Toolbox,
  /** An integer build keeps stored specs working; new specs select an exact semver, range or channel. */
  version: z.union([z.number().int().positive(), Toolbox.VersionRange]),
  tools: z.array(z.string().min(1)).optional(),
  /** When true, the model gets one `tool_search` tool and matched tool definitions are activated on demand. */
  discover: z.boolean().optional(),
  /**
   * Per auth scheme: `shared` uses the org connection; `per-user` uses the run user's connection and fails in a
   * non-interactive run unless `{ mode: "per-user", allowShared: true }` explicitly allows the shared fallback.
   */
  auth: z.record(Toolbox.AuthSchemeID, AuthMode).optional(),
})
export type ToolboxRef = z.infer<typeof ToolboxRef>

export const ToolRef = z.union([McpRef, ToolboxRef])
export type ToolRef = z.infer<typeof ToolRef>

/** A label name such as `production`, `staging` or `team-finance`. */
export const Label = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]*$/, "Use lowercase letters, digits and -")
  .max(40)
export type Label = z.infer<typeof Label>

/** A subagent: a bare ID follows `production`; an object follows a label or pins an exact version. */
export const SubagentRef = z.union([
  Id.Agent,
  z.strictObject({ agent: Id.Agent, label: Label }),
  z.strictObject({ agent: Id.Agent, version: z.number().int().positive() }),
])
export type SubagentRef = z.infer<typeof SubagentRef>

/** A label pointer: the version a label resolves to for one agent. */
export const LabelTarget = z.object({
  label: Label,
  version: z.number().int().positive(),
})
export type LabelTarget = z.infer<typeof LabelTarget>

/** Unset fields fall back to the settings. */
export const Limits = z.object({
  maxSteps: z.number().int().positive().optional(),
  budget: z
    .object({
      maxTokens: z.number().int().positive().optional(),
      /** US-dollar cost limit for one run. */
      maxCost: z.number().positive().optional(),
    })
    .optional(),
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
  /** Agents this one may delegate to, each following a label or pinned to a version. */
  subagents: z.array(SubagentRef).default([]),
  /** Policies from the registry, merged in this order before `permission`. */
  policies: z.array(Id.Policy).default([]),
  /** The agent's own rules, applied last. Everything is capped by the policy ceiling. */
  permission: Permission.Ruleset.default({}),
  /** Long-term memory scope for this agent; default per-user and per-agent. */
  memory: Memory.Settings.default({ scope: "user_agent" }),
  limits: Limits.default({}),
  mode: Agent.Mode.default("primary"),
  /** A Studio-managed model provider; unset uses the platform default model. */
  provider: Id.Provider.optional(),
  /** A model from the selected provider; unset uses the provider's first model. */
  model: z.string().trim().min(1, "Use a model name").max(200, "Use a model name of at most 200 characters").optional(),
})
export type Info = z.infer<typeof Info>

/**
 * Create or replace an agent. The ID comes from the server or the path. An optional `changelog` describes the
 * version this save publishes; it is not stored on the spec. A legacy registry `McpRef` is still read from stored
 * specs, but refused here so new and updated agents reference toolboxes instead.
 */
const inputFields = Info.omit({ id: true })

function refuseMcpRefs(
  input: { tools: ToolRef[] },
  ctx: { addIssue(issue: { code: "custom"; path: (string | number)[]; message: string }): void },
) {
  input.tools.forEach((tool, index) => {
    if ("mcp" in tool)
      ctx.addIssue({
        code: "custom",
        path: ["tools", index],
        message: "MCP refs are read-only; add an MCP source to a toolbox and select the toolbox instead",
      })
  })
}

export const Input = inputFields.extend({ changelog: z.string().trim().max(500).optional() }).superRefine(refuseMcpRefs)
export type Input = z.infer<typeof Input>

/** Save the agent draft, optionally only while the stored draft is still at `expectedRevision`. */
export const SaveDraftInput = inputFields
  .extend({ expectedRevision: z.number().int().positive().optional() })
  .superRefine(refuseMcpRefs)
export type SaveDraftInput = z.infer<typeof SaveDraftInput>

/** Publish the draft as a new immutable agent version, optionally compare-and-set on its revision. */
export const PublishInput = z.object({
  changelog: z.string().trim().max(500).optional(),
  expectedDraftRevision: z.number().int().positive().optional(),
})
export type PublishInput = z.infer<typeof PublishInput>

/** Move a label to a version, optionally compare-and-set and with a reason for the audit record. */
export const PromoteInput = z.object({
  version: z.number().int().positive(),
  expectedVersion: z.number().int().positive().nullable().optional(),
  reason: z.string().trim().max(500).optional(),
})
export type PromoteInput = z.infer<typeof PromoteInput>

const versionFields = {
  agentID: Id.Agent,
  version: z.number().int().positive(),
  hash: z.string(),
  changelog: z.string().nullable(),
  author: z.string(),
  createdAt: z.string(),
  deprecatedAt: z.string().nullable().optional(),
}

/** One published version of an agent in a history list, without its spec snapshot. */
export const VersionSummary = z.object(versionFields)
export type VersionSummary = z.infer<typeof VersionSummary>

/** An immutable published agent version: its spec snapshot and content hash. */
export const Version = VersionSummary.extend({ spec: Info })
export type Version = z.infer<typeof Version>

/** One problem in a spec, at a path such as `["tools", 0, "mcp"]`. */
export const FieldError = z.object({
  path: z.array(z.union([z.string(), z.number()])),
  message: z.string(),
})
export type FieldError = z.infer<typeof FieldError>

/** A stored agent with what keeps it from running, if anything. */
export const Detail = z.object({ spec: Info, errors: z.array(FieldError) })
export type Detail = z.infer<typeof Detail>

/** The editable agent draft: one revision of the spec with its hash, validation errors and labels. */
export const Draft = z.object({
  agentID: Id.Agent,
  revision: z.number().int().positive(),
  hash: z.string(),
  spec: Info,
  errors: z.array(FieldError).default([]),
  labels: z.record(Label, z.number().int().positive()).optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type Draft = z.infer<typeof Draft>
