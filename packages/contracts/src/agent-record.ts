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
  scope: Scope,
  state: State,
  ownerID: Id.User.nullable(),
  backupOwnerID: Id.User.nullable(),
  teamID: Id.Team.nullable(),
  purpose: z.string(),
  riskTier: RiskTier.nullable(),
  actsAs: ActsAs,
  principalID: Id.User.nullable(),
  ownerConfirmedAt: z.string().nullable(),
  lastReviewedAt: z.string().nullable(),
  reviewDue: z.string().nullable(),
  lastUsedAt: z.string().nullable(),
  revision: z.number().int().positive(),
})
export type Info = z.infer<typeof Info>
