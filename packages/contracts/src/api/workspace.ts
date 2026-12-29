export * as WorkspaceRoutes from "./workspace"

import { z } from "zod"

import { Secret } from "../secret"
import { Workspace } from "../workspace"

export const workspace = {
  list: { method: "GET", path: "/api/workspaces", response: z.array(Workspace.Info) },
  create: { method: "POST", path: "/api/workspaces", body: Workspace.CreateInput, response: Workspace.Info },
  get: { method: "GET", path: "/api/workspaces/:workspaceID", response: Workspace.Info },
  update: {
    method: "PATCH",
    path: "/api/workspaces/:workspaceID",
    body: Workspace.UpdateInput,
    response: Workspace.Info,
  },
  archive: { method: "POST", path: "/api/workspaces/:workspaceID/archive", response: Workspace.Info },
  members: { method: "GET", path: "/api/workspaces/:workspaceID/members", response: z.array(Workspace.Member) },
  setMembers: {
    method: "PUT",
    path: "/api/workspaces/:workspaceID/members",
    body: Workspace.MembersInput,
    response: z.array(Workspace.Member),
  },
  invite: {
    method: "POST",
    path: "/api/workspaces/:workspaceID/invites",
    body: Workspace.InviteInput,
    response: Workspace.InviteResult,
  },
  teams: { method: "GET", path: "/api/workspaces/:workspaceID/teams", response: z.array(Workspace.TeamDetail) },
  createTeam: {
    method: "POST",
    path: "/api/workspaces/:workspaceID/teams",
    body: Workspace.TeamCreateInput,
    response: Workspace.TeamDetail,
  },
  secrets: {
    method: "GET",
    path: "/api/workspaces/:workspaceID/secrets",
    response: z.array(Workspace.SecretMetadata),
  },
  putSecret: {
    method: "PUT",
    path: "/api/workspaces/:workspaceID/secrets/:name",
    body: Secret.PutInput,
    response: Workspace.SecretMetadata,
  },
  removeSecret: { method: "DELETE", path: "/api/workspaces/:workspaceID/secrets/:name" },
} as const

export const team = {
  get: { method: "GET", path: "/api/teams/:teamID", response: Workspace.TeamDetail },
  update: {
    method: "PATCH",
    path: "/api/teams/:teamID",
    body: Workspace.TeamUpdateInput,
    response: Workspace.TeamDetail,
  },
} as const
