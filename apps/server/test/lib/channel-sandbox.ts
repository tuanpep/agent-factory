/** The messaging channel as a real local HTTP server, and the signed events it sends. */
import { TriggerSignature } from "@xone/builder/trigger-signature"
import { Channel } from "@xone/contracts/channel"

export * as ChannelSandbox from "./channel-sandbox"

/**
 * The channel's side. `ok` takes a message once per key; `silent` takes it and never answers; `down` takes nothing and
 * fails every request.
 */
export function start(secret: string) {
  const messages: Channel.Message[] = []
  const requests: string[] = []
  const release = Promise.withResolvers<void>()
  const state = { mode: "ok" as "ok" | "silent" | "down" }
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const url = new URL(request.url)
      const body = await request.text()
      const signed = request.method === "POST" ? body : decodeURIComponent(url.pathname.split("/").at(-1)!)
      const timestamp = request.headers.get(Channel.TIMESTAMP_HEADER) ?? ""
      const signature = request.headers.get(Channel.SIGNATURE_HEADER) ?? ""
      if (!TriggerSignature.verify(secret, timestamp, signed, signature)) return new Response(null, { status: 401 })
      requests.push(request.method)
      if (state.mode === "down") return new Response(null, { status: 503 })
      if (request.method === "GET") {
        const found = messages.find((message) => message.key === signed)
        return found
          ? Response.json({ key: found.key, reference: `ref-${messages.indexOf(found)}` })
          : new Response(null, { status: 404 })
      }
      const message = Channel.Message.parse(JSON.parse(body))
      if (!messages.some((entry) => entry.key === message.key)) messages.push(message)
      if (state.mode === "silent") await release.promise
      return Response.json({ key: message.key, reference: `ref-${messages.length - 1}` })
    },
  })
  const stop = () => {
    release.resolve()
    server.stop(true)
  }
  const posts = () => requests.filter((method) => method === "POST").length
  return { url: `http://127.0.0.1:${server.port}/messages`, messages, requests, posts, state, stop }
}

/** A signed event as the channel sends it. `age` backdates the signature; `body` replaces what was signed. */
export async function post(
  url: string,
  channelID: string,
  event: object,
  signing: { secret: string; age?: number; body?: string },
) {
  const body = JSON.stringify(event)
  const timestamp = String(Math.floor((Date.now() - (signing.age ?? 0)) / 1000))
  const response = await fetch(`${url}/api/channels/${channelID}/events`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      [Channel.TIMESTAMP_HEADER]: timestamp,
      [Channel.SIGNATURE_HEADER]: TriggerSignature.sign(signing.secret, timestamp, body),
    },
    body: signing.body ?? body,
  })
  return { status: response.status, ...((await response.json()) as { status?: string }), http: response.status }
}
