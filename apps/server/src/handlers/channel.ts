import type { Channels } from "@xone/builder/channels"
import { Api } from "@xone/contracts/api"
import { Channel } from "@xone/contracts/channel"
import { Hono } from "hono"

import { Middleware } from "../auth/middleware"
import { Http } from "../http"

/** Channel bindings and sender mappings (admin), and the signed route a channel posts events to. */
export function channelHandlers(channels: Channels.Service, app?: import("@xone/builder/builder").Builder.Info) {
  const missing = () => Http.error("not_found", "No channel with that ID")

  const setDisabled = async (channelID: string, disabled: boolean, actor: ReturnType<typeof Middleware.actorOf>) => {
    const binding = await channels.setDisabled(channelID, disabled, actor)
    return binding ? Http.json(binding) : missing()
  }

  return new Hono()
    .get(Api.routes.channel.list.path, async (c) => {
      const query = Http.query(c.req.raw, Api.routes.channel.list.query)
      if ("response" in query) return query.response
      const actor = Middleware.actorOf(c)
      const listed = await channels.list()
      if (!app) return Http.json(listed)
      if (!app.workspaces.enforced() && actor.role !== "admin") return Http.error("forbidden", "Admin role required")
      const managed = listed.filter((binding) => app.workspaces.mayManageAutomation(binding.agentID, actor))
      return Http.json(
        app.workspaces.scoped("agent", managed, (binding) => binding.agentID, actor, query.data.workspaceID),
      )
    })
    .post(Api.routes.channel.create.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.channel.create.body)
      if ("response" in input) return input.response
      const created = await channels.create(input.data, Middleware.actorOf(c))
      return "errors" in created ? Http.invalid(created.errors) : Http.json(created.binding, 201)
    })
    .post(Api.routes.channel.disable.path, (c) => setDisabled(c.req.param("channelID"), true, Middleware.actorOf(c)))
    .post(Api.routes.channel.enable.path, (c) => setDisabled(c.req.param("channelID"), false, Middleware.actorOf(c)))
    .get(Api.routes.channel.senders.path, async (c) => {
      const senders = await channels.senders(c.req.param("channelID"), Middleware.actorOf(c))
      return senders ? Http.json(senders) : missing()
    })
    .post(Api.routes.channel.addSender.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.channel.addSender.body)
      if ("response" in input) return input.response
      const added = await channels.addSender(c.req.param("channelID"), input.data, Middleware.actorOf(c))
      if (!added) return missing()
      return "errors" in added ? Http.invalid(added.errors) : Http.json(added.sender, 201)
    })
    .delete(Api.routes.channel.removeSender.path, async (c) => {
      const { channelID, senderID } = c.req.param()
      const removed = await channels.removeSender(channelID!, senderID!, Middleware.actorOf(c))
      return removed ? Http.empty() : Http.error("not_found", "No mapping for that sender")
    })
    .post(Api.routes.channel.events.path, async (c) => {
      // The signature covers the raw bytes, so the body is read once and parsed after it is verified.
      const received = await channels.receive(c.req.param("channelID"), {
        timestamp: c.req.header(Channel.TIMESTAMP_HEADER),
        signature: c.req.header(Channel.SIGNATURE_HEADER),
        rawBody: await c.req.text(),
      })
      if ("error" in received) {
        const headers =
          received.retryAfterSeconds === undefined
            ? undefined
            : { "Retry-After": String(Math.max(1, Math.ceil(received.retryAfterSeconds))) }
        return Http.error(received.error, received.message, undefined, headers)
      }
      return Http.json(received)
    })
}
