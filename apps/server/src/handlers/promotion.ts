import type { Builder } from "@xone/builder/builder"
import type { Promotions } from "@xone/builder/promotions"
import { Api } from "@xone/contracts/api"
import { Hono } from "hono"

import { Middleware } from "../auth/middleware"
import { Http } from "../http"

/** Sharing a personal agent, and asking for a new one. Who sees and decides what is the builder's to say. */
export function promotionHandlers(app: Builder.Info) {
  const routes = Api.routes.promotion
  const hiring = Api.routes.jobRequest
  const missing = () => Http.error("not_found", "No request with that ID")
  const reply = <T extends object>(result: Promotions.Result<T> | undefined, status = 200) => {
    if (!result) return missing()
    if ("errors" in result) return Http.invalid(result.errors)
    if ("conflict" in result) return Http.conflict(result.conflict.fields, result.conflict.current)
    return Http.json(result, status)
  }

  return new Hono()
    .post(routes.preview.path, async (c) => {
      const input = await Http.body(c.req.raw, routes.preview.body)
      if ("response" in input) return input.response
      return reply(await app.promotions.preview(c.req.param("agentID"), input.data, Middleware.actorOf(c)))
    })
    .post(routes.submit.path, async (c) => {
      const input = await Http.body(c.req.raw, routes.submit.body)
      if ("response" in input) return input.response
      return reply(await app.promotions.submit(c.req.param("agentID"), input.data, Middleware.actorOf(c)), 201)
    })
    .get(routes.list.path, async (c) => Http.json(await app.promotions.list(Middleware.actorOf(c))))
    .get(routes.get.path, async (c) =>
      reply(await app.promotions.get(c.req.param("promotionID"), Middleware.actorOf(c))),
    )
    .put(routes.update.path, async (c) => {
      const input = await Http.body(c.req.raw, routes.update.body)
      if ("response" in input) return input.response
      return reply(await app.promotions.update(c.req.param("promotionID"), input.data, Middleware.actorOf(c)))
    })
    .post(routes.test.path, async (c) => {
      const input = await Http.body(c.req.raw, routes.test.body)
      if ("response" in input) return input.response
      return reply(await app.promotions.test(c.req.param("promotionID"), input.data, Middleware.actorOf(c)))
    })
    .post(routes.withdraw.path, async (c) =>
      reply(await app.promotions.withdraw(c.req.param("promotionID"), Middleware.actorOf(c))),
    )
    .post(routes.decide.path, async (c) => {
      const input = await Http.body(c.req.raw, routes.decide.body)
      if ("response" in input) return input.response
      return reply(await app.promotions.decide(c.req.param("promotionID"), input.data, Middleware.actorOf(c)))
    })
    .post(hiring.create.path, async (c) => {
      const input = await Http.body(c.req.raw, hiring.create.body)
      if ("response" in input) return input.response
      return reply(await app.jobRequests.request(input.data, Middleware.actorOf(c)), 201)
    })
    .get(hiring.list.path, async (c) => Http.json(await app.jobRequests.list(Middleware.actorOf(c))))
    .get(hiring.get.path, async (c) =>
      reply(await app.jobRequests.get(c.req.param("requestID"), Middleware.actorOf(c))),
    )
}
