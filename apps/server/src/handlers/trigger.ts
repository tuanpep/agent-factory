import type { Builder } from "@xone/builder/builder"
import type { IdentityStore } from "@xone/builder/identity-store"
import { Api } from "@xone/contracts/api"
import { Integration } from "@xone/contracts/integration"
import { Trigger } from "@xone/contracts/trigger"
import { Hono } from "hono"

import { Middleware } from "../auth/middleware"
import { Http } from "../http"

export function triggerHandlers(app: Builder.Info, identity: IdentityStore.Store) {
  const missingAgent = () => Http.error("not_found", "No agent with that ID")
  const missingTrigger = () => Http.error("not_found", "No trigger with that ID")

  async function checkRunAs(runAs: string) {
    const account = await identity.user(runAs)
    if (!account || account.disabled)
      return Http.invalid(
        [{ path: ["runAs"], message: "runAs must name an enabled user" }],
        "runAs must name an enabled user",
      )
    return undefined
  }

  return new Hono()
    .get(Api.routes.trigger.list.path, async (c) => {
      const agentID = c.req.param("agentID")
      if (!app.agents.get(agentID)) return missingAgent()
      return Http.json(await app.triggers.list(agentID, Middleware.actorOf(c)))
    })
    .post(Api.routes.trigger.create.path, async (c) => {
      const agentID = c.req.param("agentID")
      if (!app.agents.get(agentID)) return missingAgent()
      const input = await Http.body(c.req.raw, Api.routes.trigger.create.body)
      if ("response" in input) return input.response
      const invalidRunAs = await checkRunAs(input.data.runAs)
      if (invalidRunAs) return invalidRunAs
      return respond(await app.triggers.create(agentID, input.data, Middleware.actorOf(c)), 201)
    })
    .put(Api.routes.trigger.update.path, async (c) => {
      const agentID = c.req.param("agentID")
      if (!app.agents.get(agentID)) return missingAgent()
      const input = await Http.body(c.req.raw, Api.routes.trigger.update.body)
      if ("response" in input) return input.response
      const invalidRunAs = await checkRunAs(input.data.runAs)
      if (invalidRunAs) return invalidRunAs
      const saved = await app.triggers.update(agentID, c.req.param("triggerID"), input.data, Middleware.actorOf(c))
      return saved ? respond(saved) : missingTrigger()
    })
    .delete(Api.routes.trigger.remove.path, async (c) => {
      const removed = await app.triggers.remove(c.req.param("agentID"), c.req.param("triggerID"), Middleware.actorOf(c))
      return removed ? Http.empty() : missingTrigger()
    })
    .post(Api.routes.trigger.rotate.path, async (c) => {
      const rotated = await app.triggers.rotateSecret(
        c.req.param("agentID"),
        c.req.param("triggerID"),
        Middleware.actorOf(c),
      )
      return rotated ? respond(rotated) : missingTrigger()
    })
    .post(Api.routes.trigger.webhook.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.trigger.webhook.body)
      if ("response" in input) return input.response
      const secret = c.req.header(Trigger.WEBHOOK_SECRET_HEADER) ?? ""
      const outcome = await app.triggers.webhook(c.req.param("triggerID"), secret, input.data, {
        timestamp: c.req.header(Trigger.WEBHOOK_TIMESTAMP_HEADER),
        signature: c.req.header(Trigger.WEBHOOK_SIGNATURE_HEADER),
        rawBody: input.raw,
        requestID: c.req.header(Integration.REQUEST_ID_HEADER),
      })
      if ("error" in outcome) {
        const headers =
          outcome.retryAfterSeconds === undefined
            ? undefined
            : { "Retry-After": String(Math.max(1, Math.ceil(outcome.retryAfterSeconds))) }
        return Http.error(outcome.error, outcome.message, undefined, headers)
      }
      const response = Http.json(outcome.run, outcome.replayed ? 200 : 201)
      response.headers.set("Cache-Control", "no-store")
      return response
    })
    .get(Api.routes.agentKey.list.path, async (c) => {
      const agentID = c.req.param("agentID")
      if (!app.agents.get(agentID)) return missingAgent()
      return Http.json(await app.agentKeys.list(agentID, Middleware.actorOf(c)))
    })
    .post(Api.routes.agentKey.create.path, async (c) => {
      const agentID = c.req.param("agentID")
      if (!app.agents.get(agentID)) return missingAgent()
      const input = await Http.body(c.req.raw, Api.routes.agentKey.create.body)
      if ("response" in input) return input.response
      const created = await app.agentKeys.create(agentID, input.data, Middleware.actorOf(c))
      return "errors" in created ? Http.invalid(created.errors) : Http.json(created, 201)
    })
    .post(Api.routes.agentKey.revoke.path, async (c) => {
      const revoked = await app.agentKeys.revoke(c.req.param("agentID"), c.req.param("keyID"), Middleware.actorOf(c))
      return revoked ? Http.json(revoked) : Http.error("not_found", "No API key with that ID")
    })
}

function respond(saved: Builder.SavedTrigger, status = 200) {
  if ("conflict" in saved) return Http.conflict(saved.conflict.fields, saved.conflict.current)
  return "errors" in saved ? Http.invalid(saved.errors) : Http.json(saved, status)
}
