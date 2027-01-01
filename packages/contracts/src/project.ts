export * as Project from "./project"

import { z } from "zod"

import { Id } from "./id"
import { Session } from "./session"

/**
 * A shared space for one piece of work. A conversation started in a project belongs to it: its members read it and the
 * files in it, and only the person who started it, while still a member, adds to it. A conversation never moves into a
 * project, so a private one stays private.
 */

/** `owner` adds and removes members, changes the project and closes it. */
export const Role = z.enum(["owner", "member"])
export type Role = z.infer<typeof Role>

const Fields = {
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(1000),
  /** Agents suggested for this work. Listing one gives nobody the right to use it. */
  agentIDs: z.array(Id.Agent).max(50),
}

export const CreateInput = z.object({
  name: Fields.name,
  description: Fields.description.default(""),
  agentIDs: Fields.agentIDs.default([]),
})
export type CreateInput = z.input<typeof CreateInput>

export const UpdateInput = z.object({
  name: Fields.name.optional(),
  description: Fields.description.optional(),
  agentIDs: Fields.agentIDs.optional(),
})
export type UpdateInput = z.infer<typeof UpdateInput>

export const Info = z.object({
  id: Id.Project,
  name: z.string(),
  description: z.string(),
  agentIDs: z.array(z.string()),
  workspaceID: z.string().optional(),
  createdBy: Id.User,
  createdAt: z.string(),
  /** A closed project can still be read by its members; nothing in it changes. */
  closedAt: z.string().nullable(),
})
export type Info = z.infer<typeof Info>

export const Member = z.object({
  userID: Id.User,
  name: z.string(),
  email: z.string(),
  role: Role,
  addedAt: z.string(),
})
export type Member = z.infer<typeof Member>

export const Detail = Info.extend({ role: Role.optional(), members: z.array(Member) })
export type Detail = z.infer<typeof Detail>

/** People are named by the email they sign in with, so nobody has to browse the directory. */
export const MemberInput = z.object({ email: z.email(), role: Role.default("member") })
export type MemberInput = z.input<typeof MemberInput>

export const ConversationInput = z.object({ agentID: Id.Agent })
export type ConversationInput = z.infer<typeof ConversationInput>

export const Conversation = Session.Info.extend({ startedBy: z.string() })
export type Conversation = z.infer<typeof Conversation>

export const File = z.object({
  id: z.string(),
  filename: z.string(),
  runID: z.string(),
  sessionID: z.string(),
})
export type File = z.infer<typeof File>
