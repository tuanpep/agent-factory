import type { Builder } from "@xone/builder/builder"
import { Api } from "@xone/contracts/api"
import { Hono } from "hono"

import { Http } from "../http"

export function auditHandlers(app: Builder.Info) {
  return new Hono().get(Api.routes.audit.toolboxCalls.path, async (c) => {
    const query = Api.routes.audit.toolboxCalls.query.safeParse(c.req.query())
    if (!query.success) return Http.error("bad_request", query.error.issues.map((issue) => issue.message).join("; "))
    const exported = await app.auditToolboxCalls(query.data)
    const stamp = exported.generatedAt.replace(/[:.]/g, "-")
    return Http.json(exported, 200, {
      "Content-Disposition": `attachment; filename="toolbox-audit-${stamp}.json"`,
      "Cache-Control": "no-store",
    })
  })
}
