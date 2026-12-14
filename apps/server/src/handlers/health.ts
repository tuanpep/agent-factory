import { Api } from "@xone/contracts/api"
import type { Health } from "@xone/contracts/health"
import type { Host } from "@xone/agent/host"
import { Hono } from "hono"

import { Http } from "../http"

export function healthHandlers(assistant: Host.Info) {
  return new Hono().get(Api.routes.health.get.path, () =>
    Http.json({
      ok: true,
      model: assistant.engine.model.id,
      tools: assistant.engine.tools.names(),
    } satisfies Health.Info),
  )
}
