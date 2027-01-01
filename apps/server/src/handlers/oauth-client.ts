import { AuditStore } from "@xone/builder/audit-store"
import type { IdentityStore } from "@xone/builder/identity-store"
import { Api } from "@xone/contracts/api"
import type { Audit } from "@xone/contracts/audit"
import { Id } from "@xone/contracts/id"
import type { OAuthClient } from "@xone/contracts/oauth-client"
import { type Context, Hono } from "hono"

import { Middleware } from "../auth/middleware"
import { Http } from "../http"

/** Clients an admin adds by hand. */
export function oauthClientHandlers(identity: IdentityStore.Store, options: { audit: AuditStore.Store }) {
  const record = (c: Context, type: Audit.AuthType, clientID: string) => {
    const meta = AuditStore.requestMeta(c.req.raw, c.env)
    const actor = Middleware.actorOf(c).id
    return options.audit.append({
      type,
      actor,
      subject: actor,
      ip: meta.ip,
      userAgent: meta.userAgent,
      outcome: "ok",
      reason: clientID,
    })
  }
  return new Hono()
    .get(Api.routes.oauthClient.list.path, async () => Http.json(await identity.listOAuthClients()))
    .post(Api.routes.oauthClient.create.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.oauthClient.create.body)
      if ("response" in input) return input.response
      const client: OAuthClient.Info = {
        id: Id.create("oauthClient"),
        name: input.data.name,
        redirectURIs: input.data.redirectURIs,
        createdAt: new Date().toISOString(),
      }
      await identity.createOAuthClient(client)
      await record(c, "oauth.client_added", client.id)
      return Http.json(client, 201)
    })
    .delete(Api.routes.oauthClient.remove.path, async (c) => {
      const clientID = c.req.param("clientID")
      if (!(await identity.deleteOAuthClient(clientID))) return Http.error("not_found", "No client with that ID")
      await record(c, "oauth.client_removed", clientID)
      return Http.empty()
    })
}
