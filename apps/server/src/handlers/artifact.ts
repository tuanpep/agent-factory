import { Artifacts } from "@xone/builder/artifacts"
import type { Builder } from "@xone/builder/builder"
import { Api } from "@xone/contracts/api"
import type { Artifact } from "@xone/contracts/artifact"
import { Hono } from "hono"

import { Http } from "../http"

export function artifactHandlers(app: Builder.Info, artifacts: Artifacts.Service) {
  return new Hono().get(Api.routes.artifact.list.path, async (c) => {
    const query = Api.routes.artifact.list.query.safeParse(c.req.query())
    if (!query.success) return Http.error("bad_request", query.error.issues.map((issue) => issue.message).join("; "))
    const since = timeSince(query.data.time)
    const result = await artifacts
      .search({
        ...(query.data.q ? { q: query.data.q } : {}),
        ...(since === undefined ? {} : { since }),
        limit: query.data.limit ?? 50,
        offset: query.data.offset ?? 0,
      })
      .catch((cause: unknown) => {
        if (cause instanceof Artifacts.Unavailable) return Http.error("upstream", cause.message)
        throw cause
      })
    if (result instanceof Response) return result
    const runIDs = [...new Set(result.items.map((hit) => hit.runID))]
    const runs = new Map(
      await Promise.all(runIDs.map(async (runID) => [runID, await app.engine.store.get(runID)] as const)),
    )
    return Http.json(
      {
        items: result.items.map((hit) => {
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
