export * as AgentSpec from "./agent-spec"

import { z } from "zod"

import { Agent } from "./agent"
import { Change } from "./change"
import { Completion } from "./completion"
import { Id } from "./id"
import { Inputs } from "./inputs"
import { JsonSchema } from "./json-schema"
import { Memory } from "./memory"
import { ModelChoice } from "./model-choice"
import { ProviderSwitch } from "./provider-switch"
import { Permission } from "./permission"
import { Provider } from "./provider"
import { Registry } from "./registry"
import { Release } from "./release"
import { Scoring } from "./scoring"
import { Toolbox } from "./toolbox"
import { Transform } from "./transform"

/** How a tool resolves one auth scheme: the org connection, the run user's connection, or the agent's own. */
export const AuthMode = z.union([
  z.enum(["shared", "per-user", "agent"]),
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
   * non-interactive run unless `{ mode: "per-user", allowShared: true }` explicitly allows the shared fallback;
   * `agent` uses the agent's own connection. When a person is present, `per-user` is their access and `agent` is the agent's.
   */
  auth: z.record(Toolbox.AuthSchemeID, AuthMode).optional(),
})
export type ToolboxRef = z.infer<typeof ToolboxRef>

export const ToolRef = z.union([McpRef, ToolboxRef])
export type ToolRef = z.infer<typeof ToolRef>

export const FallbackModel = ModelChoice.Fallback
export type FallbackModel = ModelChoice.Fallback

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

/** Relative routing weights by label for new sessions; only labels with a positive weight receive traffic. */
export const LabelRouting = z.record(Label, z.number().int().positive())
export type LabelRouting = z.infer<typeof LabelRouting>

/** A prompt reference: a bare ID follows `production`; otherwise follow a label or pin an exact version. */
export const PromptRef = z.union([
  Id.Prompt,
  z.strictObject({ prompt: Id.Prompt, label: Registry.Label }),
  z.strictObject({ prompt: Id.Prompt, version: z.number().int().positive() }),
])
export type PromptRef = z.infer<typeof PromptRef>

/** A skill reference: a bare ID follows `production`; otherwise follow a label or pin an exact version. */
export const SkillRef = z.union([
  Id.Skill,
  z.strictObject({ skill: Id.Skill, label: Registry.Label }),
  z.strictObject({ skill: Id.Skill, version: z.number().int().positive() }),
])
export type SkillRef = z.infer<typeof SkillRef>

/** A policy reference: a bare ID follows `production`; otherwise follow a label or pin an exact version. */
export const PolicyRef = z.union([
  Id.Policy,
  z.strictObject({ policy: Id.Policy, label: Registry.Label }),
  z.strictObject({ policy: Id.Policy, version: z.number().int().positive() }),
])
export type PolicyRef = z.infer<typeof PolicyRef>

/** Any registry part reference: a bare ID (follows `production`), a label, or an exact version. */
export const PartRef = z.union([PromptRef, SkillRef, PolicyRef])
export type PartRef = z.infer<typeof PartRef>

/** Field size limits for new agent specs. Stored specs written before these limits still load and warn. */
export const Bounds = {
  name: 100,
  description: 2000,
  prompt: 100_000,
  references: 100,
  tools: 100,
  toolNames: 500,
  toolName: 200,
  permissionRules: 500,
  permissionPatterns: 1000,
  resourcePattern: 500,
} as const

/** Unset fields fall back to the settings. */
export const Limits = z.object({
  maxSteps: z.number().int().positive().optional(),
  /** How many child runs one run may start through the `task` tool. */
  maxDelegations: z.number().int().positive().optional(),
  budget: z
    .object({
      maxTokens: z.number().int().positive().optional(),
      /** US-dollar cost limit for one run. */
      maxCost: z.number().positive().optional(),
    })
    .optional(),
})
export type Limits = z.infer<typeof Limits>

