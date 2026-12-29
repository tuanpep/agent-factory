export * as Webhook from "./webhook"

import { z } from "zod"

import { Secret } from "./secret"

/**
 * Outbound webhook facts. Admin-configured targets receive signed JSON payloads when a registry item or an agent
 * publishes or a label moves. Payloads carry identity and version metadata only; signing secrets stay in the
 * secret store and never enter settings, payloads or audit records.
 */
export const Event = z.enum([
  "registry.published",
  "registry.promoted",
  "registry.rolled_back",
  "agent.published",
  "agent.promoted",
  "agent.rolled_back",
])
export type Event = z.infer<typeof Event>

/** The state change carried by an event. */
export const Action = z.enum(["published", "promoted", "rolled_back"])
export type Action = z.infer<typeof Action>

/** The registry item or agent an event is about. */
export const Item = z.object({
  id: z.string().min(1),
  /** A registry kind (`skill`, `prompt`, `policy`) or `agent`. */
  kind: z.string().min(1),
  name: z.string().min(1),
})
export type Item = z.infer<typeof Item>

/** The body signed and POSTed to every matching target. It never includes a spec, prompt or secret value. */
export const Payload = z.object({
  /** Stable event name, such as `registry.published` or `agent.promoted`. */
  event: Event,
  /** Alias for `event`, matching the run-event convention. */
  type: Event.optional(),
  /** What happened: a publish or a label move (promotion or rollback). */
  action: Action,
  /** The registry item or agent concerned. */
  item: Item,
  /** The item or agent ID at the top level too, for simple consumers. */
  itemID: z.string().min(1),
  kind: z.string().min(1),
  name: z.string().min(1),
  /** The immutable published version this event is about. */
  version: z.number().int().positive(),
  /** The label involved: `latest` on publish, the moved label on a promotion or rollback. */
  label: z.string().min(1),
  /** The version's content hash. */
  hash: z.string().min(1),
  time: z.string(),
  /** Who published or moved the label, when known. */
  actor: z.string().optional(),
  /** Previous label target on a move. */
  from: z.number().int().positive().optional(),
  reason: z.string().optional(),
})
export type Payload = z.infer<typeof Payload>
/** Alias for the signed payload schema. */
export const Body = Payload
export type Body = Payload

const targetUrl = z
  .string()
  .trim()
  .url()
  .refine((value) => {
    const url = new URL(value)
    return url.protocol === "http:" || url.protocol === "https:"
  }, "Use an http or https webhook URL")

/**
 * One admin-configured destination. `secretRef` (or its `secret` alias) names an admin-owned secret; the value is
 * resolved at delivery time and never stored in settings. `events` optionally limits delivery to named events.
 */
export const Target = z
  .strictObject({
    /** Optional stable name for operators; delivery does not depend on it. */
    id: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, "Use letters, digits, . _ and -")
      .optional(),
    name: z.string().trim().min(1).max(200).optional(),
    description: z.string().trim().max(500).optional(),
    url: targetUrl,
    /** Name of the admin-owned secret that signs payloads. */
    secretRef: Secret.Name.optional(),
    /** Aliases for `secretRef`. */
    secret: Secret.Name.optional(),
    secretName: Secret.Name.optional(),
    signingSecretRef: Secret.Name.optional(),
    signingSecret: Secret.Name.optional(),
    /** Event names to deliver; omitted or empty delivers every publish and label move. */
    events: z.array(z.string().trim().min(1)).optional(),
    enabled: z.boolean().optional(),
  })
  .superRefine((target, ctx) => {
    if (
      target.secretRef === undefined &&
      target.secret === undefined &&
      target.secretName === undefined &&
      target.signingSecretRef === undefined &&
      target.signingSecret === undefined
    )
      ctx.addIssue({
        code: "custom",
        path: ["secretRef"],
        message: "A webhook target needs a secretRef naming its signing secret",
      })
  })
export type Target = z.infer<typeof Target>

/** Admin-configured webhook targets stored in platform settings. */
export const Config = z.object({ targets: z.array(Target).default([]) }).prefault({})
export type Config = z.infer<typeof Config>

/** Event name sent in `EVENT_HEADER`. */
export const EVENT_HEADER = "X-Xone-Event"
/** Unix timestamp in seconds covered by the signature. */
export const TIMESTAMP_HEADER = "X-Xone-Timestamp"
/** Hex HMAC-SHA256 of `${timestamp}.${rawBody}` keyed by the target's signing secret. */
export const SIGNATURE_HEADER = "X-Xone-Signature"
/** Compatibility aliases for consumers that name the headers by their role. */
export const WEBHOOK_EVENT_HEADER = EVENT_HEADER
export const WEBHOOK_TIMESTAMP_HEADER = TIMESTAMP_HEADER
export const WEBHOOK_SIGNATURE_HEADER = SIGNATURE_HEADER
/** Header names grouped for consumers that configure them together. */
export const HEADERS = {
  event: EVENT_HEADER,
  timestamp: TIMESTAMP_HEADER,
  signature: SIGNATURE_HEADER,
} as const

/**
 * Standard Webhooks headers, sent beside the `X-Xone-*` ones. The ID names the event, the timestamp is the one in
 * `TIMESTAMP_HEADER`, and the signature is `v1,` and the base64 HMAC-SHA256 of `${id}.${timestamp}.${rawBody}`.
 */
export const STANDARD_HEADERS = {
  id: "webhook-id",
  timestamp: "webhook-timestamp",
  signature: "webhook-signature",
} as const

/** Canonical bytes covered by the HMAC: the timestamp, a dot and the exact request body. */
export function signedText(timestamp: string, rawBody: string): string {
  return `${timestamp}.${rawBody}`
}

/**
 * True when a target should receive `event`. Targets without an `events` filter receive everything. Besides full
 * event names (`registry.published`), the action (`published`) and scope (`registry`/`agent`) are accepted.
 */
export function matches(target: Target, event: Event): boolean {
  if (target.enabled === false) return false
  if (!target.events?.length) return true
  const [scope, action] = event.split(".")
  const stem = (value: string) =>
    value === "published"
      ? "publish"
      : value === "promoted"
        ? "promote"
        : value === "rolled_back" || value === "rollback"
          ? "rollback"
          : value
  return target.events.some((raw) => {
    const value = raw.trim().toLowerCase().replace(/[:/-]/g, ".")
    if (value === event || value === action || value === scope) return true
    const [targetScope, targetAction] = value.split(".")
    if (targetScope !== scope) return false
    if (targetAction === action || stem(targetAction ?? "") === stem(action ?? "")) return true
    if (targetAction === "label" || targetAction === "promotion" || targetAction === "label.move")
      return action === "promoted" || action === "rolled_back"
    if (targetAction === "publish" || targetAction === "version") return action === "published"
    return false
  })
}
