import type { IdentityStore } from "@xone/builder/identity-store"
import { RateLimit } from "@xone/builder/rate-limit"
import { Api } from "@xone/contracts/api"
import { Id } from "@xone/contracts/id"
import { OAuthClient as Contract } from "@xone/contracts/oauth-client"
import type { OAuthSignIn } from "@xone/contracts/oauth-sign-in"
import type { Settings } from "@xone/contracts/settings"
import { type Context, Hono } from "hono"

import { Middleware } from "../auth/middleware"
import { OAuth } from "../auth/oauth"
import type { OAuthClient } from "../auth/oauth-client"
import { Session } from "../auth/session"
import { Http } from "../http"

/** How long a checked request waits for the person's answer. */
export const REQUEST_MS = 10 * 60 * 1000

/** Requests one person may check or answer. */
export const PERSON_LIMIT: RateLimit.WindowPolicy = { maxRequests: 60, windowMs: 10 * 60 * 1000 }
/**
 * Calls to the token or revocation endpoint: those with a real token are counted for its grant, failing ones for the
 * client they name. A client ID is public, so calls that only name it must never count against the people using the
 * app. Not by address: behind the sites every request comes from the site's own.
 */
export const CLIENT_LIMIT: RateLimit.WindowPolicy = { maxRequests: 300, windowMs: 60 * 1000 }

const NO_STORE = { "Cache-Control": "no-store" }
/** An `S256` challenge: 32 bytes in base64url. */
const CHALLENGE = /^[A-Za-z0-9_-]{43}$/

/**
 * The routes an app signs a person in through: the consent page checks a request and answers it, then the app trades
 * the code for tokens. Those answer 404 while signing in is off. Listing and removing connected apps always works,
 * because turning signing in off does not end the access already given.
 */
