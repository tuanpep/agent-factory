import { AuditStore } from "@xone/builder/audit-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { Api } from "@xone/contracts/api"
import { Id } from "@xone/contracts/id"
import { Hono } from "hono"

import { Account } from "../auth/account"
import { Middleware } from "../auth/middleware"
import { Password } from "../auth/password"
import { Http } from "../http"

export function userHandlers(identity: IdentityStore.Store, options: { audit?: AuditStore.Store } = {}) {
  const audit = options.audit ?? AuditStore.memory()
  return new Hono()
    .get(Api.routes.user.list.path, async () => Http.json((await identity.listUsers()).map(Account.publicUser)))
    .post(Api.routes.user.create.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.user.create.body)
      if ("response" in input) return input.response
      const email = Account.normalizeEmail(input.data.email)
      if (await identity.userByEmail(email)) return Http.error("conflict", "An account with that email already exists")
      const now = new Date().toISOString()
      const account: IdentityStore.Account = {
        id: Id.create("user"),
        email,
        name: input.data.name,
        role: input.data.role,
        passwordHash: await Password.hash(input.data.password),
        disabled: false,
        createdAt: now,
        updatedAt: now,
      }
      await identity.createUser(account)
      return Http.json(Account.publicUser(account), 201)
    })
    .patch(Api.routes.user.update.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.user.update.body)
      if ("response" in input) return input.response
      const account = await identity.user(c.req.param("userID"))
      if (!account) return missing()
      const next: IdentityStore.Account = {
        ...account,
        name: input.data.name ?? account.name,
        role: input.data.role ?? account.role,
        disabled: input.data.disabled ?? account.disabled,
        updatedAt: new Date().toISOString(),
      }
      const actor = Middleware.actorOf(c)
      const demoting = account.role === "admin" && next.role !== "admin"
      const disabling = !account.disabled && next.disabled
      if (actor.id === account.id && (demoting || disabling))
        return Http.error("bad_request", "You cannot disable or change the role of your own account")
      if ((demoting || disabling) && !account.disabled && account.role === "admin") {
        const otherAdmins = (await identity.listUsers()).filter(
          (user) => user.id !== account.id && user.role === "admin" && !user.disabled,
        )
        if (!otherAdmins.length)
          return Http.error("bad_request", "The last admin account cannot be disabled or demoted")
      }
      if (disabling) await identity.updateUserAndRevokeSessions(next)
      else await identity.updateUser(next)
      const meta = AuditStore.requestMeta(c.req.raw, c.env)
      if (next.role !== account.role)
        await audit.append({
          type: "user.role_changed",
          actor: actor.id,
          subject: account.id,
          ip: meta.ip,
          userAgent: meta.userAgent,
          outcome: "ok",
          reason: `${account.role}->${next.role}`,
        })
      if (next.disabled !== account.disabled)
        await audit.append({
          type: "user.disabled",
          actor: actor.id,
          subject: account.id,
          ip: meta.ip,
          userAgent: meta.userAgent,
          outcome: "ok",
          reason: next.disabled ? "disabled" : "enabled",
        })
      return Http.json(Account.publicUser(next))
    })
    .post(Api.routes.user.resetPassword.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.user.resetPassword.body)
      if ("response" in input) return input.response
      const account = await identity.user(c.req.param("userID"))
      if (!account) return missing()
      const updated: IdentityStore.Account = {
        ...account,
        passwordHash: await Password.hash(input.data.password),
        updatedAt: new Date().toISOString(),
      }
      await identity.updateUserAndRevokeSessions(updated)
      const actor = Middleware.actorOf(c)
      const meta = AuditStore.requestMeta(c.req.raw, c.env)
      await audit.append({
        type: "auth.password_changed",
        actor: actor.id,
        subject: account.id,
        ip: meta.ip,
        userAgent: meta.userAgent,
        outcome: "ok",
        reason: "password_reset",
      })
      return Http.json(Account.publicUser(updated))
    })
}

function missing() {
  return Http.error("not_found", "No user with that ID")
}
