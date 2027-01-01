export * as ProjectClient from "./project"

import type { z } from "zod"

import { Api } from "../api"
import { ClientTransport } from "./transport"

export function create({ send, read }: ClientTransport.Transport) {
  const routes = Api.routes.project
  return {
    list: async () => read(await send(routes.list), routes.list.response),
    create: async (input: z.input<typeof routes.create.body>) =>
      read(await send(routes.create, { body: input }), routes.create.response),
    get: async (projectID: string) => read(await send(routes.get, { params: { projectID } }), routes.get.response),
    update: async (projectID: string, input: z.input<typeof routes.update.body>) =>
      read(await send(routes.update, { params: { projectID }, body: input }), routes.update.response),
    close: async (projectID: string) =>
      read(await send(routes.close, { params: { projectID } }), routes.close.response),
    addMember: async (projectID: string, input: z.input<typeof routes.addMember.body>) =>
      read(await send(routes.addMember, { params: { projectID }, body: input }), routes.addMember.response),
    removeMember: async (projectID: string, userID: string) =>
      void (await send(routes.removeMember, { params: { projectID, userID } })),
    conversations: async (projectID: string) =>
      read(await send(routes.conversations, { params: { projectID } }), routes.conversations.response),
    startConversation: async (projectID: string, input: z.input<typeof routes.startConversation.body>) =>
      read(
        await send(routes.startConversation, { params: { projectID }, body: input }),
        routes.startConversation.response,
      ),
    files: async (projectID: string) =>
      read(await send(routes.files, { params: { projectID } }), routes.files.response),
  }
}
