import { Api } from "@xone/contracts/api"
import type { Health } from "@xone/contracts/health"
import type { Assistant } from "@xone/expense/assistant"

import { Http } from "../http"

export function healthHandlers(assistant: Assistant.Assistant) {
  return {
    [Api.routes.health.get.path]: {
      GET: () =>
        Http.json({
          ok: true,
          model: assistant.engine.model.id,
          tools: assistant.engine.tools.names(),
        } satisfies Health.Info),
    },
  }
}