/** A file a run is expected to leave in its session workspace. */
export const OutputFile = z.strictObject({
  name: z
    .string()
    .min(1)
    .refine(
      (name) => name !== "." && name !== ".." && !/[\\/\p{Cc}\p{Cf}\p{Cs}]/u.test(name),
      "Use a plain filename without separators or control characters",
    )
    .refine((name) => new TextEncoder().encode(name).length <= 255, "Keep the filename to 255 UTF-8 bytes or fewer")
    .describe("Display filename without a folder, such as report.md."),
  mediaType: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .regex(/^[A-Za-z0-9!#$&^_.+-]+\/[A-Za-z0-9!#$&^_.+*-]+(\s*;.*)?$/, "Use a media type such as text/csv")
    .optional(),
  /** Missing required files are reported back to the model once and then warned about on the run. */
  required: z.boolean().optional(),
})
export type OutputFile = z.infer<typeof OutputFile>

const FilenameTemplate = z
  .string()
  .trim()
  .max(255)
  .regex(
    /^(?:[\p{L}\p{M}\p{N}_-]|\{(?:name|runId|index)\})+$/u,
    "Use letters, numbers, hyphens, underscores and the supported tokens. Leave out the extension.",
  )
  .refine((template) => template.includes("{runId}") && template.includes("{index}"), "Include {runId} and {index}.")
  .refine((template) => {
    const shortest = template
      .replaceAll("{runId}", `${Id.prefixes.run}_00000000-0000-7000-8000-000000000000`)
      .replaceAll("{index}", "1-1")
      .replaceAll("{name}", "a")
    return new TextEncoder().encode(shortest).length <= 255
  }, "Shorten the template so its shortest generated filename fits in 255 UTF-8 bytes.")

/** The run's declared output contract and naming rule for generated workspace files. */
export const Output = z.strictObject({
  /** JSON Schema of the run's result, submitted with the built-in `submit_result` tool. */
  schema: JsonSchema.Info.optional(),
  files: z.array(OutputFile).optional(),
  /** Basename template for native write_file calls. The original extension is appended automatically. */
  filenameTemplate: FilenameTemplate.optional(),
})
export type Output = z.infer<typeof Output>

export const InputSpec = Inputs.Spec
export type InputSpec = z.infer<typeof InputSpec>

export const InputFiles = Inputs.Files
export type InputFiles = z.infer<typeof InputFiles>

export const IO = z.strictObject({
  input: InputSpec.optional(),
  output: Output.optional(),
})
export type IO = z.infer<typeof IO>

/**
 * What a matched rule selects: published prompt blocks, added after the agent's own, and an approved model profile
 * from the platform settings. It has no tools, policies or permissions, so routing cannot grant any.
 */
export const RoutingChoice = z.strictObject({
  prompts: z.array(PromptRef).max(20).default([]),
  /** Unset keeps the agent's own model. */
  profile: ModelChoice.Slug.optional(),
})
export type RoutingChoice = z.infer<typeof RoutingChoice>

export const RoutingRule = RoutingChoice.extend({
  id: ModelChoice.Slug,
  /** All must hold. */
  when: z.array(ModelChoice.Predicate).min(1, "Add a condition; the default covers everything else").max(10),
})
export type RoutingRule = z.infer<typeof RoutingRule>

/** Rules in order: the first that matches is used, and `default` when none does. */
export const Routing = z.strictObject({
  rules: z.array(RoutingRule).min(1).max(20),
  default: RoutingChoice,
})
export type Routing = z.infer<typeof Routing>

/** Every prompt block an agent may compile in, whichever rule matches. */
export function promptRefs(spec: { prompts: PromptRef[]; routing?: Routing }): PromptRef[] {
  return [
    ...spec.prompts,
    ...(spec.routing ? [...spec.routing.rules, spec.routing.default].flatMap((choice) => choice.prompts) : []),
  ]
}

/** An agent as pure data: what the server stores and `compile` turns into an engine agent. Unknown keys are dropped. */
export const Name = z
  .string()
  .normalize()
  .trim()
  .regex(/^[\p{L}\p{N}][\p{L}\p{M}\p{N} _-]*$/u, "Use letters, digits, spaces, - and _")

export const Info = z.object({
  id: Id.Agent,
  /** Unique, and renaming breaks nothing because everything refers to the ID. */
  name: Name,
  description: z.string().default(""),
  category: Registry.Category,
  /** Prompt blocks from the registry, put before `prompt` in this order. */
  prompts: z.array(PromptRef).default([]),
  prompt: z.string().default(""),
  tools: z.array(ToolRef).default([]),
  /** Skills from the registry the model may load. */
  skills: z.array(SkillRef).default([]),
  /** Knowledge bases the agent's knowledge tools may search. */
  knowledgeBases: z.array(Id.KnowledgeBase).optional(),
  /** Agents this one may delegate to, each following a label or pinned to a version. */
  subagents: z.array(SubagentRef).default([]),
  /** Policies from the registry, merged in this order before `permission`. */
  policies: z.array(PolicyRef).default([]),
  /** Guardrails from the registry, evaluated after the platform set in this order. */
  guardrails: z.array(Id.Guardrail).default([]),
  /** The agent's own rules, applied last. Everything is capped by the policy ceiling. */
  permission: Permission.Ruleset.default({}),
  /** Long-term memory scope for this agent; default per-user and per-agent, with extraction off and no shared memory. */
  memory: Memory.Settings.default(Memory.DEFAULT_SETTINGS),
  limits: Limits.default({}),
  /** Declared input and output contracts. Unset keeps the free-text, no-expected-files behavior. */
  io: IO.optional(),
  mode: Agent.Mode.default("primary"),
  /** A Studio-managed model provider; unset uses the platform default model. */
  provider: Id.Provider.optional(),
  /** A model from the selected provider; unset uses the provider's first model. */
  model: z.string().trim().min(1, "Use a model name").max(200, "Use a model name of at most 200 characters").optional(),
  /** Reasoning effort. Sent only to a model that lists the level; unset leaves the model's default. */
  effort: Provider.Effort.optional(),
  /** Thinking token budget, for models that take thinking with a fixed budget. Ignored by other models. */
  thinkingBudget: z.number().int().min(1024, "Use at least 1024 tokens").optional(),
  /** Most tokens of one model reply, reasoning included. Unset uses the platform setting. */
  maxOutputTokens: z.number().int().positive().optional(),
  /** Up to 3 backup models, tried in order after the selected model's retries run out. */
  fallbacks: z.array(FallbackModel).max(3, "Add at most 3 fallback models").default([]),
  /** Admission checks scored after a run finishes, on the background queue. */
  scoring: Scoring.Settings.default({ scorers: [] }),
  /** Selects prompts and a model from server-derived facts and public inputs. Unset: every run gets the same. */
  routing: Routing.optional(),
  /** Declarative changes to what runs read, send and return. Platform policy applies before and after them. */
  transforms: Transform.List.optional(),
  /** Opts in to one approved provider switch before output. Unset: plain `fallbacks` behavior. */
  providerSwitch: ProviderSwitch.Choice.optional(),
  /** Rules the answer must meet before it is published. Unset: it is published once it is valid. */
  completion: Completion.Policy.optional(),
  /**
   * When true, the agent may answer generated input forms and snapshot dashboards in Chat's OpenUI library.
   * Ordinary answers stay Markdown. Unset keeps Markdown-only answers.
   */
  openui: z.boolean().optional(),
  /** Opts in to a session task list the agent keeps with `update_tasks`. Unset: its requests are unchanged. */
  taskList: z.boolean().optional(),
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

function validateInput(
  input: ReturnType<typeof inputFields.parse>,
  ctx: { addIssue(issue: { code: "custom"; path: (string | number)[]; message: string }): void },
) {
  refuseMcpRefs(input, ctx)
  if (
    input.thinkingBudget !== undefined &&
    input.maxOutputTokens !== undefined &&
    input.thinkingBudget >= input.maxOutputTokens
  )
    ctx.addIssue({
      code: "custom",
      path: ["thinkingBudget"],
      message: "Keep the thinking budget under the output limit",
    })
  if (input.providerSwitch) {
    const refuse = (message: string) => ctx.addIssue({ code: "custom", path: ["providerSwitch"], message })
    if (!input.provider) refuse("Select a model provider before enabling an approved provider switch")
    if (input.fallbacks.length) refuse("Remove the fallback models: an approved provider switch replaces them")
    if (input.routing) refuse("An agent with routing rules cannot enable an approved provider switch yet")
  }
  for (const issue of routingIssues(input)) ctx.addIssue({ code: "custom", path: issue.path, message: issue.message })
  for (const issue of boundViolations(input)) ctx.addIssue({ code: "custom", path: issue.path, message: issue.message })
}

export const Input = inputFields.extend({ changelog: z.string().trim().max(500).optional() }).superRefine(validateInput)
export type Input = z.infer<typeof Input>

/** Save the agent draft, optionally only while the stored draft is still at `expectedRevision`. */
export const SaveDraftInput = inputFields
  .extend({ expectedRevision: z.number().int().positive().optional() })
  .superRefine(validateInput)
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
  /**
   * Routing weight for new-session traffic splitting. Omitted keeps the current weight; `0` removes the label from
   * routing; a positive integer sets its relative share.
   */
  weight: z.number().int().nonnegative().optional(),
  /** Refuse unless the label has moved exactly this often (see the release history). */
  expectedRevision: z.number().int().nonnegative().optional(),
  /** The comparison report required when a release policy guards this label. */
  reportID: Id.ReleaseReport.optional(),
})
export type PromoteInput = z.infer<typeof PromoteInput>

/** Replace an agent only while it is still at the revision the editor read. */
export const UpdateInput = Input.extend({ revision: z.number().int().positive() })
export type UpdateInput = z.infer<typeof UpdateInput>

const versionFields = {
  agentID: Id.Agent,
  version: z.number().int().positive(),
  hash: z.string(),
  changelog: z.string().nullable(),
  author: z.string(),
  createdAt: z.string(),
  deprecatedAt: z.string().nullable().optional(),
  /** Null: published before releases existed, so this version has no manifest and follows live labels. */
  release: Release.Summary.nullable().optional(),
  /** Set while this version cannot serve until another person approves it. */
  awaitingApproval: z.literal(true).optional(),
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

/** A stored agent with its optimistic revision and what keeps it from running, if anything. */
export const Maintainer = Registry.Maintainer
export type Maintainer = z.infer<typeof Maintainer>

export const MaintainersInput = z.object({
  maintainers: z.array(Id.User).min(1),
})
export type MaintainersInput = z.infer<typeof MaintainersInput>

export const Detail = z.object({
  spec: Info,
  errors: z.array(FieldError),
  revision: z.number().int().positive(),
  /** Non-blocking compile findings, such as clamped limits or oversized stored fields. */
  warnings: z.array(FieldError).optional(),
  maintainers: z.array(Registry.Maintainer).optional(),
  /** Label routing weights for new sessions, when any are set. */
  routing: LabelRouting.optional(),
})
export type Detail = z.infer<typeof Detail>

/** The editable agent draft: one revision of the spec with its hash, validation errors and labels. */
export const Draft = z.object({
  agentID: Id.Agent,
  revision: z.number().int().positive(),
  hash: z.string(),
  spec: Info,
  errors: z.array(FieldError).default([]),
  labels: z.record(Label, z.number().int().positive()).optional(),
  maintainers: z.array(Registry.Maintainer).optional(),
  /** Label routing weights for new sessions, when any are set. */
  routing: LabelRouting.optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type Draft = z.infer<typeof Draft>

type Path = FieldError["path"]

const tooLong = (value: string | undefined, max: number, path: Path, label: string): FieldError[] =>
  value !== undefined && value.length > max ? [{ path, message: `Use a ${label} of at most ${max} characters` }] : []

const tooMany = (size: number, max: number, path: Path, label: string): FieldError[] =>
  size > max ? [{ path, message: `Use at most ${max} ${label}` }] : []

/**
 * Sizes in one spec beyond `Bounds`, at their field paths. New saves refuse these; stored specs still load and
 * report them as compile warnings.
 */
export function boundViolations(
  spec: Pick<
    Info,
    "name" | "description" | "prompt" | "prompts" | "tools" | "skills" | "subagents" | "policies" | "permission"
  >,
): FieldError[] {
  const violations: FieldError[] = [
    ...tooLong(spec.name, Bounds.name, ["name"], "name"),
    ...tooLong(spec.description, Bounds.description, ["description"], "description"),
    ...tooLong(spec.prompt, Bounds.prompt, ["prompt"], "prompt"),
    ...tooMany(spec.prompts.length, Bounds.references, ["prompts"], "prompt blocks"),
    ...tooMany(spec.tools.length, Bounds.tools, ["tools"], "tools"),
    ...tooMany(spec.skills.length, Bounds.references, ["skills"], "skills"),
    ...tooMany(spec.subagents.length, Bounds.references, ["subagents"], "subagents"),
    ...tooMany(spec.policies.length, Bounds.references, ["policies"], "policies"),
  ]
  spec.tools.forEach((tool, index) => {
    if (tool.tools !== undefined) {
      violations.push(...tooMany(tool.tools.length, Bounds.toolNames, ["tools", index, "tools"], "tool names"))
      tool.tools.forEach((name, at) =>
        violations.push(...tooLong(name, Bounds.toolName, ["tools", index, "tools", at], "tool name")),
      )
    }
    if ("toolbox" in tool && tool.auth !== undefined)
      violations.push(
        ...tooMany(Object.keys(tool.auth).length, Bounds.references, ["tools", index, "auth"], "auth schemes"),
      )
  })
  const rules = Object.entries(spec.permission)
  violations.push(...tooMany(rules.length, Bounds.permissionRules, ["permission"], "permission rules"))
  let patterns = 0
  for (const [tool, rule] of rules) {
    violations.push(...tooLong(tool, Bounds.toolName, ["permission", tool], "tool name"))
    if (typeof rule === "string") continue
    const entries = Object.entries(rule)
    patterns += entries.length
    for (const [pattern] of entries)
      violations.push(...tooLong(pattern, Bounds.resourcePattern, ["permission", tool, pattern], "resource pattern"))
  }
  violations.push(...tooMany(patterns, Bounds.permissionPatterns, ["permission"], "permission patterns"))
  return violations
}

/** Lifecycle state of a proposed agent change against a published version. */
export const ChangeState = Change.State
export type ChangeState = z.infer<typeof ChangeState>

export const ChangeReview = Change.Review
export type ChangeReview = z.infer<typeof ChangeReview>

export const OpenChangeInput = Change.OpenInput
export type OpenChangeInput = z.infer<typeof OpenChangeInput>

export const ChangeListQuery = Change.ListQuery
export type ChangeListQuery = z.infer<typeof ChangeListQuery>

export const ChangeSubmitInput = Change.SubmitInput
export type ChangeSubmitInput = z.infer<typeof ChangeSubmitInput>

export const ChangeDecideInput = Change.DecideInput
export type ChangeDecideInput = z.infer<typeof ChangeDecideInput>

export const ChangeRebaseInput = Change.RebaseInput
export type ChangeRebaseInput = z.infer<typeof ChangeRebaseInput>

/** A private draft proposed against a published agent version; approval publishes it. */
export const ChangeRequest = z.object({
  id: Id.ChangeRequest,
  agentID: Id.Agent,
  baseVersion: z.number().int().positive(),
  revision: z.number().int().positive(),
  state: Change.State,
  title: z.string().default(""),
  description: z.string().default(""),
  spec: Info,
  hash: z.string(),
  authorID: Id.User,
  authorName: z.string(),
  review: Change.Review.nullable().optional(),
  conflicts: z.array(Change.FieldError).optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type ChangeRequest = z.infer<typeof ChangeRequest>

const changeFields = {
  expectedRevision: z.number().int().positive(),
  title: z.string().trim().max(200).optional(),
  description: z.string().trim().max(2000).optional(),
}

/** Edit an agent change request with optimistic compare-and-set on the change request revision. */
export const UpdateChangeInput = inputFields
  .extend({ ...changeFields, changelog: z.string().trim().max(500).optional() })
  .superRefine((input, ctx) => {
    refuseMcpRefs(input, ctx)
    for (const issue of routingIssues(input)) ctx.addIssue({ code: "custom", path: issue.path, message: issue.message })
    for (const issue of boundViolations({ ...input, description: input.description ?? "" }))
      ctx.addIssue({ code: "custom", path: issue.path, message: issue.message })
  })
export type UpdateChangeInput = z.infer<typeof UpdateChangeInput>

/** Whether every value `later` accepts is also accepted by some condition of `earlier`, field by field. */
function shadows(earlier: RoutingRule, later: RoutingRule) {
  return earlier.when.every((wide) =>
    later.when.some((narrow) => narrow.field === wide.field && narrow.in.every((value) => wide.in.includes(value))),
  )
}

function declaredInput(schema: Record<string, unknown> | undefined, name: string) {
  return Inputs.formFields(schema).find((field) => field.name === name)
}

function valueProblem(
  predicate: ModelChoice.Predicate,
  schema: Record<string, unknown> | undefined,
): string | undefined {
  const all = (test: (value: string | number | boolean) => boolean) => predicate.in.every(test)
  if (predicate.field === "user.role")
    return all((value) => value === "admin" || value === "contributor") ? undefined : "Use admin or contributor"
  if (predicate.field === "run.origin")
    return all((value) => (ModelChoice.ORIGINS as readonly unknown[]).includes(value))
      ? undefined
      : `Use one of ${ModelChoice.ORIGINS.join(", ")}`
  if (predicate.field === "user.region")
    return all((value) => ModelChoice.Slug.safeParse(value).success)
      ? undefined
      : "Regions use lowercase letters, digits and -"
  const name = predicate.field.slice("input.".length)
  const field = declaredInput(schema, name)
  if (!field) return `The agent declares no input named '${name}'`
  if (field.kind === "multi" || field.kind === "json") return `Input '${name}' is not a single value`
  if (field.options)
    return all((value) => field.options!.some((option) => option.raw === value))
      ? undefined
      : `Use values that input '${name}' allows`
  const type = field.kind === "integer" ? "number" : field.kind
  return all((value) => typeof value === type) ? undefined : `Input '${name}' takes a ${type}`
}

/** What makes a spec's routing unknown or ambiguous, at its field paths. */
export function routingIssues(spec: Pick<Info, "routing" | "io">): FieldError[] {
  const rules = spec.routing?.rules ?? []
  return rules.flatMap((rule, index) => {
    const at = ["routing", "rules", index]
    const before = rules.slice(0, index)
    const shadow = before.find((earlier) => shadows(earlier, rule))
    return [
      ...(rule.id === "default" ? [{ path: [...at, "id"], message: "'default' names the default choice" }] : []),
      ...(before.some((earlier) => earlier.id === rule.id)
        ? [{ path: [...at, "id"], message: `Two rules have the ID '${rule.id}'` }]
        : []),
      ...(shadow
        ? [
            {
              path: [...at, "when"],
              message: `Rule '${rule.id}' can never match: '${shadow.id}' before it already takes every case. Reorder or remove it.`,
            },
          ]
        : []),
      ...rule.when.flatMap((predicate, position) => {
        const repeated = rule.when.slice(0, position).some((other) => other.field === predicate.field)
        const problem = repeated
          ? `'${predicate.field}' has two conditions; list the values in one`
          : valueProblem(predicate, spec.io?.input?.schema)
        return problem ? [{ path: [...at, "when", position], message: problem }] : []
      }),
    ]
  })
}
