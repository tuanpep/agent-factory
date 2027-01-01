export * as ExternalAgentRoutes from "./external-agent"

import { ExternalAgent } from "../external-agent"

export const externalAgent = {
  list: { method: "GET", path: "/api/external-agents", response: ExternalAgent.List },
  create: { method: "POST", path: "/api/external-agents", body: ExternalAgent.Input, response: ExternalAgent.Info },
  import: {
    method: "POST",
    path: "/api/external-agents/import",
    body: ExternalAgent.ImportInput,
    response: ExternalAgent.ImportResult,
  },
  update: {
    method: "PUT",
    path: "/api/external-agents/:externalAgentID",
    body: ExternalAgent.Input,
    response: ExternalAgent.Info,
  },
  remove: { method: "DELETE", path: "/api/external-agents/:externalAgentID" },
} as const
