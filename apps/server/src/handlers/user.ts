import type { Mailer } from "@xone/builder/mailer"
import { AuditStore } from "@xone/builder/audit-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { Api } from "@xone/contracts/api"
import { Auth } from "@xone/contracts/auth"
import { Id } from "@xone/contracts/id"
import { Hono } from "hono"

import { Account } from "../auth/account"
import { Middleware } from "../auth/middleware"
import { Session } from "../auth/session"
import { Http } from "../http"

/** Base URL for copyable links and emails: explicit configuration first, else the request's origin. */
export function baseUrlFor(request: Request, configured?: string) {
  const base = configured?.trim()
  return base ? base.replace(/\/+$/, "") : new URL(request.url).origin
}

function rawLinkToken(kind: IdentityStore.TokenKind) {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return `xone_${kind}_${Buffer.from(bytes).toString("base64url")}`
}

/**
 * Stores a single-use, hashed invite/reset token and returns its copyable link. The raw token appears only in the
 * link; replacing an earlier link of the same kind also invalidates that earlier token.
 */
export async function issueLink(
  identity: IdentityStore.Store,
  input: { userID: string; kind: IdentityStore.TokenKind; baseUrl: string; now?: Date },
): Promise<{ link: string; expiresAt: string }> {
  const now = input.now ?? new Date()
  const raw = rawLinkToken(input.kind)
  const record: IdentityStore.AuthToken = {
    id: Id.create("authToken"),
    userID: input.userID,
    kind: input.kind,
    tokenHash: Session.hashToken(raw),
    expiresAt: new Date(now.getTime() + Auth.LINK_TTL_MS).toISOString(),
    createdAt: now.toISOString(),
  }
  await identity.deleteAuthTokensForUser(input.userID, input.kind)
  await identity.createAuthToken(record)
  const link = input.kind === "invite" ? Auth.inviteLink(input.baseUrl, raw) : Auth.resetLink(input.baseUrl, raw)
  return { link, expiresAt: record.expiresAt }
}

/** Sends a link email only when a mailer is configured; failures never expose or log the link. */
export async function mailLink(
  mailer: Mailer.Port | undefined,
  input: { to: string; kind: IdentityStore.TokenKind; link: string },
) {
  if (!mailer) return
  const subject = input.kind === "invite" ? "You have been invited to Yellow Duck" : "Reset your Yellow Duck password"
  const action = input.kind === "invite" ? "Accept your invitation" : "Reset your password"
  await mailer
    .send({ to: input.to, subject, text: `${action}: ${input.link}` })
    .catch((cause: unknown) =>
      console.error("Could not send mail:", cause instanceof Error ? cause.message : "unknown error"),
    )
}

function secretInUse(uses: readonly string[]) {
  return `The platform uses this admin's stored secrets for ${uses.join(", ")}. Point those at another admin's secret first`
}

