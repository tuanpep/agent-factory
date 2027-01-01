export * as AutonomyClient from "./autonomy"

import type { z } from "zod"

import { Api } from "../api"
import type { Portfolio } from "../portfolio"
import { ClientTransport } from "./transport"

export function create({ send, read }: ClientTransport.Transport) {
  return {
    autonomy: {
      status: async (agentID: string) =>
        read(await send(Api.routes.autonomy.status, { params: { agentID } }), Api.routes.autonomy.status.response),
      graduate: async (agentID: string) =>
        read(await send(Api.routes.autonomy.graduate, { params: { agentID } }), Api.routes.autonomy.graduate.response),
      grant: async (agentID: string, input: z.input<typeof Api.routes.autonomy.grant.body>) =>
        read(
          await send(Api.routes.autonomy.grant, { params: { agentID }, body: input }),
          Api.routes.autonomy.grant.response,
        ),
      revoke: async (agentID: string, grantID: string) =>
        void (await send(Api.routes.autonomy.revoke, { params: { agentID, grantID } })),
      report: async (agentID: string, input: z.input<typeof Api.routes.autonomy.report.body>) =>
        read(
          await send(Api.routes.autonomy.report, { params: { agentID }, body: input }),
          Api.routes.autonomy.report.response,
        ),
    },
    portfolio: {
      get: async (query: Partial<Portfolio.Query> = {}) =>
        read(
          await send(Api.routes.portfolio.get, { query: ClientTransport.definedNumbers(query) }),
          Api.routes.portfolio.get.response,
        ),
      costs: async (agentID: string) =>
        read(await send(Api.routes.portfolio.costs, { params: { agentID } }), Api.routes.portfolio.costs.response),
    },
  }
}
