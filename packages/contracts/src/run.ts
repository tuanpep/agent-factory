export * as Run from "./run"

import { z } from "zod"

import { AgentSpec } from "./agent-spec"
import { Knowledge } from "./knowledge"
import { ModelChoice } from "./model-choice"
import { Presentation } from "./presentation"
import { TokenUsage } from "./token-usage"
import { Toolbox } from "./toolbox"

/** A span of the caller that asked for a run, from its W3C `traceparent`. The run's trace links to it. */
export const TraceLink = z.object({ traceId: z.string(), spanId: z.string() })
export type TraceLink = z.infer<typeof TraceLink>

/**
 * How a run ended. `interrupted` means its process died before it finished. `looped` means the model
 * repeated the same tool calls until the loop guard stopped it. `blocked` means a content guardrail
 * stopped the run.
 */
export const Status = z.enum([
  "completed",
  "max_steps",
  "looped",
  "blocked",
  "budget_exceeded",
  "aborted",
  "failed",
  "interrupted",
])
export type Status = z.infer<typeof Status>

/**
 * Why a run ended, recorded with its terminal fact. It says which limit or event stopped the run, which `status` alone
 * does not for `budget_exceeded`. It is about the run only, never the business result in `output`.
 */
export const StopReason = z.enum([
  "completed",
  "steps",
  "tokens",
  "cost",
  "quota",
  "loop",
  "guard",
  "cancelled",
  "process_ended",
  "refusal",
  /** The mandatory content did not fit the model's context window. */
  "context",
  "error",
  /** The run finished with an answer that does not meet the agent's completion rules. */
  "criteria_unmet",
  /** The run finished with an answer whose completion rules could not be checked. */
  "criteria_unverified",
  /** A reply reached the output limit and could not be continued: the answer is incomplete or missing. */
  "output_limit",
])
export type StopReason = z.infer<typeof StopReason>

/**
 * Why a model stopped one reply, normalized across providers. `stop` finished its reply, `tool_calls` asked for tools,
 * `length` reached a token limit, `content_filter` or `refusal` declined, and `other` is a reason this version does not
 * know.
 */
export const FinishReason = z.enum(["stop", "tool_calls", "length", "content_filter", "refusal", "other"])
export type FinishReason = z.infer<typeof FinishReason>

const FINISH_REASONS = new Map<string, FinishReason>([
  ["stop", "stop"],
  ["stop_sequence", "stop"],
  ["end_turn", "stop"],
  ["tool_calls", "tool_calls"],
  ["function_call", "tool_calls"],
  ["tool_use", "tool_calls"],
  ["length", "length"],
  ["max_tokens", "length"],
  ["model_context_window_exceeded", "length"],
  ["content_filter", "content_filter"],
  ["refusal", "refusal"],
])

/** Turns a provider's or old event's finish word into the shared one; absent stays null. */
export function normalizeFinishReason(reason: string | null | undefined): FinishReason | null {
  if (!reason) return null
  return FINISH_REASONS.get(reason) ?? "other"
}

/**
 * What an error that ended a run came from, in fixed words only: the message itself may quote the request. Other
 * failures, such as a refusal, are told apart by their `stopReason`.
 */
export const Failure = z.object({
  /** `result`: no valid structured result. `resume`: the run could not be continued after its process ended. */
  kind: z.enum(["model", "result", "resume", "internal"]),
  /** The step it failed in. Absent when it failed outside one. */
  step: z.number().int().positive().optional(),
  /** For `model`, how the model call failed. */
  reason: z.enum(["auth", "rate_limit", "bad_request", "network", "aborted", "provider"]).optional(),
})
export type Failure = z.infer<typeof Failure>