export function oauthHandlers(
  identity: IdentityStore.Store,
  options: {
    /** The address tokens are for. Undefined when no trustworthy public origin is set, which turns signing in off. */
    resource: string | undefined
    settings: () => Settings.Info
    clients: ReturnType<typeof OAuthClient.create>
    rateLimit: RateLimit.Store
  },
) {
  /** Our resource address, while signing in is available. */
  const available = () => OAuth.signInResource(options.settings(), options.resource)
  const off = () => Http.error("not_found", "Not found")

  /** The consent page's own session: a token, bearer session or agent key never asks or approves. */
  const browser = (c: Context) => {
    const session = Middleware.authMethodOf(c) === "cookie" ? Middleware.sessionHashOf(c) : undefined
    return session === undefined ? undefined : { session, person: Middleware.actorOf(c) }
  }
  const browserOnly = () => Http.error("forbidden", "Only a browser session may sign an app in")
  const personLimit = async (userID: string, step: "request" | "decide") => {
    const limited = await options.rateLimit.hit(RateLimit.key("oauth", "user", `${step}:${userID}`), PERSON_LIMIT)
    return limited.blocked
      ? Http.error("rate_limited", "Too many sign-in requests. Try again later.", 429, {
          "Retry-After": String(limited.retryAfterSeconds),
        })
      : undefined
  }

  /** Why the caller may not act on the apps of `userID`: only their own, unless an admin who just signed in. */
  const othersRefusal = (c: Context, userID: string) => {
    const actor = Middleware.actorOf(c)
    if (userID === actor.id) return undefined
    const scopes = Middleware.tokenScopesOf(c)
    if (actor.role !== "admin" || (scopes && !scopes.includes("admin")))
      return Http.error("forbidden", "Only an admin may manage another person's connected apps")
    return Middleware.stepUp(c)
  }

  /** The form of a token or revocation call, or the OAuth error to answer with. */
  const form = async (request: Request, endpoint: "token" | "revoke") => {
    const type = request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase()
    if (type !== "application/x-www-form-urlencoded")
      return { response: refused("invalid_request", "Send the body as application/x-www-form-urlencoded") }
    const params = parameters(await request.text())
    if (!params) return { response: refused("invalid_request", "A parameter is repeated or not readable") }
    // Every client is public. One that sends a secret expects a check that nothing here makes.
    if (params.has("client_secret") || params.has("client_assertion") || basic(request))
      return {
        response: refused("invalid_client", "Client authentication is not supported", 401, {
          "WWW-Authenticate": "Basic",
        }),
      }
    const clientID = params.get("client_id")
    if (!clientID) return { response: refused("invalid_request", "client_id is missing") }
    return { params, clientID }
  }

  /** The 429 answer once `subject` has used up its calls to an endpoint, else undefined. */
  const callLimit = async (endpoint: "token" | "revoke", subject: string) => {
    const limited = await options.rateLimit.hit(
      RateLimit.key("oauth", "client", `${endpoint}:${subject}`),
      CLIENT_LIMIT,
    )
    return limited.blocked
      ? refused("temporarily_unavailable", "Too many requests. Try again later.", 429, {
          "Retry-After": String(limited.retryAfterSeconds),
        })
      : undefined
  }
  const grantOf = (token: string | undefined) =>
    token ? identity.oauthTokenGrant(Session.hashToken(token)) : Promise.resolve(undefined)

  return new Hono()
    .get(Api.routes.oauth.grants.path, async (c) => {
      const userID = c.req.query("userID") ?? Middleware.actorOf(c).id
      const refusal = othersRefusal(c, userID)
      if (refusal) return refusal
      const now = Date.now()
      const grants = (await identity.listOAuthGrantsForUser(userID)).filter(
        (grant) => grant.revokedAt === null && Date.parse(grant.expiresAt) > now,
      )
      return Http.json(
        grants.map((grant): OAuthSignIn.Grant => ({
          id: grant.id as OAuthSignIn.Grant["id"],
          userID: grant.userID as OAuthSignIn.Grant["userID"],
          clientID: grant.clientID,
          clientName: grant.clientName,
          redirectHost: grant.redirectHost,
          approvals: grant.approvals,
          createdAt: grant.createdAt,
          expiresAt: grant.expiresAt,
          lastUsedAt: grant.lastUsedAt,
        })),
      )
    })
    .delete(Api.routes.oauth.removeGrant.path, async (c) => {
      const actor = Middleware.actorOf(c)
      const missing = () => Http.error("not_found", "No connected app with that ID")
      const grant = await identity.oauthGrant(c.req.param("grantID"))
      // Someone else's grant is no more visible than one that does not exist.
      if (!grant || (grant.userID !== actor.id && actor.role !== "admin")) return missing()
      const refusal = othersRefusal(c, grant.userID)
      if (refusal) return refusal
      const now = new Date().toISOString()
      const ended =
        grant.userID === actor.id
          ? await identity.revokeOAuthGrant(grant.id, now, "person")
          : await identity.revokeOAuthGrant(grant.id, now, "admin", actor.id)
      return ended ? Http.empty() : missing()
    })
    .post(Api.routes.oauth.request.path, async (c) => {
      const resource = available()
      if (!resource) return off()
      const caller = browser(c)
      if (!caller) return browserOnly()
      const input = await Http.body(c.req.raw, Api.routes.oauth.request.body)
      if ("response" in input) return input.response
      const limited = await personLimit(caller.person.id, "request")
      if (limited) return limited

      // Until the client and its return address are confirmed, a problem is only shown. There is nowhere to go.
      const show = (message: string) => Http.error("bad_request", message)
      const params = parameters(input.data.query)
      if (!params) return show("The request repeats a parameter or has one that cannot be read.")
      const clientID = params.get("client_id")
      if (!clientID) return show("The request does not say which app is asking.")
      const resolved = await options.clients.resolve(clientID, caller.person.id)
      if ("error" in resolved) return show(resolved.error)
      const redirectURI = params.get("redirect_uri")
      if (!redirectURI || !Contract.redirectMatches(resolved.client.redirectURIs, redirectURI))
        return show("The return address is missing or is not one the app registered.")

      const state = params.get("state") ?? null
      const fail = (
        error: Extract<OAuthSignIn.RequestResult, { status: "error" }>["error"],
        errorDescription: string,
      ) =>
        Http.json({
          status: "error",
          error,
          errorDescription,
          redirectTo: returnTo(redirectURI, { error, error_description: errorDescription }, state, issuerOf(resource)),
        } satisfies OAuthSignIn.RequestResult)
      if (params.get("response_type") !== "code") return fail("unsupported_response_type", "response_type must be code")
      const codeChallenge = params.get("code_challenge")
      if (!codeChallenge || !CHALLENGE.test(codeChallenge) || params.get("code_challenge_method") !== "S256")
        return fail("invalid_request", "A code_challenge with code_challenge_method S256 is required")
      if (!isResource(params.get("resource"), resource)) return fail("invalid_target", `resource must be ${resource}`)
      const scopes = params.get("scope")?.split(" ").filter(Boolean) ?? []
      if (scopes.some((scope) => scope !== OAuth.SCOPE))
        return fail("invalid_scope", `The only scope is ${OAuth.SCOPE}`)

      const now = Date.now()
      const request: IdentityStore.OAuthRequest = {
        id: Id.create("oauthRequest"),
        userID: caller.person.id,
        sessionHash: caller.session,
        clientID,
        clientName: resolved.client.name,
        redirectURI,
        codeChallenge,
        resource,
        state,
        createdAt: new Date(now).toISOString(),
        expiresAt: new Date(now + REQUEST_MS).toISOString(),
      }
      await identity.createOAuthRequest(request)
      const target = new URL(redirectURI)
      return Http.json({
        status: "consent",
        requestID: request.id,
        client: {
          id: clientID,
          name: request.clientName,
          host: clientID.startsWith("ocl_") ? null : new URL(clientID).host,
        },
        redirectHost: target.host,
        loopback: ["localhost", "127.0.0.1", "[::1]"].includes(target.hostname),
        account: { name: caller.person.name, email: caller.person.email },
        scopes: [OAuth.SCOPE],
        expiresAt: request.expiresAt,
      } satisfies OAuthSignIn.RequestResult)
    })
    .post(Api.routes.oauth.decide.path, async (c) => {
      const resource = available()
      if (!resource) return off()
      const caller = browser(c)
      if (!caller) return browserOnly()
      const input = await Http.body(c.req.raw, Api.routes.oauth.decide.body)
      if ("response" in input) return input.response
      const limited = await personLimit(caller.person.id, "decide")
      if (limited) return limited
      const now = new Date()
      const request = await identity.takeOAuthRequest({
        id: c.req.param("requestID"),
        userID: caller.person.id,
        sessionHash: caller.session,
        now: now.toISOString(),
      })
      if (!request)
        return Http.error("not_found", "This sign-in request has ended or is not yours. Start again from the app.")
      // Settings and admin-added clients may have changed since the request was checked.
      if (request.resource !== resource || !(await options.clients.accepted(request.clientID)))
        return Http.error("bad_request", "This app is no longer accepted.")
      const answer = (result: { code: string } | { error: "access_denied" }) =>
        Http.json({
          redirectTo: returnTo(request.redirectURI, result, request.state, issuerOf(resource)),
        } satisfies OAuthSignIn.DecisionResult)
      if (!input.data.approve) {
        const host = new URL(request.redirectURI).host
        await identity.recordAuthEvent({
          userID: request.userID,
          type: "oauth.denied",
          time: now.toISOString(),
          detail: JSON.stringify({ clientID: request.clientID, host }),
        })
        return answer({ error: "access_denied" })
      }
      const code = await OAuth.issueCode(
        identity,
        {
          userID: request.userID,
          clientID: request.clientID,
          clientName: request.clientName,
          redirectURI: request.redirectURI,
          codeChallenge: request.codeChallenge,
          resource: request.resource,
          approvals: input.data.approvals,
        },
        now,
      )
      return answer({ code })
    })
    .post(Api.routes.oauth.token.path, async (c) => {
      const resource = available()
      if (!resource) return off()
      const input = await form(c.req.raw, "token")
      if ("response" in input) return input.response
      const { params, clientID } = input
      // Left out, the approved value is used. Another address is passed as sent, and so never matches.
      const sent = params.get("resource")
      const target = isResource(sent, resource) ? resource : sent
      const grantType = params.get("grant_type")
      const issue = async () => {
        if (grantType === "authorization_code") {
          const code = params.get("code")
          const redirectURI = params.get("redirect_uri")
          const codeVerifier = params.get("code_verifier")
          if (!code || !redirectURI || !codeVerifier)
            return refused("invalid_request", "code, redirect_uri and code_verifier are required")
          return OAuth.exchange(
            identity,
            { code, clientID, redirectURI, codeVerifier, resource: target },
            options.clients.accepted,
          )
        }
        if (grantType === "refresh_token") {
          const refreshToken = params.get("refresh_token")
          if (!refreshToken) return refused("invalid_request", "refresh_token is required")
          if (
            params
              .get("scope")
              ?.split(" ")
              .some((scope) => scope && scope !== OAuth.SCOPE)
          )
            return refused("invalid_scope", `The only scope is ${OAuth.SCOPE}`)
          return OAuth.refresh(identity, { refreshToken, clientID, resource: target }, options.clients.accepted)
        }
        return grantType
          ? refused("unsupported_grant_type", "Use authorization_code or refresh_token")
          : refused("invalid_request", "grant_type is missing")
      }
      const held = grantType === "refresh_token" ? await grantOf(params.get("refresh_token")) : undefined
      const over = held && (await callLimit("token", held.id))
      if (over) return over
      const issued = await issue()
      if (!issued || issued instanceof Response) {
        const failed = issued ?? refused("invalid_grant", "The code or token is not valid for this request")
        return (held ? undefined : await callLimit("token", Session.hashToken(clientID))) ?? failed
      }
      return Http.json(
        {
          access_token: issued.accessToken,
          token_type: "Bearer",
          expires_in: issued.expiresInSeconds,
          refresh_token: issued.refreshToken,
          scope: issued.grant.scopes.join(" "),
        } satisfies OAuthSignIn.TokenResponse,
        200,
        NO_STORE,
      )
    })
    .post(Api.routes.oauth.revoke.path, async (c) => {
      if (!available()) return off()
      const input = await form(c.req.raw, "revoke")
      if ("response" in input) return input.response
      const token = input.params.get("token")
      const grant = await grantOf(token)
      const over = await callLimit("revoke", grant?.id ?? Session.hashToken(input.clientID))
      if (over) return over
      if (!token) return refused("invalid_request", "token is required")
      if (grant && grant.clientID !== input.clientID)
        return refused("invalid_grant", "The token was not issued to this client")
      if (grant) await identity.revokeOAuthGrant(grant.id, new Date().toISOString(), "client")
      return new Response(null, { status: 200, headers: NO_STORE })
    })
}

