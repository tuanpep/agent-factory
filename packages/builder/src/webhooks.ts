export * as Webhooks from "./webhooks"

import { Webhook } from "@xone/contracts/webhook"

import { WebhookSignature } from "./webhook-signature"

/** Serializes one payload once so the bytes sent, hashed and signed are identical. */
export function encode(payload: Webhook.Payload): string {
  return JSON.stringify(payload)
}

/**
 * Headers for one signed webhook request. The canonical `X-Xone-*` headers carry the event name, unix-seconds
 * timestamp and bare hex HMAC-SHA256 of `${timestamp}.${rawBody}`. Compatibility aliases are sent for generic
 * receivers, and the Standard Webhooks `webhook-*` headers for receivers that verify with its libraries. No header
 * ever carries the signing secret itself.
 */
export function headers(
  target: Webhook.Target,
  secret: string,
  event: Webhook.Event,
  rawBody: string,
  id: string,
  timestamp = String(Math.floor(Date.now() / 1000)),
): Record<string, string> {
  const signature = WebhookSignature.sign(secret, timestamp, rawBody)
  const prefixed = `sha256=${signature}`
  const base: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json",
    "user-agent": "xone-webhooks/1",
    [Webhook.EVENT_HEADER]: event,
    [Webhook.TIMESTAMP_HEADER]: timestamp,
    [Webhook.SIGNATURE_HEADER]: signature,
  }
  base[Webhook.STANDARD_HEADERS.id] = id
  base[Webhook.STANDARD_HEADERS.timestamp] = timestamp
  base[Webhook.STANDARD_HEADERS.signature] = WebhookSignature.standard(secret, id, timestamp, rawBody)
  // Generic aliases keep simple consumers working without knowing the X-Xone names.
  base["X-Webhook-Event"] = event
  base["X-Webhook-Timestamp"] = timestamp
  base["X-Webhook-Signature"] = signature
  base["X-Xone-Signature-256"] = prefixed
  base["X-Hub-Signature-256"] = prefixed
  base["X-Trigger-Timestamp"] = timestamp
  base["X-Trigger-Signature"] = signature
  if (target.id !== undefined) base["X-Xone-Webhook"] = target.id
  return base
}