export const CreateInput = z
  .object({
    /** Free-text task. Optional when declared `inputs` satisfy the agent's input schema. */
    task: z.string().trim().min(1, "Describe a task").optional(),
    /** Values validated against the agent's `io.input.schema` at the HTTP boundary. */
    inputs: z.record(z.string(), z.unknown()).optional(),
    /** The ID of the agent that runs the task. The server's default agent when left out. */
    agentID: z.string().min(1).optional(),
    /** Resolve the agent through this label when starting a run; `production` by default. */
    label: AgentSpec.Label.optional(),
    /** Run this exact agent version instead of following a label. */
    version: z.number().int().positive().optional(),
    /** Run the stored agent draft instead of a published version (Studio Test). */
    draft: z.boolean().optional(),
    /** With `draft`: refuse the run unless the saved draft is still at this revision when it is selected. */
    expectedDraftRevision: z.number().int().positive().optional(),
    /** Continue this session: the run starts from the session's history and uses the session's agent. */
    sessionID: z.string().min(1).optional(),
    /** Artifact IDs uploaded into the session workspace, sent to the model as image and file content parts. */
    attachments: z.array(z.string().trim().min(1)).max(20).optional(),
  })
  .superRefine((input, ctx) => {
    if (input.task === undefined && input.inputs === undefined)
      ctx.addIssue({ code: "custom", path: ["task"], message: "Describe a task or provide inputs" })
    if (input.label !== undefined && input.version !== undefined)
      ctx.addIssue({ code: "custom", path: ["version"], message: "Use a label or a version, not both" })
    if (input.draft === true && input.label !== undefined)
      ctx.addIssue({ code: "custom", path: ["draft"], message: "Use a draft or a label, not both" })
    if (input.draft === true && input.version !== undefined)
      ctx.addIssue({ code: "custom", path: ["draft"], message: "Use a draft or a version, not both" })
    if (input.expectedDraftRevision !== undefined && input.draft !== true)
      ctx.addIssue({
        code: "custom",
        path: ["expectedDraftRevision"],
        message: "An expected draft revision applies only to draft runs",
      })
  })
export type CreateInput = z.infer<typeof CreateInput>

/** Where a run was started from. Server-set; a client's `Run.CreateInput` cannot choose it. */
export const OriginKind = z.enum(ModelChoice.ORIGINS)
export type OriginKind = z.infer<typeof OriginKind>

/**
 * How a run was initiated: the Chat site, an interactive API call, a cron or webhook trigger (with its trigger ID), or
 * an agent-scoped API key (with its key ID). Unattended origins apply the platform `unattended.onAsk` policy.
 */
export const Origin = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("chat") }),
  z.object({ kind: z.literal("api") }),
  /**
   * An MCP call. The grant and client are set when an app a person signed in to made it. `canAnswer` says whether the
   * client could be asked over its connection (form elicitation); a run taken over after a restart has lost it.
   */
  z.object({
    kind: z.literal("mcp"),
    keyID: z.string().min(1).optional(),
    grantID: z.string().min(1).optional(),
    clientID: z.string().min(1).optional(),
    canAnswer: z.boolean().optional(),
  }),
  /**
   * An A2A task. `keyID` is set when an agent API key sent it: that key alone, besides people, may read it. `canAnswer`
   * says whether the caller can be asked a question; a run taken over after a restart waits for one that can.
   * `asksWait` says that a tool approval or an account connection waits for a person, who may be the caller when it is
   * signed in as the run's user. Without it both are refused at once. An agent key never approves, whatever this says.
   */
  z.object({
    kind: z.literal("a2a"),
    keyID: z.string().min(1).optional(),
    canAnswer: z.boolean().optional(),
    asksWait: z.boolean().optional(),
  }),
  z.object({ kind: z.literal("cron"), triggerID: z.string().min(1) }),
  z.object({ kind: z.literal("webhook"), triggerID: z.string().min(1) }),
  z.object({ kind: z.literal("agent_key"), keyID: z.string().min(1) }),
  /**
   * One tool call an MCP app asked for, on behalf of the person looking at it. Such a run never calls a model: `tool`
   * is the only call it may make.
   */
  z.object({
    kind: z.literal("app"),
    sourceRunID: z.string().min(1),
    sourceCallID: z.string().min(1),
    toolboxID: z.string().min(1),
    tool: z.string().min(1),
  }),
])
export type Origin = z.infer<typeof Origin>

/**
 * One resolved part the run used: the agent, a skill, a prompt block, a policy or a guardrail. The exact version and
 * content hash are recorded so a later promotion cannot change what a paused run recompiles.
 */
