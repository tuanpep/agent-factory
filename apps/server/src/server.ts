export * as Server from "./server"

import path from "node:path"

import type { Config } from "@xone/agent/config"
import type { Artifacts } from "@xone/builder/artifacts"
import { Builder } from "@xone/builder/builder"
import { Hosts } from "@xone/contracts/hosts"
import { Registry } from "@xone/contracts/registry"
import { Contributed } from "@xone/packs/contributed"
import { Packs } from "@xone/tools/packs"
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
import { searchHandlers } from "./handlers/search"
import { sessionHandlers } from "./handlers/session"
import { settingsHandlers } from "./handlers/settings"
import { toolboxHandlers } from "./handlers/toolbox"
import { Http } from "./http"

/** Largest request body a JSON route accepts. Responses, including event streams, are not limited. */
const MAX_BODY_BYTES = 1024 * 1024
/** File uploads, the one route whose body is not JSON. */
const UPLOAD = /^\/api\/registry\/[^/]+\/files$/

const limit = (maxSize: number) =>
  bodyLimit({ maxSize, onError: () => Http.error("bad_request", `Request body is larger than ${maxSize} bytes`, 413) })
const jsonLimit = limit(MAX_BODY_BYTES)
const uploadLimit = limit(Registry.MAX_FILE_BYTES)

type Application = { builder: Builder.Info; artifacts: Artifacts.Service }

/** Use one artifact service for HTTP and the built-in files tools. */
export async function compose(
  config: Config.Resolved,
  {
    artifacts,
    packs = [],
    ...options
  }: Omit<Builder.Options, "packs"> & {
    artifacts: Artifacts.Service
    packs?: Builder.Options["packs"]
  },
): Promise<Application> {
  const initial = await options.registry.settings()
  const holder: { builder?: Builder.Info } = {}
  const settings = () => holder.builder?.settings.current() ?? initial
  const builder = await Builder.create(config, {
    ...options,
    packs: [
      ...Packs.standard({
        workspaceDir: () => path.resolve(config.directory, settings().workspace),
        artifacts,
        approvedInternalHosts: () => settings().egress.approvedInternalHosts,
      }),
      ...Contributed.all(),
      ...packs,
    ],
  })
  holder.builder = builder
  return { builder, artifacts }
}

/**
 * The HTTP app, without a socket. A request whose `Host` is not in `allowedHosts` is refused before anything else
 * runs, so a page whose DNS name was rebound to this machine cannot drive the API.
 */
export function create(
  { builder: app, artifacts }: Application,
  options: { log?: boolean; allowedHosts?: readonly string[] } = {},
) {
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
      .route("/", runHandlers(app, artifacts))
      .route("/", searchHandlers(app, artifacts))
      .route("/", sessionHandlers(app))
      .route("/", permissionHandlers(app))
      .route("/", registryHandlers(app))
      .route("/", settingsHandlers(app))
      .route("/", toolboxHandlers(app))
      .notFound(() => Http.error("not_found", "Not found"))
      .onError((cause) => {
        console.error(cause)
        return Http.error("internal", "Internal error")
      })
  )
}

/** Serves the app. Port 0 picks a free port, which tests use. `hostname` defaults to all interfaces. */
export function listen(
  app: Application,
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
