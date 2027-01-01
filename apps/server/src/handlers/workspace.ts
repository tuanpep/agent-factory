import type { Builder } from "@xone/builder/builder"
import type { IdentityStore } from "@xone/builder/identity-store"
import { AuditStore } from "@xone/builder/audit-store"
import type { Mailer } from "@xone/builder/mailer"
import { Api } from "@xone/contracts/api"
import { Id } from "@xone/contracts/id"
import { Hono } from "hono"

import { Account } from "../auth/account"
import { Middleware } from "../auth/middleware"
import { Http } from "../http"
import { baseUrlFor, issueLink, mailLink } from "./user"

export function workspaceHandlers(
  app: Builder.Info,
  identity: IdentityStore.Store,
  options: { audit?: AuditStore.Store; mailer?: Mailer.Port; publicUrl?: string } = {},
) {
  const audit = options.audit ?? AuditStore.memory()
  const missing = () => Http.error("not_found", "No workspace with that ID")
  return new Hono()
    .get(Api.routes.workspace.list.path, async (c) => Http.json(await app.workspaces.list(Middleware.actorOf(c))))
    .post(Api.routes.workspace.create.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.workspace.create.body)
      if ("response" in input) return input.response
      return Http.json(await app.workspaces.create(input.data, Middleware.actorOf(c)), 201)
    })
    .get(Api.routes.workspace.get.path, async (c) => {
      const found = await app.workspaces.get(c.req.param("workspaceID"), Middleware.actorOf(c))
      return found ? Http.json(found) : missing()
    })
    .patch(Api.routes.workspace.update.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.workspace.update.body)
      if ("response" in input) return input.response
      const saved = await app.workspaces.update(c.req.param("workspaceID"), input.data, Middleware.actorOf(c))
      return saved ? Http.json(saved) : missing()
    })
    .post(Api.routes.workspace.archive.path, async (c) => {
      const saved = await app.workspaces.archive(c.req.param("workspaceID"), Middleware.actorOf(c))
      return saved ? Http.json(saved) : missing()
    })
    .get(Api.routes.workspace.members.path, async (c) => {
      const found = await app.workspaces.members(c.req.param("workspaceID"), Middleware.actorOf(c))
      return found ? Http.json(found) : missing()
    })
    .put(Api.routes.workspace.setMembers.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.workspace.setMembers.body)
      if ("response" in input) return input.response
      return Http.json(await app.workspaces.setMembers(c.req.param("workspaceID"), input.data, Middleware.actorOf(c)))
    })
    .post(Api.routes.workspace.invite.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.workspace.invite.body)
      if ("response" in input) return input.response
      const workspaceID = c.req.param("workspaceID")
      const actor = Middleware.actorOf(c)
      app.workspaces.requireRole(workspaceID, actor, "admin")
      app.workspaces.assertWritable(workspaceID)
      const email = Account.normalizeEmail(input.data.email)
      const existing = await identity.userByEmail(email)
      if (existing) {
        if (existing.disabled) return Http.error("bad_request", "That account is disabled")
        await app.workspaces.addMember(workspaceID, existing.id, input.data.role, actor)
        const members = await app.workspaces.members(workspaceID, actor)
        const membership = members?.find((member) => member.userID === existing.id)
        if (!membership) return missing()
        await audit.append({
          type: "workspace.invite_accepted",
          actor: actor.id,
          subject: existing.id,
          ip: null,
          userAgent: null,
          outcome: "ok",
          reason: workspaceID,
        })
        return Http.json({ user: Account.publicUser(existing), membership }, 201)
      }
      const now = new Date().toISOString()
      const account: IdentityStore.Account = {
        id: Id.create("user"),
        email,
        name: input.data.name,
        role: "contributor",
        passwordHash: null,
        disabled: false,
        createdAt: now,
        updatedAt: now,
      }
      await identity.createUser(account)
      await app.workspaces.addMember(workspaceID, account.id, input.data.role, actor)
      const issued = await issueLink(identity, {
        userID: account.id,
        kind: "invite",
        baseUrl: baseUrlFor(c.req.raw, options.publicUrl),
      })
      await mailLink(options.mailer, { to: account.email, kind: "invite", link: issued.link })
      await audit.append({
        type: "workspace.invite_created",
        actor: actor.id,
        subject: account.id,
        ip: null,
        userAgent: null,
        outcome: "ok",
        reason: workspaceID,
      })
      const members = await app.workspaces.members(workspaceID, actor)
      const membership = members?.find((member) => member.userID === account.id)
      if (!membership) return missing()
      return Http.json(
        { user: Account.publicUser(account), membership, link: issued.link, expiresAt: issued.expiresAt },
        201,
      )
    })
    .get(Api.routes.workspace.teams.path, async (c) => {
      const found = await app.workspaces.teams(c.req.param("workspaceID"), Middleware.actorOf(c))
      return found ? Http.json(found) : missing()
    })
    .post(Api.routes.workspace.createTeam.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.workspace.createTeam.body)
      if ("response" in input) return input.response
      return Http.json(
        await app.workspaces.createTeam(c.req.param("workspaceID"), input.data, Middleware.actorOf(c)),
        201,
      )
    })
    .get(Api.routes.workspace.secrets.path, async (c) => {
      const found = await app.workspaces.listSecrets(c.req.param("workspaceID"), Middleware.actorOf(c))
      return found ? Http.json(found) : missing()
    })
    .put(Api.routes.workspace.putSecret.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.workspace.putSecret.body)
      if ("response" in input) return input.response
      return Http.json(
        await app.workspaces.putSecret(
          c.req.param("workspaceID"),
          c.req.param("name"),
          input.data,
          Middleware.actorOf(c),
        ),
      )
    })
    .delete(Api.routes.workspace.removeSecret.path, async (c) => {
      const removed = await app.workspaces.removeSecret(
        c.req.param("workspaceID"),
        c.req.param("name"),
        Middleware.actorOf(c),
      )
      return removed ? Http.empty() : Http.error("not_found", "No secret with that name")
    })
    .get(Api.routes.team.get.path, async (c) => {
      const found = await app.workspaces.team(c.req.param("teamID"), Middleware.actorOf(c))
      return found ? Http.json(found) : Http.error("not_found", "No team with that ID")
    })
    .patch(Api.routes.team.update.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.team.update.body)
      if ("response" in input) return input.response
      const saved = await app.workspaces.updateTeam(c.req.param("teamID"), input.data, Middleware.actorOf(c))
      return saved ? Http.json(saved) : Http.error("not_found", "No team with that ID")
    })
}
