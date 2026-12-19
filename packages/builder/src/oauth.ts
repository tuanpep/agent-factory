export * as OAuth from "./oauth"

import { createHash, randomBytes } from "node:crypto"

import { Connection } from "@xone/contracts/connection"
import { Secret } from "@xone/contracts/secret"
import type { Toolbox } from "@xone/contracts/toolbox"
import { HttpRequest } from "@xone/tools/http-request"

/** One validated token endpoint response. Token values never appear in error messages or logs. */
export interface TokenResponse {
  accessToken: string
  refreshToken?: string
  expiresInSeconds?: number
  scopes?: string[]
}

/** A token endpoint failure; `rejected` is true when the provider refused the grant (for example invalid_grant). */
export class TokenError extends Error {
  override name = "TokenError"
  constructor(
    message: string,
    readonly rejected: boolean,
  ) {
    super(message)
  }
}

/** A fresh single-use OAuth attempt: opaque state, PKCE verifier and its S256 challenge, all base64url. */
export function attempt() {
  const state = randomBytes(32).toString("base64url")
  const verifier = randomBytes(32).toString("base64url")
  const challenge = createHash("sha256").update(verifier).digest("base64url")
  return { state, verifier, challenge }
}

/** The only state value stored: its SHA-256 digest, never the opaque state itself. */
export function hashState(state: string) {
  return createHash("sha256").update(state).digest("hex")
}

export function authorizationUrl(
  scheme: Toolbox.OAuth2Scheme,
  input: { clientID: string; redirectURI: string; state: string; codeChallenge: string },
): string {
  if (!scheme.authorizationUrl) throw new Error(`Auth scheme '${scheme.id}' has no authorizationUrl`)
  const url = new URL(scheme.authorizationUrl)
  url.searchParams.set("response_type", "code")
  url.searchParams.set("client_id", input.clientID)
  url.searchParams.set("redirect_uri", input.redirectURI)
  if (scheme.scopes.length) url.searchParams.set("scope", scheme.scopes.join(" "))
  url.searchParams.set("state", input.state)
  url.searchParams.set("code_challenge", input.codeChallenge)
  url.searchParams.set("code_challenge_method", "S256")
  return Connection.AuthorizationUrl.parse(url.toString())
}

/**
 * Exchanges credentials or a grant at the scheme's fixed HTTPS token endpoint through the shared outbound
 * transport: egress checks, pinned addresses, a short timeout, a byte cap and no redirects.
 */
export async function requestToken(input: {
  tokenUrl: string
  params: Record<string, string>
  approvedInternalHosts?: readonly string[]
  timeoutMs?: number
}): Promise<TokenResponse> {
  let url: URL
  try {
    url = new URL(input.tokenUrl)
  } catch {
    throw new TokenError("Token endpoint is not a valid URL.", false)
  }
  if (url.protocol !== "https:" || !url.host || url.username || url.password || url.search || url.hash)
    throw new TokenError("Token endpoint must be an absolute https URL with no credentials, query or fragment.", false)
  let response: HttpRequest.Response
  try {
    response = await HttpRequest.send({
      url,
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(input.params).toString(),
      policy: { approvedInternalHosts: input.approvedInternalHosts },
      timeoutMs: input.timeoutMs ?? 10_000,
      maxBytes: 64 * 1024,
      maxRedirects: 0,
      retries: 0,
      overflow: "error",
    })
  } catch (cause) {
    if (cause instanceof HttpRequest.Failure) {
      const status = cause.status
      // Only grant/client refusals are provider-rejected; 408/429 and other 4xx stay transient so tokens survive.
      const rejected = cause.kind === "http" && (status === 400 || status === 401 || status === 403)
      throw new TokenError(
        `Token endpoint request failed${status === undefined ? "" : ` with status ${status}`}.`,
        rejected,
      )
    }
    throw new TokenError("Token endpoint request failed.", false)
  }
  return parseTokenResponse(response.body)
}

function parseTokenResponse(body: string): TokenResponse {
  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch {
    throw new TokenError("Token endpoint did not return JSON.", false)
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
    throw new TokenError("Token endpoint returned an invalid response.", false)
  const record = parsed as Record<string, unknown>
  const accessToken = tokenValue(record.access_token, "access token")
  if (typeof record.token_type !== "string" || record.token_type.toLowerCase() !== "bearer")
    throw new TokenError("Token endpoint returned an unsupported token_type.", false)
  const expires = record.expires_in
  if (expires !== undefined && (typeof expires !== "number" || !Number.isFinite(expires) || expires <= 0))
    throw new TokenError("Token endpoint returned an invalid expires_in.", false)
  const refreshToken =
    record.refresh_token === undefined ? undefined : tokenValue(record.refresh_token, "refresh token")
  const scope = record.scope
  if (scope !== undefined && typeof scope !== "string")
    throw new TokenError("Token endpoint returned an invalid scope.", false)
  const scopes =
    scope === undefined
      ? undefined
      : [
          ...new Set(
            scope
              .split(/\s+/)
              .map((entry) => entry.trim())
              .filter(Boolean),
          ),
        ]
  return {
    accessToken,
    ...(refreshToken === undefined ? {} : { refreshToken }),
    ...(expires === undefined ? {} : { expiresInSeconds: expires }),
    ...(scopes === undefined ? {} : { scopes }),
  }
}

/** Applies the phase 4 secret-value rules so trivial strings cannot poison redaction. */
function tokenValue(value: unknown, label: string): string {
  const parsed = typeof value === "string" ? Secret.PutInput.shape.value.safeParse(value) : undefined
  if (!parsed?.success) throw new TokenError(`Token endpoint returned an invalid ${label}.`, false)
  return parsed.data
}