export const PartPin = z.object({
  kind: z.enum(["agent", "skill", "prompt", "policy", "guardrail"]),
  id: z.string(),
  version: z.number().int().positive(),
  /** The label it was resolved through, if any. */
  label: z.string().optional(),
  hash: z.string(),
})
export type PartPin = z.infer<typeof PartPin>

/** The saved draft revision or published version a run was accepted with. */
export const Target = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("draft"), revision: z.number().int().positive(), hash: z.string() }),
  z.object({
    kind: z.literal("version"),
    version: z.number().int().positive(),
    hash: z.string(),
    /** The label the caller asked for, kept for audit. Recovery never follows it. */
    label: z.string().optional(),
  }),
])
export type Target = z.infer<typeof Target>

/** A delegation target resolved together with the run: the published version `parentID` delegates to. */
export const Dependency = z.object({
  parentID: z.string(),
  agentID: z.string(),
  version: z.number().int().positive(),
  hash: z.string(),
  /** The model name it was to run with, when it is delegated to later. */
  model: z.string(),
  pins: z.array(Toolbox.ToolPin).optional(),
  parts: z.array(PartPin).optional(),
})
export type Dependency = z.infer<typeof Dependency>

/**
 * The routing choice a run was accepted with. It names the rule, never the user attributes or input values that
 * matched it; the selected prompt versions are among the run's `parts`.
 */
export const Route = z.object({
  /** The matched rule's ID; null for the default choice. */
  rule: z.string().nullable(),
  /** Hash of the routing rules and selections this was chosen from. */
  revision: z.string(),
  /** The approved model profile selected, if the choice names one. */
  profile: z.string().optional(),
})
export type Route = z.infer<typeof Route>

/**
 * The configuration a run was accepted with, written once when the run is created. With the run's `pins` and `parts` it
 * holds identities, digests and limits only: never definitions, credentials or live handles. Access is not captured;
 * it is checked when it is used.
 */
export const Snapshot = z.object({
  target: Target,
  limits: z.object({
    maxSteps: z.number().int().positive(),
    maxTokens: z.number().optional(),
    maxCost: z.number().optional(),
  }),
  dependencies: z.array(Dependency).optional(),
  route: Route.optional(),
})
export type Snapshot = z.infer<typeof Snapshot>

/**
 * Where one write stands. `requested`, `authorized` and `dispatched` are stored before anything is sent. `succeeded`
 * and `failed` are what the answer said; `unknown` means it may have happened. `not_sent` certainly did not.
 */
export const WriteState = z.enum([
  "requested",
  "authorized",
  "dispatched",
  "succeeded",
  "failed",
  "unknown",
  "not_sent",
])
export type WriteState = z.infer<typeof WriteState>

/** What was later learned about a write whose outcome was unknown. The original outcome is kept beside it. */
export const Reconciliation = z.object({
  outcome: z.enum(["applied", "not_applied"]),
  /** `lookup` is the service's own answer; `person` is a reviewer's statement. */
  source: z.enum(["lookup", "person"]),
  /** The evidence: what the service or the reviewer identifies the created thing by. */
  reference: z.string().optional(),
  url: z.string().optional(),
  /** The user who reviewed it. */
  by: z.string().optional(),
  at: z.string(),
})
export type Reconciliation = z.infer<typeof Reconciliation>

