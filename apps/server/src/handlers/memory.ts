import type { Builder } from "@xone/builder/builder"
import { Api } from "@xone/contracts/api"
import { Hono } from "hono"

import { Middleware } from "../auth/middleware"
import { Http } from "../http"

export function memoryHandlers(app: Builder.Info) {
  return new Hono()
    .get(Api.routes.memory.list.path, async (c) => Http.json(await app.memory.listOwned(Middleware.actorOf(c).id)))
    .delete(Api.routes.memory.remove.path, async (c) => {
      const removed = await app.memory.removeOwned(Middleware.actorOf(c).id, c.req.param("memoryID"))
      return removed ? Http.empty() : Http.error("not_found", "No memory with that ID")
    })
}
