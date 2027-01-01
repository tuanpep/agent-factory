export * as Search from "./search"

import { z } from "zod"

import { Agent } from "./agent"
import { Id } from "./id"
import { Artifact } from "./artifact"
import { Session } from "./session"

export const Query = z.object({
  /** Matches session title or agent, agent name or description, and file name. */
  q: z.string().trim().min(1).max(200).optional(),
  /** Maximum results per group. */
  limit: z.coerce.number().int().min(1).max(50).optional(),
  workspaceID: Id.Workspace.optional(),
})
export type Query = z.infer<typeof Query>

export const File = Artifact.Info.extend({
  runID: z.string(),
  agent: z.string(),
})
export type File = z.infer<typeof File>

export const Result = z.object({
  conversations: z.array(Session.Info),
  agents: z.array(Agent.Summary),
  files: z.array(File),
})
export type Result = z.infer<typeof Result>
