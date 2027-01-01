import type { Builder } from "@xone/builder/builder"
import { Api } from "@xone/contracts/api"
import { Hono } from "hono"

import { Middleware } from "../auth/middleware"
import { Http } from "../http"

export function spendHandlers(app: Builder.Info) {
  return new Hono().get(Api.routes.spend.get.path, async (c) => Http.json(await app.spend(Middleware.actorOf(c))))
}