/** One logical write of a run: a call that may change something, bound to the intent that was approved. */
export const Write = z.object({
  /** The effect ID, also sent as the idempotency key where the service takes one. */
  id: z.string(),
  runID: z.string(),
  step: z.number().int(),
  callID: z.string(),
  tool: z.string(),
  /** Canonical JSON of the screened arguments: known secrets read `***`. */
  arguments: z.string(),
  /** True when the tool declares that sending it again has the same effect, so identical calls are not held back. */
  repeatable: z.boolean(),
  state: WriteState,
  /** The screened start of the error, when there was one. */
  detail: z.string().optional(),
  reconciliation: Reconciliation.optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type Write = z.infer<typeof Write>

export const ReviewInput = z
  .object({
    outcome: z.enum(["applied", "not_applied"]),
    reference: z.string().trim().min(1).max(500).optional(),
    url: z
      .url({ protocol: /^https?$/ })
      .max(2000)
      .optional(),
  })
  .refine((input) => input.outcome === "not_applied" || input.reference !== undefined, {
    path: ["reference"],
    message: "Say which record shows it was applied",
  })
export type ReviewInput = z.infer<typeof ReviewInput>

/** A run as stored: what was asked, and its outcome once it has one. */
export const Info = z.object({
  id: z.string(),
  task: z.string(),
  /** The declared input values the run started with, when it passed any. */
  inputs: z.record(z.string(), z.unknown()).optional(),
  /** Session workspace files sent with the task, when there were any. Absent on runs stored before it was recorded. */
  attachments: z.array(z.string()).optional(),
  /** The agent that ran it. Survives renames. */
  agentID: z.string(),
  /** The agent's name when the run started, for display. */
  agent: z.string(),
  model: z.string(),
  /** Set when another run delegated this one (a subagent run). */
  parentRunID: z.string().nullable(),
  sessionID: z.string().nullable(),
  /**
   * The signed-in user who started it; a subagent run carries its parent's. Only that user or an admin may answer its
   * approvals or cancel it. Absent on runs stored before this was recorded, which only admins may act on.
   */
  userID: z.string().optional(),
  /** The agent principal that acted. Absent on runs stored before agents had their own account, and when the agent acts as the person. */
  principalID: z.string().optional(),
  /** The trigger that started this run, used to enforce per-trigger concurrency limits. */
  triggerID: z.string().optional(),
  /**
   * Server-set origin of the run, inherited by subagent runs. Absent on runs stored before origins were recorded,
   * which keep the interactive wait behavior.
   */
  origin: Origin.optional(),
  /** The bound integration caller and request identity that started it. Its writes hold each other back across runs. */
  request: z.object({ caller: z.string(), id: z.string() }).optional(),
  /** Tool definitions the run resolved, kept so recovery can recompile them. */
  pins: z.array(Toolbox.ToolPin).optional(),
  /** The agent, skills, prompts and policies the run resolved, with their exact versions and hashes. */
  parts: z.array(PartPin).optional(),
  /** Absent on runs stored before it was recorded, and for agents from a registry that does not version them. */
  snapshot: Snapshot.optional(),
  status: z.union([z.literal("running"), Status]),
  /** Absent while running and on runs stored before it was recorded. A reason this client does not know reads as absent. */
  stopReason: StopReason.optional().catch(undefined),
  createdAt: z.string(),
  finishedAt: z.string().nullable(),
  answer: z.string().nullable(),
  /** The validated structured result when the agent declares `io.output.schema`. */
  output: z.unknown().optional(),
  /** Source passages the run's knowledge tools returned, oldest first, without duplicates. */
  citations: z.array(Knowledge.Citation).optional(),
  /** Run-level warnings, such as a required declared output file that was still missing at the end. */
  warnings: z.array(z.string()).optional(),
  presentation: Presentation.Optional,
  steps: z.number().int(),
  toolCalls: z.number().int(),
  toolErrors: z.number().int(),
  usage: TokenUsage.Info,
})
export type Info = z.infer<typeof Info>

/** Filters and cursor for the run list, newest first. String fields are URL query values. */
export const ListQuery = z.object({
  /** `nextCursor` of the page before: only runs older than it are listed. */
  cursor: z
    .string()
    .max(200)
    .regex(/^[\w-]+$/, "Use the nextCursor of the page before")
    .optional(),
  /** 50 when left out. */
  limit: z.coerce.number().int().min(1).max(100).optional(),
  agentID: z.string().min(1).max(200).optional(),
  status: z.union([z.literal("running"), Status]).optional(),
  /** Leaves delegated (subagent) runs out. */
  topLevel: z.enum(["true"]).optional(),
  /** Only runs that belong to no session. */
  sessionless: z.enum(["true"]).optional(),
  workspaceID: z.string().optional(),
})
export type ListQuery = z.infer<typeof ListQuery>

/** One page of runs. `nextCursor` is null on the last page. */
export const Page = z.object({ items: z.array(Info), nextCursor: z.string().nullable() })
export type Page = z.infer<typeof Page>
