import type { Builder } from "@xone/builder/builder"
import { Api } from "@xone/contracts/api"
import type { Toolbox } from "@xone/contracts/toolbox"
import { Hono } from "hono"

import { Http } from "../http"

export function toolboxHandlers(app: Builder.Info) {
  const toolboxes = app.toolboxes
  return new Hono()
    .get(Api.routes.toolbox.list.path, () => Http.json(toolboxes.list()))
    .post(Api.routes.toolbox.create.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.toolbox.create.body)
      if ("response" in input) return input.response
      const saved = await toolboxes.create(input.data)
      return "errors" in saved ? invalid(saved.errors) : Http.json(saved.detail, 201)
    })
    .get(Api.routes.toolbox.get.path, (c) => {
      const found = toolboxes.get(c.req.param("toolboxID"))
      return found ? Http.json(found) : missing()
    })
    .put(Api.routes.toolbox.update.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.toolbox.update.body)
      if ("response" in input) return input.response
      const saved = await toolboxes.update(c.req.param("toolboxID"), input.data)
      if (!saved) return missing()
      return "errors" in saved ? invalid(saved.errors) : Http.json(saved.detail)
    })
    .delete(Api.routes.toolbox.remove.path, async (c) => {
      const removed = await toolboxes.remove(c.req.param("toolboxID"))
      if (removed === false) return missing()
      return removed === true ? Http.empty() : invalid(removed.errors)
    })
    .post(Api.routes.toolbox.validate.path, (c) => {
      const result = toolboxes.validate(c.req.param("toolboxID"))
      return result ? Http.json(result) : missing()
    })
    .post(Api.routes.toolbox.test.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.toolbox.test.body)
      if ("response" in input) return input.response
      const result = await toolboxes.test(c.req.param("toolboxID"), input.data)
      if (!result) return missing()
      return "errors" in result ? invalid(result.errors) : Http.json(result)
    })
    .post(Api.routes.toolbox.publish.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.toolbox.publish.body)
      if ("response" in input) return input.response
      const saved = await toolboxes.publish(c.req.param("toolboxID"), input.data)
      if (!saved) return missing()
      return "errors" in saved ? invalid(saved.errors) : Http.json(saved.detail)
    })
    .get(Api.routes.toolbox.versions.path, (c) => {
      const versions = toolboxes.versions(c.req.param("toolboxID"))
      return versions ? Http.json(versions) : missing()
    })
    .get(Api.routes.toolbox.version.path, (c) => {
      const version = Number(c.req.param("version"))
      if (!Number.isInteger(version) || version < 1)
        return Http.error("bad_request", "Version must be a positive integer")
      const found = toolboxes.version(c.req.param("toolboxID"), version)
      return found ? Http.json(found) : missing()
    })
    .post(Api.routes.toolbox.rollback.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.toolbox.rollback.body)
      if ("response" in input) return input.response
      const saved = await toolboxes.rollback(c.req.param("toolboxID"), input.data)
      if (!saved) return missing()
      return "errors" in saved ? invalid(saved.errors) : Http.json(saved.detail)
    })
    .get(Api.routes.catalog.tools.path, () => Http.json(app.catalogTools()))
}

function missing() {
  return Http.error("not_found", "No toolbox with that ID")
}

function invalid(errors: Toolbox.FieldError[]) {
  return Http.error("bad_request", errors.map((error) => `${error.path.join(".")}: ${error.message}`).join("; "))
}
