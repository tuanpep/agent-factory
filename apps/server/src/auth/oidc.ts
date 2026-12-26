export * as Oidc from "./oidc"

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
  type ClientAuth,
} from "oauth4webapi"

/** Pending login transactions expire after ten minutes. */
export const TRANSACTION_TTL_MS = 10 * 60 * 1000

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
  nonce: string
  codeVerifier: string
}

export interface Claims {
  subject: string
  email?: string
  emailVerified: boolean
  name?: string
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

/**
 * Prefer `client_secret_post` when the provider advertises it. `oauth4webapi`'s `ClientSecretBasic` applies the
 * RFC 6749 form-urlencoded transform (`-` -> `%2D`, `.` -> `%2E`, `_` -> `%5F`) before Base64. Google compares
 * the Basic payload literally, so every Google client ID (`*.apps.googleusercontent.com`) is rejected as
 * `invalid_client`. Posting the secret in the body avoids that encoding and is what Google lists first.
 * When discovery omits the method list, OIDC defaults to `client_secret_basic`.
 */
function clientAuthentication(authorizationServer: AuthorizationServer, clientSecret: string): ClientAuth {
  const methods = authorizationServer.token_endpoint_auth_methods_supported
  if (methods?.includes("client_secret_post")) return ClientSecretPost(clientSecret)
  return ClientSecretBasic(clientSecret)
}

async function discover(issuer: URL): Promise<Metadata> {
  const key = issuer.href
  const cached = discovered.get(key)
  if (cached) return cached
  const insecure = insecureIssuer(issuer)
  const pending = discoveryRequest(issuer, requestOptions(insecure))
    .then((response) => processDiscoveryResponse(issuer, response))
    .then((authorizationServer) => ({ authorizationServer, issuer, insecure }))
    .catch((cause: unknown) => {
      discovered.delete(key)
      throw cause
    })
  discovered.set(key, pending)
  return pending
}

/** Builds the authorization-code + PKCE (S256) redirect. State and nonce are returned for server-side storage. */
export async function start(provider: Provider, redirectUri: string, now = Date.now()): Promise<Authorization> {
  const issuer = new URL(provider.issuer)
  const { authorizationServer } = await discover(issuer)
  if (!authorizationServer.authorization_endpoint)
    throw new Error("The identity provider metadata has no authorization_endpoint")
  const state = generateRandomState()
  const nonce = generateRandomNonce()
  const codeVerifier = generateRandomCodeVerifier()
  const codeChallenge = await calculatePKCECodeChallenge(codeVerifier)
  const url = new URL(authorizationServer.authorization_endpoint)
  url.searchParams.set("client_id", provider.clientID)
  url.searchParams.set("redirect_uri", redirectUri)
  url.searchParams.set("response_type", "code")
  url.searchParams.set("scope", "openid email profile")
  url.searchParams.set("state", state)
  url.searchParams.set("nonce", nonce)
  url.searchParams.set("code_challenge", codeChallenge)
  url.searchParams.set("code_challenge_method", "S256")
  return { authorizationUrl: url.href, state, nonce, codeVerifier, expiresAt: now + TRANSACTION_TTL_MS }
}

/**
 * Validates the authorization response against the single-use transaction, exchanges the code with PKCE, and
 * validates the OIDC issuer, audience and nonce before returning the verified claims.
 */
export async function complete(
  provider: Provider,
  clientSecret: string,
  redirectUri: string,
  callbackParameters: URLSearchParams,
  transaction: Transaction,
): Promise<Claims> {
  const issuer = new URL(provider.issuer)
  const { authorizationServer, insecure } = await discover(issuer)
  const client: Client = { client_id: provider.clientID }
  const options = requestOptions(insecure)
  const validated = validateAuthResponse(authorizationServer, client, callbackParameters, transaction.state)
  const response = await authorizationCodeGrantRequest(
    authorizationServer,
    client,
    clientAuthentication(authorizationServer, clientSecret),
    validated,
    redirectUri,
    transaction.codeVerifier,
    options,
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
  return {
    subject: claims.sub,
    email: typeof claims.email === "string" ? claims.email : undefined,
    emailVerified: claims.email_verified === true,
    name: typeof claims.name === "string" && claims.name.trim() ? claims.name : undefined,
  }
}
