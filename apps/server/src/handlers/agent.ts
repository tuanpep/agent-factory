import { Api } from "@xone/contracts/api"
import type { Host } from "@xone/agent/host"
import { Hono } from "hono"

import { Http } from "../http"

export function agentHandlers(assistant: Host.Info) {
  return new Hono().get(Api.routes.agent.list.path, () => Http.json(assistant.engine.summaries()))
}