export function userHandlers(
  identity: IdentityStore.Store,
  options: {
    audit?: AuditStore.Store
    mailer?: Mailer.Port
    publicUrl?: string
    purgeMemory?: (userID: string) => Promise<number>
    /** What depends on this admin's stored secrets. */
    secretUses?: (userID: string) => Promise<string[]>
    /** Shared connections and published toolboxes that read this user's stored secrets. */
    ownedSecretUses?: (userID: string) => Promise<string[]>
    /** Deletes the user's stored secrets and personal connections. */
    purgeSecrets?: (userID: string, actor: Auth.Actor) => Promise<void>
    joined?: (userID: string, role: "admin" | "builder" | "viewer") => Promise<void>
    left?: (userID: string) => Promise<void>
    /** Moves or pauses shared agents the disabled person owns. Called again on a later disable so a partial pass can finish. */
    disabled?: (userID: string, actor: Auth.Actor) => Promise<void>
  } = {},
) {
  const audit = options.audit ?? AuditStore.memory()
  return new Hono()
    .get(Api.routes.user.list.path, async () => Http.json((await identity.listUsers()).map(Account.publicUser)))
    .post(Api.routes.user.invite.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.user.invite.body)
      if ("response" in input) return input.response
      const email = Account.normalizeEmail(input.data.email)
      if (await identity.userByEmail(email)) return Http.error("conflict", "An account with that email already exists")
      const now = new Date().toISOString()
      const account: IdentityStore.Account = {
        id: Id.create("user"),
        email,
        name: input.data.name,
        role: input.data.role,
        approver: input.data.role === "admin",
        passwordHash: null,
        disabled: false,
        createdAt: now,
        updatedAt: now,
      }
      await identity.createUser(account)
      await options.joined?.(account.id, account.role === "admin" ? "admin" : "viewer")
      const issued = await issueLink(identity, {
        userID: account.id,
        kind: "invite",
        baseUrl: baseUrlFor(c.req.raw, options.publicUrl),
      })
      await mailLink(options.mailer, { to: account.email, kind: "invite", link: issued.link })
      const actor = Middleware.actorOf(c)
      const meta = AuditStore.requestMeta(c.req.raw, c.env)
      await audit.append({
        type: "auth.invite_created",
        actor: actor.id,
        subject: account.id,
        ip: meta.ip,
        userAgent: meta.userAgent,
        outcome: "ok",
        reason: "invite",
      })
      return Http.json(
        { user: Account.publicUser(account), link: issued.link, expiresAt: issued.expiresAt } satisfies Auth.IssuedLink,
        201,
      )
    })
    .patch(Api.routes.user.update.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.user.update.body)
      if ("response" in input) return input.response
      const account = await identity.user(c.req.param("userID"))
      if (!account) return missing()
      if (account.service && input.data.role !== undefined && input.data.role !== account.role)
        return Http.error("bad_request", "Service accounts cannot change role")
      const next: IdentityStore.Account = {
        ...account,
        name: input.data.name ?? account.name,
        role: input.data.role ?? account.role,
        approver:
          input.data.approver ?? (input.data.role === "admin" ? true : (account.approver ?? account.role === "admin")),
        disabled: input.data.disabled ?? account.disabled,
        region: input.data.region === undefined ? account.region : (input.data.region ?? undefined),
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
        const uses = (await options.secretUses?.(account.id)) ?? []
        if (uses.length) return Http.error("bad_request", secretInUse(uses))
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
      if (next.region !== account.region)
        await audit.append({
          type: "user.region_changed",
          actor: actor.id,
          subject: account.id,
          ip: meta.ip,
          userAgent: meta.userAgent,
          outcome: "ok",
          reason: `${account.region ?? "none"}->${next.region ?? "none"}`,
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
      // Last, so a hand-over that fails leaves the change above audited. Disabling again finishes it.
      if (next.disabled) await options.disabled?.(account.id, actor)
      return Http.json(Account.publicUser(next))
    })
    .delete(Api.routes.user.remove.path, async (c) => {
      const account = await identity.user(c.req.param("userID"))
      if (!account) return missing()
      const actor = Middleware.actorOf(c)
      if (actor.id === account.id) return Http.error("bad_request", "You cannot delete your own account")
      if (account.role === "admin" && !account.disabled) {
        const otherAdmins = (await identity.listUsers()).filter(
          (user) => user.id !== account.id && user.role === "admin" && !user.disabled,
        )
        if (!otherAdmins.length) return Http.error("bad_request", "The last admin account cannot be deleted")
      }
      // Deleting purges the secrets, which disabling does not, so a disabled admin is checked too.
      if (account.role === "admin") {
        const uses = [
          ...((await options.secretUses?.(account.id)) ?? []),
          ...((await options.ownedSecretUses?.(account.id)) ?? []),
        ]
        if (uses.length) return Http.error("bad_request", secretInUse(uses))
      }
      // Signed out first, so nothing the user still has open can store a secret after the purge.
      await identity.updateUserAndRevokeSessions({ ...account, disabled: true, updatedAt: new Date().toISOString() })
      await options.disabled?.(account.id, actor)
      await options.purgeSecrets?.(account.id, actor)
      await options.purgeMemory?.(account.id)
      await options.left?.(account.id)
      await identity.deleteUser(account.id)
      const meta = AuditStore.requestMeta(c.req.raw, c.env)
      await audit.append({
        type: "user.deleted",
        actor: actor.id,
        subject: account.id,
        ip: meta.ip,
        userAgent: meta.userAgent,
        outcome: "ok",
        reason: account.role,
      })
      return Http.empty()
    })
    .post(Api.routes.user.resetLink.path, async (c) => {
      const account = await identity.user(c.req.param("userID"))
      if (!account) return missing()
      if (account.service) return Http.error("bad_request", "Service accounts cannot sign in")
      const issued = await issueLink(identity, {
        userID: account.id,
        kind: "reset",
        baseUrl: baseUrlFor(c.req.raw, options.publicUrl),
      })
      await mailLink(options.mailer, { to: account.email, kind: "reset", link: issued.link })
      const actor = Middleware.actorOf(c)
      const meta = AuditStore.requestMeta(c.req.raw, c.env)
      await audit.append({
        type: "auth.password_reset_requested",
        actor: actor.id,
        subject: account.id,
        ip: meta.ip,
        userAgent: meta.userAgent,
        outcome: "ok",
        reason: "admin",
      })
      return Http.json({
        user: Account.publicUser(account),
        link: issued.link,
        expiresAt: issued.expiresAt,
      } satisfies Auth.IssuedLink)
    })
    .post(Api.routes.user.service.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.user.service.body)
      if ("response" in input) return input.response
      const now = new Date().toISOString()
      const id = Id.create("user")
      const account: IdentityStore.Account = {
        id,
        email: `${id}@service.invalid`,
        name: input.data.name,
        role: "contributor",
        passwordHash: null,
        disabled: false,
        service: true,
        createdAt: now,
        updatedAt: now,
      }
      await identity.createUser(account)
      await options.joined?.(account.id, "viewer")
      return Http.json(Account.publicUser(account), 201)
    })
}

