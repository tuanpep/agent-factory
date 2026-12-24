export * as Oidc from "./oidc"

/** The one importer of `oauth4webapi`: OpenID Connect providers here, and the OAuth steps `github.ts` needs. */
import {
  ClientSecretBasic,
  ClientSecretPost,
  allowInsecureRequests,
  authorizationCodeGrantRequest,
  calculatePKCECodeChallenge,
  discoveryRequest,
  generateRandomCodeVerifier,
  generateRandomNonce,
  generateRandomState,
  getValidatedIdTokenClaims,
  processAuthorizationCodeResponse,
  processDiscoveryResponse,
  validateAuthResponse,
  type AuthorizationServer,
  type Client,
} from "oauth4webapi"

/** Pending login transactions expire after ten minutes. */
export const TRANSACTION_TTL_MS = 10 * 60 * 1000

export interface Provider {
  type: "oidc" | "google"
  issuer: string
  clientID: string
  /** For each call to the provider. */
  timeoutMs?: number
}

/** A blocked or silent provider must end as a failure the person sees and the operator can read. */
const TIMEOUT_MS = 10_000

export interface Authorization {
  authorizationUrl: string
  state: string
  /** OpenID Connect only. */
  nonce?: string
  codeVerifier: string
  expiresAt: number
}

export interface Transaction {
  state: string
  nonce?: string
  codeVerifier: string
}

export interface Email {
  address: string
  verified: boolean
  /** The provider controls the address, so it may decide which local account the address belongs to. */
  authoritative: boolean
  primary: boolean
}

/** What every provider adapter returns about the person who signed in. */
export interface Profile {
  subject: string
  name?: string
  emails: Email[]
}

interface Metadata {
  authorizationServer: AuthorizationServer
  issuer: URL
  insecure: boolean
}

const discovered = new Map<string, Promise<Metadata>>()

const isLoopback = (hostname: string) => hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]"

/** Local development and tests may use an HTTP loopback issuer; everything else must be HTTPS. */
function insecureIssuer(issuer: URL) {
  return issuer.protocol === "http:" && isLoopback(issuer.hostname)
}

function requestOptions(insecure: boolean) {
  return insecure ? { [allowInsecureRequests]: true } : {}
}

async function discover(issuer: URL, timeoutMs: number): Promise<Metadata> {
  const key = issuer.href
  const cached = discovered.get(key)
  if (cached) return cached
  const insecure = insecureIssuer(issuer)
  const pending = discoveryRequest(issuer, { ...requestOptions(insecure), signal: AbortSignal.timeout(timeoutMs) })
    .then((response) => processDiscoveryResponse(issuer, response))
    .then((authorizationServer) => ({ authorizationServer, issuer, insecure }))
    .catch((cause: unknown) => {
      discovered.delete(key)
      throw cause
    })
  discovered.set(key, pending)
  return pending
}

/** A fresh single-use state and PKCE (S256) pair. */
export async function pkce(): Promise<{ state: string; codeVerifier: string; codeChallenge: string }> {
  const codeVerifier = generateRandomCodeVerifier()
  return {
    state: generateRandomState(),
    codeVerifier,
    codeChallenge: await calculatePKCECodeChallenge(codeVerifier),
  }
}

/**
 * The code exchange for a provider without OpenID Connect. The secret goes in the form body, redirects are not
 * followed, and only the access token comes back: anything else the provider issued is dropped here.
 */
export async function accessToken(input: {
  issuer: string
  tokenEndpoint: string
  clientID: string
  clientSecret: string
  redirectUri: string
  callbackParameters: URLSearchParams
  transaction: { state: string; codeVerifier: string }
  userAgent: string
  timeoutMs: number
}): Promise<string> {
  const authorizationServer: AuthorizationServer = { issuer: input.issuer, token_endpoint: input.tokenEndpoint }
  const client: Client = { client_id: input.clientID }
  const validated = validateAuthResponse(authorizationServer, client, input.callbackParameters, input.transaction.state)
  const response = await authorizationCodeGrantRequest(
    authorizationServer,
    client,
    ClientSecretPost(input.clientSecret),
    validated,
    input.redirectUri,
    input.transaction.codeVerifier,
    {
      ...requestOptions(insecureIssuer(new URL(input.tokenEndpoint))),
      headers: { "user-agent": input.userAgent },
      signal: AbortSignal.timeout(input.timeoutMs),
    },
  )
  const tokens = await processAuthorizationCodeResponse(authorizationServer, client, response)
  // Some providers report a failure with HTTP 200.
  if ("error" in tokens) throw new Error("The token endpoint returned an error")
  return tokens.access_token
}

