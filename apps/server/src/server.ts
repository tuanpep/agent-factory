export * as Server from "./server"

import type { Host } from "@xone/agent/host"
import { Hono } from "hono"
import { bodyLimit } from "hono/body-limit"
import { logger } from "hono/logger"
import { requestId } from "hono/request-id"
import { secureHeaders } from "hono/secure-headers"

import { agentHandlers } from "./handlers/agent"
import { chatHandlers } from "./handlers/chat"
import { healthHandlers } from "./handlers/health"
import { permissionHandlers } from "./handlers/permission"
import { runHandlers } from "./handlers/run"
import { sessionHandlers } from "./handlers/session"
import { Http } from "./http"

/** Largest request body any route accepts. Responses, including event streams, are not limited. */
const MAX_BODY_BYTES = 1024 * 1024

/** The HTTP app, without a socket. */
export function create(assistant: Host.Info, options: { log?: boolean } = {}) {
  return (
    new Hono()
      .use(requestId())
      // Handlers return bare Responses, which drop headers set before `next`, so the id is copied on the way out.
      .use(async (c, next) => {
        await next()
        c.res.headers.set("X-Request-Id", c.get("requestId"))
      })
      .use(secureHeaders())
      .use(options.log ? logger() : async (_, next) => next())
      .use(
        bodyLimit({
          maxSize: MAX_BODY_BYTES,
          onError: () => Http.error("bad_request", `Request body is larger than ${MAX_BODY_BYTES} bytes`, 413),
        }),
      )
      .route("/", healthHandlers(assistant))
      .route("/", agentHandlers(assistant))
      .route("/", chatHandlers(assistant))
      .route("/", runHandlers(assistant))
      .route("/", sessionHandlers(assistant))
      .route("/", permissionHandlers(assistant))
      .notFound(() => Http.error("not_found", "Not found"))
      .onError((cause) => {
        console.error(cause)
        return Http.error("internal", "Internal error")
      })
  )
}

/** Serves the assistant. Port 0 picks a free port, which tests use. `hostname` defaults to all interfaces. */
export function listen(assistant: Host.Info, options: { port: number; hostname?: string; log?: boolean }) {
  return Bun.serve({
    port: options.port,
    hostname: options.hostname,
    // Event streams stay open for as long as a run takes, including while a person decides.
    idleTimeout: 0,
    fetch: create(assistant, { log: options.log }).fetch,
  })
}
