import type { Builder } from "@xone/builder/builder"
import { Api } from "@xone/contracts/api"
import { Hono } from "hono"

import { Middleware } from "../auth/middleware"
import { Http } from "../http"

export function usageHandlers(app: Builder.Info) {
  return new Hono().get(Api.routes.usage.get.path, async (c) => {
    const query = Http.query(c.req.raw, Api.routes.usage.get.query)
    if ("response" in query) return query.response
    return Http.json(await app.usage(query.data, Middleware.actorOf(c)))
  })
}
