import { Api } from "@xone/contracts/api"
import { Access } from "@xone/builder/access"
import type { Builder } from "@xone/builder/builder"
import { Hono } from "hono"

import { Middleware } from "../auth/middleware"
import { Http } from "../http"

export function scoreHandlers(app: Builder.Info) {
  return (
    new Hono()
      .get(Api.routes.agent.scores.path, async (c) => {
        const agentID = c.req.param("agentID")
        if (!app.agents.get(agentID)) return Http.error("not_found", "No agent with that ID")
        const scores = await app.scores.listByAgent(agentID)
        const actor = Middleware.actorOf(c)
        if (Access.isAdmin(actor)) return Http.json(scores)
        const runs = await app.engine.store.getRuns([...new Set(scores.map((score) => score.runID))])
        return Http.json(
          scores.filter((score) => {
            const run = runs.get(score.runID)
            return run !== undefined && Access.canManage(run.userID ?? null, actor)
          }),
        )
      })
      .get(Api.routes.run.scores.path, async (c) => {
        const runID = c.req.param("runID")
        const run = await app.engine.store.get(runID)
        if (!run || !Access.canManage(run.userID ?? null, Middleware.actorOf(c)))
          return Http.error("not_found", "No run with that ID")
        return Http.json(await app.scores.listByRun(runID))
      })
      /** Only the run's owner may rate it; the score is attributed to the published version the run resolved. */
      .post(Api.routes.run.feedback.path, async (c) => {
        const runID = c.req.param("runID")
        const run = await app.engine.store.get(runID)
        if (!run || !Access.isOwner(run.userID ?? null, Middleware.actorOf(c)))
          return Http.error("not_found", "No run with that ID")
        if (run.status === "running") return Http.error("bad_request", "Feedback is only available for finished runs")
        const input = await Http.body(c.req.raw, Api.routes.run.feedback.body)
        if ("response" in input) return input.response
        const score = await app.scores.feedback(runID, input.data)
        if (!score) return Http.error("not_found", "No run with that ID")
        return Http.json(score, 201)
      })
  )
}
