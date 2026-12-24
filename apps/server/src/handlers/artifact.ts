import { Access } from "@xone/builder/access"
import { Artifacts } from "@xone/builder/artifacts"
import type { Builder } from "@xone/builder/builder"
import { Api } from "@xone/contracts/api"
import type { Artifact } from "@xone/contracts/artifact"
import { Hono } from "hono"

import { Middleware } from "../auth/middleware"
import { Http } from "../http"

export function artifactHandlers(
  app: Builder.Info,
  artifacts: Artifacts.Service,
  options: { publicUrl?: string } = {},
) {
  return new Hono()
    .get(Api.routes.artifact.list.path, async (c) => {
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
    .post(Api.routes.artifact.link.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.artifact.link.body)
      if ("response" in input) return input.response
      const artifactID = c.req.param("artifactID")
      const actor = Middleware.actorOf(c)
      const found = await artifacts.lookup(artifactID).catch((cause: unknown) => {
        if (cause instanceof Artifacts.Unavailable) return Http.error("upstream", cause.message)
        throw cause
      })
      if (found instanceof Response) return found
      if (!found) return Http.error("not_found", "No ready artifact with that ID")
      const run = await app.engine.store.get(found.runID)
      if (!run || !Access.canManage(run.userID ?? null, actor))
        return Http.error("not_found", "No ready artifact with that ID")
      const { token, expiresAt } = artifacts.link(
        artifactID,
        input.data.expiresInSeconds,
        Date.now(),
        artifacts.expiresAt(found.info),
      )
      const path = `${Api.path(Api.routes.artifact.download.path, { artifactID })}?token=${encodeURIComponent(token)}`
      const base = options.publicUrl?.replace(/\/+$/, "") ?? ""
      return Http.json({ url: `${base}${path}`, expiresAt })
    })
    .get(Api.routes.artifact.download.path, async (c) => {
      const query = Http.query(c.req.raw, Api.routes.artifact.download.query)
      if ("response" in query) return query.response
      const artifactID = c.req.param("artifactID")
      if (!artifacts.verifyLink(artifactID, query.data.token))
        return Http.error("unauthorized", "This download link is invalid or has expired")
      return artifactResponse(async () => {
        const file = await artifacts.downloadByID(artifactID, c.req.raw.signal)
        if (!file) return Http.error("not_found", "No ready artifact with that ID")
        return downloadResponse(file.info, file.blob)
      })
    })
}

export function downloadResponse(info: Artifact.Info, blob: Blob) {
  const filename = encodeURIComponent(info.filename).replace(
    /[!'()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  )
  return new Response(blob, {
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Disposition": `attachment; filename*=UTF-8''${filename}`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
    },
  })
}

export async function artifactResponse(make: () => Promise<Response>) {
  return make().catch((cause: unknown) => {
    if (cause instanceof Artifacts.Unavailable) return Http.error("upstream", cause.message)
    throw cause
  })
}

function timeSince(time: Artifact.ListQuery["time"]): number | undefined {
  if (!time || time === "any") return undefined
  const now = new Date()
  if (time === "today") return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  return now.getTime() - (time === "week" ? 7 : 30) * 24 * 60 * 60 * 1000
}
