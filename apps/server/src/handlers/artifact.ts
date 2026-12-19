import { Access } from "@xone/builder/access"
import { Artifacts } from "@xone/builder/artifacts"
import type { Builder } from "@xone/builder/builder"
import { Api } from "@xone/contracts/api"
import type { Artifact } from "@xone/contracts/artifact"
import { Hono } from "hono"

import { Middleware } from "../auth/middleware"
import { Http } from "../http"

export function artifactHandlers(app: Builder.Info, artifacts: Artifacts.Service) {
  return new Hono().get(Api.routes.artifact.list.path, async (c) => {
    const query = Http.query(c.req.raw, Api.routes.artifact.list.query)
    if ("response" in query) return query.response
    const since = timeSince(query.data.time)
    const actor = Middleware.actorOf(c)
    const admin = Access.isAdmin(actor)
    const runIDs = admin ? undefined : (await app.engine.store.listByUser(actor.id)).map((run) => run.id)
    const result = await artifacts
      .search({
        ...(query.data.q ? { q: query.data.q } : {}),
        ...(since === undefined ? {} : { since }),
        ...(runIDs === undefined ? {} : { runIDs }),
        limit: query.data.limit ?? 50,
        offset: query.data.offset ?? 0,
      })
      .catch((cause: unknown) => {
        if (cause instanceof Artifacts.Unavailable) return Http.error("upstream", cause.message)
        throw cause
      })
    if (result instanceof Response) return result
    const hitRunIDs = [...new Set(result.items.map((hit) => hit.runID))]
    const runs = await app.engine.store.getRuns(hitRunIDs)
    const visibleItems = result.items.filter((hit) => {
      if (admin) return true
      const run = runs.get(hit.runID)
      return run !== undefined && Access.canManage(run.userID ?? null, actor)
    })
    return Http.json(
      {
        items: visibleItems.map((hit) => {
          const run = runs.get(hit.runID)
          return {
            runID: hit.runID,
            agent: run?.agent ?? "",
            sessionID: run?.sessionID ?? null,
            ...hit.artifact,
          }
        }),
        total: result.total,
      },
      200,
      { "Cache-Control": "no-store" },
    )
  })
}

function timeSince(time: Artifact.ListQuery["time"]): number | undefined {
  if (!time || time === "any") return undefined
  const now = new Date()
  if (time === "today") return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  return now.getTime() - (time === "week" ? 7 : 30) * 24 * 60 * 60 * 1000
}
