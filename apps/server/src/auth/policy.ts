export * as Policy from "./policy"

import { Api } from "@xone/contracts/api"

/**
 * Who may call a route. `recent` additionally requires the session to have authenticated within the last 10 minutes;
 * `admin-recent` requires both an admin role and recent authentication. Resource-level ownership and role checks live
 * in `@xone/builder`.
 */
export type Policy = "public" | "authenticated" | "admin" | "recent" | "admin-recent"

export const MATRIX: Record<string, Policy> = {
  "health.get": "public",

  "auth.me": "authenticated",
  "auth.login": "public",
  "auth.logout": "authenticated",
  "auth.sessions": "authenticated",
  "auth.revokeSession": "authenticated",
  "auth.revokeOtherSessions": "authenticated",
  "auth.password": "recent",
  "auth.reauth": "authenticated",
  "auth.mfaEnroll": "recent",
  "auth.mfaConfirm": "recent",
  "auth.mfaDisable": "recent",
  "auth.mfaVerify": "public",
  "auth.passkeys": "authenticated",
  "auth.passkeyRegisterOptions": "recent",
  "auth.passkeyRegister": "recent",
  "auth.passkeyRemove": "recent",
  "auth.passkeySignInOptions": "public",
  "auth.passkeySignIn": "public",
  "auth.passkeyMfaOptions": "public",
  "auth.passkeyMfaVerify": "public",
  "auth.ssoProviders": "public",
  "auth.ssoStart": "public",
  "auth.ssoCallback": "public",
  "auth.identities": "authenticated",
  "auth.unlinkIdentity": "recent",
  "auth.forgotPassword": "public",
  "auth.acceptInvite": "public",
  "auth.acceptReset": "public",

  "token.list": "authenticated",
  "token.create": "authenticated",
  "token.revoke": "authenticated",

  "user.list": "admin-recent",
  "user.invite": "admin-recent",
  "user.update": "admin-recent",
  "user.resetLink": "admin-recent",

  "secret.list": "authenticated",
  "secret.put": "recent",
  "secret.remove": "recent",

  "memory.list": "authenticated",
  "memory.remove": "authenticated",

  "knowledge.list": "authenticated",
  "knowledge.create": "authenticated",
  "knowledge.search": "authenticated",
  "knowledge.reindex": "authenticated",
  "knowledge.get": "authenticated",
  "knowledge.update": "authenticated",
  "knowledge.remove": "authenticated",
  "knowledge.documents": "authenticated",
  "knowledge.upload": "authenticated",
  "knowledge.promote": "authenticated",
  "knowledge.download": "authenticated",
  "knowledge.documentText": "authenticated",
  "knowledge.removeDocument": "authenticated",

  "connection.list": "authenticated",
  "connection.create": "authenticated",
  "connection.get": "authenticated",
  "connection.update": "authenticated",
  "connection.remove": "authenticated",
  "connection.oauthStart": "authenticated",
  "connection.oauthCallback": "public",

  "agent.list": "authenticated",
  "agent.create": "admin",
  "agent.get": "authenticated",
  "agent.update": "admin",
  "agent.versions": "authenticated",
  "agent.version": "authenticated",
  "agent.diff": "authenticated",
  "agent.remove": "admin",
  "agent.specs": "authenticated",

  "trigger.list": "authenticated",
  "trigger.create": "admin",
  "trigger.update": "admin",
  "trigger.remove": "admin",
  "trigger.rotate": "admin",
  "trigger.webhook": "public",
  "agentKey.list": "authenticated",
  "agentKey.create": "admin",
  "agentKey.revoke": "admin",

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
  "toolbox.testSource": "authenticated",
  "toolbox.syncMcp": "authenticated",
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
  "toolbox.changes": "authenticated",
  "toolbox.openChange": "authenticated",
  "toolbox.change": "authenticated",
  "toolbox.updateChange": "authenticated",
  "toolbox.runChecks": "authenticated",
  "toolbox.submitChange": "authenticated",
  "toolbox.approveChange": "authenticated",
  "toolbox.rejectChange": "authenticated",
  "toolbox.rebaseChange": "authenticated",
  "toolbox.maintainers": "authenticated",
  "toolbox.fork": "authenticated",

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

  "usage.get": "authenticated",

  "settings.get": "authenticated",
  "settings.update": "admin-recent",
  "settings.ceiling": "authenticated",
  "settings.setCeiling": "admin",
  "settings.preferences": "authenticated",
  "settings.updatePreferences": "authenticated",

  "artifact.list": "authenticated",
  "artifact.link": "authenticated",
  "artifact.download": "public",

  "run.list": "authenticated",
  "run.create": "authenticated",
  "run.get": "authenticated",
  "run.artifacts": "authenticated",
  "run.download": "authenticated",
  "run.events": "authenticated",
  "run.cancel": "authenticated",
  "run.input": "authenticated",

  "search.query": "authenticated",

  "session.list": "authenticated",
  "session.create": "authenticated",
  "session.get": "authenticated",
  "session.update": "authenticated",
  "session.remove": "authenticated",
  "session.upload": "authenticated",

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
