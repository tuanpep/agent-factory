import type { Builder } from "@xone/builder/builder"
import { Api } from "@xone/contracts/api"
import { Hono } from "hono"

import { Middleware } from "../auth/middleware"
import { Http } from "../http"

export function secretHandlers(
  app: Builder.Info,
  options: { secretUses: (userID: string, name: string) => Promise<string[]> },
) {
  const secrets = app.secrets
  return new Hono()
    .get(Api.routes.secret.list.path, async (c) => Http.json(await secrets.list(Middleware.actorOf(c).id)))
    .put(Api.routes.secret.put.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.secret.put.body)
      if ("response" in input) return input.response
      const actor = Middleware.actorOf(c)
      const saved = await secrets.put(actor.id, c.req.param("name"), input.data.value, input.data.revision, actor)
      if ("conflict" in saved) return Http.conflict(saved.conflict.fields, saved.conflict.current)
      return "errors" in saved ? Http.invalid(saved.errors) : Http.json(saved.secret)
    })
    .delete(Api.routes.secret.remove.path, async (c) => {
      const actor = Middleware.actorOf(c)
      const uses = await options.secretUses(actor.id, c.req.param("name"))
      if (uses.length)
        return Http.error("bad_request", `This secret is used by ${uses.join(", ")}. Change that before deleting it`)
      const removed = await secrets.remove(actor.id, c.req.param("name"), actor)
      return removed ? Http.empty() : Http.error("not_found", "No secret with that name")
    })
}
