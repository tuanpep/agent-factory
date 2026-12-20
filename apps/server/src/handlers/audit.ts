import type { Builder } from "@xone/builder/builder"
import { Api } from "@xone/contracts/api"
import { Hono } from "hono"

import { Http } from "../http"

export function auditHandlers(app: Builder.Info) {
  return new Hono()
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
