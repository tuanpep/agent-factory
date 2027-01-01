import type { Builder } from "@xone/builder/builder"
import { Api } from "@xone/contracts/api"
import { Hono } from "hono"

import { Middleware } from "../auth/middleware"
import { Http } from "../http"

const missing = () => Http.error("not_found", "Not found")

export function autonomyHandlers(app: Builder.Info) {
  return new Hono()
    .get(Api.routes.autonomy.status.path, async (c) => {
      const found = await app.autonomy.status(c.req.param("agentID"), Middleware.actorOf(c))
      return found ? Http.json(found) : missing()
    })
    .post(Api.routes.autonomy.graduate.path, async (c) => {
      const saved = await app.autonomy.graduate(c.req.param("agentID"), Middleware.actorOf(c))
      if (!saved) return missing()
      return "errors" in saved ? Http.invalid(saved.errors) : Http.json(saved)
    })
    .post(Api.routes.autonomy.grant.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.autonomy.grant.body)
      if ("response" in input) return input.response
      const saved = await app.autonomy.grant(c.req.param("agentID"), input.data, Middleware.actorOf(c))
      if (!saved) return missing()
      return "errors" in saved ? Http.invalid(saved.errors) : Http.json(saved, 201)
    })
    .delete(Api.routes.autonomy.revoke.path, async (c) => {
      const removed = await app.autonomy.revoke(c.req.param("agentID"), c.req.param("grantID"), Middleware.actorOf(c))
      return removed ? Http.empty() : missing()
    })
    .post(Api.routes.autonomy.report.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.autonomy.report.body)
      if ("response" in input) return input.response
      const saved = await app.autonomy.report(c.req.param("agentID"), input.data, Middleware.actorOf(c))
      if (!saved) return missing()
      return "errors" in saved ? Http.invalid(saved.errors) : Http.json(saved, 201)
    })
    .get(Api.routes.portfolio.get.path, async (c) => {
      const query = Http.query(c.req.raw, Api.routes.portfolio.get.query)
      if ("response" in query) return query.response
      return Http.json(await app.portfolio.report(query.data, Middleware.actorOf(c)))
    })
    .get(Api.routes.portfolio.costs.path, async (c) => {
      const found = await app.portfolio.costs(c.req.param("agentID"), Middleware.actorOf(c))
      return found ? Http.json(found) : missing()
    })
}
