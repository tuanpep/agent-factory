import { Api } from "@xone/contracts/api"
import type { Assistant } from "@xone/expense/assistant"

import { Http } from "../http"

export function agentHandlers(assistant: Assistant.Assistant) {
  return {
    [Api.routes.agent.list.path]: {
      GET: () => Http.json(assistant.engine.summaries()),
    },
  }
}
