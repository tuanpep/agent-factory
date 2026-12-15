import { Api } from "@xone/contracts/api"
import type { AgentSpec } from "@xone/contracts/agent-spec"
import type { Builder } from "@xone/builder/builder"
import { Hono } from "hono"

import { Http } from "../http"

export function agentHandlers(app: Builder.Info) {
  return new Hono()
    .get(Api.routes.agent.list.path, () => Http.json(app.engine.summaries()))
    .post(Api.routes.agent.create.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.agent.create.body)
      if ("response" in input) return input.response
      const saved = await app.agents.create(input.data)
      return "errors" in saved ? invalid(saved.errors) : Http.json(saved.spec, 201)
    })
    .get(Api.routes.agent.get.path, (c) => {
      const found = app.agents.get(c.req.param("agentID"))
      return found ? Http.json(found) : missing()
    })
    .put(Api.routes.agent.update.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.agent.update.body)
      if ("response" in input) return input.response
      const saved = await app.agents.update(c.req.param("agentID"), input.data)
      if (!saved) return missing()
      return "errors" in saved ? invalid(saved.errors) : Http.json(saved.spec)
    })
    .delete(Api.routes.agent.remove.path, async (c) => {
      const removed = await app.agents.remove(c.req.param("agentID"))
      if (removed === false) return missing()
      return removed === true ? Http.empty() : invalid(removed.errors)
    })
    .get(Api.routes.agent.specs.path, () => Http.json(app.agents.list()))
    .get(Api.routes.catalog.packs.path, () => Http.json(app.packs()))
}

function missing() {
  return Http.error("not_found", "No agent with that ID")
}

function invalid(errors: AgentSpec.FieldError[]) {
  return Http.error("bad_request", errors.map((error) => `${error.path.join(".")}: ${error.message}`).join("; "))
}
