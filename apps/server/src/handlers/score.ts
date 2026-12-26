import { Api } from "@xone/contracts/api"
import { Access } from "@xone/builder/access"
import type { Builder } from "@xone/builder/builder"
import { Sampling } from "@xone/builder/sampling"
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
      /** The builder requires a maintainer of the agent and reads only runs the caller may manage. */
      .post(Api.routes.agent.scoreRuns.path, async (c) => {
        const input = await Http.body(c.req.raw, Api.routes.agent.scoreRuns.body)
        if ("response" in input) return input.response
        const result = await app.scores.scoreRuns(c.req.param("agentID"), input.data, Middleware.actorOf(c))
        if (!result) return Http.error("not_found", "No agent with that ID")
        if ("errors" in result) return Http.invalid(result.errors)
        return Http.json(result)
      })
      .get(Api.routes.agent.scoreLabels.path, async (c) => {
        const agentID = c.req.param("agentID")
        if (!app.agents.get(agentID)) return Http.error("not_found", "No agent with that ID")
        const labels = await app.scores.labelsByAgent(agentID)
        const actor = Middleware.actorOf(c)
        if (Access.isAdmin(actor)) return Http.json(labels)
        const runs = await app.engine.store.getRuns([...new Set(labels.map((label) => label.runID))])
        return Http.json(
          labels.filter((label) => {
            const run = runs.get(label.runID)
            return run !== undefined && Access.canManage(run.userID ?? null, actor)
          }),
        )
      })
      .put(Api.routes.run.labelScore.path, async (c) => {
        const runID = c.req.param("runID")
        const run = await app.engine.store.get(runID)
        const actor = Middleware.actorOf(c)
        if (!run || !Access.canManage(run.userID ?? null, actor)) return Http.error("not_found", "No run with that ID")
        const input = await Http.body(c.req.raw, Api.routes.run.labelScore.body)
        if ("response" in input) return input.response
        const label = await app.scores.label(runID, c.req.param("scoreID"), actor.id, input.data)
        if (!label) return Http.error("not_found", "No scorer score with that ID on this run")
        return Http.json(label)
      })
      .get(Api.routes.agent.evaluations.path, async (c) => {
        const agentID = c.req.param("agentID")
        if (!app.agents.get(agentID)) return Http.error("not_found", "No agent with that ID")
        const actor = Middleware.actorOf(c)
        const records = await app.evaluations.listByAgent(agentID)
        if (Access.isAdmin(actor)) return Http.json(Sampling.report(records))
        const runs = await app.engine.store.getRuns([...new Set(records.map((record) => record.runID))])
        return Http.json(
          Sampling.report(
            records.filter((record) => {
              const run = runs.get(record.runID)
              return run !== undefined && Access.canManage(run.userID ?? null, actor)
            }),
          ),
        )
      })
      .get(Api.routes.run.evaluations.path, async (c) => {
        const runID = c.req.param("runID")
        const run = await app.engine.store.get(runID)
        if (!run || !Access.canManage(run.userID ?? null, Middleware.actorOf(c)))
          return Http.error("not_found", "No run with that ID")
        return Http.json(await app.evaluations.listByRun(runID))
      })
      /** Always the caller's own consent: nobody grants it for someone else. */
      .get(Api.routes.evaluationConsent.get.path, async (c) =>
        Http.json(await app.evaluations.consent(Middleware.actorOf(c).id)),
      )
      .put(Api.routes.evaluationConsent.put.path, async (c) => {
        const input = await Http.body(c.req.raw, Api.routes.evaluationConsent.put.body)
        if ("response" in input) return input.response
        return Http.json(await app.evaluations.setConsent(Middleware.actorOf(c).id, input.data.granted))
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
