export * as Totp from "./totp"

import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto"

export const PERIOD_SECONDS = 30
export const DIGITS = 6
export const RECOVERY_CODE_COUNT = 10

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
const RECOVERY_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"

export type VerifyResult = { ok: true; step: number } | { ok: false; reason: "format" | "invalid" | "reused" }

/** A random 160-bit base32 secret, the usual size for RFC 6238 SHA-1 TOTP. */
export function generateSecret(bytes = 20) {
  return base32Encode(randomBytes(bytes))
}

export function otpauthUri(secret: string, account: string, issuer = "Yellow Duck") {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`
  const params = new URLSearchParams({
    secret,
    issuer,
    algorithm: "SHA1",
    digits: String(DIGITS),
    period: String(PERIOD_SECONDS),
  })
  // Authenticator apps show a "+" literally, so spaces are written as %20.
  return `otpauth://totp/${label}?${params.toString().replaceAll("+", "%20")}`
}

export function stepAt(now = Date.now()) {
  return Math.floor(now / 1000 / PERIOD_SECONDS)
}

export function code(secret: string, step: number) {
  const key = base32Decode(secret)
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(step))
  const digest = createHmac("sha1", key).update(counter).digest()
  const offset = (digest[digest.length - 1] ?? 0) & 0x0f
  const binary =
    ((digest[offset] ?? 0) & 0x7f) * 0x1000000 +
    ((digest[offset + 1] ?? 0) << 16) +
    ((digest[offset + 2] ?? 0) << 8) +
    (digest[offset + 3] ?? 0)
  return String(binary % 10 ** DIGITS).padStart(DIGITS, "0")
}

/**
 * Matches a six-digit code against the current step and its immediate neighbours (±1). A step at or below
 * `lastUsedStep` is rejected as reused, so one code cannot sign in twice.
 */
export function verify(
  secret: string,
  input: string,
  options: { now?: number; window?: number; lastUsedStep?: number } = {},
): VerifyResult {
  const candidate = input.trim()
  if (!new RegExp(`^\\d{${DIGITS}}$`).test(candidate)) return { ok: false, reason: "format" }
  const center = stepAt(options.now)
  const window = options.window ?? 1
  const candidateBytes = Buffer.from(candidate)
  for (let offset = -window; offset <= window; offset += 1) {
    const step = center + offset
    const expected = Buffer.from(code(secret, step))
    if (expected.length !== candidateBytes.length || !timingSafeEqual(expected, candidateBytes)) continue
    if (options.lastUsedStep !== undefined && step <= options.lastUsedStep) return { ok: false, reason: "reused" }
    return { ok: true, step }
  }
  return { ok: false, reason: "invalid" }
}

/** Ten single-use recovery codes, shown once and stored only as hashes. */
export function generateRecoveryCodes(count = RECOVERY_CODE_COUNT) {
  return Array.from({ length: count }, () => {
    const bytes = randomBytes(10)
    const chars = Array.from(bytes, (byte) => RECOVERY_ALPHABET[byte & 31] ?? "A").join("")
    return `${chars.slice(0, 5)}-${chars.slice(5)}`
  })
}

export function normalizeRecoveryCode(input: string) {
  return input.replace(/[\s-]/g, "").toUpperCase()
}

export function hashRecoveryCode(input: string) {
  return createHash("sha256").update(normalizeRecoveryCode(input)).digest("hex")
}

/** Finds the stored hash matching a recovery code, comparing all hashes in constant time. */
export function matchRecoveryCode(hashes: readonly string[], input: string) {
  const target = Buffer.from(hashRecoveryCode(input), "hex")
  let matched: string | undefined
  for (const hash of hashes) {
    const candidate = Buffer.from(hash, "hex")
    if (candidate.length === target.length && timingSafeEqual(candidate, target)) matched = hash
  }
  return matched
}

function base32Encode(bytes: Uint8Array) {
  let bits = 0
  let value = 0
  let output = ""
  for (const byte of bytes) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      output += BASE32[(value >>> (bits - 5)) & 31] ?? "A"
      bits -= 5
    }
  }
  if (bits > 0) output += BASE32[(value << (5 - bits)) & 31] ?? "A"
  return output
}

function base32Decode(input: string) {
  const text = input.trim().replace(/=+$/g, "").toUpperCase().replace(/\s+/g, "")
  let bits = 0
  let value = 0
  const bytes: number[] = []
  for (const char of text) {
    const index = BASE32.indexOf(char)
    if (index < 0) throw new Error("TOTP secret is not valid base32")
    value = (value << 5) | index
    bits += 5
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff)
      bits -= 8
    }
  }
  return Buffer.from(bytes)
}
