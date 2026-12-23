import type { Engine } from "@xone/agent/engine"
import { Access } from "@xone/builder/access"
import type { Builder } from "@xone/builder/builder"
import { Api } from "@xone/contracts/api"
import type { Auth } from "@xone/contracts/auth"
import { Hono } from "hono"

import { Middleware } from "../auth/middleware"
import { Http } from "../http"

/** Who is answering, by their role as it is now: a role taken away since a request was made no longer counts. */
export function responderOf(actor: Auth.Actor): Engine.Responder {
  return { id: actor.id, admin: Access.isAdmin(actor) }
}

/**
 * Stored pending requests. Each belongs to the user who started its run, or to admins: anyone else is told it does not
 * exist. A decided wait keeps answering `get` with the decision, so a reply whose response was lost can be read back.
 */
export function waitHandlers(app: Builder.Info) {
  const engine = app.engine
  return new Hono()
    .get(Api.routes.wait.list.path, async (c) => {
      const query = Http.query(c.req.raw, Api.routes.wait.list.query)
      if ("response" in query) return query.response
      return Http.json(await engine.pendingWaits(responderOf(Middleware.actorOf(c)), query.data.runID))
    })
    .get(Api.routes.wait.get.path, async (c) => {
      const wait = await engine.getWait(c.req.param("waitID"), responderOf(Middleware.actorOf(c)))
      return wait ? Http.json(wait) : missing()
    })
    .post(Api.routes.wait.reply.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.wait.reply.body)
      if ("response" in input) return input.response
      const answered = await engine.answer(c.req.param("waitID"), input.data, responderOf(Middleware.actorOf(c)))
      if (answered.kind === "missing") return missing()
      if (answered.kind === "invalid") return Http.error("bad_request", answered.error)
      if (answered.kind === "accepted") return Http.json(answered.wait)
      return Http.conflict([{ path: ["action"], message: "This request is already closed" }], answered.wait)
    })
}

function missing() {
  return Http.error("not_found", "No request with that ID")
}
