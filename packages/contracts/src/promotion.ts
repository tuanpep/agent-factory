export * as Promotion from "./promotion"

import { z } from "zod"

import { AgentRecord } from "./agent-record"
import { AgentSpec } from "./agent-spec"
import { AgentTest } from "./agent-test"
import { Id } from "./id"

/** Where a promotion stands. `changes` waits for the builder or the creator; the other two decisions are final. */
export const State = z.enum(["pending", "changes", "approved", "rejected", "withdrawn"])
export type State = z.infer<typeof State>

export const Audience = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("team"), teamID: Id.Team }),
  z.strictObject({ kind: z.literal("company") }),
])
export type Audience = z.infer<typeof Audience>

/** Something personal found in the candidate. It is removed unless the creator confirms it should stay. */
export const Flag = z.object({
  id: z.string().min(1),
  kind: z.enum(["name", "email", "secret", "personal"]),
  field: z.string().min(1),
  /** The text found. Only its creator reads it. */
  excerpt: z.string().optional(),
  kept: z.boolean(),
})
export type Flag = z.infer<typeof Flag>

/** What stays behind when the agent is shared. */
export const Dropped = z.object({
  kind: z.enum(["conversations", "memory", "connections", "knowledge", "toolbox", "schedules", "tests", "versions"]),
  /** What exactly, where it can be named without revealing anything private. */
  detail: z.string().optional(),
})
export type Dropped = z.infer<typeof Dropped>

export const Budget = z.strictObject({
  daily: z.number().nonnegative().optional(),
  monthly: z.number().nonnegative().optional(),
})
export type Budget = z.infer<typeof Budget>

/** One chat the creator picked to become a test case. `task` replaces its first message, to clean it. */
export const Example = z.strictObject({
  sessionID: z.string().min(1),
  name: z.string().trim().min(1).max(120).optional(),
  task: z.string().trim().min(1).max(4000).optional(),
})
export type Example = z.infer<typeof Example>

/** Something the agent can do, and whether doing it only reads or changes things. */
export const Ability = z.object({ name: z.string(), kind: z.enum(["read", "write", "destructive"]) })
export type Ability = z.infer<typeof Ability>

/** What the creator proposes. */
export const RequestInput = z.strictObject({
  audience: Audience,
  ownerID: Id.User,
  backupOwnerID: Id.User.nullable().default(null),
  name: AgentSpec.Name,
  purpose: z.string().trim().min(1).max(500),
  examples: z.array(Example).max(20).default([]),
  /** Flags the creator confirms may stay. Every other one is removed. */
  keep: z.array(z.string()).max(500).default([]),
  /** The `digest` of the preview the creator confirmed. Sending refuses when the agent or a chat changed since. */
  digest: z.string().optional(),
})
export type RequestInput = z.input<typeof RequestInput>

/** The cleaned version that would be shared. */
export const Candidate = z.object({
  spec: AgentSpec.Info,
  cases: z.array(AgentTest.CaseInput),
  riskTier: AgentRecord.RiskTier.nullable(),
  budget: Budget.nullable(),
})
export type Candidate = z.infer<typeof Candidate>

export const Preview = z.object({
  candidate: Candidate,
  dropped: z.array(Dropped),
  flags: z.array(Flag),
  /** What the new audience will not have access to. */
  warnings: z.array(z.string()),
  /** What the candidate can read and change. */
  abilities: z.array(Ability),
})
export type Preview = z.infer<typeof Preview>

/** What the creator confirms before sending. */
export const Confirmation = Preview.extend({ digest: z.string() })
export type Confirmation = z.infer<typeof Confirmation>

/** A builder's change to a submitted candidate. Fields left out stay as they are. */
export const UpdateInput = z.strictObject({
  expectedRevision: z.number().int().positive(),
  prompt: z.string().max(100_000).optional(),
  description: z.string().max(2000).optional(),
  tools: AgentSpec.Info.shape.tools.optional(),
  cases: z.array(AgentTest.CaseInput).max(50).optional(),
  riskTier: AgentRecord.RiskTier.optional(),
  budget: Budget.nullable().optional(),
})
export type UpdateInput = z.infer<typeof UpdateInput>

export const TestInput = z.strictObject({ model: AgentTest.Model.default("agent") })
export type TestInput = z.input<typeof TestInput>

export const DecisionInput = z.strictObject({
  decision: z.enum(["approve", "changes", "reject"]),
  /** The revision the approver looked at. A later change refuses the decision. */
  expectedRevision: z.number().int().positive(),
  note: z.string().trim().max(500).optional(),
  name: AgentSpec.Name.optional(),
  ownerID: Id.User.optional(),
  backupOwnerID: Id.User.nullable().optional(),
  riskTier: AgentRecord.RiskTier.optional(),
  budget: Budget.nullable().optional(),
  reviewDue: z.string().datetime().nullable().optional(),
})
export type DecisionInput = z.infer<typeof DecisionInput>

export const CaseResult = z.object({ name: z.string(), status: z.string(), detail: z.string().optional() })
export type CaseResult = z.infer<typeof CaseResult>

/** Test results, which hold only for the revision they ran on. */
export const Results = z.object({
  revision: z.number().int().positive(),
  at: z.string(),
  cases: z.array(CaseResult),
})
export type Results = z.infer<typeof Results>

export const Contribution = z.object({
  userID: Id.User,
  name: z.string(),
  at: z.string(),
  /** The candidate fields changed. */
  fields: z.array(z.string()),
})
export type Contribution = z.infer<typeof Contribution>

export const Info = Preview.extend({
  id: z.string(),
  agentID: Id.Agent,
  creatorID: Id.User,
  creatorName: z.string(),
  state: State,
  revision: z.number().int().positive(),
  audience: Audience,
  ownerID: Id.User,
  backupOwnerID: Id.User.nullable(),
  name: z.string(),
  purpose: z.string(),
  contributions: z.array(Contribution),
  ownerName: z.string(),
  backupOwnerName: z.string().nullable(),
  results: Results.nullable(),
  /** True when the results ran on the current revision and every case passed. */
  ready: z.boolean(),
  note: z.string().nullable(),
  reviewerID: Id.User.nullable(),
  /** Why the caller may not decide, when they may not. */
  blocked: z.enum(["contributor", "duty"]).optional(),
  createdAt: z.string(),
  decidedAt: z.string().nullable(),
})
export type Info = z.infer<typeof Info>
