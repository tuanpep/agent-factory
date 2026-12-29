import type { Builder } from "@xone/builder/builder"
import { Api } from "@xone/contracts/api"
import { Hono } from "hono"

import { Middleware } from "../auth/middleware"
import { Http } from "../http"

export function pluginHandlers(app: Builder.Info) {
  return new Hono()
    .get(Api.routes.plugin.export.path, async (c) => {
      const query = Http.query(c.req.raw, Api.routes.plugin.export.query)
      if ("response" in query) return query.response
      const exported = await app.plugins.export(query.data, Middleware.actorOf(c)!)
      return "errors" in exported ? Http.invalid(exported.errors) : Http.json(exported)
    })
    .post(Api.routes.plugin.preview.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.plugin.preview.body)
      if ("response" in input) return input.response
      const preview = await app.plugins.preview(input.data, Middleware.actorOf(c)!)
      return "errors" in preview ? Http.invalid(preview.errors) : Http.json(preview)
    })
    .post(Api.routes.plugin.apply.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.plugin.apply.body)
      if ("response" in input) return input.response
      const actor = Middleware.actorOf(c)!
      // Writing a skill needs what `registry.import` needs: a recent sign-in, and the admin scope on an admin's token.
      const scopes = Middleware.tokenScopesOf(c)
      const unscoped = actor.role === "admin" && scopes !== undefined && !scopes.includes("admin")
      const stepUp = Middleware.stepUp(c)
      const skills = !stepUp && !unscoped
      if (!skills) {
        const preview = await app.plugins.preview(input.data, actor)
        if ("errors" in preview) return Http.invalid(preview.errors)
        const chosen = input.data.items
        const wanted = preview.items.some(
          (item) =>
            item.kind === "skill" &&
            (item.action === "create" || item.action === "update") &&
            (chosen ? chosen.includes(item.key) : !item.edited),
        )
        if (wanted) return unscoped ? Http.error("forbidden", "This token lacks the admin scope") : stepUp!
      }
      const applied = await app.plugins.apply(input.data, actor, { skills })
      return "errors" in applied ? Http.invalid(applied.errors) : Http.json(applied)
    })
}
