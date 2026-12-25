export * as Github from "./github"

import { createHash, randomBytes } from "node:crypto"

/** Pending login transactions expire after ten minutes, matching OIDC. */
export const TRANSACTION_TTL_MS = 10 * 60 * 1000

const GITHUB = "https://github.com"
const GITHUB_API = "https://api.github.com"
const USER_AGENT = "Yellow Duck"
/** GitHub's private commit address. It is verified, but no mailbox receives mail there. */
const RELAY_DOMAIN = "@users.noreply.github.com"
const EMAIL_PAGE_SIZE = "100"

export interface Provider {
  issuer: string
  clientID: string
}

export interface Authorization {
  authorizationUrl: string
  state: string
  nonce: string
  codeVerifier: string
  expiresAt: number
}

export interface Transaction {
  state: string
  codeVerifier: string
}

export interface Claims {
  subject: string
  email?: string
  emailVerified: boolean
  name?: string
}

interface Endpoints {
  authorize: string
  token: string
  user: string
  emails: string
}

interface GithubUser {
  id?: unknown
  login?: unknown
  name?: unknown
}

interface GithubEmail {
  email?: unknown
  primary?: unknown
  verified?: unknown
}

const isLoopback = (hostname: string) => hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]"

function endpoints(issuer: string): Endpoints {
  const url = new URL(issuer)
  if (url.protocol === "https:" && url.hostname === "github.com")
    return {
      authorize: `${GITHUB}/login/oauth/authorize`,
      token: `${GITHUB}/login/oauth/access_token`,
      user: `${GITHUB_API}/user`,
      emails: `${GITHUB_API}/user/emails`,
    }
  if (url.protocol === "http:" && isLoopback(url.hostname)) {
    const origin = url.origin
    return {
      authorize: `${origin}/login/oauth/authorize`,
      token: `${origin}/login/oauth/access_token`,
      user: `${origin}/user`,
      emails: `${origin}/user/emails`,
    }
  }
  throw new Error("GitHub sign-in requires https://github.com or a local test issuer")
}

function randomToken() {
  return randomBytes(32).toString("base64url")
}

function pkceChallenge(verifier: string) {
  return createHash("sha256").update(verifier).digest("base64url")
}

async function githubJson(url: string, accessToken: string) {
  const response = await fetch(url, {
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${accessToken}`,
      "User-Agent": USER_AGENT,
      "X-GitHub-Api-Version": "2022-11-28",
    },
    redirect: "manual",
  })
  if (!response.ok) throw new Error("GitHub user lookup failed")
  return response.json() as Promise<unknown>
}

function emailsUrl(base: string) {
  const url = new URL(base)
  url.searchParams.set("per_page", EMAIL_PAGE_SIZE)
  return url.href
}

function isRelayEmail(email: string) {
  return email.trim().toLowerCase().endsWith(RELAY_DOMAIN)
}

function verifiedEmail(emails: unknown): string | undefined {
  if (!Array.isArray(emails)) return undefined
  const verified = emails.filter((entry): entry is GithubEmail => {
    if (!entry || typeof entry !== "object") return false
    const item = entry as GithubEmail
    return (
      item.verified === true && typeof item.email === "string" && item.email.includes("@") && !isRelayEmail(item.email)
    )
  })
  const primary = verified.find((entry) => entry.primary === true)
  const chosen = primary ?? verified[0]
  return typeof chosen?.email === "string" ? chosen.email : undefined
}

/** GitHub defaults to form-urlencoded; `Accept: application/json` asks for JSON. Accept either. */
async function tokenPayload(response: Response): Promise<{ access_token?: unknown; error?: unknown }> {
  const text = await response.text()
  try {
    const parsed = JSON.parse(text) as unknown
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
      return parsed as { access_token?: unknown; error?: unknown }
  } catch {
    // Fall through to the form-urlencoded body GitHub returns when Accept is ignored.
  }
  const form = new URLSearchParams(text)
  return {
    access_token: form.get("access_token") ?? undefined,
    error: form.get("error") ?? undefined,
  }
}

/** Builds the GitHub authorization-code + PKCE (S256) redirect. GitHub OAuth has no nonce or ID token. */
export async function start(provider: Provider, redirectUri: string, now = Date.now()): Promise<Authorization> {
  const target = endpoints(provider.issuer)
  const state = randomToken()
  const codeVerifier = randomToken()
  const url = new URL(target.authorize)
  url.searchParams.set("client_id", provider.clientID)
  url.searchParams.set("redirect_uri", redirectUri)
  url.searchParams.set("scope", "read:user user:email")
  url.searchParams.set("state", state)
  url.searchParams.set("code_challenge", pkceChallenge(codeVerifier))
  url.searchParams.set("code_challenge_method", "S256")
  return { authorizationUrl: url.href, state, nonce: "", codeVerifier, expiresAt: now + TRANSACTION_TTL_MS }
}

/**
 * Validates state, exchanges the code with PKCE, then reads the GitHub user and a verified email.
 * The numeric GitHub user id is the stable subject.
 */
export async function complete(
  provider: Provider,
  clientSecret: string,
  redirectUri: string,
  callbackParameters: URLSearchParams,
  transaction: Transaction,
): Promise<Claims> {
  if (callbackParameters.get("error")) throw new Error("GitHub sign-in was refused")
  const state = callbackParameters.get("state")
  const code = callbackParameters.get("code")
  if (!state || state !== transaction.state || !code) throw new Error("GitHub sign-in request is invalid or expired")
  const target = endpoints(provider.issuer)
  const body = new URLSearchParams({
    client_id: provider.clientID,
    client_secret: clientSecret,
    code,
    redirect_uri: redirectUri,
    code_verifier: transaction.codeVerifier,
  })
  const tokenResponse = await fetch(target.token, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/x-www-form-urlencoded",
      "User-Agent": USER_AGENT,
    },
    body,
    redirect: "manual",
  })
  const tokens = await tokenPayload(tokenResponse)
  // GitHub returns HTTP 200 with an `error` field for refused grants, including bad client credentials.
  if (!tokenResponse.ok || typeof tokens.access_token !== "string" || tokens.error)
    throw new Error("GitHub token exchange failed")
  const user = (await githubJson(target.user, tokens.access_token)) as GithubUser
  if (typeof user.id !== "number" && typeof user.id !== "string") throw new Error("GitHub returned no user id")
  const emails = await githubJson(emailsUrl(target.emails), tokens.access_token)
  const email = verifiedEmail(emails)
  if (!email) throw new Error("GitHub returned no verified email")
  const login = typeof user.login === "string" ? user.login : undefined
  const name = typeof user.name === "string" && user.name.trim() ? user.name.trim() : login
  return {
    subject: String(user.id),
    email,
    emailVerified: true,
    name,
  }
}
