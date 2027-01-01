export * as Retention from "./retention"

import { z } from "zod"

import { Id } from "./id"
import { Memory } from "./memory"

/** How long one class of data is kept, counted from its last change. Keeping it is a choice, never a silence. */
export const Period = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("days"), days: z.number().int().positive().max(36_500) }),
  z.object({ kind: z.literal("forever") }),
])
export type Period = z.infer<typeof Period>

/** Run records and audit hold no content and cannot be removed through the product, so this is their only choice. */
export const Kept = z.object({ kind: z.literal("forever") })

/** What may be remembered and for whom. These win over what a person or an agent chose. */
export const MemoryRules = z.object({
  allowed: z.boolean().default(true),
  kinds: z.array(Memory.Kind).default([...Memory.Kind.options]),
  /** Memory about a person, with or without an agent. */
  personal: z.boolean().default(true),
  /** An agent's memory shared by everyone who uses it. */
  shared: z.boolean().default(true),
  blockedAgentIDs: z.array(Id.Agent).max(500).default([]),
})
export type MemoryRules = z.infer<typeof MemoryRules>

export const DEFAULT_MEMORY_RULES: MemoryRules = MemoryRules.parse({})

/** The one retention policy. Every class has to be chosen; none has a default that deletes. */
export const Policy = z.object({
  /** Conversations with their runs and files, from the last activity. */
  chats: Period,
  /** Runs outside a conversation: API, triggers and schedules. */
  runs: Period,
  /** Uploaded and generated files. */
  files: Period,
  memory: Period,
  /** Agent test results and shared examples. */
  tests: Period,
  runRecords: Kept,
  audit: Kept,
  /** How long the operator keeps database and file backups, in which deleted content stays until they expire. */
  backupDays: z.number().int().nonnegative().max(36_500),
  memoryRules: MemoryRules.default(DEFAULT_MEMORY_RULES),
})
export type Policy = z.infer<typeof Policy>

export const Info = z.object({
  /** Null until an admin has chosen: nothing is deleted by this policy until then. */
  policy: Policy.nullable(),
  revision: z.number().int().nonnegative(),
  updatedAt: z.string().nullable(),
  updatedBy: z.string().nullable(),
  /** An older files age limit still deletes on its own until a policy is saved. */
  legacyFileDays: z.number().int().positive().nullable(),
})
export type Info = z.infer<typeof Info>

const Count = z.number().int().nonnegative()

export const Counts = z.object({
  chats: Count,
  runs: Count,
  files: Count,
  fileBytes: Count,
  memories: Count,
  tests: Count,
  /** Copies kept under a hold that has since been released. */
  heldCopies: Count,
})
export type Counts = z.infer<typeof Counts>

export const PreviewInput = z.strictObject({
  /** The policy to try; the saved one when absent. */
  policy: Policy.optional(),
})
export type PreviewInput = z.infer<typeof PreviewInput>

export const Preview = z.object({
  asOf: z.string(),
  /** Names exactly what would be deleted; applying refuses when that changed. */
  digest: z.string(),
  counts: Counts,
  /** What is due but stays because of a legal hold. */
  held: Count,
})
export type Preview = z.infer<typeof Preview>

export const ApplyInput = z.strictObject({
  policy: Policy.optional(),
  asOf: z.string(),
  digest: z.string(),
})
export type ApplyInput = z.infer<typeof ApplyInput>

export const Applied = z.object({ deletionID: z.string(), counts: Counts, held: Count })
export type Applied = z.infer<typeof Applied>

export const Target = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("all") }),
  z.object({ kind: z.literal("user"), id: Id.User }),
  z.object({ kind: z.literal("agent"), id: Id.Agent }),
  z.object({ kind: z.literal("session"), id: z.string().min(1).max(100) }),
])
export type Target = z.infer<typeof Target>

export const HoldInput = z.strictObject({ target: Target, reason: z.string().trim().min(1).max(500) })
export type HoldInput = z.infer<typeof HoldInput>

export const Hold = z.object({
  id: Id.Hold,
  target: Target,
  reason: z.string(),
  ownerID: z.string(),
  createdAt: z.string(),
  releasedAt: z.string().optional(),
  releasedBy: z.string().optional(),
})
export type Hold = z.infer<typeof Hold>

/** Something a person deleted that a hold kept. Only the owner of a covering hold reads it. */
export const HeldItem = z.object({
  id: Id.HeldItem,
  kind: z.enum(["chat", "memory", "test"]),
  sourceID: z.string(),
  userID: z.string().optional(),
  agentIDs: z.array(z.string()),
  sessionID: z.string().optional(),
  runIDs: z.array(z.string()),
  deletedBy: z.string().nullable(),
  deletedAt: z.string(),
  files: z.array(z.object({ id: z.string(), filename: z.string(), sizeBytes: Count })),
  content: z.unknown(),
})
export type HeldItem = z.infer<typeof HeldItem>

/** The memory rule in force, as Chat and Studio show it. */
export const MemoryRule = z.object({
  rules: MemoryRules,
  /** Null while no period was chosen. */
  period: Period.nullable(),
  /** Why memory is off for the asked agent, if it is. */
  off: z.enum(["rules", "agent_blocked", "period_not_set"]).optional(),
})
export type MemoryRule = z.infer<typeof MemoryRule>

export const MemoryRuleQuery = z.object({ agentID: Id.Agent.optional() })
export type MemoryRuleQuery = z.infer<typeof MemoryRuleQuery>
