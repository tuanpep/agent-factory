import type { Builder } from "@xone/builder/builder"
import { Api } from "@xone/contracts/api"
import { Hono } from "hono"

import { Middleware } from "../auth/middleware"
import { Http } from "../http"

export function memoryHandlers(app: Builder.Info) {
  return new Hono()
    .get(Api.routes.memory.list.path, async (c) => {
      const query = Http.query(c.req.raw, Api.routes.memory.list.query)
      if ("response" in query) return query.response
      return Http.json(await app.memory.listOwned(Middleware.actorOf(c).id, query.data))
    })
    .post(Api.routes.memory.approve.path, async (c) => {
      const approved = await app.memory.approveOwned(Middleware.actorOf(c).id, c.req.param("memoryID"))
      return approved ? Http.json(approved) : Http.error("not_found", "No pending memory with that ID")
    })
    .post(Api.routes.memory.discard.path, async (c) => {
      const removed = await app.memory.removeOwned(Middleware.actorOf(c).id, c.req.param("memoryID"))
      return removed ? Http.empty() : Http.error("not_found", "No memory with that ID")
    })
    .delete(Api.routes.memory.remove.path, async (c) => {
      const removed = await app.memory.removeOwned(Middleware.actorOf(c).id, c.req.param("memoryID"))
      return removed ? Http.empty() : Http.error("not_found", "No memory with that ID")
    })
}