/** Builds the authorization-code + PKCE (S256) redirect. State and nonce are returned for server-side storage. */
export async function start(provider: Provider, redirectUri: string, now = Date.now()): Promise<Authorization> {
  const issuer = new URL(provider.issuer)
  const { authorizationServer } = await discover(issuer, provider.timeoutMs ?? TIMEOUT_MS)
  if (!authorizationServer.authorization_endpoint)
    throw new Error("The identity provider metadata has no authorization_endpoint")
  const { state, codeVerifier, codeChallenge } = await pkce()
  const nonce = generateRandomNonce()
  const url = new URL(authorizationServer.authorization_endpoint)
  url.searchParams.set("client_id", provider.clientID)
  url.searchParams.set("redirect_uri", redirectUri)
  url.searchParams.set("response_type", "code")
  url.searchParams.set("scope", "openid email profile")
  url.searchParams.set("state", state)
  url.searchParams.set("nonce", nonce)
  url.searchParams.set("code_challenge", codeChallenge)
  url.searchParams.set("code_challenge_method", "S256")
  if (provider.type === "google") url.searchParams.set("prompt", "select_account")
  return { authorizationUrl: url.href, state, nonce, codeVerifier, expiresAt: now + TRANSACTION_TTL_MS }
}

/**
 * Validates the authorization response against the single-use transaction, exchanges the code with PKCE, and
 * validates the OIDC issuer, audience and nonce before returning the signed-in profile.
 */
export async function complete(
  provider: Provider,
  clientSecret: string,
  redirectUri: string,
  callbackParameters: URLSearchParams,
  transaction: Transaction,
): Promise<Profile> {
  if (!transaction.nonce) throw new Error("The sign-in transaction has no nonce")
  const issuer = new URL(provider.issuer)
  const timeoutMs = provider.timeoutMs ?? TIMEOUT_MS
  const { authorizationServer, insecure } = await discover(issuer, timeoutMs)
  const client: Client = { client_id: provider.clientID }
  const options = requestOptions(insecure)
  const validated = validateAuthResponse(authorizationServer, client, callbackParameters, transaction.state)
  const response = await authorizationCodeGrantRequest(
    authorizationServer,
    client,
    ClientSecretBasic(clientSecret),
    validated,
    redirectUri,
    transaction.codeVerifier,
    { ...options, signal: AbortSignal.timeout(timeoutMs) },
  )
  const tokens = await processAuthorizationCodeResponse(authorizationServer, client, response, {
    expectedNonce: transaction.nonce,
    requireIdToken: true,
  })
  const claims = getValidatedIdTokenClaims(tokens)
  if (!claims) throw new Error("The identity provider returned no ID token")
  const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud]
  if (claims.iss !== authorizationServer.issuer || !audience.includes(provider.clientID))
    throw new Error("The ID token issuer or audience does not match the configured provider")
  const verified = claims.email_verified === true
  return {
    subject: claims.sub,
    name: typeof claims.name === "string" && claims.name.trim() ? claims.name : undefined,
    emails:
      typeof claims.email === "string"
        ? [
            {
              address: claims.email,
              verified,
              // Google vouches only for its own mailboxes and Workspace accounts (`hd`); other providers as before.
              authoritative:
                verified &&
                (provider.type !== "google" ||
                  claims.email.toLowerCase().endsWith("@gmail.com") ||
                  (typeof claims.hd === "string" && claims.hd !== "")),
              primary: true,
            },
          ]
        : [],
  }
}
