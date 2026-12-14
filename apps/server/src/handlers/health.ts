import { Api } from "@xone/contracts/api"
import type { Health } from "@xone/contracts/health"
import type { Builder } from "@xone/builder/builder"
import { Hono } from "hono"

import { Http } from "../http"

export function healthHandlers(app: Builder.Info) {
  return new Hono().get(Api.routes.health.get.path, () =>
    Http.json({
      ok: true,
      model: app.engine.model.id,
    } satisfies Health.Info),
  )
}
