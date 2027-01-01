export * as Workspace from "./workspace"

import { z } from "zod"

import { Auth } from "./auth"
import { Id } from "./id"
import { Secret } from "./secret"

/** Workspace role, lowest to highest. A higher role includes the rights of the roles below it. */
export const Role = z.enum(["viewer", "builder", "operator", "admin"])
export type Role = z.infer<typeof Role>

export const ROLE_RANK: Record<Role, number> = { viewer: 1, builder: 2, operator: 3, admin: 4 }

export const State = z.enum(["active", "archived"])
export type State = z.infer<typeof State>

const Slug = z
  .string()
  .trim()
  .regex(/^[a-z0-9][a-z0-9-]{0,39}$/, "Use a slug of lowercase letters, digits and -")

const Name = z.string().trim().min(1, "Use a workspace name").max(80, "Use a workspace name of at most 80 characters")

/** Optional overrides that may only narrow the install settings. */
export const SettingsSubset = z
  .object({
    defaultAgent: z.string().min(1).optional(),
    artifactRetentionDays: z.number().int().positive().optional(),
  })
  .strict()
export type SettingsSubset = z.infer<typeof SettingsSubset>

export const Info = z.object({
  id: Id.Workspace,
  slug: Slug,
  name: Name,
  state: State,
  settings: SettingsSubset.default({}),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type Info = z.infer<typeof Info>

export const CreateInput = z.object({
  name: Name,
  slug: Slug,
})
export type CreateInput = z.infer<typeof CreateInput>

export const UpdateInput = z.object({
  name: Name.optional(),
  settings: SettingsSubset.optional(),
})
export type UpdateInput = z.infer<typeof UpdateInput>

/** One workspace the signed-in account may enter, with the effective role. */
export const MembershipSummary = z.object({
  id: Id.Workspace,
  slug: Slug,
  name: Name,
  role: Role,
})
export type MembershipSummary = z.infer<typeof MembershipSummary>

export const Member = z.object({
  userID: Id.User,
  name: z.string(),
  email: z.string(),
  role: Role,
  /** Direct membership role, absent when the role comes only from a team grant. */
  directRole: Role.optional(),
})
export type Member = z.infer<typeof Member>

export const MemberInput = z.object({
  userID: Id.User,
  role: Role,
})
export type MemberInput = z.infer<typeof MemberInput>

export const MembersInput = z.object({
  members: z.array(MemberInput).max(500),
})
export type MembersInput = z.infer<typeof MembersInput>

export const InviteInput = z.object({
  email: z.string().min(1),
  name: z.string().min(1),
  role: Role.default("viewer"),
})
export type InviteInput = z.infer<typeof InviteInput>

export const InviteResult = z.object({
  user: Auth.User,
  membership: Member,
  /** Present when the invite created an account that still has to accept the link. */
  link: z.string().min(1).optional(),
  expiresAt: z.string().optional(),
})
export type InviteResult = z.infer<typeof InviteResult>

export const TeamRole = z.enum(["lead", "member"])
export type TeamRole = z.infer<typeof TeamRole>

export const Team = z.object({
  id: Id.Team,
  workspaceID: Id.Workspace,
  name: Name,
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type Team = z.infer<typeof Team>

export const TeamCreateInput = z.object({
  name: Name,
  /** Workspace role every current team member receives. */
  grant: Role.default("viewer"),
})
export type TeamCreateInput = z.infer<typeof TeamCreateInput>

export const TeamMember = z.object({
  userID: Id.User,
  name: z.string(),
  role: TeamRole,
  /** The company directory put them on the team, so they cannot be edited here. */
  directory: z.boolean().optional(),
})
export type TeamMember = z.infer<typeof TeamMember>

export const TeamDetail = Team.extend({
  grant: Role,
  members: z.array(TeamMember),
})
export type TeamDetail = z.infer<typeof TeamDetail>

export const TeamUpdateInput = z.object({
  name: Name.optional(),
  grant: Role.optional(),
  members: z
    .array(z.object({ userID: Id.User, role: TeamRole }))
    .max(500)
    .optional(),
})
export type TeamUpdateInput = z.infer<typeof TeamUpdateInput>

export const SecretMetadata = Secret.Metadata.extend({
  workspaceID: Id.Workspace,
})
export type SecretMetadata = z.infer<typeof SecretMetadata>

/** `GET /api/auth/me`: the account plus the workspaces it may enter. */
export const Me = Auth.User.extend({
  installRole: Auth.Role,
  workspaces: z.array(MembershipSummary),
  /** True while workspace isolation is on; the sites show workspace controls only then. */
  workspacesEnforced: z.boolean().optional(),
})
export type Me = z.infer<typeof Me>

export const ListQuery = z.object({
  workspaceID: Id.Workspace.optional(),
})
export type ListQuery = z.infer<typeof ListQuery>

/** The memberships a site offers in its controls. None while isolation is off, so such installs look as before. */
export function offered(user: Auth.User & Partial<Me>): MembershipSummary[] {
  return user.workspacesEnforced ? (user.workspaces ?? []) : []
}

/** Whether this account may create agents and registry items in the workspace it works in. */
export function canAuthor(user: Pick<Auth.User, "role">, role: Role | undefined): boolean {
  return user.role === "admin" || (role !== undefined && ROLE_RANK[role] >= ROLE_RANK.builder)
}

/**
 * Whether workspace roles let this account build in the stored workspace, or its only one. True while isolation is
 * off, where the ordinary owner and maintainer rules decide alone.
 */
export function mayBuild(user: Partial<Me> & Pick<Auth.User, "role">, stored: string | undefined): boolean {
  if (!user.workspacesEnforced || user.role === "admin") return true
  const workspaces = user.workspaces ?? []
  return canAuthor(user, (workspaces.find((item) => item.id === stored) ?? workspaces[0])?.role)
}

/** The workspace lists are limited to: the stored one while it is still offered, else the first. Only multi-workspace accounts name one. */
export function selection(workspaces: readonly MembershipSummary[], stored: string | undefined): string | undefined {
  if (workspaces.length <= 1) return undefined
  return (workspaces.find((item) => item.id === stored) ?? workspaces[0])?.id
}
