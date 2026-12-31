import type { Builder } from "@xone/builder/builder"
import { Api } from "@xone/contracts/api"
import { Hono } from "hono"

import { Middleware } from "../auth/middleware"
import { Http } from "../http"

export function inboxHandlers(app: Builder.Info) {
  return new Hono()
    .get(Api.routes.inbox.list.path, async (c) => {
      const query = Http.query(c.req.raw, Api.routes.inbox.list.query)
      if ("response" in query) return query.response
      return Http.json(await app.inbox.list(Middleware.actorOf(c), query.data))
    })
    .get(Api.routes.inbox.count.path, async (c) => Http.json(await app.inbox.count(Middleware.actorOf(c))))
    .get(Api.routes.inbox.get.path, async (c) => {
      const item = await app.inbox.get(c.req.param("itemID"), Middleware.actorOf(c))
      return item ? Http.json(item) : missing()
    })
    .post(Api.routes.inbox.read.path, async (c) => {
      const item = await app.inbox.read(c.req.param("itemID"), Middleware.actorOf(c))
      return item ? Http.json(item) : missing()
    })
}

function missing() {
  return Http.error("not_found", "No inbox item with that ID")
}
