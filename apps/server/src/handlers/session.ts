import { Engine } from "@xone/agent/engine"
import { Store } from "@xone/agent/store"
import type { Artifacts } from "@xone/builder/artifacts"
import { Api } from "@xone/contracts/api"
import type { Builder } from "@xone/builder/builder"
import { Hono } from "hono"

import { Http } from "../http"

export function sessionHandlers(app: Builder.Info, artifacts: Artifacts.Service) {
  const engine = app.engine
  return new Hono()
    .get(Api.routes.session.list.path, async (c) => {
      const query = Http.query(c.req.raw, Api.routes.session.list.query)
      if ("response" in query) return query.response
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
    .delete(Api.routes.session.remove.path, async (c) => {
      const sessionID = c.req.param("sessionID")
      const session = await engine.getSession(sessionID)
      if (!session) return Http.error("not_found", "No session with that ID")
      const runs = await engine.sessionRuns(sessionID)
      let deleted: boolean
      try {
        deleted = await engine.deleteSession(sessionID)
      } catch (cause) {
        if (!(cause instanceof Store.SessionActiveError)) throw cause
        const current = await engine.getSession(sessionID)
        return Http.conflict(
          [
            {
              path: ["sessionID"],
              message: `The session has ${cause.activeRunIDs.length} active run(s); cancel or wait for them to finish`,
            },
          ],
          current ? { session: current, runs: await engine.sessionRuns(sessionID) } : undefined,
        )
      }
      if (!deleted) return Http.error("not_found", "No session with that ID")
      await artifacts.deleteRuns(runs.map((run) => run.id))
      return Http.empty()
    })
}
