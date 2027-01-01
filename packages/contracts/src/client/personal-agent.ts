export * as PersonalAgentClient from "./personal-agent"

import type { z } from "zod"

import { Api } from "../api"
import { ClientTransport } from "./transport"

export function create({ send, read }: ClientTransport.Transport) {
  const routes = Api.routes.personalAgent
  return {
    personalAgent: {
      list: async () => read(await send(routes.list), routes.list.response),
      resources: async () => read(await send(routes.resources), routes.resources.response),
      suggest: async (input: z.input<typeof routes.suggest.body>) =>
        read(await send(routes.suggest, { body: input }), routes.suggest.response),
      create: async (input: z.input<typeof routes.create.body>) =>
        read(await send(routes.create, { body: input }), routes.create.response),
      get: async (agentID: string) => read(await send(routes.get, { params: { agentID } }), routes.get.response),
      update: async (agentID: string, input: z.input<typeof routes.update.body>) =>
        read(await send(routes.update, { params: { agentID }, body: input }), routes.update.response),
      remove: async (agentID: string) => void (await send(routes.remove, { params: { agentID } })),
      schedules: async (agentID: string) =>
        read(await send(routes.schedules, { params: { agentID } }), routes.schedules.response),
      createSchedule: async (agentID: string, input: z.input<typeof routes.createSchedule.body>) =>
        read(await send(routes.createSchedule, { params: { agentID }, body: input }), routes.createSchedule.response),
      updateSchedule: async (agentID: string, triggerID: string, input: z.input<typeof routes.updateSchedule.body>) =>
        read(
          await send(routes.updateSchedule, { params: { agentID, triggerID }, body: input }),
          routes.updateSchedule.response,
        ),
      removeSchedule: async (agentID: string, triggerID: string) =>
        void (await send(routes.removeSchedule, { params: { agentID, triggerID } })),
    },
  }
}
