export * as Run from "./run"

import { z } from "zod"

import { AgentSpec } from "./agent-spec"
import { Presentation } from "./presentation"
import { TokenUsage } from "./token-usage"
import { Toolbox } from "./toolbox"

/**
 * How a run ended. `interrupted` means its process died before it finished. `looped` means the model
 * repeated the same tool calls until the loop guard stopped it.
 */
export const Status = z.enum([
  "completed",
  "max_steps",
  "looped",
  "budget_exceeded",
  "aborted",
  "failed",
  "interrupted",
])
export type Status = z.infer<typeof Status>

export const CreateInput = z
  .object({
    task: z.string().trim().min(1, "Describe a task"),
    /** The ID of the agent that runs the task. The server's default agent when left out. */
    agentID: z.string().min(1).optional(),
    /** Resolve the agent through this label when starting a run; `production` by default. */
    label: AgentSpec.Label.optional(),
    /** Run this exact agent version instead of following a label. */
    version: z.number().int().positive().optional(),
    /** Run the stored agent draft instead of a published version (Studio Test). */
    draft: z.boolean().optional(),
    /** Continue this session: the run starts from the session's history and uses the session's agent. */
    sessionID: z.string().min(1).optional(),
    /** Artifact IDs uploaded into the session workspace, sent to the model as image and file content parts. */
    attachments: z.array(z.string().trim().min(1)).max(20).optional(),
  })
  .superRefine((input, ctx) => {
    if (input.label !== undefined && input.version !== undefined)
      ctx.addIssue({ code: "custom", path: ["version"], message: "Use a label or a version, not both" })
    if (input.draft === true && input.label !== undefined)
      ctx.addIssue({ code: "custom", path: ["draft"], message: "Use a draft or a label, not both" })
    if (input.draft === true && input.version !== undefined)
      ctx.addIssue({ code: "custom", path: ["draft"], message: "Use a draft or a version, not both" })
  })
export type CreateInput = z.infer<typeof CreateInput>

/**
 * One resolved part the run used: the agent, a skill, a prompt block or a policy. The exact version and content hash
 * are recorded so a later promotion cannot change what a paused run recompiles.
 */
export const PartPin = z.object({
  kind: z.enum(["agent", "skill", "prompt", "policy"]),
  id: z.string(),
  version: z.number().int().positive(),
  /** The label it was resolved through, if any. */
  label: z.string().optional(),
  hash: z.string(),
})
export type PartPin = z.infer<typeof PartPin>

/** A run as stored: what was asked, and its outcome once it has one. */
export const Info = z.object({
  id: z.string(),
  task: z.string(),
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
  /** Tool definitions the run resolved, kept so recovery can recompile them. */
  pins: z.array(Toolbox.ToolPin).optional(),
  /** The agent, skills, prompts and policies the run resolved, with their exact versions and hashes. */
  parts: z.array(PartPin).optional(),
  status: z.union([z.literal("running"), Status]),
  createdAt: z.string(),
  finishedAt: z.string().nullable(),
  answer: z.string().nullable(),
  presentation: Presentation.Optional,
  steps: z.number().int(),
  toolCalls: z.number().int(),
  toolErrors: z.number().int(),
  usage: TokenUsage.Info,
})
export type Info = z.infer<typeof Info>
