export * as RetentionClient from "./retention"

import type { z } from "zod"

import { Api } from "../api"
import type { Retention } from "../retention"
import { ClientTransport } from "./transport"

export function create({ send, read }: ClientTransport.Transport) {
  const routes = Api.routes.retention
  return {
    retention: {
      get: async () => read(await send(routes.get), routes.get.response),
      preview: async (input: z.input<typeof routes.preview.body> = {}) =>
        read(await send(routes.preview, { body: input }), routes.preview.response),
      apply: async (input: z.input<typeof routes.apply.body>) =>
        read(await send(routes.apply, { body: input }), routes.apply.response),
      holds: async () => read(await send(routes.holds), routes.holds.response),
      placeHold: async (input: z.input<typeof routes.placeHold.body>) =>
        read(await send(routes.placeHold, { body: input }), routes.placeHold.response),
      releaseHold: async (holdID: string) =>
        read(await send(routes.releaseHold, { params: { holdID } }), routes.releaseHold.response),
      held: async (holdID: string) => read(await send(routes.held, { params: { holdID } }), routes.held.response),
      heldFile: async (holdID: string, itemID: string, fileID: string) =>
        (await send(routes.heldFile, { params: { holdID, itemID, fileID } })).blob(),
      memoryRule: async (query: Retention.MemoryRuleQuery = {}) =>
        read(await send(routes.memoryRule, { query: ClientTransport.defined(query) }), routes.memoryRule.response),
    },
  }
}
