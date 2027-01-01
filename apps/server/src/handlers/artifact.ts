import { Access } from "@xone/builder/access"
import { Artifacts } from "@xone/builder/artifacts"
import type { Builder } from "@xone/builder/builder"
import { Api } from "@xone/contracts/api"
import type { Artifact } from "@xone/contracts/artifact"
import type { Auth } from "@xone/contracts/auth"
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
      const runIDs = await reachableRuns(app, actor, query.data.workspaceID)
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
      await app.projects.index(runs.values())
      const visibleItems = result.items.filter((hit) => {
        if (admin) return true
        const run = runs.get(hit.runID)
        return run !== undefined && app.workspaces.mayReadRun(run, actor)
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
      if (run) await app.projects.index([run])
      if (!run || !app.workspaces.mayReadRun(run, actor))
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

/** The runs whose artifacts this caller may search, or undefined for all of them. */
export async function reachableRuns(
  app: Builder.Info,
  actor: Auth.Actor,
  workspaceID?: string,
): Promise<string[] | undefined> {
  const store = app.engine.store
  const reachable = app.workspaces.reach("run", actor, workspaceID)
  if (!Access.isAdmin(actor)) {
    const own = [...(await store.getRuns(await store.runIDsByUser(actor.id))).values()]
    const shared = await Promise.all(app.projects.memberSessions(actor.id).map((id) => app.engine.sessionRuns(id)))
    const mine = await app.projects.readable(own, actor)
    return [...new Set([...mine, ...shared.flat()].map((run) => run.id))].filter(reachable)
  }
  const narrowed = (workspaceID ?? app.workspaces.requested()) !== undefined && app.workspaces.enforced()
  const hidden = new Set(app.personalAgents.hiddenIDs(actor.id))
  if (!narrowed && !hidden.size && !app.personalAgents.any()) return undefined
  return (await store.list(10_000))
    .filter((run) => !hidden.has(run.agentID) && !app.personalAgents.sealedRun(run, actor.id))
    .map((run) => run.id)
    .filter(reachable)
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
