export * as TeamViewClient from "./team-view"

import { Api } from "../api"
import type { TeamView } from "../team-view"
import { ClientTransport } from "./transport"

export function create({ send, read }: ClientTransport.Transport) {
  return {
    teamView: {
      led: async () => read(await send(Api.routes.teamView.led), Api.routes.teamView.led.response),
      get: async (teamID: string, query: TeamView.Query = {}) =>
        read(await send(Api.routes.teamView.get, { params: { teamID }, query }), Api.routes.teamView.get.response),
      review: async (teamID: string, input: TeamView.ReviewInput) =>
        read(
          await send(Api.routes.teamView.review, { params: { teamID }, body: input }),
          Api.routes.teamView.review.response,
        ),
    },
  }
}
