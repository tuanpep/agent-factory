export * as Registry from "./registry"

import { z } from "zod"

import { Guardrail } from "./guardrail"
import { Id } from "./id"
import { Permission } from "./permission"
import { Toolbox } from "./toolbox"

/**
 * Parts that agents reuse instead of defining their own: permission policies, guardrails, skills, MCP servers and
 * prompt blocks. Each is created once and referenced by ID from any number of agents. Editing one changes every agent
 * that uses it; deleting one is refused while an agent or platform setting uses it.
 */
export const Kind = z.enum(["policy", "guardrail", "skill", "mcp", "prompt"])
export type Kind = z.infer<typeof Kind>

/**
 * Groups items for reuse and for pickers: `common` for company-wide parts, one per domain (`travel`, `finance`). It
 * does not limit which agent may use an item.
 */
export const Category = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]*$/, "Use lowercase letters, digits and -")
  .max(40)
  .default("common")
export type Category = z.infer<typeof Category>

export const DEFAULT_CATEGORY = "common"

/** Unique per kind. Renaming breaks nothing, because agents refer to items by ID. */
const Name = z.string().regex(/^[a-z0-9][a-z0-9_-]*$/i, "Use letters, digits, - and _")

/** Permission rules an agent takes on. An agent's policies are merged in order, then its own rules, then capped. */
export const PolicySpec = z.object({
  rules: Permission.Ruleset,
  /** Tools whose `always` reply is never saved as a standing approval, such as one that spends money. */
  noRemember: z.array(z.string().min(1)).default([]),
})
export type PolicySpec = z.infer<typeof PolicySpec>

/** Largest file a skill takes. */
export const MAX_FILE_BYTES = 25 * 1024 * 1024

/**
 * A document attached to a skill, such as a policy PDF. The original is kept for download; its text is extracted on
 * upload, and that text is what the model reads.
 */
export const SkillFile = z.object({
  id: Id.File,
  /** The uploaded file name, with its extension. */
  name: z.string().min(1),
  contentType: z.string(),
  size: z.number().int().nonnegative(),
  /** Length of the extracted text. */
  chars: z.number().int().nonnegative(),
  uploadedAt: z.string(),
})
export type SkillFile = z.infer<typeof SkillFile>

/**
 * What a person writes: short instructions the model loads on demand with the `skill` tool; the item's description
 * tells it when. Files are added and removed through their own routes, never through this body.
 */
export const SkillInputSpec = z.strictObject({ body: z.string().default("") })
export type SkillInputSpec = z.infer<typeof SkillInputSpec>

export const SkillSpec = z.object({ body: z.string().default(""), files: z.array(SkillFile).default([]) })
export type SkillSpec = z.infer<typeof SkillSpec>

/** Markdown put before an agent's own prompt, in the order the agent lists its prompts. */
export const PromptSpec = z.object({ body: z.string().min(1) })
export type PromptSpec = z.infer<typeof PromptSpec>

/**
 * Legacy stdio MCP transport. Stored items may still hold one from before the API refused them; those are never
 * started and new ones are refused.
 */
export const Stdio = z.object({
  type: z.literal("stdio"),
  command: z.string().min(1),
  args: z.array(z.string()).default([]),
  env: z.record(z.string(), z.string()).default({}),
})
export type Stdio = z.infer<typeof Stdio>

/** `${env:NAME}` in a header value is filled from the server's environment when settings `registry.allowEnv` allows NAME. */
export const ENV_REFERENCE = /\$\{env:([A-Za-z_][A-Za-z0-9_]*)\}/g

/** The HTTP MCP transport, shared with the toolbox `mcp` source. */
export const Http = Toolbox.Http
export type Http = z.infer<typeof Http>

/** What the API takes: a stdio server is refused with a message instead of "invalid input". */
const StdioRefused = z.looseObject({ type: z.literal("stdio") }).transform((_, ctx) => {
  ctx.addIssue({
    code: "custom",
    message: "Stdio MCP servers cannot be added through the API; use an HTTP MCP server instead",
  })
  return z.NEVER
})

const prefix = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]*$/, "Use lowercase letters, digits and -")
  .max(24)

/**
 * Tools are named `<prefix>_<tool>` and policies key on those names, so the prefix cannot change after creation. No
 * `_`, so the name splits back into prefix and tool.
 */
export const McpInputSpec = z.object({ prefix, transport: z.discriminatedUnion("type", [Http, StdioRefused]) })
export type McpInputSpec = z.infer<typeof McpInputSpec>

/** A stored server: may be a stdio one saved before the API refused them. */
export const McpSpec = z.object({ prefix, transport: z.discriminatedUnion("type", [Stdio, Http]) })
export type McpSpec = z.infer<typeof McpSpec>

const fields = { name: Name, category: Category, description: z.string().default("") }
const stamps = { createdAt: z.string(), updatedAt: z.string() }

const inputs = {
  policy: z.object({ kind: z.literal("policy"), ...fields, spec: PolicySpec }),
  guardrail: z.object({ kind: z.literal("guardrail"), ...fields, spec: Guardrail.Spec }),
  skill: z.object({ kind: z.literal("skill"), ...fields, spec: SkillInputSpec }),
  mcp: z.object({ kind: z.literal("mcp"), ...fields, spec: McpInputSpec }),
  prompt: z.object({ kind: z.literal("prompt"), ...fields, spec: PromptSpec }),
}

const changelog = z.string().trim().max(500).optional()

