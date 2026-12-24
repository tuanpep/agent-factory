export * as Github from "./github"

import { z } from "zod"

import { Settings } from "@xone/contracts/settings"

import { Oidc } from "./oidc"

/** GitHub is not OpenID Connect: the person comes from its REST API, and nothing it says is signed. */
export interface Endpoints {
  issuer: string
  authorizationEndpoint: string
  tokenEndpoint: string
  apiUrl: string
  /** For each call, including the response body. */
  timeoutMs: number
}

export const ENDPOINTS: Endpoints = {
  issuer: Settings.SSO_ISSUERS.github,
  authorizationEndpoint: `${Settings.SSO_ISSUERS.github}/authorize`,
  tokenEndpoint: `${Settings.SSO_ISSUERS.github}/access_token`,
  apiUrl: "https://api.github.com",
  timeoutMs: 10_000,
}

const API_VERSION = "2026-03-10"
const USER_AGENT = "oauth-client"
/** Addresses GitHub makes up to keep the real one private. No mail account belongs to one. */
const RELAY_DOMAIN = "@users.noreply.github.com"

export interface Provider {
  clientID: string
  /** Tests only; the fixed GitHub endpoints otherwise. */
  endpoints?: Endpoints
}

const User = z.object({
  id: z.number().int().positive(),
  login: z.string().min(1),
  name: z.string().nullish(),
})

const Emails = z.array(z.object({ email: z.string(), verified: z.boolean(), primary: z.boolean() }))

export async function start(provider: Provider, redirectUri: string, now = Date.now()): Promise<Oidc.Authorization> {
  const { state, codeVerifier, codeChallenge } = await Oidc.pkce()
  const url = new URL((provider.endpoints ?? ENDPOINTS).authorizationEndpoint)
  url.searchParams.set("client_id", provider.clientID)
  url.searchParams.set("redirect_uri", redirectUri)
  url.searchParams.set("scope", "user:email")
  url.searchParams.set("state", state)
  url.searchParams.set("code_challenge", codeChallenge)
  url.searchParams.set("code_challenge_method", "S256")
  url.searchParams.set("prompt", "select_account")
  return { authorizationUrl: url.href, state, codeVerifier, expiresAt: now + Oidc.TRANSACTION_TTL_MS }
}

/** Exchanges the code, reads who the token belongs to, and lets the token go. */
export async function complete(
  provider: Provider,
  clientSecret: string,
  redirectUri: string,
  callbackParameters: URLSearchParams,
  transaction: Oidc.Transaction,
): Promise<Oidc.Profile> {
  const endpoints = provider.endpoints ?? ENDPOINTS
  const token = await Oidc.accessToken({
    issuer: endpoints.issuer,
    tokenEndpoint: endpoints.tokenEndpoint,
    clientID: provider.clientID,
    clientSecret,
    redirectUri,
    callbackParameters,
    transaction,
    userAgent: USER_AGENT,
    timeoutMs: endpoints.timeoutMs,
  })
  // Named, so a log tells a failing API from a failing token exchange.
  const apiError = (details: { status?: number; cause?: unknown }) =>
    Object.assign(new Error("A GitHub API call failed", details), { name: "GitHubApiError", status: details.status })
  const get = async (pathname: string) => {
    const response = await fetch(`${endpoints.apiUrl}${pathname}`, {
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${token}`,
        "user-agent": USER_AGENT,
        "x-github-api-version": API_VERSION,
      },
      redirect: "manual",
      signal: AbortSignal.timeout(endpoints.timeoutMs),
    }).catch((cause: unknown) => {
      throw apiError({ cause })
    })
    if (response.status !== 200) throw apiError({ status: response.status })
    return response.json().catch((cause: unknown) => {
      throw apiError({ cause })
    })
  }
  const user = User.parse(await get("/user"))
  const emails = Emails.parse(await get("/user/emails?per_page=100"))
  return {
    // The login can be renamed and then taken by someone else; the numeric ID cannot.
    subject: String(user.id),
    name: user.name?.trim() ? user.name : user.login,
    // GitHub verified that each one was reachable once; it does not control any of them.
    emails: emails
      .filter((entry) => !entry.email.trim().toLowerCase().endsWith(RELAY_DOMAIN))
      .map((entry) => ({
        address: entry.email,
        verified: entry.verified,
        authoritative: false,
        primary: entry.primary,
      })),
  }
}
