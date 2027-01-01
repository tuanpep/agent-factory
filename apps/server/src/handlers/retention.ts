import type { Builder } from "@xone/builder/builder"
import { RetentionService } from "@xone/builder/retention"
import { Api } from "@xone/contracts/api"
import { Hono } from "hono"

import { Middleware } from "../auth/middleware"
import { Http } from "../http"

export function retentionHandlers(app: Builder.Info) {
  const routes = Api.routes.retention
  const missing = () => Http.error("not_found", "No legal hold with that ID")
  const noStore = { "Cache-Control": "no-store" }
  /** A preview that no longer matches is a conflict; a policy that was never chosen is a bad request. */
  const refused = (cause: unknown) => {
    if (cause instanceof RetentionService.Stale)
      return Http.conflict([{ path: ["digest"], message: cause.message }], undefined)
    if (cause instanceof RetentionService.Invalid) return Http.error("bad_request", cause.message)
    throw cause
  }
  return new Hono()
    .get(routes.get.path, async (c) => Http.json(await app.retention.info(Middleware.actorOf(c)), 200, noStore))
    .post(routes.preview.path, async (c) => {
      const input = await Http.body(c.req.raw, routes.preview.body)
      if ("response" in input) return input.response
      return Http.json(await app.retention.preview(input.data, Middleware.actorOf(c)))
    })
    .post(routes.apply.path, async (c) => {
      const input = await Http.body(c.req.raw, routes.apply.body)
      if ("response" in input) return input.response
      return app.retention.apply(input.data, Middleware.actorOf(c)).then((result) => Http.json(result), refused)
    })
    .get(routes.holds.path, async (c) => Http.json(await app.retention.holds(Middleware.actorOf(c))))
    .post(routes.placeHold.path, async (c) => {
      const input = await Http.body(c.req.raw, routes.placeHold.body)
      if ("response" in input) return input.response
      return Http.json(await app.retention.placeHold(input.data, Middleware.actorOf(c)), 201)
    })
    .delete(routes.releaseHold.path, async (c) => {
      const released = await app.retention.releaseHold(c.req.param("holdID"), Middleware.actorOf(c))
      return released ? Http.json(released) : missing()
    })
    .get(routes.held.path, async (c) => {
      const items = await app.retention.held(c.req.param("holdID"), Middleware.actorOf(c))
      return items ? Http.json(items, 200, noStore) : missing()
    })
    .get(routes.heldFile.path, async (c) => {
      const { holdID, itemID, fileID } = c.req.param()
      const file = await app.retention.heldFile(holdID!, itemID!, fileID!, Middleware.actorOf(c))
      if (!file) return Http.error("not_found", "No held file with that ID")
      return new Response(file.blob, {
        headers: {
          ...noStore,
          "Content-Type": "application/octet-stream",
          "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
        },
      })
    })
    .get(routes.memoryRule.path, async (c) => {
      const query = Http.query(c.req.raw, routes.memoryRule.query)
      if ("response" in query) return query.response
      const { agentID } = query.data
      // Someone else's personal agent answers as no agent at all.
      const hidden = agentID !== undefined && app.personalAgents.hidden(agentID, Middleware.actorOf(c).id)
      return Http.json(app.retention.rule(hidden ? undefined : agentID), 200, noStore)
    })
}
