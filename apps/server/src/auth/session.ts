export * as Session from "./session"

import type { IdentityStore } from "@xone/builder/identity-store"

export const COOKIE = "xone_session"
export const MAX_AGE_SECONDS = 7 * 24 * 60 * 60

/** Only the token's digest is stored, so a leaked identity store cannot be replayed as a session. */
export function hashToken(token: string) {
  return new Bun.CryptoHasher("sha256").update(token).digest("hex")
}

function randomToken() {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url")
}

export async function create(identity: IdentityStore.Store, userID: string, now = new Date()) {
  const token = randomToken()
  const tokenHash = hashToken(token)
  const createdAt = now.toISOString()
  const expiresAt = new Date(now.getTime() + MAX_AGE_SECONDS * 1000).toISOString()
  await identity.createSession({ tokenHash, userID, expiresAt, createdAt })
  return { token, tokenHash, expiresAt, createdAt }
}

export async function destroy(identity: IdentityStore.Store, token: string) {
  return identity.deleteSession(hashToken(token))
}

export function fromCookie(header: string | null | undefined): string | undefined {
  if (!header) return undefined
  for (const part of header.split(";")) {
    const index = part.indexOf("=")
    if (index < 0) continue
    if (part.slice(0, index).trim() !== COOKIE) continue
    const value = part.slice(index + 1).trim()
    if (value) return value
  }
  return undefined
}

function attributes(cookieSecure: boolean) {
  return `HttpOnly; Path=/; SameSite=Lax${cookieSecure ? "; Secure" : ""}`
}

export function cookieHeader(token: string, cookieSecure: boolean) {
  return `${COOKIE}=${token}; ${attributes(cookieSecure)}; Max-Age=${MAX_AGE_SECONDS}`
}

export function clearCookieHeader(cookieSecure: boolean) {
  return `${COOKIE}=; ${attributes(cookieSecure)}; Max-Age=0`
}
