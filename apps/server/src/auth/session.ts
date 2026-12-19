export * as Session from "./session"

import { IdentityStore } from "@xone/builder/identity-store"

export const COOKIE = "xone_session"
export const SECURE_COOKIE = "__Host-xone_session"
export const MAX_AGE_SECONDS = 7 * 24 * 60 * 60
export const IDLE_TIMEOUT_SECONDS = 24 * 60 * 60

export interface CreateInfo {
  request?: Request
  /** Peer address from the socket, used unless a trusted proxy supplied `X-Forwarded-For`. */
  remoteAddress?: string | null
  /** Trust `X-Forwarded-For` from a reverse proxy. Default false: the socket address is used only. */
  trustedProxy?: boolean
  /** Override the idle timeout; defaults to `IDLE_TIMEOUT_SECONDS`. */
  idleTimeoutSeconds?: number
  /** Override the absolute lifetime; defaults to `MAX_AGE_SECONDS`. */
  absoluteTimeoutSeconds?: number
}

/** Only the token's digest is stored, so a leaked identity store cannot be replayed as a session. */
export function hashToken(token: string) {
  return new Bun.CryptoHasher("sha256").update(token).digest("hex")
}

function randomToken() {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url")
}

function address(value: string | null | undefined) {
  const trimmed = value?.trim()
  return trimmed ? trimmed : null
}

function forwardedFor(header: string | null | undefined) {
  return address(header?.split(",")[0])
}

/**
 * Records the session with its request metadata. Without a trusted proxy the socket address is used and
 * `X-Forwarded-For` is ignored; a trusted proxy's first `X-Forwarded-For` entry wins when present.
 */
export async function create(
  identity: IdentityStore.Store,
  userID: string,
  now = new Date(),
  requestOrInfo: Request | CreateInfo = {},
  options: Omit<CreateInfo, "request"> = {},
) {
  const info: CreateInfo =
    requestOrInfo instanceof Request ? { request: requestOrInfo, ...options } : { ...requestOrInfo, ...options }
  const {
    request,
    remoteAddress,
    trustedProxy = false,
    idleTimeoutSeconds = IDLE_TIMEOUT_SECONDS,
    absoluteTimeoutSeconds = MAX_AGE_SECONDS,
  } = info
  const ip = (trustedProxy ? forwardedFor(request?.headers.get("x-forwarded-for")) : null) ?? address(remoteAddress)
  const header = request?.headers.get("user-agent")
  const userAgent = header ? header.slice(0, IdentityStore.USER_AGENT_MAX_LENGTH) : null
  const token = randomToken()
  const tokenHash = hashToken(token)
  const createdAt = now.toISOString()
  const lastSeenAt = createdAt
  const expiresAt = new Date(now.getTime() + absoluteTimeoutSeconds * 1000).toISOString()
  const idleExpiresAt = new Date(now.getTime() + idleTimeoutSeconds * 1000).toISOString()
  await identity.createSession({
    tokenHash,
    userID,
    expiresAt,
    createdAt,
    lastSeenAt,
    idleExpiresAt,
    ip,
    userAgent,
  })
  return { token, tokenHash, expiresAt, createdAt, lastSeenAt, idleExpiresAt, ip, userAgent }
}

export async function destroy(identity: IdentityStore.Store, token: string) {
  return identity.deleteSession(hashToken(token))
}

function readCookie(header: string, name: string): string | undefined {
  for (const part of header.split(";")) {
    const index = part.indexOf("=")
    if (index < 0) continue
    if (part.slice(0, index).trim() !== name) continue
    const value = part.slice(index + 1).trim()
    if (value) return value
  }
  return undefined
}

/** Reads the current cookie name first, then the legacy `xone_session` name for one release. */
export function fromCookie(header: string | null | undefined): string | undefined {
  if (!header) return undefined
  return readCookie(header, SECURE_COOKIE) ?? readCookie(header, COOKIE)
}

function attributes(cookieSecure: boolean) {
  return `HttpOnly; Path=/; SameSite=Lax${cookieSecure ? "; Secure" : ""}`
}

function cookieName(cookieSecure: boolean) {
  return cookieSecure ? SECURE_COOKIE : COOKIE
}

export function cookieHeader(token: string, cookieSecure: boolean, maxAgeSeconds = MAX_AGE_SECONDS) {
  return `${cookieName(cookieSecure)}=${token}; ${attributes(cookieSecure)}; Max-Age=${maxAgeSeconds}`
}

function clearCookie(name: string, cookieSecure: boolean) {
  return `${name}=; ${attributes(cookieSecure)}; Max-Age=0`
}

export function clearCookieHeader(cookieSecure: boolean) {
  return clearCookie(cookieName(cookieSecure), cookieSecure)
}

/** Sets the current cookie and, when Secure, expires the legacy cookie it replaced. */
export function cookieHeaders(
  token: string,
  cookieSecure: boolean,
  maxAgeSeconds = MAX_AGE_SECONDS,
): [string, string][] {
  const headers: [string, string][] = [["Set-Cookie", cookieHeader(token, cookieSecure, maxAgeSeconds)]]
  if (cookieSecure) headers.push(["Set-Cookie", clearCookie(COOKIE, cookieSecure)])
  return headers
}

/** Clears the current cookie and, when Secure, the legacy cookie name it replaced. */
export function clearCookieHeaders(cookieSecure: boolean): [string, string][] {
  const names = cookieSecure ? [SECURE_COOKIE, COOKIE] : [COOKIE]
  return names.map((name) => ["Set-Cookie", clearCookie(name, cookieSecure)])
}