/**
 * The parameters of a query string or form, or undefined when one is repeated or holds a NUL, which the database cannot
 * store. One sent without a value counts as left out (RFC 6749 section 3.1).
 */
function parameters(text: string): Map<string, string> | undefined {
  const entries = [...new URLSearchParams(text)]
  if (new Set(entries.map(([name]) => name)).size !== entries.length) return undefined
  if (entries.some(([name, value]) => name.includes("\0") || value.includes("\0"))) return undefined
  return new Map(entries.filter(([, value]) => value !== ""))
}

/** Whether `value` names our MCP endpoint after normal URL parsing. A query string is ignored. */
function isResource(value: string | undefined, resource: string) {
  if (!value || value.includes("#") || !URL.canParse(value)) return false
  const url = new URL(value)
  return !url.username && !url.password && `${url.origin}${url.pathname}` === resource
}

function issuerOf(resource: string) {
  return new URL(resource).origin
}

/**
 * The answer added to a return address that was already matched against the client's. The address is kept as written:
 * it has no fragment, so the parameters can follow it.
 */
function returnTo(redirectURI: string, result: Record<string, string>, state: string | null, issuer: string) {
  const query = new URLSearchParams({ ...result, ...(state === null ? {} : { state }), iss: issuer })
  return `${redirectURI}${redirectURI.includes("?") ? "&" : "?"}${query}`
}

function basic(request: Request) {
  return /^\s*basic\s/i.test(request.headers.get("authorization") ?? "")
}

function refused(
  error: OAuthSignIn.TokenError["error"],
  description: string,
  status = 400,
  headers: Record<string, string> = {},
) {
  return Http.json({ error, error_description: description } satisfies OAuthSignIn.TokenError, status, {
    ...NO_STORE,
    ...headers,
  })
}
