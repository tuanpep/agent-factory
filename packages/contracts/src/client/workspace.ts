export * as WorkspaceClient from "./workspace"

import type { z } from "zod"

import { Api } from "../api"
import { ClientTransport } from "./transport"

export function create({ send, read }: ClientTransport.Transport) {
  return {
    workspace: {
      list: async () => read(await send(Api.routes.workspace.list), Api.routes.workspace.list.response),
      create: async (input: z.input<typeof Api.routes.workspace.create.body>) =>
        read(await send(Api.routes.workspace.create, { body: input }), Api.routes.workspace.create.response),
      get: async (workspaceID: string) =>
        read(await send(Api.routes.workspace.get, { params: { workspaceID } }), Api.routes.workspace.get.response),
      update: async (workspaceID: string, input: z.input<typeof Api.routes.workspace.update.body>) =>
        read(
          await send(Api.routes.workspace.update, { params: { workspaceID }, body: input }),
          Api.routes.workspace.update.response,
        ),
      archive: async (workspaceID: string) =>
        read(
          await send(Api.routes.workspace.archive, { params: { workspaceID } }),
          Api.routes.workspace.archive.response,
        ),
      members: async (workspaceID: string) =>
        read(
          await send(Api.routes.workspace.members, { params: { workspaceID } }),
          Api.routes.workspace.members.response,
        ),
      setMembers: async (workspaceID: string, input: z.input<typeof Api.routes.workspace.setMembers.body>) =>
        read(
          await send(Api.routes.workspace.setMembers, { params: { workspaceID }, body: input }),
          Api.routes.workspace.setMembers.response,
        ),
      invite: async (workspaceID: string, input: z.input<typeof Api.routes.workspace.invite.body>) =>
        read(
          await send(Api.routes.workspace.invite, { params: { workspaceID }, body: input }),
          Api.routes.workspace.invite.response,
        ),
      teams: async (workspaceID: string) =>
        read(await send(Api.routes.workspace.teams, { params: { workspaceID } }), Api.routes.workspace.teams.response),
      createTeam: async (workspaceID: string, input: z.input<typeof Api.routes.workspace.createTeam.body>) =>
        read(
          await send(Api.routes.workspace.createTeam, { params: { workspaceID }, body: input }),
          Api.routes.workspace.createTeam.response,
        ),
      secrets: async (workspaceID: string) =>
        read(
          await send(Api.routes.workspace.secrets, { params: { workspaceID } }),
          Api.routes.workspace.secrets.response,
        ),
      putSecret: async (
        workspaceID: string,
        name: string,
        input: z.input<typeof Api.routes.workspace.putSecret.body>,
      ) =>
        read(
          await send(Api.routes.workspace.putSecret, { params: { workspaceID, name }, body: input }),
          Api.routes.workspace.putSecret.response,
        ),
      removeSecret: async (workspaceID: string, name: string) =>
        void (await send(Api.routes.workspace.removeSecret, { params: { workspaceID, name } })),
    },
    team: {
      get: async (teamID: string) =>
        read(await send(Api.routes.team.get, { params: { teamID } }), Api.routes.team.get.response),
      update: async (teamID: string, input: z.input<typeof Api.routes.team.update.body>) =>
        read(await send(Api.routes.team.update, { params: { teamID }, body: input }), Api.routes.team.update.response),
    },
  }
}