/**
 * Create or replace an item. On replace, `kind` and an MCP server's `prefix` must stay the same. An optional
 * `changelog` describes the version this save publishes; it is not stored on the item.
 */
export const Input = z.discriminatedUnion("kind", [
  inputs.policy.extend({ changelog }),
  inputs.guardrail.extend({ changelog }),
  inputs.skill.extend({ changelog }),
  inputs.mcp.extend({ changelog }),
  inputs.prompt.extend({ changelog }),
])
export type Input = z.infer<typeof Input>

/** Replace an item only while it is still at the revision the editor read. */
export const UpdateInput = z.discriminatedUnion("kind", [
  inputs.policy.extend({ changelog, revision: z.number().int().positive() }),
  inputs.guardrail.extend({ changelog, revision: z.number().int().positive() }),
  inputs.skill.extend({ changelog, revision: z.number().int().positive() }),
  inputs.mcp.extend({ changelog, revision: z.number().int().positive() }),
  inputs.prompt.extend({ changelog, revision: z.number().int().positive() }),
])
export type UpdateInput = z.infer<typeof UpdateInput>

export const Item = z.discriminatedUnion("kind", [
  inputs.policy.extend({ id: Id.Policy, ...stamps, revision: z.number().int().positive().default(1) }),
  inputs.guardrail.extend({ id: Id.Guardrail, ...stamps, revision: z.number().int().positive().default(1) }),
  inputs.skill.extend({ id: Id.Skill, ...stamps, spec: SkillSpec, revision: z.number().int().positive().default(1) }),
  inputs.mcp.extend({ id: Id.McpServer, ...stamps, spec: McpSpec, revision: z.number().int().positive().default(1) }),
  inputs.prompt.extend({ id: Id.Prompt, ...stamps, revision: z.number().int().positive().default(1) }),
])
export type Item = z.infer<typeof Item>
export type Of<K extends Kind> = Extract<Item, { kind: K }>

/** An item in a list, without its spec. */
export const Summary = z.object({
  id: z.string(),
  kind: Kind,
  name: z.string(),
  category: z.string(),
  description: z.string(),
  updatedAt: z.string(),
})
export type Summary = z.infer<typeof Summary>

const versionFields = {
  itemID: z.string(),
  version: z.number().int().positive(),
  hash: z.string(),
  changelog: z.string().nullable(),
  author: z.string(),
  createdAt: z.string(),
}

/** One published version of a registry item in a history list, without its spec snapshot. */
export const VersionSummary = z.object(versionFields)
export type VersionSummary = z.infer<typeof VersionSummary>

/** An immutable published version: the item's spec snapshot and its content hash. */
export const Version = VersionSummary.extend({
  spec: z.record(z.string(), z.unknown()),
})
export type Version = z.infer<typeof Version>

/** One leaf field that differs between two versions, at a dotted/bracketed path such as `body`. */
export const FieldChange = z.object({
  path: z.string(),
  before: z.unknown(),
  after: z.unknown(),
})
export type FieldChange = z.infer<typeof FieldChange>

/** One skill file that was added, removed or changed, with its content hash on each side. */
export const FileChange = z.object({
  name: z.string(),
  before: z.string().nullable(),
  after: z.string().nullable(),
})
export type FileChange = z.infer<typeof FileChange>

/** Field-level differences between two versions, plus skill file changes by name and hash. */
export const Diff = z.object({
  fields: z.array(FieldChange),
  /** Skills only; empty for other kinds and for agents. */
  files: z.array(FileChange).default([]),
})
export type Diff = z.infer<typeof Diff>

/** Filters for the list. Both optional. */
export const ListQuery = z.object({ kind: Kind.optional(), category: z.string().optional() })
export type ListQuery = z.infer<typeof ListQuery>

/** Who uses an item: shown before an edit, and the reason a delete is refused. */
export const Usage = z.object({
  agents: z.array(z.object({ id: Id.Agent, name: z.string() })),
  /** True when the item is the policy ceiling. */
  ceiling: z.boolean(),
  /** True when a guardrail is in the platform settings set applied to every run. */
  platform: z.boolean().optional(),
})
export type Usage = z.infer<typeof Usage>

/** One category with how many items of each kind it holds. */
export const CategoryCount = z.object({
  name: z.string(),
  counts: z.partialRecord(Kind, z.number().int().nonnegative()),
})
export type CategoryCount = z.infer<typeof CategoryCount>

/** What an MCP server offers, from a test connection. A server that cannot be reached answers with an error. */
export const McpTest = z.object({
  tools: z.array(z.object({ name: z.string(), description: z.string() })),
})
export type McpTest = z.infer<typeof McpTest>

/** The policy every agent's rules are capped by. `null`: the platform settings `permission`. */
export const Ceiling = z.object({ policyID: Id.Policy.nullable() })
export type Ceiling = z.infer<typeof Ceiling>

/** The stored policy ceiling with its optimistic revision. */
export const CeilingDetail = Ceiling.extend({ revision: z.number().int().nonnegative() })
export type CeilingDetail = z.infer<typeof CeilingDetail>

/** Set the policy ceiling only while it is still at the revision the editor read. */
export const CeilingUpdate = Ceiling.extend({ revision: z.number().int().nonnegative() })
export type CeilingUpdate = z.infer<typeof CeilingUpdate>

/** The text extracted from a skill file. */
export const FileText = z.object({ text: z.string() })
export type FileText = z.infer<typeof FileText>
