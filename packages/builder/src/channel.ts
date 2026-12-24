export * as ChannelPort from "./channel"

import type { Channel } from "@xone/contracts/channel"

/** Where one binding's messages go, with the key that signs them. */
export interface Target {
  url: URL
  secret: string
}

/**
 * The channel port: what the outbox needs from a messaging channel. A channel must take a key once, and must be able to
 * say what became of it, so a send whose answer was lost is reconciled instead of repeated.
 */
export interface Port {
  /** Resolves with the channel's reference once it has taken the message. */
  send(target: Target, message: Channel.Message): Promise<{ reference: string }>
  /** Undefined only when the channel says it never took this key; anything less certain throws. */
  lookup(target: Target, key: string): Promise<{ reference: string } | undefined>
}

/** The channel certainly did not take the message, so it may be sent again without looking it up. */
export class NotSent extends Error {
  override name = "NotSentError"
}
