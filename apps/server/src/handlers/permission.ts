import { Api } from "@xone/contracts/api"
import type { Builder } from "@xone/builder/builder"
import { Hono } from "hono"

import { Http } from "../http"

export function permissionHandlers(app: Builder.Info) {
  const permission = app.engine.permission
  const store = app.engine.store
  return new Hono()
    .get(Api.routes.permission.list.path, () => Http.json(permission.list()))
    .get(Api.routes.permission.rules.path, async () => Http.json(await store.savedRules()))
    .delete(Api.routes.permission.forget.path, async (c) =>
      (await store.deleteRule(c.req.param("ruleID")))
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
