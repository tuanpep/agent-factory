import type { Builder } from "@xone/builder/builder"
import type { IdentityStore } from "@xone/builder/identity-store"
import { Api } from "@xone/contracts/api"
import type { Connection } from "@xone/contracts/connection"
import { Hono, type Context } from "hono"

import { Middleware } from "../auth/middleware"
import { Http } from "../http"

/** Fixed same-origin callback result page: no scripts, no provider text and no redirect. */
function resultPage(ok: boolean) {
  const heading = ok ? "Connection complete" : "Connection could not be completed"
  const detail = ok ? "You can close this window and return to the app." : "Return to the app and try connecting again."
  const body = `<!doctype html><html><head><meta charset="utf-8"><title>${heading}</title></head><body><h1>${heading}</h1><p>${detail}</p></body></html>`
  return new Response(body, {
    status: ok ? 200 : 400,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "content-security-policy": "default-src 'none'",
      "x-content-type-options": "nosniff",
    },
  })
}

export function connectionHandlers(app: Builder.Info, identity: IdentityStore.Store) {
  const connections = app.connections
  /** Resumes the owner's runs that wait for this account. Nobody else's: a personal connection is only theirs. */
  const resume = async ({ toolboxID, authSchemeID, ownerID, id, scope, status, disabled }: Connection.Metadata) => {
    if (scope !== "personal" || ownerID === null || status !== "authorized" || disabled) return
    await app.engine.connected({ toolboxID, authSchemeID, userID: ownerID }, id)
  }
  const names = async () => new Map((await identity.listUsers()).map((account) => [account.id, account.name]))
  const named = (metadata: Connection.Metadata, lookup: Map<string, string>): Connection.Metadata =>
    metadata.ownerID === null ? metadata : { ...metadata, ownerName: lookup.get(metadata.ownerID) ?? null }
  /**
   * A shared connection is the organization's, so changing one needs a recent sign-in. Personal ones do not: people
   * who sign in with SSO or a passkey have no way to confirm in the sites' dialog yet.
   */
  const sharedStepUp = async (c: Context, id: string) =>
    ["shared", "agent"].includes((await connections.get(id, Middleware.actorOf(c)))?.scope ?? "")
      ? Middleware.stepUp(c)
      : undefined
  return new Hono()
    .get(Api.routes.connection.list.path, async (c) => {
      const query = Http.query(c.req.raw, Api.routes.connection.list.query)
      if ("response" in query) return query.response
      const actor = Middleware.actorOf(c)
      const lookup = await names()
      const listed = app.workspaces.scoped(
        "toolbox",
        await connections.list(actor),
        (entry) => entry.toolboxID,
        actor,
        query.data.workspaceID,
      )
      return Http.json(listed.map((entry) => named(entry, lookup)))
    })
    .post(Api.routes.connection.create.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.connection.create.body)
      if ("response" in input) return input.response
      const refused = input.data.scope === "shared" || input.data.scope === "agent" ? Middleware.stepUp(c) : undefined
      if (refused) return refused
      const saved = await connections.create(input.data, Middleware.actorOf(c))
      if ("errors" in saved) return Http.invalid(saved.errors)
      if ("conflict" in saved) return Http.conflict(saved.conflict.fields, saved.conflict.current)
      await resume(saved.connection)
      return Http.json(named(saved.connection, await names()), 201)
    })
    .get(Api.routes.connection.get.path, async (c) => {
      const found = await connections.get(c.req.param("connectionID"), Middleware.actorOf(c))
      return found ? Http.json(named(found, await names())) : missing()
    })
    .patch(Api.routes.connection.update.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.connection.update.body)
      if ("response" in input) return input.response
      const refused = await sharedStepUp(c, c.req.param("connectionID"))
      if (refused) return refused
      const saved = await connections.update(c.req.param("connectionID"), input.data, Middleware.actorOf(c))
      if (!saved) return missing()
      if ("errors" in saved) return Http.invalid(saved.errors)
      if ("conflict" in saved) return Http.conflict(saved.conflict.fields, saved.conflict.current)
      await resume(saved.connection)
      return Http.json(named(saved.connection, await names()))
    })
    .delete(Api.routes.connection.remove.path, async (c) => {
      const refused = await sharedStepUp(c, c.req.param("connectionID"))
      if (refused) return refused
      const removed = await connections.remove(c.req.param("connectionID"), Middleware.actorOf(c))
      return removed ? Http.empty() : missing()
    })
    .post(Api.routes.connection.oauthStart.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.connection.oauthStart.body)
      if ("response" in input) return input.response
      const refused = input.data.scope === "shared" || input.data.scope === "agent" ? Middleware.stepUp(c) : undefined
      if (refused) return refused
      const started = await connections.oauthStart(input.data, Middleware.actorOf(c))
      return "errors" in started ? Http.invalid(started.errors) : Http.json(started)
    })
    .get(Api.routes.connection.oauthCallback.path, async (c) => {
      const query = Http.query(c.req.raw, Api.routes.connection.oauthCallback.query)
      if ("response" in query) return resultPage(false)
      const completed = await connections.oauthCallback(query.data)
      if (completed.connection) await resume(completed.connection)
      return resultPage(completed.ok)
    })
}

function missing() {
  return Http.error("not_found", "No connection with that ID")
}
