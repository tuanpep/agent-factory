export * as Scim from "./scim"

import { z } from "zod"

import { Id } from "./id"
import { Workspace } from "./workspace"

/** The directory credential starts with this, so it is never mistaken for another credential. */
export const TOKEN_PREFIX = "xone_scim_"
/** The base address an admin gives the directory, after the site's address. */
export const BASE_PATH = "/api/scim/v2"

export const USER_SCHEMA = "urn:ietf:params:scim:schemas:core:2.0:User"
export const GROUP_SCHEMA = "urn:ietf:params:scim:schemas:core:2.0:Group"
export const LIST_SCHEMA = "urn:ietf:params:scim:api:messages:2.0:ListResponse"
export const ERROR_SCHEMA = "urn:ietf:params:scim:api:messages:2.0:Error"

const Text = z.string().trim().max(320)

/** SCIM clients send attributes we do not keep; they are dropped, not refused. */
export const UserBody = z.object({
  userName: Text.min(1),
  externalId: Text.nullish(),
  displayName: Text.nullish(),
  name: z.object({ givenName: Text.nullish(), familyName: Text.nullish(), formatted: Text.nullish() }).nullish(),
  emails: z
    .array(z.object({ value: Text, type: Text.nullish(), primary: z.union([z.boolean(), z.string()]).nullish() }))
    .nullish(),
  roles: z.array(z.union([z.string(), z.object({ value: Text.nullish() })])).nullish(),
  /** Entra sends booleans as `"True"` and `"False"` in places. */
  active: z.union([z.boolean(), z.string()]).nullish(),
})
export type UserBody = z.infer<typeof UserBody>

export const GroupBody = z.object({
  displayName: Text.min(1),
  externalId: Text.nullish(),
  members: z.array(z.object({ value: z.string() })).nullish(),
})
export type GroupBody = z.infer<typeof GroupBody>

export const PatchBody = z.object({
  Operations: z
    .array(z.object({ op: z.string(), path: z.string().nullish(), value: z.unknown().optional() }))
    .min(1)
    .max(1000),
})
export type PatchBody = z.infer<typeof PatchBody>

export const Planned = z.object({
  key: z.string(),
  action: z.enum(["create", "link", "update", "disable", "enable", "remove", "group"]),
  name: z.string(),
  userID: z.string().optional(),
  agents: z.array(
    z.object({
      agentID: z.string(),
      name: z.string(),
      outcome: z.enum(["moves", "pauses"]),
      owner: z.string().optional(),
    }),
  ),
  at: z.string(),
})
export type Planned = z.infer<typeof Planned>

export const Group = z.object({
  id: z.string(),
  displayName: z.string(),
  members: z.number().int().nonnegative(),
  teamID: Id.Team.optional(),
  role: Workspace.Role.optional(),
})
export type Group = z.infer<typeof Group>

export const Status = z.object({
  credential: z.object({ createdAt: z.string(), lastUsedAt: z.string().optional() }).optional(),
  /** How many accounts the directory manages. */
  users: z.number().int().nonnegative(),
  groups: z.array(Group),
  /** What a dry run held back, for the admin to read before turning it off. */
  planned: z.array(Planned),
  teams: z.array(z.object({ id: Id.Team, name: z.string() })),
})
export type Status = z.infer<typeof Status>

/** The secret is shown once. */
export const CredentialCreated = z.object({ token: z.string() })
export type CredentialCreated = z.infer<typeof CredentialCreated>

/** Connects a directory group to a team and the workspace role its members get. Null disconnects it. */
export const Mapping = z.object({ mapping: z.object({ teamID: Id.Team, role: Workspace.Role }).nullable() })
export type Mapping = z.infer<typeof Mapping>
