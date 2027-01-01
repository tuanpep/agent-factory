export * as Channel from "./channel"

import { z } from "zod"

import { Id } from "./id"

/**
 * A channel binding connects one messaging workspace to one agent over signed HTTP. Nothing is bound by default, and
 * only senders an admin mapped to a user are heard. The channel is the external system: it posts signed events to
 * `POST /api/channels/:channelID/events`, receives signed messages at the binding's outbound URL, and answers what
 * became of a delivery key.
 */

/** Unix seconds, signed with the body; more than five minutes off and an inbound event is refused. */
export const TIMESTAMP_HEADER = "X-Xone-Channel-Timestamp"
/** Hex HMAC-SHA256 of `${timestamp}.${body}`; a lookup, which has no body, signs the delivery key in its place. */
export const SIGNATURE_HEADER = "X-Xone-Channel-Signature"

/** An identifier the channel chose: a workspace, event, thread or sender. */
export const ExternalID = z.string().regex(/^[A-Za-z0-9._:~-]{1,200}$/, "Use 1 to 200 letters, digits or . _ : ~ -")

/** Shared keys for HMAC. Write-only: no response, record or export carries one. */
const SigningSecret = z.string().min(32).max(200)

/**
 * `link` answers every pending request with a link to Chat. `actions` also offers single-use approve-once and reject
 * actions to the mapped user for their own tool approvals.
 */
export const Approvals = z.enum(["link", "actions"])
export type Approvals = z.infer<typeof Approvals>

/**
 * Where a binding's messages end up. `slack` and `teams` are reached through a relay, so the platform is a processing
 * location of its own: an admin approves its host before the connection carries anything.
 */
export const Platform = z.enum(["custom", "slack", "teams"])
export type Platform = z.infer<typeof Platform>

export const PLATFORM_URLS: Record<Platform, string | undefined> = {
  custom: undefined,
  slack: "https://slack.com",
  teams: "https://smba.trafficmanager.net",
}

export const BindingInput = z.object({
  name: z.string().trim().min(1).max(100),
  agentID: Id.Agent,
  workspaceID: ExternalID,
  platform: Platform.default("custom"),
  /** Messages are posted here; a delivery is looked up at `<outboundURL>/<key>`. */
  outboundURL: z.url({ protocol: /^https?$/ }).refine((value) => {
    const url = new URL(value)
    return !url.search && !url.hash && !url.username && !url.password
  }, "Give a URL without a query, fragment or credentials"),
  /** Signs what the channel sends here. */
  inboundSecret: SigningSecret,
  /** Signs what is sent to the channel. */
  outboundSecret: SigningSecret,
  approvals: Approvals.default("link"),
})
export type BindingInput = z.input<typeof BindingInput>

export const Binding = z.object({
  id: Id.Channel,
  name: z.string(),
  agentID: Id.Agent,
  workspaceID: z.string(),
  /** Absent on bindings made before platforms were named, which are `custom`. */
  platform: Platform.optional(),
  outboundURL: z.string(),
  approvals: Approvals,
  createdBy: Id.User,
  createdAt: z.string(),
  /** While set, nothing is accepted from or sent to the channel. */
  disabledAt: z.string().nullable(),
})
export type Binding = z.infer<typeof Binding>

export const SenderInput = z.object({ senderID: ExternalID, userID: Id.User })
export type SenderInput = z.infer<typeof SenderInput>

export const Sender = SenderInput.extend({ createdBy: Id.User, createdAt: z.string() })
export type Sender = z.infer<typeof Sender>

const Envelope = z.object({
  /** Unique per workspace: a redelivery repeats it. */
  eventID: ExternalID,
  workspaceID: ExternalID,
  threadID: ExternalID,
  senderID: ExternalID,
})

export const Event = z.discriminatedUnion("type", [
  Envelope.extend({ type: z.literal("message"), text: z.string().trim().min(1).max(8000) }),
  Envelope.extend({ type: z.literal("action"), actionID: Id.ChannelAction }),
])
export type Event = z.infer<typeof Event>

/** `ignored` says nothing about why: an unmapped sender and a refused action look the same. */
export const Ack = z.object({ status: z.enum(["accepted", "duplicate", "ignored"]) })
export type Ack = z.infer<typeof Ack>

export const Intent = z.enum(["once", "reject"])
export type Intent = z.infer<typeof Intent>

/** An action offered once, to one sender in one thread, for one pending request. */
export const Action = z.object({ id: Id.ChannelAction, intent: Intent, expiresAt: z.string() })
export type Action = z.infer<typeof Action>

/** What is posted to the outbound URL. The channel must not show the same `key` twice. */
export const Message = z.object({
  key: z.string(),
  workspaceID: z.string(),
  threadID: z.string(),
  text: z.string(),
  /** The conversation in Chat, which asks for sign-in. */
  link: z.string(),
  actions: z.array(Action).optional(),
})
export type Message = z.infer<typeof Message>

/** The answer to a lookup: 200 with this for a key the channel took, 404 for one it never did. */
export const Delivery = z.object({ key: z.string(), reference: z.string().max(200) })
export type Delivery = z.infer<typeof Delivery>
