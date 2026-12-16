import { Engine } from "@xone/agent/engine"
import { Api } from "@xone/contracts/api"
import type { Builder } from "@xone/builder/builder"
import { Hono } from "hono"

import { Http } from "../http"

export function sessionHandlers(app: Builder.Info) {
  const engine = app.engine
  return new Hono()
    .get(Api.routes.session.list.path, async (c) => {
      const query = Api.routes.session.list.query.safeParse(c.req.query())
      if (!query.success)
        return Http.error("bad_request", query.error.issues.map((issue) => issue.message).join("; "))
      return Http.json(await engine.listSessions(query.data))
    })
    .post(Api.routes.session.create.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.session.create.body)
      if ("response" in input) return input.response
      try {
        return Http.json(await engine.createSession(input.data), 201)
      } catch (cause) {
        if (cause instanceof Engine.UnknownError) return Http.error("bad_request", cause.message)
        throw cause
      }
    })
    .get(Api.routes.session.get.path, async (c) => {
      const session = await engine.getSession(c.req.param("sessionID"))
      return session
        ? Http.json({ session, runs: await engine.sessionRuns(session.id) })
        : Http.error("not_found", "No session with that ID")
    })
    .patch(Api.routes.session.update.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.session.update.body)
      if ("response" in input) return input.response
      const session = await engine.updateSession(c.req.param("sessionID"), input.data)
      return session ? Http.json(session) : Http.error("not_found", "No session with that ID")
    })
    .delete(Api.routes.session.remove.path, async (c) =>
      (await engine.deleteSession(c.req.param("sessionID")))
        ? Http.empty()
        : Http.error("not_found", "No session with that ID"),
    )
}
