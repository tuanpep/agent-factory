import type { Builder } from "@xone/builder/builder"
import { Api } from "@xone/contracts/api"
import { Integration } from "@xone/contracts/integration"
import { Hono } from "hono"

import { Middleware } from "../auth/middleware"
import { Http } from "../http"

/** Binding administration, and the status a bound agent key reads for its own requests. */
export function integrationHandlers(app: Builder.Info) {
  const missingAgent = () => Http.error("not_found", "No agent with that ID")
  const missingRequest = () => Http.error("not_found", "No run for that request ID")

  return new Hono()
    .get(Api.routes.integration.list.path, async (c) => {
      const agentID = c.req.param("agentID")
      if (!app.agents.get(agentID)) return missingAgent()
      return Http.json(await app.integrations.list(agentID, Middleware.actorOf(c)))
    })
    .post(Api.routes.integration.create.path, async (c) => {
      const agentID = c.req.param("agentID")
      if (!app.agents.get(agentID)) return missingAgent()
      const input = await Http.body(c.req.raw, Api.routes.integration.create.body)
      if ("response" in input) return input.response
      const created = await app.integrations.create(agentID, input.data, Middleware.actorOf(c))
      return "errors" in created ? Http.invalid(created.errors) : Http.json(created.binding, 201)
    })
    .post(Api.routes.integration.revoke.path, async (c) => {
      const revoked = await app.integrations.revoke(
        c.req.param("agentID"),
        c.req.param("bindingID"),
        Middleware.actorOf(c),
      )
      return revoked ? Http.json(revoked) : Http.error("not_found", "No binding with that ID")
    })
    .get(Api.routes.integration.status.path, async (c) => {
      const key = Middleware.agentKeyOf(c)
      const requestID = Integration.RequestID.safeParse(c.req.param("requestID"))
      if (!key || !requestID.success) return missingRequest()
      const status = await app.integrations.status({ kind: "agent_key", keyID: key.id as never }, requestID.data)
      return status ? Http.json(status) : missingRequest()
    })
}
