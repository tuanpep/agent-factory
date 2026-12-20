export * as Audit from "./audit"

import { z } from "zod"

import { Id } from "./id"
import { Registry } from "./registry"

export const Approval = z.enum(["allowed", "denied", "rejected", "none"])
export type Approval = z.infer<typeof Approval>

/** One toolbox tool call from the audit trail. Never carries output, arguments or task text. */
export const Call = z.object({
  runID: z.string(),
  seq: z.number().int().positive(),
  time: z.string(),
  callID: z.string(),
  tool: z.string(),
  toolboxID: Id.Toolbox.optional(),
  toolboxVersion: z.number().int().positive().optional(),
  definitionHash: z.string().optional(),
  targets: z.array(z.string()),
  approval: Approval,
  outcome: z.enum(["ok", "error"]),
  durationMs: z.number(),
})
export type Call = z.infer<typeof Call>

export const Export = z.object({
  generatedAt: z.string(),
  items: z.array(Call),
  truncated: z.boolean(),
})
export type Export = z.infer<typeof Export>

/** Query values are URL strings; `limit` is coerced by Zod. */
export const Query = z.object({
  from: z.string().optional(),
  to: z.string().optional(),
  toolboxID: Id.Toolbox.optional(),
  runID: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(10000).optional(),
})
export type Query = z.infer<typeof Query>

/** Auth and account-security facts recorded in the append-only auth audit store. */
export const AuthType = z.enum([
  "auth.signed_in",
  "auth.sign_in_failed",
  "auth.signed_out",
  "auth.session_revoked",
  "auth.password_changed",
  "auth.password_reset_requested",
  "auth.invite_created",
  "auth.invite_accepted",
  "user.role_changed",
  "user.disabled",
  "token.created",
  "token.revoked",
  "auth.rate_limited",
])
export type AuthType = z.infer<typeof AuthType>

export const AuthOutcome = z.enum(["ok", "error"])
export type AuthOutcome = z.infer<typeof AuthOutcome>

/**
 * One auth audit fact. Actor and subject are user IDs (null when unknown or system-initiated). Passwords, tokens and
 * their digests never enter this record.
 */
export const AuthRecord = z.object({
  seq: z.number().int().positive(),
  time: z.string(),
  type: AuthType,
  actor: Id.User.nullable(),
  subject: Id.User.nullable(),
  ip: z.string().nullable(),
  userAgent: z.string().nullable(),
  outcome: AuthOutcome,
  reason: z.string().nullable(),
})
export type AuthRecord = z.infer<typeof AuthRecord>

export const AuthExport = z.object({
  generatedAt: z.string(),
  items: z.array(AuthRecord),
  truncated: z.boolean(),
})
export type AuthExport = z.infer<typeof AuthExport>

/** One registry release fact: a publish, label move (promotion or rollback) or deprecation. */
export const RegistryRelease = z.object({
  time: z.string(),
  actor: z.string(),
  itemID: z.string(),
  action: z.enum(["published", "promoted", "rolled_back", "deprecated"]),
  label: Registry.Label.optional(),
  from: z.number().int().positive().optional(),
  to: z.number().int().positive(),
  reason: z.string().optional(),
})
export type RegistryRelease = z.infer<typeof RegistryRelease>

/** Filters for the auth audit export. `user` matches either the actor or the subject user ID. */
export const AuthQuery = z.object({
  user: z.string().min(1).optional(),
  type: AuthType.optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(10000).optional(),
})
export type AuthQuery = z.infer<typeof AuthQuery>
