export * as AgentPreview from "./agent-preview"

import { z } from "zod"

import { Auth } from "./auth"
import { ModelChoice } from "./model-choice"
import { Permission } from "./permission"
import { Run } from "./run"
import { Toolbox } from "./toolbox"

/**
 * What a run of a saved draft would use, for one person. It is read from stored configuration only: nothing is started,
 * requested or decrypted for it. Names of resources the person may not read are left out, and `hidden` says so.
 */

/** `needs_setup` can be fixed by setting something up; `denied` is refused by a policy or an access rule. */
export const Status = z.enum(["available", "needs_setup", "denied"])
export type Status = z.infer<typeof Status>

/** One credential an operation sends. Only whether it exists and can be used is reported, never its value. */
export const Requirement = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("connection"),
    authSchemeID: z.string(),
    mode: z.enum(["shared", "per-user", "agent"]),
    /** `outdated` was authorized for an earlier definition of the auth scheme. */
    state: z.enum(["connected", "missing", "disabled", "unauthorized", "outdated"]),
  }),
  z.object({ kind: z.literal("secret"), name: z.string(), state: z.enum(["set", "missing"]) }),
])
export type Requirement = z.infer<typeof Requirement>

export const Tool = z.object({
  toolboxID: z.string(),
  toolboxName: z.string(),
  toolboxVersion: z.number().int().positive(),
  sourceID: z.string(),
  /** The operation's name in its toolbox, which with `toolboxID` identifies it. */
  operationID: z.string(),
  /** The name the model calls it by. */
  name: z.string(),
  definitionHash: z.string(),
  /** Offered through `tool_search` instead of being in the first request. */
  deferred: z.boolean(),
  effect: z.enum(["read", "idempotent", "unsafe"]),
  risk: Toolbox.Risk.optional(),
  /** Decision for this person before any argument is known, with their saved approvals applied. */
  approval: Permission.Action,
  /** True when rules on the resources a call touches can change `approval`. */
  conditional: z.boolean(),
  requires: z.array(Requirement),
  status: Status,
})
export type Tool = z.infer<typeof Tool>

/** A tool the engine adds, such as `tool_search` or `task`. */
export const Builtin = z.object({ name: z.string(), approval: Permission.Action })
export type Builtin = z.infer<typeof Builtin>

/** A registry version a run would compile in. Guardrails are listed in evaluation order. */
export const Part = z.object({
  kind: z.enum(["prompt", "skill", "policy", "guardrail"]),
  id: z.string(),
  name: z.string(),
  version: z.number().int().positive(),
  label: z.string().optional(),
  hash: z.string(),
  status: Status,
})
export type Part = z.infer<typeof Part>

export const Knowledge = z.object({
  id: z.string(),
  name: z.string(),
  updatedAt: z.string(),
  /** `denied` when the person may see the base but a run of theirs could not search it. */
  status: Status,
})
export type Knowledge = z.infer<typeof Knowledge>

/** One delegation target, at the version a run started now would pin. */
export const Child = z.object({
  parentID: z.string(),
  agentID: z.string(),
  name: z.string(),
  version: z.number().int().positive(),
  hash: z.string(),
  model: z.string(),
  status: Status,
  tools: z.array(Tool),
  knowledge: z.array(Knowledge),
})
export type Child = z.infer<typeof Child>

export const Model = z.object({
  id: z.string(),
  /** Unset when the agent runs with the server's default model. */
  provider: z.object({ id: z.string(), name: z.string() }).optional(),
  fallbacks: z.array(z.object({ providerID: z.string(), model: z.string(), status: Status })),
  status: Status,
})
export type Model = z.infer<typeof Model>

/**
 * Estimated tokens of the first request before the task, history, attachments and recalled memory, using the engine's
 * estimator (about four characters a token).
 */
export const Context = z.object({
  promptTokens: z.number().int().nonnegative(),
  toolTokens: z.number().int().nonnegative(),
  totalTokens: z.number().int().nonnegative(),
  compactionTriggerTokens: z.number().int().positive().optional(),
  /** The selected model's context window, when its provider records one. */
  windowTokens: z.number().int().positive().optional(),
})
export type Context = z.infer<typeof Context>

export const Limits = z.object({
  maxSteps: z.number().int().positive(),
  maxTokens: z.number().optional(),
  maxCost: z.number().optional(),
  completionTokens: z.number().int().positive().optional(),
})
export type Limits = z.infer<typeof Limits>

/** Why a run of this draft would be refused before it starts, not counting its inputs. */
export const Problem = z.object({ path: z.array(z.union([z.string(), z.number()])), message: z.string() })
export type Problem = z.infer<typeof Problem>

export const Info = z.object({
  agentID: z.string(),
  /** The saved draft revision this describes. */
  revision: z.number().int().positive(),
  /** Changes whenever anything below does, so a client can tell an old preview from the current one. */
  fingerprint: z.string(),
  /** `blocked`: the draft cannot run; `problems` says why and the resources below are empty. */
  state: z.enum(["ready", "blocked"]),
  problems: z.array(Problem),
  model: Model.optional(),
  /** The routing choice these inputs get; absent for an agent without routing. */
  route: Run.Route.optional(),
  tools: z.array(Tool),
  builtins: z.array(Builtin),
  parts: z.array(Part),
  knowledge: z.array(Knowledge),
  children: z.array(Child),
  limits: Limits.optional(),
  context: Context.optional(),
  /** Kinds of resource left out because the person may not see them. Neither names nor counts are given. */
  hidden: z.array(z.enum(["tools", "knowledge"])),
})
export type Info = z.infer<typeof Info>

export const Query = z.object({
  /** Refuse with 409 unless the saved draft is still at this revision. */
  expectedDraftRevision: z.coerce.number<number>().int().positive().optional(),
  /** Run inputs to route with, as a JSON object. */
  inputs: z.string().max(10_000).optional(),
  /** Preview routing as a user in this region or with this role would get it, instead of your own. */
  region: ModelChoice.Slug.optional(),
  role: Auth.Role.optional(),
})
export type Query = z.infer<typeof Query>
