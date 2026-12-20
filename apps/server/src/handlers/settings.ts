import type { Builder } from "@xone/builder/builder"
import { Api } from "@xone/contracts/api"
import { Hono } from "hono"

import { Middleware } from "../auth/middleware"
import { Http } from "../http"

export function settingsHandlers(app: Builder.Info) {
  return new Hono()
    .get(Api.routes.settings.get.path, () => Http.json(app.settings.get()))
    .put(Api.routes.settings.update.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.settings.update.body)
      if ("response" in input) return input.response
      const saved = await app.settings.update(input.data, Middleware.actorOf(c))
      if ("conflict" in saved) return Http.conflict(saved.conflict.fields, saved.conflict.current)
      return "errors" in saved
        ? Http.error("bad_request", saved.errors.map((error) => `${error.path.join(".")}: ${error.message}`).join("; "))
        : Http.json(saved)
    })
    .get(Api.routes.settings.preferences.path, async () => Http.json(await app.preferences.get()))
    .patch(Api.routes.settings.updatePreferences.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.settings.updatePreferences.body)
      if ("response" in input) return input.response
      const saved = await app.preferences.update(input.data)
      return "conflict" in saved ? Http.conflict(saved.conflict.fields, saved.conflict.current) : Http.json(saved)
    })
}
