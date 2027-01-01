export * as Relay from "./relay"

import { Database } from "bun:sqlite"

import { TriggerSignature } from "@xone/builder/trigger-signature"
import { Channel } from "@xone/contracts/channel"
import { z } from "zod"

/** Something a person did on the platform, in the channel protocol's terms. */
export type Inbound = {
  eventID: string
  workspaceID: string
  threadID: string
  senderID: string
  /** What the platform needs to answer in this thread. */
  address: unknown
} & ({ type: "message"; text: string } | { type: "action"; actionID: string })

export type Received =
  { kind: "refused" } | { kind: "reply"; body: unknown } | { kind: "ignore" } | { kind: "event"; event: Inbound }

/** Small facts a platform keeps across restarts. */
export interface Memory {
  get(key: string): string | undefined
  set(key: string, value: string): void
}

/** One chat platform. `receive` trusts nothing before it verified the request as the platform signs it. */
export interface Platform {
  receive(headers: Headers, body: string, memory: Memory): Promise<Received>
  /** Throws `Refused` when the platform certainly did not take the message. */
  send(address: unknown, message: Channel.Message): Promise<{ reference: string }>
}

/** The platform said no, so the message may be sent again. Any other failure leaves it unknown. */
export class Refused extends Error {
  override name = "RefusedError"
}

export interface Options {
  platform: Platform
  /** The Yellow Duck server's origin. */
  serverURL: string
  channelID: string
  /** The team (Slack) or tenant (Teams) of the binding. */
  workspaceID: string
  inboundSecret: string
  outboundSecret: string
  /** A SQLite file that outlives restarts, so a message is never posted twice. */
  state: string
  now?: () => number
}

const MAX_BODY_BYTES = 64 * 1024

/**
 * A relay between one chat platform and one channel binding. It holds no access rules of its own: the server decides
 * who is heard and what they get. `/platform` takes the platform's requests; `/messages` is the binding's outbound URL.
 */
export function create(options: Options) {
  const db = new Database(options.state, { create: true, strict: true })
  db.run("CREATE TABLE IF NOT EXISTS delivery (key TEXT PRIMARY KEY, reference TEXT)")
  db.run("CREATE TABLE IF NOT EXISTS thread (id TEXT PRIMARY KEY, address TEXT NOT NULL)")
  db.run("CREATE TABLE IF NOT EXISTS memory (key TEXT PRIMARY KEY, value TEXT NOT NULL)")
  const now = options.now ?? Date.now

  const memory: Memory = {
    get: (key) => db.query<{ value: string }, [string]>("SELECT value FROM memory WHERE key = ?").get(key)?.value,
    set: (key, value) => void db.run("INSERT OR REPLACE INTO memory (key, value) VALUES (?, ?)", [key, value]),
  }
  const delivery = (key: string) =>
    db.query<{ reference: string | null }, [string]>("SELECT reference FROM delivery WHERE key = ?").get(key)

  async function forward({ address, ...event }: Inbound) {
    db.run("INSERT OR REPLACE INTO thread (id, address) VALUES (?, ?)", [event.threadID, JSON.stringify(address)])
    const body = JSON.stringify(event)
    const timestamp = String(Math.floor(now() / 1000))
    const response = await fetch(
      `${options.serverURL.replace(/\/+$/, "")}/api/channels/${encodeURIComponent(options.channelID)}/events`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          [Channel.TIMESTAMP_HEADER]: timestamp,
          [Channel.SIGNATURE_HEADER]: TriggerSignature.sign(options.inboundSecret, timestamp, body),
        },
        body,
        redirect: "error",
        signal: AbortSignal.timeout(10_000),
      },
    )
    if (!response.ok) throw new Error(`The server answered ${response.status} to a channel event`)
  }

  const verified = (request: Request, signed: string) =>
    TriggerSignature.verify(
      options.outboundSecret,
      request.headers.get(Channel.TIMESTAMP_HEADER) ?? "",
      signed,
      request.headers.get(Channel.SIGNATURE_HEADER) ?? "",
      now(),
    )

  async function send(message: Channel.Message) {
    if (message.workspaceID !== options.workspaceID) return new Response(null, { status: 403 })
    const thread = db
      .query<{ address: string }, [string]>("SELECT address FROM thread WHERE id = ?")
      .get(message.threadID)
    if (!thread) return new Response(null, { status: 422 })
    const claimed = db.run("INSERT OR IGNORE INTO delivery (key, reference) VALUES (?, NULL)", [message.key]).changes
    if (!claimed) {
      const taken = delivery(message.key)!
      // Still unknown whether the first try arrived: say so rather than post it twice.
      return taken.reference === null
        ? new Response(null, { status: 503 })
        : Response.json({ key: message.key, reference: taken.reference })
    }
    const sent = await options.platform.send(JSON.parse(thread.address), message).catch((cause: unknown) => ({ cause }))
    if ("cause" in sent) {
      console.error("The platform did not take a message.", sent.cause instanceof Error ? sent.cause.message : "")
      if (sent.cause instanceof Refused) db.run("DELETE FROM delivery WHERE key = ?", [message.key])
      return new Response(null, { status: 502 })
    }
    db.run("UPDATE delivery SET reference = ? WHERE key = ?", [sent.reference, message.key])
    return Response.json({ key: message.key, reference: sent.reference })
  }

  async function handle(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url)
    const body = await request.text()
    if (body.length > MAX_BODY_BYTES) return new Response(null, { status: 413 })

    if (pathname === "/platform" && request.method === "POST") {
      const received = await options.platform.receive(request.headers, body, memory)
      if (received.kind === "refused") return new Response(null, { status: 401 })
      if (received.kind === "reply") return Response.json(received.body)
      if (received.kind === "ignore" || received.event.workspaceID !== options.workspaceID)
        return new Response(null, { status: 200 })
      // A failure answers 500, so the platform delivers the event again.
      return forward(received.event).then(
        () => new Response(null, { status: 200 }),
        (cause: unknown) => {
          console.error("Could not forward a platform event.", cause instanceof Error ? cause.message : "")
          return new Response(null, { status: 500 })
        },
      )
    }

    if (pathname === "/messages" && request.method === "POST") {
      if (!verified(request, body)) return new Response(null, { status: 401 })
      const message = Channel.Message.safeParse(json(body))
      return message.success ? send(message.data) : new Response(null, { status: 400 })
    }

    const lookup = /^\/messages\/([^/]+)$/.exec(pathname)
    if (lookup && request.method === "GET") {
      const key = z.string().parse(decodeURIComponent(lookup[1]!))
      if (!verified(request, key)) return new Response(null, { status: 401 })
      const found = delivery(key)
      if (!found) return new Response(null, { status: 404 })
      return found.reference === null
        ? new Response(null, { status: 503 })
        : Response.json({ key, reference: found.reference })
    }

    return new Response(null, { status: 404 })
  }

  return { fetch: handle, close: () => db.close() }
}

export function json(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** An ID the platform chose, as the channel protocol takes it: kept when it fits, hashed when it does not. */
export function externalID(value: string) {
  return Channel.ExternalID.safeParse(value).success
    ? value
    : `h:${new Bun.CryptoHasher("sha256").update(value).digest("base64url")}`
}
