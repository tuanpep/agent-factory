import type { Builder } from "@xone/builder/builder"
import { Api } from "@xone/contracts/api"
import { Hono } from "hono"

import { Middleware } from "../auth/middleware"
import { Http } from "../http"

export function externalAgentHandlers(app: Builder.Info) {
  return new Hono()
    .get(Api.routes.externalAgent.list.path, async () => Http.json(await app.externalAgents.list()))
    .post(Api.routes.externalAgent.create.path, async (c) => {
      const body = await Http.body(c.req.raw, Api.routes.externalAgent.create.body)
      if ("response" in body) return body.response
      const created = await app.externalAgents.create(body.data, Middleware.actorOf(c).id)
      return created === "taken" ? taken() : Http.json(created, 201)
    })
    .post(Api.routes.externalAgent.import.path, async (c) => {
      const body = await Http.body(c.req.raw, Api.routes.externalAgent.import.body)
      if ("response" in body) return body.response
      return Http.json(await app.externalAgents.import(body.data, Middleware.actorOf(c).id))
    })
    .put(Api.routes.externalAgent.update.path, async (c) => {
      const body = await Http.body(c.req.raw, Api.routes.externalAgent.update.body)
      if ("response" in body) return body.response
      const id = c.req.param("externalAgentID")
      const saved = await app.externalAgents.update(id, body.data, Middleware.actorOf(c).id)
      if (!saved) return missing()
      return saved === "taken" ? taken() : Http.json(saved)
    })
    .delete(Api.routes.externalAgent.remove.path, async (c) =>
      (await app.externalAgents.remove(c.req.param("externalAgentID"), Middleware.actorOf(c).id))
        ? Http.empty()
        : missing(),
    )
}

const missing = () => Http.error("not_found", "No recorded agent has that ID")

const taken = () => Http.error("conflict", "That tool already has a recorded agent with this name")
