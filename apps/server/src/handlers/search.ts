import type { Artifacts } from "@xone/builder/artifacts"
import type { Builder } from "@xone/builder/builder"
import { Api } from "@xone/contracts/api"
import { Hono } from "hono"

import { Http } from "../http"

export function searchHandlers(app: Builder.Info, artifacts: Artifacts.Service) {
  return new Hono().get(Api.routes.search.query.path, async (c) => {
    const parsed = Api.routes.search.query.query.safeParse(c.req.query())
    if (!parsed.success)
      return Http.error("bad_request", parsed.error.issues.map((issue) => issue.message).join("; "))
    const term = parsed.data.q?.trim() ?? ""
    const limit = parsed.data.limit ?? 20
    const needle = term.toLowerCase()
    const [sessions, files] = await Promise.all([
      app.engine.listSessions({ ...(term ? { q: term } : {}), limit, offset: 0 }),
      artifacts.search({ q: term, limit, offset: 0 }),
    ])
    const agents = app.engine
      .summaries()
      .filter(
        (agent) =>
          !needle ||
          agent.name.toLowerCase().includes(needle) ||
          agent.description.toLowerCase().includes(needle),
      )
      .slice(0, limit)
    const runs = await Promise.all(files.items.map((hit) => app.engine.store.get(hit.runID)))
    return Http.json({
      conversations: sessions.items,
      agents,
      files: files.items.map((hit, index) => ({
        runID: hit.runID,
        agent: runs[index]?.agent ?? "",
        ...hit.artifact,
      })),
    })
  })
}