/** Explicit run-as consent: only the user whose identity is used may grant or revoke it. */
export function runAsHandlers(identity: IdentityStore.Store) {
  return new Hono()
    .get(Api.routes.runAs.list.path, async (c) => {
      const actor = Middleware.actorOf(c)
      return Http.json(await identity.listRunAsGrants(actor.id))
    })
    .post(Api.routes.runAs.grant.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.runAs.grant.body)
      if ("response" in input) return input.response
      const actor = Middleware.actorOf(c)
      const granteeID = input.data.granteeID
      if (granteeID === actor.id) return Http.error("bad_request", "You already run as yourself")
      const grantee = await identity.user(granteeID)
      if (!grantee || grantee.disabled)
        return Http.invalid(
          [{ path: ["granteeID"], message: "granteeID must name an enabled user" }],
          "granteeID must name an enabled user",
        )
      if (grantee.service)
        return Http.invalid(
          [{ path: ["granteeID"], message: "Service accounts cannot sign in to use a grant" }],
          "Service accounts cannot sign in to use a grant",
        )
      const grant = { userID: actor.id, granteeID, createdAt: new Date().toISOString() }
      await identity.createRunAsGrant(grant)
      const existing = (await identity.listRunAsGrants(actor.id)).find(
        (entry) => entry.userID === actor.id && entry.granteeID === granteeID,
      )
      return Http.json(existing ?? grant, 201)
    })
    .delete(Api.routes.runAs.revoke.path, async (c) => {
      const actor = Middleware.actorOf(c)
      const removed = await identity.deleteRunAsGrant(actor.id, c.req.param("granteeID"))
      return removed ? Http.empty() : Http.error("not_found", "No grant to that user")
    })
}

function missing() {
  return Http.error("not_found", "No user with that ID")
}
