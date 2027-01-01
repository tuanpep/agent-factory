import type { Builder } from "@xone/builder/builder"
import { Api } from "@xone/contracts/api"
import { Hono } from "hono"

import { Middleware } from "../auth/middleware"
import { Http } from "../http"

export function teamViewHandlers(app: Builder.Info) {
  return new Hono()
    .get(Api.routes.teamView.led.path, async (c) => Http.json(await app.teamView.led(Middleware.actorOf(c))))
    .get(Api.routes.teamView.get.path, async (c) => {
      const query = Http.query(c.req.raw, Api.routes.teamView.get.query)
      if ("response" in query) return query.response
      const found = await app.teamView.overview(c.req.param("teamID"), query.data, Middleware.actorOf(c))
      return found ? Http.json(found) : missing()
    })
    .post(Api.routes.teamView.review.path, async (c) => {
      const body = await Http.body(c.req.raw, Api.routes.teamView.review.body)
      if ("response" in body) return body.response
      const saved = await app.teamView.review(c.req.param("teamID"), body.data.month, Middleware.actorOf(c))
      return saved ? Http.json(saved) : missing()
    })
}

/** The same answer for an unknown team and one the person does not lead. */
function missing() {
  return Http.error("not_found", "No team you lead has that ID")
}
