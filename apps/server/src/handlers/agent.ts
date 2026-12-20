import { Api } from "@xone/contracts/api"
import type { AgentSpec } from "@xone/contracts/agent-spec"
import type { Builder } from "@xone/builder/builder"
import { Hono } from "hono"

import { Middleware } from "../auth/middleware"
import { Http } from "../http"

export function agentHandlers(app: Builder.Info) {
  return new Hono()
    .get(Api.routes.agent.list.path, () => Http.json(app.engine.summaries()))
    .post(Api.routes.agent.create.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.agent.create.body)
      if ("response" in input) return input.response
      return respond(await app.agents.create(input.data), 201)
    })
    .get(Api.routes.agent.get.path, (c) => {
      const found = app.agents.get(c.req.param("agentID"))
      return found ? Http.json(found) : missing()
    })
    .put(Api.routes.agent.update.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.agent.update.body)
      if ("response" in input) return input.response
      const saved = await app.agents.update(c.req.param("agentID"), input.data)
      return saved ? respond(saved) : missing()
    })
    .get(Api.routes.agent.versions.path, async (c) => {
      const versions = await app.agents.versions(c.req.param("agentID"))
      return versions ? Http.json(versions) : missing()
    })
    .get(Api.routes.agent.version.path, async (c) => {
      const version = Number(c.req.param("version"))
      if (!Number.isInteger(version) || version < 1)
        return Http.error("bad_request", "Version must be a positive integer")
      const found = await app.agents.version(c.req.param("agentID"), version)
      return found ? Http.json(found) : missing()
    })
    .get(Api.routes.agent.diff.path, async (c) => {
      const from = Number(c.req.param("from"))
      const to = Number(c.req.param("to"))
      if (!Number.isInteger(from) || from < 1 || !Number.isInteger(to) || to < 1)
        return Http.error("bad_request", "Versions must be positive integers")
      const diff = await app.agents.diff(c.req.param("agentID"), from, to)
      return diff ? Http.json(diff) : missing()
    })
    .delete(Api.routes.agent.remove.path, async (c) => {
      const removed = await app.agents.remove(c.req.param("agentID"))
      if (removed === false) return missing()
      return removed === true ? Http.empty() : invalid(removed.errors)
    })
    .get(Api.routes.agent.specs.path, () => Http.json(app.agents.list()))
    .get(Api.routes.agent.export.path, async (c) => {
      const query = Http.query(c.req.raw, Api.routes.agent.export.query)
      if ("response" in query) return query.response
      const exported = await app.agents.export(c.req.param("agentID"), query.data)
      if (!exported) return missing()
      if ("errors" in exported) return invalid(exported.errors)
      return new Response(exported.content.slice().buffer, {
        headers: {
          "Content-Type": exported.contentType,
          "Content-Disposition": `attachment; filename="${exported.filename}"`,
        },
      })
    })
    .post(Api.routes.agent.import.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.agent.import.body)
      if ("response" in input) return input.response
      const manifest = input.data.manifest
      const existing =
        input.data.agentID !== undefined
          ? app.agents.get(input.data.agentID)
          : app.agents.list().find((entry) => entry.spec.name.toLowerCase() === manifest.name.toLowerCase())
      const saved = await app.agents.import(input.data, Middleware.actorOf(c))
      if (!saved) return missing()
      return respond(saved, existing ? 200 : 201)
    })
}

function missing() {
  return Http.error("not_found", "No agent with that ID")
}

function respond(saved: Builder.Saved, status = 200) {
  if ("conflict" in saved) return Http.conflict(saved.conflict.fields, saved.conflict.current)
  return "errors" in saved ? invalid(saved.errors) : Http.json(saved.spec, status)
}

function invalid(errors: AgentSpec.FieldError[]) {
  return Http.error("bad_request", errors.map((error) => `${error.path.join(".")}: ${error.message}`).join("; "))
}
