import type { Builder } from "@xone/builder/builder"
import { Api } from "@xone/contracts/api"
import type { Toolbox } from "@xone/contracts/toolbox"
import { Hono } from "hono"

import { Middleware } from "../auth/middleware"
import { Http } from "../http"

export function secretHandlers(app: Builder.Info) {
  const secrets = app.secrets
  return new Hono()
    .get(Api.routes.secret.list.path, async (c) => Http.json(await secrets.list(Middleware.actorOf(c).id)))
    .put(Api.routes.secret.put.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.secret.put.body)
      if ("response" in input) return input.response
      const saved = await secrets.put(
        Middleware.actorOf(c).id,
        c.req.param("name"),
        input.data.value,
        input.data.revision,
      )
      if ("conflict" in saved) return Http.conflict(saved.conflict.fields, saved.conflict.current)
      return "errors" in saved ? invalid(saved.errors) : Http.json(saved.secret)
    })
    .delete(Api.routes.secret.remove.path, async (c) => {
      const removed = await secrets.remove(Middleware.actorOf(c).id, c.req.param("name"))
      return removed ? Http.empty() : Http.error("not_found", "No secret with that name")
    })
}

function invalid(errors: Toolbox.FieldError[]) {
  return Http.error("bad_request", errors.map((error) => `${error.path.join(".")}: ${error.message}`).join("; "))
}
