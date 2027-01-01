import type { Builder } from "@xone/builder/builder"
import { Api } from "@xone/contracts/api"
import { Hono } from "hono"

import { Middleware } from "../auth/middleware"
import { Http } from "../http"

export function personalAgentHandlers(app: Builder.Info) {
  const routes = Api.routes.personalAgent
  const mine = app.myAgents
  const missing = () => Http.error("not_found", "No agent with that ID")
  const missingSchedule = () => Http.error("not_found", "No schedule with that ID")

  /** What was found, the field problems with it, or nothing of the caller's under that ID. */
  function respond(found: object | undefined, status = 200, none = missing) {
    if (!found) return none()
    return "errors" in found
      ? Http.invalid(found.errors as { path: (string | number)[]; message: string }[])
      : Http.json(found, status)
  }

  return new Hono()
    .get(routes.list.path, async (c) => Http.json(await mine.list(Middleware.actorOf(c))))
    .get(routes.resources.path, async (c) => Http.json(await mine.resources(Middleware.actorOf(c))))
    .post(routes.suggest.path, async (c) => {
      const input = await Http.body(c.req.raw, routes.suggest.body)
      if ("response" in input) return input.response
      return respond(await mine.suggest(input.data, Middleware.actorOf(c)))
    })
    .post(routes.create.path, async (c) => {
      const input = await Http.body(c.req.raw, routes.create.body)
      if ("response" in input) return input.response
      return respond(await mine.create(input.data, Middleware.actorOf(c)), 201)
    })
    .get(routes.get.path, async (c) => respond(await mine.get(c.req.param("agentID"), Middleware.actorOf(c))))
    .put(routes.update.path, async (c) => {
      const input = await Http.body(c.req.raw, routes.update.body)
      if ("response" in input) return input.response
      return respond(await mine.update(c.req.param("agentID"), input.data, Middleware.actorOf(c)))
    })
    .delete(routes.remove.path, async (c) => {
      const removed = await mine.remove(c.req.param("agentID"), Middleware.actorOf(c))
      if (!removed) return missing()
      return removed === true ? Http.empty() : Http.invalid(removed.errors)
    })
    .get(routes.schedules.path, async (c) => {
      const found = await mine.schedules(c.req.param("agentID"), Middleware.actorOf(c))
      return found ? Http.json(found) : missing()
    })
    .post(routes.createSchedule.path, async (c) => {
      const input = await Http.body(c.req.raw, routes.createSchedule.body)
      if ("response" in input) return input.response
      return respond(await mine.createSchedule(c.req.param("agentID"), input.data, Middleware.actorOf(c)), 201)
    })
    .put(routes.updateSchedule.path, async (c) => {
      const input = await Http.body(c.req.raw, routes.updateSchedule.body)
      if ("response" in input) return input.response
      const { agentID, triggerID } = c.req.param()
      const saved = await mine.updateSchedule(agentID, triggerID, input.data, Middleware.actorOf(c))
      return respond(saved, 200, missingSchedule)
    })
    .delete(routes.removeSchedule.path, async (c) => {
      const { agentID, triggerID } = c.req.param()
      const removed = await mine.removeSchedule(agentID, triggerID, Middleware.actorOf(c))
      return removed ? Http.empty() : missingSchedule()
    })
}
