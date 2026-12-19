export * as Policy from "./policy"

import { Api } from "@xone/contracts/api"

/** Who may call a route. Resource-level ownership and role checks live in `@xone/builder`. */
export type Policy = "public" | "authenticated" | "admin"

export const MATRIX: Record<string, Policy> = {
  "health.get": "public",

  "auth.me": "authenticated",
  "auth.login": "public",
  "auth.logout": "authenticated",
  "auth.sessions": "authenticated",
  "auth.revokeSession": "authenticated",
  "auth.revokeOtherSessions": "authenticated",
  "auth.password": "authenticated",
  "auth.forgotPassword": "public",
  "auth.acceptInvite": "public",
  "auth.acceptReset": "public",

  "token.list": "authenticated",
  "token.create": "authenticated",
  "token.revoke": "authenticated",

  "user.list": "admin",
  "user.invite": "admin",
  "user.update": "admin",
  "user.resetLink": "admin",

  "secret.list": "authenticated",
  "secret.put": "authenticated",
  "secret.remove": "authenticated",

  "agent.list": "authenticated",
  "agent.create": "admin",
  "agent.get": "authenticated",
  "agent.update": "admin",
  "agent.versions": "authenticated",
  "agent.version": "authenticated",
  "agent.diff": "authenticated",
  "agent.remove": "admin",
  "agent.specs": "authenticated",

  "provider.list": "authenticated",
  "provider.get": "authenticated",
  "provider.create": "admin",
  "provider.update": "admin",
  "provider.remove": "admin",

  "catalog.tools": "authenticated",
  "catalog.categories": "authenticated",

  "toolbox.list": "authenticated",
  "toolbox.create": "authenticated",
  "toolbox.get": "authenticated",
  "toolbox.update": "authenticated",
  "toolbox.remove": "authenticated",
  "toolbox.validate": "authenticated",
  "toolbox.test": "authenticated",
  "toolbox.publish": "admin",
  "toolbox.versions": "authenticated",
  "toolbox.version": "authenticated",
  "toolbox.diff": "authenticated",
  "toolbox.deprecate": "authenticated",
  "toolbox.yank": "authenticated",
  "toolbox.undeprecate": "authenticated",
  "toolbox.rollback": "admin",
  "toolbox.import": "authenticated",
  "toolbox.sync": "authenticated",
  "toolbox.importManifest": "authenticated",
  "toolbox.export": "authenticated",
  "toolbox.submit": "authenticated",
  "toolbox.reviews": "authenticated",
  "toolbox.approve": "admin",
  "toolbox.reject": "admin",

  "review.queue": "admin",

  "audit.toolboxCalls": "admin",
  "audit.auth": "admin",

  "registry.list": "authenticated",
  "registry.create": "admin",
  "registry.get": "authenticated",
  "registry.update": "admin",
  "registry.versions": "authenticated",
  "registry.version": "authenticated",
  "registry.diff": "authenticated",
  "registry.remove": "admin",
  "registry.usage": "authenticated",
  "registry.test": "admin",
  "registry.reviews": "authenticated",
  "registry.acceptReview": "admin",
  "registry.categories": "authenticated",
  "registry.upload": "admin",
  "registry.download": "authenticated",
  "registry.fileText": "authenticated",
  "registry.removeFile": "admin",

  "settings.get": "authenticated",
  "settings.update": "admin",
  "settings.ceiling": "authenticated",
  "settings.setCeiling": "admin",
  "settings.preferences": "authenticated",
  "settings.updatePreferences": "authenticated",

  "artifact.list": "authenticated",

  "run.list": "authenticated",
  "run.create": "authenticated",
  "run.get": "authenticated",
  "run.artifacts": "authenticated",
  "run.download": "authenticated",
  "run.events": "authenticated",
  "run.cancel": "authenticated",

  "search.query": "authenticated",

  "session.list": "authenticated",
  "session.create": "authenticated",
  "session.get": "authenticated",
  "session.update": "authenticated",
  "session.remove": "authenticated",

  "permission.list": "authenticated",
  "permission.reply": "authenticated",
  "permission.rules": "authenticated",
  "permission.forget": "authenticated",
}

export interface Route {
  key: string
  method: string
  path: string
}

/** Every route in `Api.routes`, flattened as `domain.name`. */
export function all(): Route[] {
  return Object.entries(Api.routes).flatMap(([domain, group]) =>
    Object.entries(group).map(([name, route]) => ({
      key: `${domain}.${name}`,
      method: route.method,
      path: route.path,
    })),
  )
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
const patternOf = (path: string) =>
  new RegExp(
    `^${path
      .split("/")
      .map((segment) => (segment.startsWith(":") ? "[^/]+" : escape(segment)))
      .join("/")}$`,
  )

const indexed = all().map((route) => ({ ...route, policy: MATRIX[route.key], pattern: patternOf(route.path) }))

/**
 * The policy for a request, or undefined when the method and path match no API route. Hono dispatches `HEAD` to
 * `GET` handlers while `c.req.method` stays `"HEAD"`, so `HEAD` takes the `GET` route's policy.
 */
export function match(method: string, pathname: string): { key: string; policy: Policy | undefined } | undefined {
  const upper = method.toUpperCase()
  const lookup = upper === "HEAD" ? "GET" : upper
  const found = indexed.find((route) => route.method === lookup && route.pattern.test(pathname))
  return found ? { key: found.key, policy: found.policy } : undefined
}
