export * as Server from "./server"

import type { Assistant } from "@xone/expense/assistant"

import { agentHandlers } from "./handlers/agent"
import { chatHandlers } from "./handlers/chat"
import { healthHandlers } from "./handlers/health"
import { permissionHandlers } from "./handlers/permission"
import { runHandlers } from "./handlers/run"
import { sessionHandlers } from "./handlers/session"
import { Http } from "./http"

/** Serves the assistant. Port 0 picks a free port, which tests use. */
export function listen(assistant: Assistant.Assistant, options: { port: number }) {
  return Bun.serve({
    port: options.port,
    // Event streams stay open for as long as a run takes, including while a person decides.
    idleTimeout: 0,
    routes: {
      ...healthHandlers(assistant),
      ...agentHandlers(assistant),
      ...chatHandlers(assistant),
      ...runHandlers(assistant),
      ...sessionHandlers(assistant),
      ...permissionHandlers(assistant),
    },
    fetch: () => Http.error("not_found", "Not found"),
    error(cause) {
      console.error(cause)
      return Http.error("internal", "Internal error")
    },
  })
}
