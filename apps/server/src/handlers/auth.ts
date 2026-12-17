import type { IdentityStore } from "@xone/builder/identity-store"
import { Api } from "@xone/contracts/api"
import type { Auth } from "@xone/contracts/auth"
import { Hono } from "hono"

import { Account } from "../auth/account"
import { Middleware } from "../auth/middleware"
import { Password } from "../auth/password"
import { Session } from "../auth/session"
import { Throttle } from "../auth/throttle"
import { Http } from "../http"

export function authHandlers(identity: IdentityStore.Store, options: { cookieSecure?: boolean } = {}) {
  const cookieSecure = options.cookieSecure ?? false
  const throttle = Throttle.create()

  const invalidCredentials = () => Http.error("unauthorized", "Invalid email or password")
  const tooMany = () => Http.error("unauthorized", "Too many sign-in attempts. Try again later.", 429)

  async function signIn(emailInput: string, password: string) {
    const email = Account.normalizeEmail(emailInput)
    if (throttle.blocked(email)) return { response: tooMany() }
    const account = await identity.userByEmail(email)
    const valid = await Password.verify(password, account?.passwordHash)
    if (!account || account.disabled || !valid) {
      throttle.fail(email)
      return { response: invalidCredentials() }
    }
    throttle.reset(email)
    return { account }
  }

  return new Hono()
    .get(Api.routes.auth.me.path, async (c) => {
      const account = await identity.user(Middleware.actorOf(c).id)
      return account ? Http.json(Account.publicUser(account)) : Http.error("unauthorized", "Sign in is required")
    })
    .post(Api.routes.auth.login.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.auth.login.body)
      if ("response" in input) return input.response
      const signed = await signIn(input.data.email, input.data.password)
      if ("response" in signed) return signed.response
      // Rotate any session the browser already had, so a new login never keeps an older cookie valid.
      const previous = Session.fromCookie(c.req.header("cookie"))
      if (previous) await identity.deleteSession(Session.hashToken(previous))
      const session = await Session.create(identity, signed.account.id)
      return Http.json(Account.publicUser(signed.account), 200, {
        "Set-Cookie": Session.cookieHeader(session.token, cookieSecure),
      })
    })
    .post(Api.routes.auth.token.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.auth.token.body)
      if ("response" in input) return input.response
      const signed = await signIn(input.data.email, input.data.password)
      if ("response" in signed) return signed.response
      const session = await Session.create(identity, signed.account.id)
      const result: Auth.TokenResult = {
        token: session.token,
        expiresAt: session.expiresAt,
        user: Account.publicUser(signed.account),
      }
      return Http.json(result)
    })
    .post(Api.routes.auth.logout.path, async (c) => {
      await identity.deleteSession(Middleware.sessionHashOf(c))
      return Http.empty({ "Set-Cookie": Session.clearCookieHeader(cookieSecure) })
    })
    .post(Api.routes.auth.password.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.auth.password.body)
      if ("response" in input) return input.response
      const account = await identity.user(Middleware.actorOf(c).id)
      if (!account) return Http.error("unauthorized", "Sign in is required")
      const valid = await Password.verify(input.data.currentPassword, account.passwordHash)
      if (!valid) return Http.error("unauthorized", "Current password is incorrect")
      const updated = {
        ...account,
        passwordHash: await Password.hash(input.data.newPassword),
        updatedAt: new Date().toISOString(),
      }
      await identity.updateUser(updated)
      // Change revokes every session, including the current one, and clears the cookie: sign in again with the new password.
      await identity.deleteSessionsForUser(account.id)
      return Http.json(Account.publicUser(updated), 200, {
        "Set-Cookie": Session.clearCookieHeader(cookieSecure),
      })
    })
}
