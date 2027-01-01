import type { Builder } from "@xone/builder/builder"
import type { IdentityStore } from "@xone/builder/identity-store"
import { Api } from "@xone/contracts/api"
import type { RunAudit } from "@xone/contracts/run-audit"
import { Hono } from "hono"

import { Middleware } from "../auth/middleware"
import { Http } from "../http"

export function auditHandlers(app: Builder.Info, identity: IdentityStore.Store) {
  const named = async (node: RunAudit.Node): Promise<RunAudit.Node> => {
    const { userID } = node.initiator
    const account = userID === undefined ? undefined : await identity.user(userID)
    return {
      ...node,
      initiator: { ...node.initiator, ...(account ? { name: account.name } : {}) },
      children: await Promise.all(node.children.map(named)),
    }
  }
  /** One run's audit for this caller, decided on every request. An agent key has no audit. */
  const runAudit = async (runID: string, actor: ReturnType<typeof Middleware.actorOf>, agentKey: boolean) => {
    const found = agentKey ? undefined : await app.auditRun(runID, actor)
    return found && { ...found, run: await named(found.run) }
  }
  return new Hono()
    .get(Api.routes.run.audit.path, async (c) => {
      const found = await runAudit(c.req.param("runID"), Middleware.actorOf(c), Boolean(Middleware.agentKeyOf(c)))
      return found
        ? Http.json(found, 200, { "Cache-Control": "no-store" })
        : Http.error("not_found", "No run with that ID")
    })
    .get(Api.routes.run.auditExport.path, async (c) => {
      const found = await runAudit(c.req.param("runID"), Middleware.actorOf(c), Boolean(Middleware.agentKeyOf(c)))
      return found
        ? Http.json(found, 200, {
            "Content-Disposition": `attachment; filename="run-audit-${found.run.runID}.json"`,
            "Cache-Control": "no-store",
          })
        : Http.error("not_found", "No run with that ID")
    })
    .get(Api.routes.audit.stream.path, async (c) => {
      const query = Http.query(c.req.raw, Api.routes.audit.stream.query)
      if ("response" in query) return query.response
      return Http.json(await app.auditStream.read(query.data), 200, { "Cache-Control": "no-store" })
    })
    .get(Api.routes.audit.toolboxCalls.path, async (c) => {
      const query = Http.query(c.req.raw, Api.routes.audit.toolboxCalls.query)
      if ("response" in query) return query.response
      const exported = await app.auditToolboxCalls(query.data)
      const stamp = exported.generatedAt.replace(/[:.]/g, "-")
      return Http.json(exported, 200, {
        "Content-Disposition": `attachment; filename="toolbox-audit-${stamp}.json"`,
        "Cache-Control": "no-store",
      })
    })
    .get(Api.routes.audit.auth.path, async (c) => {
      const query = Http.query(c.req.raw, Api.routes.audit.auth.query)
      if ("response" in query) return query.response
      const exported = await app.auditAuth(query.data)
      const stamp = exported.generatedAt.replace(/[:.]/g, "-")
      return Http.json(exported, 200, {
        "Content-Disposition": `attachment; filename="auth-audit-${stamp}.json"`,
        "Cache-Control": "no-store",
      })
    })
    .get(Api.routes.audit.runs.path, async (c) => {
      const query = Http.query(c.req.raw, Api.routes.audit.runs.query)
      if ("response" in query) return query.response
      return Http.json(await app.runFacts.list(query.data), 200, { "Cache-Control": "no-store" })
    })
    .get(Api.routes.audit.config.path, async (c) => {
      const query = Http.query(c.req.raw, Api.routes.audit.config.query)
      if ("response" in query) return query.response
      const exported = await app.auditConfig(query.data)
      const stamp = exported.generatedAt.replace(/[:.]/g, "-")
      return Http.json(exported, 200, {
        "Content-Disposition": `attachment; filename="config-audit-${stamp}.json"`,
        "Cache-Control": "no-store",
      })
    })
}
