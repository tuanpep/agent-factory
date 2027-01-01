export * as SlackRelay from "./slack"

import { createHmac, timingSafeEqual } from "node:crypto"

import { Channel } from "@xone/contracts/channel"
import { z } from "zod"

import { Relay } from "./relay"

const MAX_AGE_SECONDS = 5 * 60

const Message = z.object({
  type: z.literal("message"),
  channel_type: z.literal("im"),
  user: z.string(),
  channel: z.string(),
  text: z.string(),
  ts: z.string(),
  thread_ts: z.string().optional(),
  subtype: z.undefined().optional(),
  bot_id: z.undefined().optional(),
})

const Events = z.discriminatedUnion("type", [
  z.object({ type: z.literal("url_verification"), challenge: z.string() }),
  z.object({ type: z.literal("event_callback"), team_id: z.string(), event_id: z.string(), event: z.unknown() }),
])

const Interaction = z.object({
  type: z.literal("block_actions"),
  team: z.object({ id: z.string() }),
  user: z.object({ id: z.string(), team_id: z.string().optional() }),
  channel: z.object({ id: z.string() }),
  message: z.object({ ts: z.string(), thread_ts: z.string().optional() }),
  actions: z.array(z.object({ value: z.string() })).min(1),
})

const Address = z.object({ channel: z.string(), threadTS: z.string() })

const Posted = z.object({ ok: z.boolean(), ts: z.string().optional(), error: z.string().optional() })

/**
 * Slack over the Events API and interactivity, both pointed at the relay's `/platform`. Only direct messages to the app
 * are heard: a shared channel would show one person's answer to everyone in it.
 */
export function create(options: {
  signingSecret: string
  botToken: string
  apiURL?: string
  now?: () => number
}): Relay.Platform {
  const now = options.now ?? Date.now

  function signed(headers: Headers, body: string) {
    const timestamp = headers.get("x-slack-request-timestamp") ?? ""
    const given = headers.get("x-slack-signature") ?? ""
    if (!/^\d+$/.test(timestamp) || Math.abs(now() / 1000 - Number(timestamp)) > MAX_AGE_SECONDS) return false
    const expected = `v0=${createHmac("sha256", options.signingSecret).update(`v0:${timestamp}:${body}`).digest("hex")}`
    return given.length === expected.length && timingSafeEqual(Buffer.from(given), Buffer.from(expected))
  }

  const threadOf = (channel: string, threadTS: string) => ({
    threadID: Relay.externalID(`${channel}:${threadTS}`),
    address: { channel, threadTS } satisfies z.infer<typeof Address>,
  })

  function event(body: string): Relay.Received {
    const parsed = Events.safeParse(Relay.json(body))
    if (!parsed.success) return { kind: "ignore" }
    if (parsed.data.type === "url_verification") return { kind: "reply", body: { challenge: parsed.data.challenge } }
    const message = Message.safeParse(parsed.data.event)
    const text = message.data?.text.trim()
    if (!message.success || !text) return { kind: "ignore" }
    const { user, channel, ts, thread_ts } = message.data
    return {
      kind: "event",
      event: {
        type: "message",
        eventID: Relay.externalID(parsed.data.event_id),
        workspaceID: parsed.data.team_id,
        senderID: Relay.externalID(user),
        text: text.slice(0, 8000),
        ...threadOf(channel, thread_ts ?? ts),
      },
    }
  }

  function interaction(body: string): Relay.Received {
    const parsed = Interaction.safeParse(Relay.json(new URLSearchParams(body).get("payload") ?? ""))
    if (!parsed.success) return { kind: "ignore" }
    const { team, user, channel, message, actions } = parsed.data
    // A person of another workspace in a shared channel is not this workspace's user of the same ID.
    if (user.team_id !== undefined && user.team_id !== team.id) return { kind: "ignore" }
    const actionID = actions[0]!.value
    return {
      kind: "event",
      event: {
        type: "action",
        actionID,
        eventID: Relay.externalID(`a:${actionID}:${user.id}`),
        workspaceID: team.id,
        senderID: Relay.externalID(user.id),
        ...threadOf(channel.id, message.thread_ts ?? message.ts),
      },
    }
  }

  return {
    async receive(headers, body) {
      if (!signed(headers, body)) return { kind: "refused" }
      return headers.get("content-type")?.startsWith("application/x-www-form-urlencoded")
        ? interaction(body)
        : event(body)
    },
    async send(address, message) {
      const { channel, threadTS } = Address.parse(address)
      const response = await fetch(`${options.apiURL ?? "https://slack.com"}/api/chat.postMessage`, {
        method: "POST",
        headers: {
          "content-type": "application/json; charset=utf-8",
          authorization: `Bearer ${options.botToken}`,
        },
        body: JSON.stringify(payload(channel, threadTS, message)),
        redirect: "error",
        signal: AbortSignal.timeout(4000),
      })
      if (response.status === 429) throw new Relay.Refused("Slack is rate limiting this app")
      const posted = Posted.parse(await response.json())
      if (!posted.ok) throw new Relay.Refused(`Slack refused the message: ${posted.error ?? "unknown"}`)
      return { reference: posted.ts ?? "" }
    },
  }
}

/** Nothing an agent wrote is read as Slack markup, so it cannot mention people or disguise a link. */
const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")

function payload(channel: string, threadTS: string, message: Channel.Message) {
  const text = `${escape(message.text)}\n${escape(message.link)}`
  const base = { channel, thread_ts: threadTS, text, mrkdwn: false, unfurl_links: false, unfurl_media: false }
  if (!message.actions) return base
  const plain = (value: string) => ({ type: "plain_text", text: value, emoji: false })
  return {
    ...base,
    blocks: [
      { type: "section", text: plain(message.text) },
      { type: "section", text: plain(message.link) },
      {
        type: "actions",
        elements: message.actions.map((action) => ({
          type: "button",
          action_id: action.intent,
          value: action.id,
          text: plain(action.intent === "once" ? "Approve once" : "Reject"),
          style: action.intent === "once" ? "primary" : "danger",
        })),
      },
    ],
  }
}
