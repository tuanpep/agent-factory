export * as WebhookSignature from "./webhook-signature"

import { createHmac, timingSafeEqual } from "node:crypto"

import { Trigger } from "@xone/contracts/trigger"

/** The canonical signed payload: the unix-seconds timestamp, a dot, then the raw request body. */
export function payload(timestamp: string, rawBody: string) {
  return `${timestamp}.${rawBody}`
}

/** Hex HMAC-SHA256 of the timestamped body, keyed by the target's signing secret. */
export function sign(secret: string, timestamp: string, rawBody: string) {
  return createHmac("sha256", secret).update(payload(timestamp, rawBody)).digest("hex")
}

/**
 * The Standard Webhooks signature. A `whsec_` secret holds its key in padded base64; any other secret is the key as
 * written.
 */
export function standard(secret: string, id: string, timestamp: string, rawBody: string) {
  const encoded = /^whsec_((?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?)$/.exec(secret)?.[1]
  const key = encoded ? Buffer.from(encoded, "base64") : secret
  return `v1,${createHmac("sha256", key).update(`${id}.${timestamp}.${rawBody}`).digest("base64")}`
}

/** True when the timestamp is within tolerance and the signature matches the signed body. */
export function verify(
  secret: string,
  timestamp: string,
  rawBody: string,
  signature: string,
  now = Date.now(),
): boolean {
  if (!/^\d+$/.test(timestamp)) return false
  const seconds = Number(timestamp)
  if (!Number.isSafeInteger(seconds)) return false
  if (Math.abs(now - seconds * 1000) > Trigger.WEBHOOK_TIMESTAMP_TOLERANCE_SECONDS * 1000) return false
  const candidate = (signature.startsWith("sha256=") ? signature.slice("sha256=".length) : signature).toLowerCase()
  if (!/^[0-9a-f]{64}$/.test(candidate)) return false
  const expected = sign(secret, timestamp, rawBody)
  return timingSafeEqual(Buffer.from(expected), Buffer.from(candidate))
}
