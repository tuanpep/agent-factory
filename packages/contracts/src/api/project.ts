export * as ProjectRoutes from "./project"

import { z } from "zod"

import { Project } from "../project"

export const project = {
  list: { method: "GET", path: "/api/projects", response: z.array(Project.Info) },
  create: { method: "POST", path: "/api/projects", body: Project.CreateInput, response: Project.Detail },
  get: { method: "GET", path: "/api/projects/:projectID", response: Project.Detail },
  update: { method: "PATCH", path: "/api/projects/:projectID", body: Project.UpdateInput, response: Project.Detail },
  close: { method: "POST", path: "/api/projects/:projectID/close", response: Project.Detail },
  addMember: {
    method: "POST",
    path: "/api/projects/:projectID/members",
    body: Project.MemberInput,
    response: Project.Detail,
  },
  /** An owner removes anyone; anyone removes themself, which is leaving. The last owner stays. */
  removeMember: { method: "DELETE", path: "/api/projects/:projectID/members/:userID" },
  conversations: {
    method: "GET",
    path: "/api/projects/:projectID/conversations",
    response: z.array(Project.Conversation),
  },
  startConversation: {
    method: "POST",
    path: "/api/projects/:projectID/conversations",
    body: Project.ConversationInput,
    response: Project.Conversation,
  },
  files: { method: "GET", path: "/api/projects/:projectID/files", response: z.array(Project.File) },
} as const
