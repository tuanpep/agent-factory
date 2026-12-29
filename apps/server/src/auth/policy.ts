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
  "user.remove": "admin-recent",
  "user.service": "admin-recent",

  "workspace.list": "authenticated",
  "workspace.create": "admin-recent",
  "workspace.get": "authenticated",
  "workspace.update": "recent",
  "workspace.archive": "admin-recent",
  "workspace.members": "authenticated",
  "workspace.setMembers": "recent",
  "workspace.invite": "recent",
  "workspace.teams": "authenticated",
  "workspace.createTeam": "recent",
  "workspace.secrets": "authenticated",
  "workspace.putSecret": "recent",
  "workspace.removeSecret": "recent",
  "team.get": "authenticated",
  "team.update": "recent",

  "runAs.list": "authenticated",
  "runAs.grant": "authenticated",
  "runAs.revoke": "authenticated",

  "secret.list": "authenticated",
  "secret.put": "recent",
  "secret.remove": "recent",

  "keyring.status": "admin-recent",
  "keyring.rewrap": "admin-recent",

  "memory.list": "authenticated",
  "memory.approve": "authenticated",
  "memory.discard": "authenticated",
  "memory.update": "authenticated",
  "memory.versions": "authenticated",
  "memory.remove": "authenticated",
  "memory.purge": "authenticated",
  "memory.export": "authenticated",
  "memory.preferences": "authenticated",
  "memory.updatePreferences": "authenticated",

  "knowledge.list": "authenticated",
  "knowledge.create": "authenticated",
  "knowledge.search": "authenticated",
  "knowledge.preview": "authenticated",
  "knowledge.index": "authenticated",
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
  "knowledge.retryIndexing": "authenticated",

  // Shared connections also need a recent sign-in; the handler checks, as the policy cannot see the scope.
  "connection.list": "authenticated",
  "connection.create": "authenticated",
  "connection.get": "authenticated",
  "connection.update": "authenticated",
  "connection.remove": "authenticated",
  "connection.oauthStart": "authenticated",
  "connection.oauthCallback": "public",

  "agentMemory.list": "authenticated",
  "agentMemory.create": "authenticated",
  "agentMemory.update": "authenticated",
  "agentMemory.remove": "authenticated",
  "agentMemory.stats": "authenticated",

  "agent.list": "authenticated",
  "agent.create": "recent",
  "agent.suggest": "authenticated",
  "agent.createDraft": "recent",
  "agent.get": "authenticated",
  "agent.update": "authenticated",
  "agent.draft": "authenticated",
  "agent.preview": "authenticated",
  "agent.saveDraft": "authenticated",
  "agent.publish": "authenticated",
  "agent.promote": "authenticated",
  "agent.releasePolicy": "authenticated",
  "agent.setReleasePolicy": "admin-recent",
  "agent.removeReleasePolicy": "admin-recent",
  "agent.compareReleases": "admin",
  "agent.releaseReports": "authenticated",
  "agent.releaseHistory": "authenticated",
  "agent.versions": "authenticated",
  "agent.version": "authenticated",
  "agent.diff": "authenticated",
  "agent.deprecate": "authenticated",
  "agent.remove": "authenticated",
  "agent.specs": "admin",
  "agent.export": "authenticated",
  "agent.import": "recent",
  "agent.maintainers": "authenticated",
  "agent.changes": "authenticated",
  "agent.openChange": "authenticated",
  "agent.change": "authenticated",
  "agent.updateChange": "authenticated",
  "agent.submitChange": "authenticated",
  "agent.approveChange": "authenticated",
  "agent.rejectChange": "authenticated",
  "agent.rebaseChange": "authenticated",
  "agent.scores": "authenticated",
  "agent.scoreLabels": "authenticated",
  "agent.scoreRuns": "authenticated",
  "agent.evaluations": "authenticated",

  "agentTest.list": "authenticated",
  "agentTest.create": "admin",
  "agentTest.generate": "admin",
  "agentTest.get": "authenticated",
  "agentTest.update": "admin",
  "agentTest.remove": "admin",
  "agentTest.run": "admin",
  "agentTest.runs": "authenticated",
  "agentTest.getRun": "authenticated",

  "trigger.list": "authenticated",
  "trigger.create": "recent",
  "trigger.update": "recent",
  "trigger.remove": "authenticated",
  "trigger.rotate": "recent",
  "trigger.webhook": "public",
  "agentKey.list": "authenticated",
  "agentKey.create": "recent",
  "agentKey.revoke": "authenticated",

  "integration.list": "authenticated",
  "integration.create": "recent",
  "integration.revoke": "authenticated",
  "integration.status": "authenticated",

  "channel.list": "authenticated",
  "channel.create": "recent",
  "channel.disable": "authenticated",
  "channel.enable": "recent",
  "channel.senders": "authenticated",
  "channel.addSender": "recent",
  "channel.removeSender": "authenticated",
  "channel.events": "public",

  "provider.list": "authenticated",
  "provider.get": "authenticated",
  "provider.create": "admin-recent",
  "provider.update": "admin-recent",
  "provider.remove": "admin-recent",

  "catalog.tools": "authenticated",
  "catalog.categories": "authenticated",

  "marketplace.list": "authenticated",
  "marketplace.get": "authenticated",
  "marketplace.add": "authenticated",
  "marketplace.custom": "authenticated",

  "toolbox.list": "authenticated",
  "toolbox.create": "authenticated",
  "toolbox.get": "authenticated",
  "toolbox.update": "authenticated",
  "toolbox.remove": "authenticated",
  "toolbox.validate": "authenticated",
  "toolbox.test": "authenticated",
  "toolbox.testSource": "authenticated",
  "toolbox.syncMcp": "authenticated",
  "toolbox.publish": "admin-recent",
  "toolbox.versions": "authenticated",
  "toolbox.version": "authenticated",
  "toolbox.diff": "authenticated",
  "toolbox.deprecate": "authenticated",
  "toolbox.yank": "authenticated",
  "toolbox.undeprecate": "authenticated",
  "toolbox.rollback": "admin-recent",
  "toolbox.import": "authenticated",
  "toolbox.sync": "authenticated",
  "toolbox.importManifest": "authenticated",
  "toolbox.export": "authenticated",
  "toolbox.submit": "authenticated",
  "toolbox.reviews": "authenticated",
  "toolbox.approve": "admin-recent",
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
  "audit.config": "admin",

  "registry.list": "authenticated",
  "registry.items": "authenticated",
  "registry.create": "recent",
  "registry.get": "authenticated",
  "registry.update": "authenticated",
  "registry.versions": "authenticated",
  "registry.version": "authenticated",
  "registry.publish": "authenticated",
  "registry.promote": "authenticated",
  "registry.deprecate": "authenticated",
  "registry.releases": "authenticated",
  "registry.diff": "authenticated",
  "registry.checks": "admin",
  "registry.getLabelGate": "authenticated",
  "registry.labelGate": "admin",
  "registry.remove": "authenticated",
  "registry.usage": "authenticated",
  "registry.testGuardrail": "admin",
  "registry.categories": "authenticated",
  "registry.upload": "authenticated",
  "registry.download": "authenticated",
  "registry.fileText": "authenticated",
  "registry.removeFile": "authenticated",
  "registry.export": "authenticated",
  "registry.import": "recent",
  "registry.maintainers": "authenticated",
  "registry.changes": "authenticated",
  "registry.openChange": "authenticated",
  "registry.change": "authenticated",
  "registry.updateChange": "authenticated",
  "registry.submitChange": "authenticated",
  "registry.approveChange": "authenticated",
  "registry.rejectChange": "authenticated",
  "registry.rebaseChange": "authenticated",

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
  "run.agUi": "authenticated",
  "run.cancel": "authenticated",
  "run.audit": "authenticated",
  "run.auditExport": "authenticated",
  "run.writes": "authenticated",
  "run.review": "authenticated",
  "run.input": "authenticated",
  "run.scores": "authenticated",
  "run.labelScore": "authenticated",
  "run.evaluations": "authenticated",
  "evaluationConsent.get": "authenticated",
  "evaluationConsent.put": "authenticated",
  "run.feedback": "authenticated",

  "mcp.post": "authenticated",
  "mcp.stream": "authenticated",
  "mcp.remove": "authenticated",

  "a2a.card": "authenticated",
  "a2a.rpc": "authenticated",

  "search.query": "authenticated",

  "session.list": "authenticated",
  "session.create": "authenticated",
  "session.get": "authenticated",
  "session.update": "authenticated",
  "session.remove": "authenticated",
  "session.upload": "authenticated",
  "session.branch": "authenticated",

  "wait.list": "authenticated",
  "wait.get": "authenticated",
  "wait.reply": "authenticated",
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
