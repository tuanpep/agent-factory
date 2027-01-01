export * as AgentRecord from "./agent-record"

import { z } from "zod"

import { Id } from "./id"

/** Who the agent serves. Existing agents map to company until personal and team agents exist. */
export const Scope = z.enum(["personal", "team", "company"])
export type Scope = z.infer<typeof Scope>

/** Live status of the agent. A version waiting for approval is an open approval, not a state. */
export const State = z.enum(["configuring", "probation", "active", "paused", "suspended", "offboarding", "offboarded"])
export type State = z.infer<typeof State>

/** Whose access a call uses. Existing agents stay on the person until an owner switches them. */
export const ActsAs = z.enum(["user", "agent"])
export type ActsAs = z.infer<typeof ActsAs>

/** The three named tiers. Empty until an admin sets one. */
export const RiskTier = z.enum(["read-only", "assisted", "sensitive"])
export type RiskTier = z.infer<typeof RiskTier>

/** Governance fields stored beside the versioned definition, keyed by the agent ID. */
export const Info = z.object({
  agentID: Id.Agent,
  /** Only on personal agents in the admin registry, which cannot read them from the agent list. */
  name: z.string().optional(),
  scope: Scope,
  state: State,
  ownerID: Id.User.nullable(),
  backupOwnerID: Id.User.nullable(),
  teamID: Id.Team.nullable(),
  purpose: z.string(),
  riskTier: RiskTier.nullable(),
  /** The tier runs use. A tighter tier applies at once; a looser one waits for the next release. */
  liveTier: RiskTier.nullable().default(null),
  actsAs: ActsAs,
  principalID: Id.User.nullable(),
  ownerConfirmedAt: z.string().nullable(),
  lastReviewedAt: z.string().nullable(),
  reviewDue: z.string().nullable(),
  lastUsedAt: z.string().nullable(),
  /** Private reason for a pause, suspension or shutdown. Run callers are told only that the agent is unavailable. */
  statusReason: z.string().nullable().default(null),
  /**
   * Whether people without a grant may see this agent in the directory. Default is false, so a hidden agent never
   * appears. Seeing it does not let them run it.
   */
  listed: z.boolean().default(false),
  /** A personal agent saved only to be tried, not kept yet. */
  trial: z.boolean().default(false),
  /** Whether the agent is offered on the MCP endpoint. An admin may switch it off. */
  mcp: z.boolean().default(true),
  /** A planned hand-over: who takes the agent over, and from when. Also preferred over the backup if the owner leaves. */
  successorID: Id.User.nullable().default(null),
  handOverAt: z.string().nullable().default(null),
  /** Since when the agent has had no active owner. The platform names one after `governance.ownerDeadlineDays`. */
  ownerlessSince: z.string().nullable().default(null),
  /** Whether the agent is offered on the A2A endpoint. An admin may switch it off. */
  a2a: z.boolean().default(true),
  revision: z.number().int().positive(),
})
export type Info = z.infer<typeof Info>

/** Owner, backup and purpose sent when a shared agent is created. */
export const CreateFields = z.object({
  ownerID: Id.User.optional(),
  backupOwnerID: Id.User.nullable().optional(),
  purpose: z.string().trim().max(500).optional(),
})
export type CreateFields = z.infer<typeof CreateFields>

/** Replace owner, backup or purpose. `expectedRevision` stops two editors from overwriting each other. */
export const UpdateInput = z
  .object({
    ownerID: Id.User.optional(),
    backupOwnerID: Id.User.nullable().optional(),
    purpose: z.string().trim().max(500).optional(),
    listed: z.boolean().optional(),
    expectedRevision: z.number().int().positive(),
  })
  .refine(
    (input) =>
      input.ownerID !== undefined ||
      input.backupOwnerID !== undefined ||
      input.purpose !== undefined ||
      input.listed !== undefined,
    {
      message: "Change the owner, backup, purpose or directory listing",
    },
  )
export type UpdateInput = z.infer<typeof UpdateInput>

/** Confirm the current owner, optionally naming a new one in the same step. */
export const ConfirmInput = z.object({
  expectedRevision: z.number().int().positive(),
  ownerID: Id.User.optional(),
})
export type ConfirmInput = z.infer<typeof ConfirmInput>

/** Switch whose access the agent uses. Switching to the agent creates its principal the first time. */
export const ActsAsInput = z.object({
  actsAs: ActsAs,
  expectedRevision: z.number().int().positive(),
})
export type ActsAsInput = z.infer<typeof ActsAsInput>

/** Why an agent is being paused, resumed, suspended, lifted or shut down. */
export const LifecycleInput = z.object({
  reason: z.string().trim().min(1).max(500),
  expectedRevision: z.number().int().positive(),
})
export type LifecycleInput = z.infer<typeof LifecycleInput>

/** Plan who takes over and when, ahead of time. A null `successorID` cancels the plan. */
export const HandOverInput = z
  .object({
    successorID: Id.User.nullable(),
    at: z.iso.datetime().optional(),
    expectedRevision: z.number().int().positive(),
  })
  .refine((input) => input.successorID === null || input.at !== undefined, {
    path: ["at"],
    message: "Say when the hand-over takes place",
  })
export type HandOverInput = z.infer<typeof HandOverInput>

/** Why an agent is shut down, and which agent takes over its schedules. Without one, they are switched off. */
export const ShutdownInput = LifecycleInput.extend({ successorAgentID: Id.Agent.optional() })
export type ShutdownInput = z.infer<typeof ShutdownInput>

/** Switch the MCP or A2A endpoint of one agent on or off. Admins only. */
export const ExposureInput = z
  .object({
    mcp: z.boolean().optional(),
    a2a: z.boolean().optional(),
    expectedRevision: z.number().int().positive(),
  })
  .refine((input) => input.mcp !== undefined || input.a2a !== undefined, { message: "Change MCP or A2A" })
export type ExposureInput = z.infer<typeof ExposureInput>

/** Admin sets the tier. Tightening applies at once; loosening waits for the next release. */
export const TierInput = z.object({
  riskTier: RiskTier,
  expectedRevision: z.number().int().positive(),
})
export type TierInput = z.infer<typeof TierInput>

/** One agent whose calls would change if its tier and the launch write rule were enforced. */
export const TierReport = z.object({
  agentID: Id.Agent,
  name: z.string(),
  riskTier: RiskTier.nullable(),
  liveTier: RiskTier.nullable(),
  proposed: RiskTier,
  pendingRelease: z.boolean(),
  changes: z.array(
    z.object({
      tool: z.string(),
      from: z.enum(["allow", "ask", "deny"]),
      to: z.enum(["allow", "ask", "deny"]),
    }),
  ),
})
export type TierReport = z.infer<typeof TierReport>

/** An active person who may own an agent. */
export const Person = z.object({
  id: Id.User,
  name: z.string(),
})
export type Person = z.infer<typeof Person>
