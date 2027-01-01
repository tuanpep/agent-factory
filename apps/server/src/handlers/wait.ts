import type { Engine } from "@xone/agent/engine"
import { Access } from "@xone/builder/access"
import type { Builder } from "@xone/builder/builder"
import { Api } from "@xone/contracts/api"
import type { Auth } from "@xone/contracts/auth"
import { Hono } from "hono"

import { Middleware } from "../auth/middleware"
import { Http } from "../http"

/** Who is answering, by their role as it is now: a role taken away since a request was made no longer counts. */
export function responderOf(actor: Auth.Actor): Engine.Responder {
  return { id: actor.id, admin: Access.isAdmin(actor) }
}

/**
 * Stored pending requests. Each belongs to the person the run is for, or to the owner and backup when the agent acted.
 * Admins stay a recorded fallback. Anyone else is told it does not exist. A decided wait keeps answering `get` with the
 * decision, so a reply whose response was lost can be read back.
 */
/** Pending requests in workspaces the caller still belongs to. */
export async function reachableWaits(app: Builder.Info, actor: Auth.Actor, runID?: string, workspaceID?: string) {
  const waits = await shared(app, actor, await app.engine.pendingWaits(responderOf(actor), runID))
  if (!app.workspaces.enforced()) return waits
  const reachable = app.workspaces.reach("run", actor, runID === undefined ? workspaceID : undefined)
  return runID === undefined
    ? waits.filter((wait) => reachable(wait.runID))
    : waits.filter((wait) => !app.workspaces.hides("run", wait.runID, actor))
}

/** One wait, unless its run belongs to a workspace the caller is not in. */
export async function reachableWait(app: Builder.Info, waitID: string, actor: Auth.Actor) {
  const wait = await app.engine.getWait(waitID, responderOf(actor))
  return wait && !app.workspaces.hides("run", wait.runID, actor) && (await shared(app, actor, [wait])).length
    ? wait
    : undefined
}

/** Leaves out the requests of someone else's personal agent, which even an admin may not answer or read. */
async function shared<T extends { runID: string; role?: unknown }>(app: Builder.Info, actor: Auth.Actor, waits: T[]) {
  if ((!app.personalAgents.any() && !app.projects.any()) || !waits.length) return waits
  const runs = await app.engine.store.getRuns([...new Set(waits.map((wait) => wait.runID))])
  await app.projects.index(runs.values())
  return waits.filter((wait) => {
    const run = runs.get(wait.runID)
    // A request put to a role is answered by whoever holds it, in a project or not.
    const outside =
      !!run &&
      wait.role === undefined &&
      !Access.isAdmin(actor) &&
      app.projects.runStanding(run, actor.id)?.member === false
    return !outside && !app.personalAgents.hidden(run?.agentID ?? "", actor.id)
  })
}

export function waitHandlers(app: Builder.Info) {
  const engine = app.engine
  return new Hono()
    .get(Api.routes.wait.list.path, async (c) => {
      const query = Http.query(c.req.raw, Api.routes.wait.list.query)
      if ("response" in query) return query.response
      return Http.json(await reachableWaits(app, Middleware.actorOf(c), query.data.runID, query.data.workspaceID))
    })
    .get(Api.routes.wait.get.path, async (c) => {
      const wait = await reachableWait(app, c.req.param("waitID"), Middleware.actorOf(c))
      return wait ? Http.json(wait) : missing()
    })
    .post(Api.routes.wait.reply.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.wait.reply.body)
      if ("response" in input) return input.response
      if (app.workspaces.enforced() && !(await reachableWait(app, c.req.param("waitID"), Middleware.actorOf(c))))
        return missing()
      const answered = await engine.answer(c.req.param("waitID"), input.data, responderOf(Middleware.actorOf(c)))
      if (answered.kind === "missing") return missing()
      if (answered.kind === "invalid") return Http.error("bad_request", answered.error)
      if (answered.kind === "accepted") return Http.json(answered.wait)
      return Http.conflict([{ path: ["action"], message: "This request is already closed" }], answered.wait)
    })
}

function missing() {
  return Http.error("not_found", "No request with that ID")
}
