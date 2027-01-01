import { Access } from "@xone/builder/access"
import type { Artifacts } from "@xone/builder/artifacts"
import type { Builder } from "@xone/builder/builder"
import { Api } from "@xone/contracts/api"
import { Hono } from "hono"

import { Middleware } from "../auth/middleware"
import { Http } from "../http"
import { reachableRuns } from "./artifact"

export function searchHandlers(app: Builder.Info, artifacts: Artifacts.Service) {
  return new Hono().get(Api.routes.search.query.path, async (c) => {
    const parsed = Http.query(c.req.raw, Api.routes.search.query.query)
    if ("response" in parsed) return parsed.response
    const term = parsed.data.q?.trim() ?? ""
    const limit = parsed.data.limit ?? 20
    const needle = term.toLowerCase()
    const actor = Middleware.actorOf(c)
    const admin = Access.isAdmin(actor)
    const scope = app.workspaces.agentScope(actor, parsed.data.workspaceID)
    const runIDs = await reachableRuns(app, actor, parsed.data.workspaceID)
    const [sessions, files] = await Promise.all([
      app.engine.listSessions(
        { ...(term ? { q: term } : {}), limit, offset: 0 },
        admin ? undefined : actor.id,
        scope,
        app.projects.hiddenSessions(actor),
      ),
      artifacts.search({
        q: term,
        limit,
        offset: 0,
        ...(runIDs === undefined ? {} : { runIDs }),
      }),
    ])
    const allowed = new Set(
      app.workspaces.visible(
        "agent",
        app.engine.summaries().map((agent) => agent.id),
        actor,
        parsed.data.workspaceID,
      ),
    )
    const agents = app.engine
      .summaries()
      .filter(
        (agent) =>
          allowed.has(agent.id) &&
          app.grants.mayUse(agent.id, actor) &&
          (!needle || agent.name.toLowerCase().includes(needle) || agent.description.toLowerCase().includes(needle)),
      )
      .slice(0, limit)
    const runs = await app.engine.store.getRuns([...new Set(files.items.map((hit) => hit.runID))])
    const scopedFiles = app.workspaces.scoped("run", files.items, (hit) => hit.runID, actor, parsed.data.workspaceID)
    await app.projects.index(runs.values())
    const visibleFiles = scopedFiles.filter((hit) => {
      if (admin) return true
      const run = runs.get(hit.runID)
      return run !== undefined && app.workspaces.mayReadRun(run, actor)
    })
    return Http.json({
      conversations: app.workspaces.scoped(
        "agent",
        // Conversations from before an agent was shared stay their creator's.
        sessions.items.filter((session) => !app.personalAgents.sealedRun(session, actor.id)),
        (session) => session.agentID,
        actor,
        parsed.data.workspaceID,
      ),
      agents,
      files: visibleFiles.map((hit) => ({
        runID: hit.runID,
        agent: runs.get(hit.runID)?.agent ?? "",
        ...hit.artifact,
      })),
    })
  })
}
