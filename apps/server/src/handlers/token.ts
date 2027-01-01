import { AuditStore } from "@xone/builder/audit-store"
import type { IdentityStore } from "@xone/builder/identity-store"
import { Api } from "@xone/contracts/api"
import { Auth } from "@xone/contracts/auth"
import { Id } from "@xone/contracts/id"
import { Hono } from "hono"

import { Middleware } from "../auth/middleware"
import { Session } from "../auth/session"
import { Http } from "../http"

const DAY_MS = 24 * 60 * 60 * 1000

function rawToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return `${Middleware.PAT_PREFIX}${Buffer.from(bytes).toString("base64url")}`
}

function publicToken(token: IdentityStore.PersonalAccessToken): Auth.Token {
  return {
    id: token.id,
    name: token.name,
    scopes: token.scopes,
    expiresAt: token.expiresAt,
    createdAt: token.createdAt,
    lastUsedAt: token.lastUsedAt,
  }
}

export function tokenHandlers(identity: IdentityStore.Store, options: { audit?: AuditStore.Store } = {}) {
  const audit = options.audit ?? AuditStore.memory()
  return new Hono()
    .get(Api.routes.token.list.path, async (c) => {
      const actor = Middleware.actorOf(c)
      const now = Date.now()
      const tokens = (await identity.listPersonalAccessTokensForUser(actor.id)).filter(
        (token) => Date.parse(token.expiresAt) > now,
      )
      return Http.json(tokens.map(publicToken))
    })
    .post(Api.routes.token.create.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.token.create.body)
      if ("response" in input) return input.response
      const actor = Middleware.actorOf(c)
      const scopes = [...new Set(input.data.scopes)]
      const callerScopes = Middleware.tokenScopesOf(c)
      if (
        scopes.some((scope) => scope === "admin" || scope === "audit") &&
        (actor.role !== "admin" || (callerScopes && !callerScopes.includes("admin")))
      )
        return Http.error("forbidden", "Only an admin can grant the admin and audit scopes")
      const now = new Date()
      const createdAt = now.toISOString()
      const expiresAt = new Date(
        now.getTime() + (input.data.expiresInDays ?? Auth.DEFAULT_TOKEN_EXPIRY_DAYS) * DAY_MS,
      ).toISOString()
      const token = rawToken()
      const record: IdentityStore.PersonalAccessToken = {
        id: Id.create("pat"),
        userID: actor.id,
        name: input.data.name,
        tokenHash: Session.hashToken(token),
        scopes,
        expiresAt,
        createdAt,
        lastUsedAt: null,
      }
      await identity.createPersonalAccessToken(record)
      const meta = AuditStore.requestMeta(c.req.raw, c.env)
      await audit.append({
        type: "token.created",
        actor: actor.id,
        subject: actor.id,
        ip: meta.ip,
        userAgent: meta.userAgent,
        outcome: "ok",
        reason: record.name,
      })
      return Http.json({ ...publicToken(record), token } satisfies Auth.CreatedToken, 201)
    })
    .delete(Api.routes.token.revoke.path, async (c) => {
      const actor = Middleware.actorOf(c)
      const deleted = await identity.deletePersonalAccessTokenForUser(actor.id, c.req.param("tokenID"))
      if (!deleted) return Http.error("not_found", "No token with that ID")
      const meta = AuditStore.requestMeta(c.req.raw, c.env)
      await audit.append({
        type: "token.revoked",
        actor: actor.id,
        subject: actor.id,
        ip: meta.ip,
        userAgent: meta.userAgent,
        outcome: "ok",
        reason: "revoked",
      })
      return Http.empty()
    })
}
