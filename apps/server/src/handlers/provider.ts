import type { Builder } from "@xone/builder/builder"
import { Api } from "@xone/contracts/api"
import { Provider } from "@xone/contracts/provider"
import { Hono } from "hono"

import { Middleware } from "../auth/middleware"
import { Http } from "../http"

export function providerHandlers(app: Builder.Info) {
  const providers = app.providers
  return new Hono()
    .get(Api.routes.provider.list.path, (c) => {
      // Once locations are enforced, builders are offered approved services only; admins still manage every one.
      const all = providers.list()
      return Http.json(
        Middleware.actorOf(c)?.role === "admin"
          ? all
          : all.filter((provider) => app.processing.offered(Provider.endpoint(provider))),
      )
    })
    .post(Api.routes.provider.create.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.provider.create.body)
      if ("response" in input) return input.response
      return respond(await providers.create(input.data, Middleware.actorOf(c)), 201)
    })
    .get(Api.routes.provider.get.path, (c) => {
      const found = providers.get(c.req.param("providerID"))
      return found ? Http.json(found) : missing()
    })
    .put(Api.routes.provider.update.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.provider.update.body)
      if ("response" in input) return input.response
      const saved = await providers.update(c.req.param("providerID"), input.data, Middleware.actorOf(c))
      return saved ? respond(saved) : missing()
    })
    .delete(Api.routes.provider.remove.path, async (c) => {
      const removed = await providers.remove(c.req.param("providerID"), Middleware.actorOf(c))
      if (removed === false) return missing()
      return removed === true ? Http.empty() : Http.invalid(removed.errors)
    })
}

function missing() {
  return Http.error("not_found", "No model provider with that ID")
}

function respond(
  saved:
    { provider: Provider.Detail } | { errors: Provider.FieldError[] } | { conflict: Builder.Conflict<Provider.Detail> },
  status = 200,
) {
  if ("conflict" in saved) return Http.conflict(saved.conflict.fields, saved.conflict.current)
  return "errors" in saved ? Http.invalid(saved.errors) : Http.json(saved.provider, status)
}
