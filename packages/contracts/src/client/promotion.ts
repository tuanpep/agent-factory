export * as PromotionClient from "./promotion"

import type { z } from "zod"

import { Api } from "../api"
import { ClientTransport } from "./transport"

export function create({ send, read }: ClientTransport.Transport) {
  const routes = Api.routes.promotion
  const hiring = Api.routes.jobRequest
  return {
    promotion: {
      preview: async (agentID: string, input: z.input<typeof routes.preview.body>) =>
        read(await send(routes.preview, { params: { agentID }, body: input }), routes.preview.response),
      submit: async (agentID: string, input: z.input<typeof routes.submit.body>) =>
        read(await send(routes.submit, { params: { agentID }, body: input }), routes.submit.response),
      list: async () => read(await send(routes.list), routes.list.response),
      get: async (promotionID: string) =>
        read(await send(routes.get, { params: { promotionID } }), routes.get.response),
      update: async (promotionID: string, input: z.input<typeof routes.update.body>) =>
        read(await send(routes.update, { params: { promotionID }, body: input }), routes.update.response),
      test: async (promotionID: string, input: z.input<typeof routes.test.body> = {}) =>
        read(await send(routes.test, { params: { promotionID }, body: input }), routes.test.response),
      withdraw: async (promotionID: string) =>
        read(await send(routes.withdraw, { params: { promotionID } }), routes.withdraw.response),
      decide: async (promotionID: string, input: z.input<typeof routes.decide.body>) =>
        read(await send(routes.decide, { params: { promotionID }, body: input }), routes.decide.response),
    },
    jobRequest: {
      create: async (input: z.input<typeof hiring.create.body>) =>
        read(await send(hiring.create, { body: input }), hiring.create.response),
      list: async () => read(await send(hiring.list), hiring.list.response),
      get: async (requestID: string) => read(await send(hiring.get, { params: { requestID } }), hiring.get.response),
    },
  }
}
