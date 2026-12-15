export * as Server from "./server"

import type { Builder } from "@xone/builder/builder"
import { Hosts } from "@xone/contracts/hosts"
import { Registry } from "@xone/contracts/registry"
import { Hono } from "hono"
import { bodyLimit } from "hono/body-limit"
import { logger } from "hono/logger"
import { requestId } from "hono/request-id"
import { secureHeaders } from "hono/secure-headers"

import { agentHandlers } from "./handlers/agent"
import { healthHandlers } from "./handlers/health"
import { permissionHandlers } from "./handlers/permission"
import { registryHandlers } from "./handlers/registry"
import { runHandlers } from "./handlers/run"
import { sessionHandlers } from "./handlers/session"
import { Http } from "./http"

/** Largest request body a JSON route accepts. Responses, including event streams, are not limited. */
const MAX_BODY_BYTES = 1024 * 1024
/** File uploads, the one route whose body is not JSON. */
const UPLOAD = /^\/api\/registry\/[^/]+\/files$/

const limit = (maxSize: number) =>
  bodyLimit({ maxSize, onError: () => Http.error("bad_request", `Request body is larger than ${maxSize} bytes`, 413) })
const jsonLimit = limit(MAX_BODY_BYTES)
const uploadLimit = limit(Registry.MAX_FILE_BYTES)

/**
 * The HTTP app, without a socket. A request whose `Host` is not in `allowedHosts` is refused before anything else
 * runs, so a page whose DNS name was rebound to this machine cannot drive the API.
 */
export function create(app: Builder.Info, options: { log?: boolean; allowedHosts?: readonly string[] } = {}) {
  const allowedHosts = options.allowedHosts ?? Hosts.DEFAULT
  return (
    new Hono()
      .use(async (c, next) =>
        Hosts.allowed(c.req.header("host"), allowedHosts)
          ? next()
          : Http.error("forbidden", "Host is not allowed. Add it to XONE_ALLOWED_HOSTS."),
      )
      .use(requestId())
      // Handlers return bare Responses, which drop headers set before `next`, so the id is copied on the way out.
      .use(async (c, next) => {
        await next()
        c.res.headers.set("X-Request-Id", c.get("requestId"))
      })
      .use(secureHeaders())
      .use(options.log ? logger() : async (_, next) => next())
      .use((c, next) => (c.req.method === "POST" && UPLOAD.test(c.req.path) ? uploadLimit : jsonLimit)(c, next))
      .route("/", healthHandlers(app))
      .route("/", agentHandlers(app))
      .route("/", runHandlers(app))
      .route("/", sessionHandlers(app))
      .route("/", permissionHandlers(app))
      .route("/", registryHandlers(app))
      .notFound(() => Http.error("not_found", "Not found"))
      .onError((cause) => {
        console.error(cause)
        return Http.error("internal", "Internal error")
      })
  )
}

/** Serves the app. Port 0 picks a free port, which tests use. `hostname` defaults to all interfaces. */
export function listen(
  app: Builder.Info,
  options: { port: number; hostname?: string; log?: boolean; allowedHosts?: readonly string[] },
) {
  return Bun.serve({
    port: options.port,
    hostname: options.hostname,
    // Event streams stay open for as long as a run takes, including while a person decides.
    idleTimeout: 0,
    fetch: create(app, { log: options.log, allowedHosts: options.allowedHosts }).fetch,
  })
}
