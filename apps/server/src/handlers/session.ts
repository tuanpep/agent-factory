import { Engine } from "@xone/agent/engine"
import { Store } from "@xone/agent/store"
import { Access } from "@xone/builder/access"
import type { Artifacts } from "@xone/builder/artifacts"
import { Api } from "@xone/contracts/api"
import type { Auth } from "@xone/contracts/auth"
import type { Builder } from "@xone/builder/builder"
import { Hono } from "hono"

import { Middleware } from "../auth/middleware"
import { Http } from "../http"

export function sessionHandlers(app: Builder.Info, artifacts: Artifacts.Service) {
  const engine = app.engine
  const visibleRuns = async (sessionID: string, actor: Auth.Actor) =>
    (await engine.sessionRuns(sessionID)).filter((run) => Access.canManage(run.userID ?? null, actor))
  return new Hono()
    .get(Api.routes.session.list.path, async (c) => {
      const query = Http.query(c.req.raw, Api.routes.session.list.query)
      if ("response" in query) return query.response
      const actor = Middleware.actorOf(c)
      return Http.json(await engine.listSessions(query.data, Access.isAdmin(actor) ? undefined : actor.id))
    })
    .post(Api.routes.session.create.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.session.create.body)
      if ("response" in input) return input.response
      try {
        return Http.json(await engine.createSession(input.data, Middleware.actorOf(c).id), 201)
      } catch (cause) {
        if (cause instanceof Engine.UnknownError) return Http.error("bad_request", cause.message)
        throw cause
      }
    })
    .get(Api.routes.session.get.path, async (c) => {
      const actor = Middleware.actorOf(c)
      const session = await engine.getSession(c.req.param("sessionID"))
      if (!session || !Access.canManage(session.userID ?? null, actor))
        return Http.error("not_found", "No session with that ID")
      return Http.json({ session, runs: await visibleRuns(session.id, actor) })
    })
    .patch(Api.routes.session.update.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.session.update.body)
      if ("response" in input) return input.response
      const sessionID = c.req.param("sessionID")
      const actor = Middleware.actorOf(c)
      const current = await engine.getSession(sessionID)
      if (!current || !Access.canManage(current.userID ?? null, actor))
        return Http.error("not_found", "No session with that ID")
      const session = await engine.updateSession(sessionID, input.data)
      return session ? Http.json(session) : Http.error("not_found", "No session with that ID")
    })
    .delete(Api.routes.session.remove.path, async (c) => {
      const sessionID = c.req.param("sessionID")
      const actor = Middleware.actorOf(c)
      const session = await engine.getSession(sessionID)
      if (!session || !Access.canManage(session.userID ?? null, actor))
        return Http.error("not_found", "No session with that ID")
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
          current ? { session: current, runs: await visibleRuns(sessionID, actor) } : undefined,
        )
      }
      if (!deleted) return Http.error("not_found", "No session with that ID")
      await artifacts.deleteRuns(runs.map((run) => run.id))
      await artifacts.deleteSessions([sessionID])
      return Http.empty()
    })
}
