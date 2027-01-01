export * as Release from "./release"

import { z } from "zod"

import { Completion } from "./completion"
import { Id } from "./id"
import { ModelChoice } from "./model-choice"
import { Permission } from "./permission"
import { ProviderSwitch } from "./provider-switch"
import { Toolbox } from "./toolbox"
import { Transform } from "./transform"

/**
 * What one published agent version runs with, resolved once when it was published. A manifest names secrets and
 * connections only through the resources that use them: it holds no secret value and no digest of one.
 */

/** The manifest format. Raise it when the same inputs would compile to different behavior. */
export const COMPILER = 3

/** One immutable registry version the release uses, with the head fields a model can see. */
export const Part = z.strictObject({
  kind: z.enum(["prompt", "skill", "policy"]),
  id: z.string(),
  version: z.number().int().positive(),
  hash: z.string(),
  name: z.string(),
  description: z.string(),
})
export type Part = z.infer<typeof Part>

export const Guardrail = z.strictObject({
  id: z.string(),
  version: z.number().int().positive(),
  hash: z.string(),
  name: z.string(),
  /** The model a classifier guardrail judges with. */
  model: z.string().optional(),
})
export type Guardrail = z.infer<typeof Guardrail>

/** The models a run may call. Keys, endpoints and prices are connections, not part of the release. */
export const Model = z.strictObject({
  /** Null: the platform default model, which the release cannot name. */
  provider: Id.Provider.nullable(),
  kind: z.string().optional(),
  model: z.string().nullable(),
  /** Where the provider was stated to process data at publish. Absent when no location was stated. */
  location: z.string().optional(),
  fallbacks: z.array(z.strictObject({ provider: Id.Provider, model: z.string() })),
  /** The approved switch's alternatives. Absent for an agent without one, so its digest is what it always was. */
  alternatives: z.array(ProviderSwitch.Alternative).optional(),
})
export type Model = z.infer<typeof Model>

/** One routing choice as published: the prompt versions it adds and, with a profile, the models approved then. */
export const Choice = z.strictObject({
  prompts: z.array(Part),
  profile: z.string().optional(),
  model: Model.optional(),
})
export type Choice = z.infer<typeof Choice>

export const Routing = z.strictObject({
  rules: z.array(Choice.extend({ id: z.string(), when: z.array(ModelChoice.Predicate) })),
  default: Choice,
})
export type Routing = z.infer<typeof Routing>

/** The platform settings that shape behavior, as they were at publish. */
export const Platform = z.strictObject({
  /** The policy that capped every agent. */
  ceiling: Part.nullable(),
  permission: Permission.Ruleset,
  maxSteps: z.number().int().positive(),
  maxStepsCeiling: z.number().int().positive(),
  maxTokens: z.number().int().positive(),
  maxTokensCeiling: z.number().int().positive(),
  compaction: z.strictObject({
    triggerTokens: z.number().int().positive().optional(),
    keepRecent: z.number().int().positive(),
    model: ModelChoice.Fallback.optional(),
  }),
  toolOutputMaxChars: z.number().int().positive(),
  repeatLimit: z.number().int().positive(),
})
export type Platform = z.infer<typeof Platform>

/** One agent of the release: the root, or a delegation target frozen with it. */
export interface Node {
  agentID: string
  /** The published version of a delegation target. The root's version is the one the manifest is stored with. */
  version?: number
  /** Content hash of the agent's spec, which holds its input and output definitions. */
  hash: string
  model: Model
  /** Prompt blocks, skills and policies, in the order they compile. */
  parts: Part[]
  /** In evaluation order: the platform's first, then the agent's own. */
  guardrails: Guardrail[]
  /** Every tool definition the model can be offered, with the toolbox build it came from. */
  tools: Toolbox.ToolPin[]
  /**
   * The description the model was given. A base is searched by its current name, so a rename follows, and its
   * documents are live data.
   */
  knowledgeBases: { id: string; description: string }[]
  platform: Platform
  subagents: { ref: string; node: Node }[]
  /** Absent for an agent without routing, so its digest is what it always was. */
  routing?: Routing
  /** Absent for an agent without transforms, likewise. */
  transforms?: Transform.Info[]
  /** Absent for an agent without completion rules, likewise. An enabled judge names its provider and model. */
  completion?: Completion.Policy
}

export const Node: z.ZodType<Node> = z.lazy(() =>
  z.strictObject({
    agentID: z.string(),
    version: z.number().int().positive().optional(),
    hash: z.string(),
    model: Model,
    parts: z.array(Part),
    guardrails: z.array(Guardrail),
    tools: z.array(Toolbox.ToolPin),
    knowledgeBases: z.array(z.strictObject({ id: z.string(), description: z.string() })),
    platform: Platform,
    subagents: z.array(z.strictObject({ ref: z.string(), node: Node })),
    routing: Routing.optional(),
    transforms: Transform.List.optional(),
    completion: Completion.Policy.optional(),
  }),
)

export const Manifest = z.strictObject({ compiler: z.number().int().positive(), agent: Node })
export type Manifest = z.infer<typeof Manifest>

/** What a version list says about a release. The manifest itself names private resources and is not listed. */
export const Summary = z.object({
  /** SHA-256 over the canonical manifest: equal digests mean equal pinned behavior. */
  digest: z.string(),
  compiler: z.number().int().positive(),
  /** The draft revision it was published from. */
  revision: z.number().int().positive(),
})
export type Summary = z.infer<typeof Summary>

/** A stored release. */
export const Info = z.strictObject({
  digest: z.string(),
  revision: z.number().int().positive(),
  manifest: Manifest,
})
export type Info = z.infer<typeof Info>
