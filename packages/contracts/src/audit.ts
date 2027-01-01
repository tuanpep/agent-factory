export * as Audit from "./audit"

import { z } from "zod"

import { Id } from "./id"
import { Registry } from "./registry"
import { Run } from "./run"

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
  /** Origin of the run that made the call; absent on legacy runs stored before origins were recorded. */
  origin: Run.Origin.optional(),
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
  /** Only include calls made by runs started from this origin. */
  origin: Run.OriginKind.optional(),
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
  "user.region_changed",
  "user.disabled",
  "user.deleted",
  "token.created",
  "token.revoked",
  "oauth.client_added",
  "oauth.client_removed",
  "oauth.granted",
  "oauth.denied",
  "oauth.revoked",
  "oauth.code_reused",
  "oauth.refresh_reused",
  "auth.rate_limited",
  "workspace.created",
  "workspace.archived",
  "workspace.member_added",
  "workspace.member_removed",
  "workspace.role_changed",
  "workspace.invite_created",
  "workspace.invite_accepted",
  "team.created",
  "team.member_added",
  "team.member_removed",
  "team.grant_changed",
  "team.measures_reviewed",
  "scim.credential_created",
  "scim.credential_revoked",
  "scim.user_created",
  "scim.user_linked",
  "scim.user_updated",
  "scim.user_removed",
  "scim.group_created",
  "scim.group_updated",
  "scim.group_removed",
  "scim.group_mapped",
  "scim.member_added",
  "scim.member_removed",
])
export type AuthType = z.infer<typeof AuthType>

export const AuthOutcome = z.enum(["ok", "error"])
export type AuthOutcome = z.infer<typeof AuthOutcome>

/**
 * One auth audit fact. Actor and subject are user IDs (null when unknown or system-initiated). Passwords, tokens and
 * their digests never enter this record.
 *
 * `oauth.granted`, `denied`, `revoked`, `code_reused` and `refresh_reused` come from the account log, which numbers its
 * own `seq`, so `type` and `seq` together identify a record. They carry no IP address or user agent.
 */
export const AuthRecord = z.object({
  seq: z.number().int().positive(),
  time: z.string(),
  type: AuthType,
  /** `directory` is the company directory acting through SCIM. */
  actor: z.union([Id.User, z.literal("directory")]).nullable(),
  /** A user, or the team or workspace a team or workspace fact is about. */
  subject: z.union([Id.User, Id.Team, Id.Workspace]).nullable(),
  ip: z.string().nullable(),
  userAgent: z.string().nullable(),
  outcome: AuthOutcome,
  reason: z.string().nullable(),
  /** MCP sign-in events only: the app, the connection (none on a denial) and the host it returns to. */
  clientID: z.string().optional(),
  grantID: z.string().optional(),
  host: z.string().optional(),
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
  override: z.boolean().optional(),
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

/** Configuration changes recorded in the append-only audit store. */
export const ConfigType = z.enum([
  "config.agent.created",
  "config.agent.updated",
  "config.agent.removed",
  "config.agent.published",
  "config.agent.promoted",
  "config.agent.approved",
  "config.agent.rejected",
  "config.agent.approval_refused",
  "config.toolbox.apps_changed",
  "config.toolbox.approved",
  "config.toolbox.rejected",
  "config.toolbox.approval_refused",
  "config.library.approved",
  "config.library.approval_refused",
  "config.agent.draft_saved",
  "config.agent.owner_changed",
  "config.agent.acts_as_changed",
  "config.agent.paused",
  "config.agent.resumed",
  "config.agent.suspended",
  "config.agent.lifted",
  "config.agent.shutdown",
  "config.agent.handover_planned",
  "config.agent.exposure_changed",
  "config.agent.tier_changed",
  "config.agent.probation_passed",
  "config.agent.autonomy_granted",
  "config.agent.autonomy_revoked",
  "config.agent.autonomy_revoked_reversals",
  "config.agent.action_reversed",
  "config.agent.access_granted",
  "config.agent.access_revoked",
  "config.agent.listed_changed",
  "config.agent.personal_opened",
  "config.personal_agents.changed",
  "config.agent.access_requested",
  "config.agent.access_approved",
  "config.agent.access_declined",
  "config.agent.promotion_requested",
  "config.agent.promotion_changed",
  "config.agent.promotion_changes_asked",
  "config.agent.promotion_approved",
  "config.agent.promotion_rejected",
  "config.agent.promotion_withdrawn",
  "config.agent.promotion_refused",
  "config.agent.hire_requested",
  "config.agent.hire_approved",
  "config.agent.hire_rejected",
  "config.trigger.created",
  "config.trigger.updated",
  "config.trigger.removed",
  "config.trigger.secret_rotated",
  "config.key.created",
  "config.key.revoked",
  "config.binding.created",
  "config.binding.revoked",
  "config.channel.created",
  "config.channel.disabled",
  "config.channel.enabled",
  "config.channel.sender_added",
  "config.channel.sender_removed",
  "config.project.created",
  "config.project.updated",
  "config.project.closed",
  "config.project.member_added",
  "config.project.member_removed",
  "config.provider.created",
  "config.provider.updated",
  "config.provider.removed",
  "config.settings.updated",
  "config.ceiling.updated",
  "config.secret.set",
  "config.secret.removed",
  "config.connection.created",
  "config.connection.updated",
  "config.connection.authorized",
  "config.connection.removed",
  "config.keyring.rewrapped",
  "config.external_agent.recorded",
  "config.external_agent.updated",
  "config.external_agent.removed",
  "config.run.write_settled",
  "config.processing.observed",
  "config.processing.refused",
  "config.sensitive.observed",
  "config.sensitive.redacted",
  "config.sensitive.refused",
  "config.retention.policy_saved",
  "config.retention.applied",
  "config.retention.deleted",
  "config.retention.held",
  "config.retention.hold_placed",
  "config.retention.hold_released",
  "config.retention.held_opened",
  "config.retention.replayed",
])
export type ConfigType = z.infer<typeof ConfigType>

/**
 * One configuration audit fact. Actor is the user ID (null when unknown or system-initiated); target identifies the
 * changed resource; version and hash identify the stored state. Secret values, prompts and other content never enter
 * this record.
 */
export const ConfigRecord = z.object({
  seq: z.number().int().positive(),
  time: z.string(),
  type: ConfigType,
  actor: Id.User.nullable(),
  target: z.string(),
  version: z.number().int().nonnegative().nullable(),
  hash: z.string().nullable(),
  /** Who built or changed the version an approval decision was about. */
  contributors: z.array(z.string()).optional(),
  /** The values before and after, for settings whose audit must show them. Never content or secrets. */
  change: z.object({ before: z.unknown(), after: z.unknown() }).optional(),
})
export type ConfigRecord = z.infer<typeof ConfigRecord>

export const ConfigExport = z.object({
  generatedAt: z.string(),
  items: z.array(ConfigRecord),
  truncated: z.boolean(),
})
export type ConfigExport = z.infer<typeof ConfigExport>

/** Filters for the configuration audit export. `actor` matches the user ID of the person who made the change. */
export const ConfigQuery = z.object({
  actor: z.string().min(1).optional(),
  type: ConfigType.optional(),
  target: z.string().min(1).optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(10000).optional(),
})
export type ConfigQuery = z.infer<typeof ConfigQuery>
