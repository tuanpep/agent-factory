export * as OAuth from "./oauth"

import type { IdentityStore } from "@xone/builder/identity-store"
import { Id } from "@xone/contracts/id"
import type { Settings } from "@xone/contracts/settings"

import { Session } from "./session"

/**
 * Codes, tokens and grants for apps a person signs in to over MCP. Nothing here answers HTTP: the routes check a
 * request, call this and shape the answer. See docs/proposals/mcp-sign-in.md.
 */

export const CODE_PREFIX = "xone_oac_"
export const ACCESS_PREFIX = "xone_oat_"
export const REFRESH_PREFIX = "xone_ort_"

/** The one scope there is: use the MCP endpoint as the person. */
export const SCOPE = "mcp"

export const CODE_MS = 60 * 1000
export const ACCESS_MS = 60 * 60 * 1000
/** Unused for this long, a refresh token ends. It never outlives its grant. */
export const REFRESH_MS = 30 * 24 * 60 * 60 * 1000
export const GRANT_MS = 90 * 24 * 60 * 60 * 1000

/** What the person approved on the consent page. */
export type Approved = Pick<
  IdentityStore.OAuthCode,
  "userID" | "clientID" | "clientName" | "redirectURI" | "codeChallenge" | "resource" | "approvals"
>

export interface Tokens {
  accessToken: string
  refreshToken: string
  expiresInSeconds: number
  grant: IdentityStore.OAuthGrant
}

/** Undefined means `invalid_grant`: which check failed is not told to the client. */
export type Issued = Tokens | undefined

/** Whether the client is still one we accept (`OAuthClient.create(...).accepted`). Asked before every issue and use. */
export type Accepts = (clientID: string) => Promise<boolean>

/**
 * The address tokens are for, or undefined when the server has no public origin a client could trust: HTTPS, or HTTP on
 * a loopback host for development. It never comes from a request.
 */
export function resourceOf(publicOrigin: string | undefined): string | undefined {
  const value = publicOrigin?.trim()
  if (!value || !URL.canParse(value)) return undefined
  const url = new URL(value)
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
  return url.protocol === "https:" || (url.protocol === "http:" && loopback) ? `${url.origin}/api/mcp` : undefined
}

/** The resource address while signing in is available: a trustworthy public origin and both settings on. */
export function signInResource(settings: Settings.Info, resource: string | undefined): string | undefined {
  return settings.mcpServer.enabled && settings.mcpServer.signIn.enabled ? resource : undefined
}

/** Stores an approval and returns the code to hand to the client, once. */
export async function issueCode(identity: IdentityStore.Store, approved: Approved, now = new Date()): Promise<string> {
  const code = secret(CODE_PREFIX)
  await identity.createOAuthCode({
    ...approved,
    scopes: [SCOPE],
    codeHash: Session.hashToken(code),
    createdAt: now.toISOString(),
    expiresAt: after(now, CODE_MS),
  })
  return code
}

/** Trades a code for the first tokens of a new grant. The first attempt uses the code up, even a wrong one. */
export async function exchange(
  identity: IdentityStore.Store,
  input: { code: string; clientID: string; redirectURI: string; codeVerifier: string; resource?: string },
  accepts: Accepts,
  now = new Date(),
): Promise<Issued> {
  const pair = tokens()
  const challenge = new Bun.CryptoHasher("sha256").update(input.codeVerifier).digest("base64url")
  const accepted = await accepts(input.clientID)
  const outcome = await identity.exchangeOAuthCode({
    codeHash: Session.hashToken(input.code),
    now: now.toISOString(),
    accept: (code) => {
      if (
        !accepted ||
        code.clientID !== input.clientID ||
        code.redirectURI !== input.redirectURI ||
        code.codeChallenge !== challenge ||
        (input.resource !== undefined && code.resource !== input.resource)
      )
        return undefined
      const grant = {
        id: Id.create("oauthGrant"),
        userID: code.userID,
        clientID: code.clientID,
        clientName: code.clientName,
        redirectHost: new URL(code.redirectURI).host,
        resource: code.resource,
        scopes: code.scopes,
        approvals: code.approvals,
        createdAt: now.toISOString(),
        expiresAt: after(now, GRANT_MS),
        lastUsedAt: null,
        revokedAt: null,
      }
      return { grant, tokens: stored(pair, grant, now) }
    },
  })
  return issued(identity, outcome, pair, now)
}

/** Replaces a refresh token and hands out a new access token. A second use of the same one ends the grant. */
export async function refresh(
  identity: IdentityStore.Store,
  input: { refreshToken: string; clientID: string; resource?: string },
  accepts: Accepts,
  now = new Date(),
): Promise<Issued> {
  const pair = tokens()
  // Refused inside `accept`, so that a second use of a token still ends its grant.
  const accepted = await accepts(input.clientID)
  const outcome = await identity.rotateOAuthToken({
    refreshHash: Session.hashToken(input.refreshToken),
    now: now.toISOString(),
    accept: (grant) =>
      accepted &&
      grant.clientID === input.clientID &&
      (input.resource === undefined || grant.resource === input.resource)
        ? stored(pair, grant, now)
        : undefined,
  })
  return issued(identity, outcome, pair, now)
}

async function issued(
  identity: IdentityStore.Store,
  outcome: IdentityStore.OAuthExchange,
  pair: ReturnType<typeof tokens>,
  now: Date,
): Promise<Issued> {
  if (outcome.result !== "issued") return undefined
  const account = await identity.user(outcome.grant.userID)
  if (!account || account.disabled || account.service) {
    await identity.revokeOAuthGrant(outcome.grant.id, now.toISOString(), "account_inactive")
    return undefined
  }
  return {
    accessToken: pair.access,
    refreshToken: pair.refresh,
    expiresInSeconds: Math.floor((Date.parse(stored(pair, outcome.grant, now).accessExpiresAt) - now.getTime()) / 1000),
    grant: outcome.grant,
  }
}

function secret(prefix: string) {
  return `${prefix}${Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url")}`
}

function tokens() {
  return { access: secret(ACCESS_PREFIX), refresh: secret(REFRESH_PREFIX) }
}

/** The digests to keep. Neither token outlives the grant. */
function stored(
  pair: ReturnType<typeof tokens>,
  grant: Pick<IdentityStore.OAuthGrant, "expiresAt">,
  now: Date,
): IdentityStore.OAuthTokens {
  const until = (ms: number) => new Date(Math.min(now.getTime() + ms, Date.parse(grant.expiresAt))).toISOString()
  return {
    accessHash: Session.hashToken(pair.access),
    accessExpiresAt: until(ACCESS_MS),
    refreshHash: Session.hashToken(pair.refresh),
    refreshExpiresAt: until(REFRESH_MS),
  }
}

function after(now: Date, ms: number) {
  return new Date(now.getTime() + ms).toISOString()
}
