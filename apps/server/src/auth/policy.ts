export * as Policy from "./policy"

import { Api } from "@xone/contracts/api"

/**
 * Who may call a route. `recent` additionally requires the session to have authenticated within the last 10 minutes;
 * `admin-recent` requires both an admin role and recent authentication. Resource-level ownership and role checks live
 * in `@xone/builder`.
 */
/** `directory` routes take the SCIM credential and nothing else. */
export type Policy = "public" | "authenticated" | "admin" | "recent" | "admin-recent" | "directory"

export const MATRIX: Record<string, Policy> = {
  "health.get": "public",
  "apiDocument.get": "authenticated",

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

  // An app signing a person in over MCP. The handlers answer 404 while `mcpServer.signIn.enabled` is off, and the two
  // the consent page calls accept a browser cookie session only.
  "oauth.request": "authenticated",
  "oauth.decide": "recent",
  // Own apps for anyone; the handlers let only an admin with a recent sign-in name another person's.
  "oauth.grants": "authenticated",
  "oauth.removeGrant": "authenticated",
  // Public: the caller is an app without a secret. It proves itself with the single-use code and its PKCE verifier, or
  // with its refresh token. No cookie or other ambient credential is read, so there is nothing to forge from a page.
  "oauth.token": "public",
  // Public for the same reason: holding the token is what allows ending it.
  "oauth.revoke": "public",

  // Public: a client reads these before it has any credential, to learn where to sign in. They hold only addresses made
  // from `XONE_PUBLIC_ORIGIN` and what the sign-in server supports, and answer 404 while signing in is off.
  "oauthMetadata.resource": "public",
  "oauthMetadata.resourceRoot": "public",
  "oauthMetadata.server": "public",

  "oauthClient.list": "admin",
  "oauthClient.create": "admin-recent",
  "oauthClient.remove": "admin-recent",

  "user.list": "admin-recent",
  "user.invite": "admin-recent",
  "user.update": "admin-recent",
  "user.resetLink": "admin-recent",
  "user.remove": "admin-recent",
  "user.service": "admin-recent",

  "directorySync.status": "admin",
  "directorySync.createCredential": "admin-recent",
  "directorySync.revokeCredential": "admin-recent",
  "directorySync.mapGroup": "admin-recent",

  "scim.config": "directory",
  "scim.resourceTypes": "directory",
  "scim.schemas": "directory",
  "scim.users": "directory",
  "scim.createUser": "directory",
  "scim.user": "directory",
  "scim.replaceUser": "directory",
  "scim.patchUser": "directory",
  "scim.removeUser": "directory",
  "scim.groups": "directory",
  "scim.createGroup": "directory",
  "scim.group": "directory",
  "scim.replaceGroup": "directory",
  "scim.patchGroup": "directory",
  "scim.removeGroup": "directory",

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
  "agent.directory": "authenticated",
  "agent.requestAccess": "authenticated",
  "agent.accessRequests": "authenticated",
  "agent.personalRights": "authenticated",
  "agent.personalDefinition": "admin-recent",
  "agent.create": "admin-recent",
  "agent.suggest": "admin",
  "agent.createDraft": "admin-recent",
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
  "agent.evidence": "authenticated",
  "agent.diff": "authenticated",
  "agent.deprecate": "authenticated",
  "agent.remove": "authenticated",
  "agent.specs": "admin",
  "agent.export": "authenticated",
  "agent.import": "admin-recent",
  "agent.record": "authenticated",
  "agent.updateRecord": "authenticated",
  "agent.actsAsRecord": "authenticated",
  "agent.confirmRecord": "admin",
  "agent.tierRecord": "admin",
  "agent.tierObserve": "admin",
  "agent.releaseObserve": "admin",
  "agent.records": "admin",
  "agent.registry": "admin",
  "agent.exposureRecord": "admin",
  "agent.recordPeople": "authenticated",
  "agent.pauseRecord": "authenticated",
  "agent.resumeRecord": "authenticated",
  "agent.suspendRecord": "admin",
  "agent.liftRecord": "admin",
  "agent.shutdownRecord": "admin",
  "agent.handOverRecord": "authenticated",
  "agent.grants": "admin",
  "agent.grant": "admin",
  "agent.revokeGrant": "admin",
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

  // A person's own agents. The builder checks the personal agent right and that the agent is the caller's. No recent
  // sign-in: such an agent only reads, only as its owner, and only its owner runs it.
  "personalAgent.list": "authenticated",
  "personalAgent.resources": "authenticated",
  "personalAgent.suggest": "authenticated",
  "personalAgent.create": "authenticated",
  "personalAgent.get": "authenticated",
  "personalAgent.update": "authenticated",
  "personalAgent.remove": "authenticated",
  "personalAgent.schedules": "authenticated",
  "personalAgent.createSchedule": "authenticated",
  "personalAgent.updateSchedule": "authenticated",
  "personalAgent.removeSchedule": "authenticated",

  "agentTest.list": "authenticated",
  "agentTest.examples": "admin",
  "agentTest.removeExample": "admin",
  "agentTemplate.list": "admin",
  "agentTemplate.create": "admin-recent",
  "agentTemplate.remove": "admin-recent",
  "agentTemplate.draft": "admin-recent",
  "agentTest.create": "admin",
  "agentTest.generate": "admin",
  "agentTest.get": "authenticated",
  "agentTest.update": "admin",
  "agentTest.remove": "admin",
  "agentTest.run": "admin",
  "agentTest.runs": "authenticated",
  "agentTest.getRun": "authenticated",

  "trigger.list": "admin",
  "trigger.create": "admin-recent",
  "trigger.update": "admin-recent",
  "trigger.remove": "admin",
  "trigger.rotate": "admin-recent",
  "trigger.webhook": "public",
  "agentKey.list": "admin",
  "agentKey.create": "admin-recent",
  "agentKey.revoke": "admin",

  "integration.list": "admin",
  "integration.create": "admin-recent",
  "integration.revoke": "admin",
  "integration.status": "authenticated",

  "channel.list": "admin",
  "channel.create": "admin-recent",
  "channel.disable": "admin",
  "channel.enable": "admin-recent",
  "channel.senders": "admin",
  "channel.addSender": "admin-recent",
  "channel.removeSender": "admin",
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
  "toolbox.apps": "admin-recent",
  "toolbox.appResource": "authenticated",
  "toolbox.maintainers": "authenticated",
  "toolbox.fork": "authenticated",

  "review.queue": "admin",

  "approval.list": "authenticated",
  "approval.get": "authenticated",
  "approval.approve": "authenticated",
  "approval.reject": "authenticated",

  "audit.toolboxCalls": "admin",
  "audit.auth": "admin",
  "audit.config": "admin",
  "audit.runs": "admin",
  "audit.stream": "admin",

  "retention.get": "admin",
  "retention.preview": "admin",
  "retention.apply": "admin-recent",
  "retention.holds": "admin",
  "retention.placeHold": "admin-recent",
  "retention.releaseHold": "admin-recent",
  "retention.held": "admin-recent",
  "retention.heldFile": "admin-recent",
  "retention.memoryRule": "authenticated",

  "registry.list": "authenticated",
  "registry.items": "authenticated",
  "registry.create": "admin-recent",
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
  "registry.import": "admin-recent",
  // The handler adds what writing a skill by hand needs; MCP server drafts need what creating a toolbox does.
  "plugin.preview": "authenticated",
  "plugin.apply": "authenticated",
  "plugin.export": "authenticated",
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

  "spend.get": "admin",

  "project.list": "authenticated",
  "project.create": "authenticated",
  "project.get": "authenticated",
  "project.update": "authenticated",
  "project.close": "authenticated",
  "project.addMember": "authenticated",
  "project.removeMember": "authenticated",
  "project.conversations": "authenticated",
  "project.startConversation": "authenticated",
  "project.files": "authenticated",

  "externalAgent.list": "admin",
  "externalAgent.create": "admin",
  "externalAgent.import": "admin",
  "externalAgent.update": "admin",
  "externalAgent.remove": "admin",

  "autonomy.status": "authenticated",
  "autonomy.graduate": "admin-recent",
  "autonomy.grant": "admin-recent",
  "autonomy.revoke": "authenticated",
  "autonomy.report": "authenticated",
  "portfolio.get": "admin",
  "portfolio.costs": "authenticated",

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
  "run.appView": "authenticated",
  "run.appCall": "authenticated",
  "run.artifacts": "authenticated",
  "run.download": "authenticated",
  "run.events": "authenticated",
  "run.agUi": "authenticated",
  "run.agUiRun": "authenticated",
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
  "run.exampleDraft": "authenticated",
  "run.shareExample": "authenticated",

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
  "session.tasks": "authenticated",
  "session.saveTasks": "authenticated",
  "session.remove": "authenticated",
  "session.upload": "authenticated",
  "session.branch": "authenticated",

  "wait.list": "authenticated",
  "wait.get": "authenticated",
  "wait.reply": "authenticated",
  "inbox.list": "authenticated",
  "inbox.count": "authenticated",
  "inbox.get": "authenticated",
  "inbox.read": "authenticated",
  "teamView.led": "authenticated",
  "teamView.get": "authenticated",
  "teamView.review": "authenticated",
  "permission.list": "authenticated",
  "permission.reply": "authenticated",
  "permission.rules": "authenticated",
  "permission.forget": "authenticated",
}

/**
 * Install-admin routes that workspace roles open while workspace isolation is on. The handlers then decide by
 * workspace role.
 */
const WORKSPACE_DELEGATED = new Set([
  "agent.create",
  "agent.suggest",
  "agent.createDraft",
  "agent.import",
  // A builder writes and runs the cases of the agents they maintain.
  "agentTest.create",
  "agentTest.examples",
  "agentTest.removeExample",
  // Builders start drafts from templates; only an install admin publishes or removes a template.
  "agentTemplate.list",
  "agentTemplate.draft",
  "agentTest.generate",
  "agentTest.update",
  "agentTest.remove",
  "agentTest.run",
  "trigger.list",
  "trigger.create",
  "trigger.update",
  "trigger.remove",
  "trigger.rotate",
  "agentKey.list",
  "agentKey.create",
  "agentKey.revoke",
  "integration.list",
  "integration.create",
  "integration.revoke",
  "channel.list",
  "channel.create",
  "channel.disable",
  "channel.enable",
  "channel.senders",
  "channel.addSender",
  "channel.removeSender",
  "registry.create",
  "registry.import",
])

export function delegated(key: string): boolean {
  return WORKSPACE_DELEGATED.has(key)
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
