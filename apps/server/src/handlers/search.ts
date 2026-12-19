import { Access } from "@xone/builder/access"
import type { Artifacts } from "@xone/builder/artifacts"
import type { Builder } from "@xone/builder/builder"
import { Api } from "@xone/contracts/api"
import { Hono } from "hono"

import { Middleware } from "../auth/middleware"
import { Http } from "../http"

export function searchHandlers(app: Builder.Info, artifacts: Artifacts.Service) {
  return new Hono().get(Api.routes.search.query.path, async (c) => {
    const parsed = Http.query(c.req.raw, Api.routes.search.query.query)
    if ("response" in parsed) return parsed.response
    const term = parsed.data.q?.trim() ?? ""
    const limit = parsed.data.limit ?? 20
    const needle = term.toLowerCase()
    const actor = Middleware.actorOf(c)
    const admin = Access.isAdmin(actor)
    const runIDs = admin ? undefined : (await app.engine.store.listByUser(actor.id)).map((run) => run.id)
    const [sessions, files] = await Promise.all([
      app.engine.listSessions({ ...(term ? { q: term } : {}), limit, offset: 0 }, admin ? undefined : actor.id),
      artifacts.search({
        q: term,
        limit,
        offset: 0,
        ...(runIDs === undefined ? {} : { runIDs }),
      }),
    ])
    const agents = app.engine
      .summaries()
      .filter(
        (agent) =>
          !needle || agent.name.toLowerCase().includes(needle) || agent.description.toLowerCase().includes(needle),
      )
      .slice(0, limit)
    const runs = await app.engine.store.getRuns([...new Set(files.items.map((hit) => hit.runID))])
    const visibleFiles = files.items.filter((hit) => {
      if (admin) return true
      const run = runs.get(hit.runID)
      return run !== undefined && Access.canManage(run.userID ?? null, actor)
    })
    return Http.json({
      conversations: sessions.items,
      agents,
      files: visibleFiles.map((hit) => ({
        runID: hit.runID,
        agent: runs.get(hit.runID)?.agent ?? "",
        ...hit.artifact,
      })),
    })
  })
}
