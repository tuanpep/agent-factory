import { Access } from "@xone/builder/access"
import type { Builder } from "@xone/builder/builder"
import { Api } from "@xone/contracts/api"
import { Hono } from "hono"

import { Middleware } from "../auth/middleware"
import { Http } from "../http"

/**
 * A run's write records and the review of an unknown one. Like approvals, they belong to the user who started the
 * run: only that user or an admin may read or review them. An agent key has neither.
 */
export function writeHandlers(app: Builder.Info) {
  const engine = app.engine
  const mayAct = async (runID: string, actor: ReturnType<typeof Middleware.actorOf>) => {
    const run = await engine.store.get(runID)
    return run !== undefined && Access.canManage(run.userID ?? null, actor)
  }
  return new Hono()
    .get(Api.routes.run.writes.path, async (c) => {
      const runID = c.req.param("runID")
      if (Middleware.agentKeyOf(c) || !(await mayAct(runID, Middleware.actorOf(c))))
        return Http.error("not_found", "No run with that ID")
      return Http.json(await engine.writes(runID))
    })
    .post(Api.routes.run.review.path, async (c) => {
      const { runID, writeID } = c.req.param()
      const actor = Middleware.actorOf(c)
      if (Middleware.agentKeyOf(c) || !(await mayAct(runID, actor)))
        return Http.error("not_found", "No run with that ID")
      const input = await Http.body(c.req.raw, Api.routes.run.review.body)
      if ("response" in input) return input.response
      if (!(await engine.writes(runID)).some((write) => write.id === writeID))
        return Http.error("not_found", "No write with that ID in this run")
      const reviewed = await engine.reviewWrite(runID, writeID, input.data, actor.id)
      return reviewed ? Http.json(reviewed) : Http.error("conflict", "That write is not waiting for a review")
    })
}
