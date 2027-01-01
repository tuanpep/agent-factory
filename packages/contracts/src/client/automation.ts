export * as AutomationClient from "./automation"

import type { z } from "zod"

import { Api } from "../api"
import { Channel } from "../channel"
import { Integration } from "../integration"
import { ClientTransport } from "./transport"

export function create({ send, read }: ClientTransport.Transport) {
  return {
    trigger: {
      list: async (agentID: string) =>
        read(await send(Api.routes.trigger.list, { params: { agentID } }), Api.routes.trigger.list.response),
      create: async (agentID: string, input: z.input<typeof Api.routes.trigger.create.body>) =>
        read(
          await send(Api.routes.trigger.create, { params: { agentID }, body: input }),
          Api.routes.trigger.create.response,
        ),
      update: async (agentID: string, triggerID: string, input: z.input<typeof Api.routes.trigger.update.body>) =>
        read(
          await send(Api.routes.trigger.update, { params: { agentID, triggerID }, body: input }),
          Api.routes.trigger.update.response,
        ),
      remove: async (agentID: string, triggerID: string) =>
        void (await send(Api.routes.trigger.remove, { params: { agentID, triggerID } })),
      rotate: async (agentID: string, triggerID: string) =>
        read(
          await send(Api.routes.trigger.rotate, { params: { agentID, triggerID } }),
          Api.routes.trigger.rotate.response,
        ),
    },

    agentKey: {
      list: async (agentID: string) =>
        read(await send(Api.routes.agentKey.list, { params: { agentID } }), Api.routes.agentKey.list.response),
      create: async (agentID: string, input: z.input<typeof Api.routes.agentKey.create.body>) =>
        read(
          await send(Api.routes.agentKey.create, { params: { agentID }, body: input }),
          Api.routes.agentKey.create.response,
        ),
      revoke: async (agentID: string, keyID: string) =>
        read(
          await send(Api.routes.agentKey.revoke, { params: { agentID, keyID } }),
          Api.routes.agentKey.revoke.response,
        ),
    },

    integration: {
      list: async (agentID: string) =>
        read(await send(Api.routes.integration.list, { params: { agentID } }), Api.routes.integration.list.response),
      create: async (agentID: string, input: z.input<typeof Api.routes.integration.create.body>) =>
        read(
          await send(Api.routes.integration.create, { params: { agentID }, body: input }),
          Api.routes.integration.create.response,
        ),
      revoke: async (agentID: string, bindingID: string) =>
        read(
          await send(Api.routes.integration.revoke, { params: { agentID, bindingID } }),
          Api.routes.integration.revoke.response,
        ),
      /** With a bound agent key: starts a run, or answers with the run this request ID already started. */
      start: async (requestID: string, input: z.input<typeof Api.routes.run.create.body>) =>
        read(
          await send(Api.routes.run.create, { body: input, headers: { [Integration.REQUEST_ID_HEADER]: requestID } }),
          Api.routes.run.create.response,
        ),
      status: async (requestID: string) =>
        read(
          await send(Api.routes.integration.status, { params: { requestID } }),
          Api.routes.integration.status.response,
        ),
    },

    channel: {
      list: async () => read(await send(Api.routes.channel.list), Api.routes.channel.list.response),
      create: async (input: Channel.BindingInput) =>
        read(await send(Api.routes.channel.create, { body: input }), Api.routes.channel.create.response),
      disable: async (channelID: string) =>
        read(await send(Api.routes.channel.disable, { params: { channelID } }), Api.routes.channel.disable.response),
      enable: async (channelID: string) =>
        read(await send(Api.routes.channel.enable, { params: { channelID } }), Api.routes.channel.enable.response),
      senders: async (channelID: string) =>
        read(await send(Api.routes.channel.senders, { params: { channelID } }), Api.routes.channel.senders.response),
      addSender: async (channelID: string, input: Channel.SenderInput) =>
        read(
          await send(Api.routes.channel.addSender, { params: { channelID }, body: input }),
          Api.routes.channel.addSender.response,
        ),
      removeSender: async (channelID: string, senderID: string) => {
        await send(Api.routes.channel.removeSender, { params: { channelID, senderID } })
      },
    },
  }
}
