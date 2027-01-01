import { AuditStore } from "@xone/builder/audit-store"
import type { Builder } from "@xone/builder/builder"
import type { DirectoryStore } from "@xone/builder/directory-store"
import type { IdentityStore } from "@xone/builder/identity-store"
import { Api } from "@xone/contracts/api"
import type { Audit } from "@xone/contracts/audit"
import { Scim } from "@xone/contracts/scim"
import { type Context, Hono } from "hono"

import { Middleware } from "../auth/middleware"
import { Session } from "../auth/session"
import { Http } from "../http"

/** An admin's side of the directory sync: the credential, the group connections and what a dry run held back. */
export function directorySyncHandlers(options: {
  store: DirectoryStore.Store
  identity: IdentityStore.Store
  app: Builder.Info
  audit: AuditStore.Store
}) {
  const { store, identity, app, audit } = options
  const record = (c: Context, type: Audit.AuthType, subject: string | null, reason: string | null = null) =>
    audit.append({
      type,
      actor: Middleware.actorOf(c).id,
      subject,
      ...AuditStore.requestMeta(c.req.raw, c.env),
      outcome: "ok",
      reason,
    })

  async function status(): Promise<Scim.Status> {
    const credential = await store.credential()
    const members = await store.members()
    const people = new Map((await identity.listUsers()).map((account) => [account.id, account.name]))
    const agents = new Map(app.agents.list().map((agent) => [agent.spec.id, agent.spec.name]))
    return Scim.Status.parse({
      ...(credential ? { credential: { createdAt: credential.createdAt, lastUsedAt: credential.lastUsedAt } } : {}),
      users: (await store.users()).filter((link) => !link.removed).length,
      groups: (await store.groups()).map((group) => ({
        id: group.id,
        displayName: group.displayName,
        members: members.filter((item) => item.groupID === group.id).length,
        teamID: group.teamID,
        role: group.role,
      })),
      planned: (await store.planned()).map((entry) => ({
        ...entry,
        agents: entry.agents.map(({ ownerID, ...agent }) => ({
          ...agent,
          name: agents.get(agent.agentID) ?? agent.agentID,
          ...(ownerID ? { owner: people.get(ownerID) ?? ownerID } : {}),
        })),
      })),
      teams: app.workspaces.allTeams().map((team) => ({ id: team.id, name: team.name })),
    })
  }

  return new Hono()
    .get(Api.routes.directorySync.status.path, async () => Http.json(await status()))
    .post(Api.routes.directorySync.createCredential.path, async (c) => {
      const token = `${Scim.TOKEN_PREFIX}${Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url")}`
      await store.putCredential({
        tokenHash: Session.hashToken(token),
        createdAt: new Date().toISOString(),
        createdBy: Middleware.actorOf(c).id,
      })
      await record(c, "scim.credential_created", null)
      return Http.json({ token } satisfies Scim.CredentialCreated, 201)
    })
    .delete(Api.routes.directorySync.revokeCredential.path, async (c) => {
      if (!(await store.removeCredential())) return Http.error("not_found", "There is no directory credential")
      await record(c, "scim.credential_revoked", null)
      return Http.empty()
    })
    .put(Api.routes.directorySync.mapGroup.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.directorySync.mapGroup.body)
      if ("response" in input) return input.response
      const group = (await store.groups()).find((item) => item.id === c.req.param("groupID"))
      if (!group) return Http.error("not_found", "No directory group with that ID")
      const mapping = input.data.mapping
      if (mapping && !app.workspaces.hasTeam(mapping.teamID)) return Http.error("not_found", "No team with that ID")
      if (mapping?.role === "admin" && !app.settings.current().scim.allowAdmin)
        return Http.error("forbidden", "Allow the directory to give the admin role first")
      await store.putGroup({
        ...group,
        teamID: mapping?.teamID,
        role: mapping?.role,
        updatedAt: new Date().toISOString(),
      })
      // A fact's subject is a user; a group is named in the reason.
      const given = mapping ? `${mapping.teamID} ${mapping.role}` : "disconnected"
      await record(c, "scim.group_mapped", null, `${group.id} ${given}`)
      await app.workspaces.refresh()
      return Http.json(await status())
    })
}
