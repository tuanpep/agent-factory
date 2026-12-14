import { Api } from "@xone/contracts/api"
import type { Host } from "@xone/agent/host"

import { Http } from "../http"

export function agentHandlers(assistant: Host.Info) {
  return {
    [Api.routes.agent.list.path]: {
      GET: () => Http.json(assistant.engine.summaries()),
    },
  }
}
