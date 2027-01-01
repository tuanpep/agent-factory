import type { Builder } from "@xone/builder/builder"
import { Api } from "@xone/contracts/api"
import { Hono } from "hono"

import { Middleware } from "../auth/middleware"
import { Http } from "../http"

export function approvalHandlers(app: Builder.Info) {
  const missing = () => Http.error("not_found", "No review with that ID")

  async function decided(result: Awaited<ReturnType<Builder.Info["approvals"]["approve"]>>) {
    if (!result) return missing()
    if ("errors" in result) return Http.invalid(result.errors)
    if ("conflict" in result) return Http.conflict(result.conflict.fields, result.conflict.current)
    return Http.json(result.item)
  }

  return new Hono()
    .get(Api.routes.approval.list.path, (c) => {
      const query = Http.query(c.req.raw, Api.routes.approval.list.query)
      if ("response" in query) return query.response
      return Http.json(app.approvals.list(query.data, Middleware.actorOf(c)))
    })
    .get(Api.routes.approval.get.path, (c) => {
      const item = app.approvals.get(c.req.param("approvalID"), Middleware.actorOf(c))
      return item ? Http.json(item) : missing()
    })
    .post(Api.routes.approval.approve.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.approval.approve.body)
      if ("response" in input) return input.response
      return decided(await app.approvals.approve(c.req.param("approvalID"), input.data, Middleware.actorOf(c)))
    })
    .post(Api.routes.approval.reject.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.approval.reject.body)
      if ("response" in input) return input.response
      return decided(await app.approvals.reject(c.req.param("approvalID"), input.data, Middleware.actorOf(c)))
    })
}
