export * as ExternalAgentClient from "./external-agent"

import { Api } from "../api"
import type { ExternalAgent } from "../external-agent"
import { ClientTransport } from "./transport"

export function create({ send, read }: ClientTransport.Transport) {
  return {
    externalAgent: {
      list: async () => read(await send(Api.routes.externalAgent.list), Api.routes.externalAgent.list.response),
      create: async (input: ExternalAgent.Input) =>
        read(await send(Api.routes.externalAgent.create, { body: input }), Api.routes.externalAgent.create.response),
      import: async (input: ExternalAgent.ImportInput) =>
        read(await send(Api.routes.externalAgent.import, { body: input }), Api.routes.externalAgent.import.response),
      update: async (externalAgentID: string, input: ExternalAgent.Input) =>
        read(
          await send(Api.routes.externalAgent.update, { params: { externalAgentID }, body: input }),
          Api.routes.externalAgent.update.response,
        ),
      remove: async (externalAgentID: string) =>
        void (await send(Api.routes.externalAgent.remove, { params: { externalAgentID } })),
    },
  }
}
