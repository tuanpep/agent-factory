import { Api } from "@xone/contracts/api"
import type { Auth } from "@xone/contracts/auth"
import type { Run } from "@xone/contracts/run"
import { Score } from "@xone/contracts/score"
import { Access } from "@xone/builder/access"
import type { Builder } from "@xone/builder/builder"
import { Sampling } from "@xone/builder/sampling"
import { Hono } from "hono"

import { Middleware } from "../auth/middleware"
import { Http } from "../http"

export function scoreHandlers(app: Builder.Info) {
  /** The runs among these that are the caller's own, less those of project conversations they have left. */
  const mine = async (ids: string[], actor: Auth.Actor) => {
    const found = [...(await app.engine.store.getRuns([...new Set(ids)])).values()]
    const own = found.filter((run) => Access.canManage(run.userID ?? null, actor))
    return new Set((await app.projects.readable(own, actor)).map((run) => run.id))
  }

  return (
    new Hono()
      .get(Api.routes.agent.scores.path, async (c) => {
        const agentID = c.req.param("agentID")
        if (!app.agents.get(agentID)) return Http.error("not_found", "No agent with that ID")
        const scores = await app.scores.listByAgent(agentID)
        const actor = Middleware.actorOf(c)
        if (Access.isAdmin(actor)) return Http.json(scores)
        const runs = await mine(
          scores.map((score) => score.runID),
          actor,
        )
        return Http.json(
          scores.filter((score) => {
            return runs.has(score.runID)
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
        const runs = await mine(
          labels.map((label) => label.runID),
          actor,
        )
        return Http.json(
          labels.filter((label) => {
            return runs.has(label.runID)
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
        const runs = await mine(
          records.map((record) => record.runID),
          actor,
        )
        return Http.json(
          Sampling.report(
            records.filter((record) => {
              return runs.has(record.runID)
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
      /** Only the run's owner may share it, and only after rating it. */
      .get(Api.routes.run.exampleDraft.path, async (c) => {
        const rated = await ratedRun(app, c.req.param("runID"), Middleware.actorOf(c))
        if ("response" in rated) return rated.response
        const preview = await app.agentTests.previewExample(rated.run.agentID, {
          task: rated.run.task,
          answer: answerOf(rated.run),
          rating: rated.rating,
        })
        return preview ? Http.json(preview) : Http.error("not_found", "No agent with that ID")
      })
      .post(Api.routes.run.shareExample.path, async (c) => {
        const rated = await ratedRun(app, c.req.param("runID"), Middleware.actorOf(c))
        if ("response" in rated) return rated.response
        const input = await Http.body(c.req.raw, Api.routes.run.shareExample.body)
        if ("response" in input) return input.response
        const example = await app.agentTests.shareExample(rated.run.agentID, input.data, rated.rating)
        return example ? Http.json(example, 201) : Http.error("not_found", "No agent with that ID")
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

/** A finished run of the caller's own that they rated, with their latest rating. */
async function ratedRun(app: Builder.Info, runID: string, actor: Auth.Actor) {
  const run = await app.engine.store.get(runID)
  if (!run || !Access.isOwner(run.userID ?? null, actor))
    return { response: Http.error("not_found", "No run with that ID") }
  const rating = (await app.scores.listByRun(runID)).findLast((score) => score.scorerID === Score.FEEDBACK_SCORER_ID)
  if (run.status === "running" || !rating || !answerOf(run).trim())
    return { response: Http.error("bad_request", "Only a finished, rated answer can be shared") }
  return { run, rating: rating.value === 1 ? ("up" as const) : ("down" as const) }
}

function answerOf(run: Run.Info) {
  return run.answer ?? (run.output === undefined ? "" : JSON.stringify(run.output, null, 2))
}
