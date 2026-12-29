export * as PublicApi from "./public-api"

import { Api } from "@xone/contracts/api"
import { ApiDocument } from "@xone/contracts/api-document"

import { AGENT_KEY_ROUTES, PAT_PREFIX } from "./auth/middleware"
import { Policy } from "./auth/policy"
import { Session } from "./auth/session"

const SAFE = new Set(["GET", "HEAD"])

/** The public OpenAPI document, with who may call each route taken from the server's own policy. */
export function document(options: { server?: string } = {}) {
  const methods = new Map(Policy.all().map((route) => [route.key, route.method]))
  return ApiDocument.create({
    ...options,
    security: {
      schemes: {
        personalAccessToken: {
          type: "http",
          scheme: "bearer",
          description: `A token from \`/api/tokens\`, starting with \`${PAT_PREFIX}\`. The requirement names its scope.`,
        },
        sessionCookie: {
          type: "apiKey",
          in: "cookie",
          name: Session.SECURE_COOKIE,
          description:
            "A signed-in browser. Unsafe methods also need an allowed `Origin`. Without HTTPS the name is `xone_session`.",
        },
        agentKey: {
          type: "http",
          scheme: "bearer",
          description: "An agent API key: it starts and reads runs of its own agent only.",
        },
      },
      of(key): Record<string, string[]>[] {
        const policy = Policy.MATRIX[key]
        if (policy === "public") return []
        const admin = policy === "admin" || policy === "admin-recent"
        const scope = admin ? "admin" : SAFE.has(methods.get(key)!) ? "read" : "write"
        const person: Record<string, string[]>[] = [{ personalAccessToken: [scope] }, { sessionCookie: [] }]
        return AGENT_KEY_ROUTES.has(key) ? [...person, { agentKey: [] }] : person
      },
    },
  })
}

/** The `Deprecation` header (RFC 9745) of a route that is public and retiring. */
export function deprecation(key: string): string | undefined {
  const [domain, name] = key.split(".") as [string, string]
  const route = (Api.routes as Record<string, Record<string, ApiDocument.Route>>)[domain]?.[name]
  return route?.public && route.deprecated ? `@${Date.parse(route.deprecated.since) / 1000}` : undefined
}
