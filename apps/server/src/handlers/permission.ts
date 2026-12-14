import { Api } from "@xone/contracts/api"
import type { Host } from "@xone/agent/host"
import { Hono } from "hono"

import { Http } from "../http"

export function permissionHandlers(assistant: Host.Info) {
  const permission = assistant.engine.permission
  const store = assistant.engine.store
  return new Hono()
    .get(Api.routes.permission.list.path, () => Http.json(permission.list()))
    .get(Api.routes.permission.rules.path, () => Http.json(store.savedRules()))
    .delete(Api.routes.permission.forget.path, (c) =>
      store.deleteRule(c.req.param("ruleID"))
        ? Http.empty()
        : Http.error("not_found", "No saved approval with that ID"),
    )
    .post(Api.routes.permission.reply.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.permission.reply.body)
      if ("response" in input) return input.response
      if (!permission.reply(c.req.param("requestID"), input.data.reply, input.data.message, input.data.remember)) {
        return Http.error("not_found", "No pending permission request with that ID")
      }
      return Http.empty()
    })
}
