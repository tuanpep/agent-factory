export * as HttpChannel from "./http"

import { Channel } from "@xone/contracts/channel"
import { HttpRequest } from "@xone/tools/http-request"

import { ChannelPort } from "../channel"
import { TriggerSignature } from "../trigger-signature"

/**
 * The generic signed-HTTP channel: POST a message to the outbound URL, GET `<url>/<key>` to look one up. Every request
 * goes through the shared transport, so an internal address needs an operator's approval and no redirect is followed.
 */
export function create(options: {
  approvedInternalHosts: () => readonly string[]
  gate?: (url: URL) => void
  timeoutMs?: number
}): ChannelPort.Port {
  /** One signed request. `signed` is what the signature covers: the body, or the key a lookup asks about. */
  const request = (target: ChannelPort.Target, url: URL, signed: string, send?: { key: string }) => {
    const timestamp = String(Math.floor(Date.now() / 1000))
    return HttpRequest.send({
      url,
      method: send ? "POST" : "GET",
      headers: {
        ...(send ? { "content-type": "application/json", "idempotency-key": send.key } : {}),
        [Channel.TIMESTAMP_HEADER]: timestamp,
        [Channel.SIGNATURE_HEADER]: TriggerSignature.sign(target.secret, timestamp, signed),
      },
      ...(send ? { body: signed } : {}),
      policy: {
        allowHosts: [target.url.hostname],
        approvedInternalHosts: options.approvedInternalHosts(),
        gate: options.gate,
      },
      timeoutMs: options.timeoutMs ?? 5000,
      maxBytes: 8 * 1024,
      maxRedirects: 0,
    })
  }

  return {
    async send(target, message) {
      const response = await request(target, target.url, JSON.stringify(message), { key: message.key }).catch(
        (cause: unknown) => {
          if (cause instanceof HttpRequest.Failure && !cause.unknown) throw new ChannelPort.NotSent(cause.message)
          throw cause
        },
      )
      // It was taken, whatever it answered with.
      return { reference: Channel.Delivery.safeParse(safeJSON(response.body)).data?.reference ?? "" }
    },
    async lookup(target, key) {
      const url = new URL(target.url)
      url.pathname = `${url.pathname.replace(/\/+$/, "")}/${encodeURIComponent(key)}`
      const response = await request(target, url, key).catch((cause: unknown) => {
        if (cause instanceof HttpRequest.Failure && cause.status === 404) return undefined
        throw cause
      })
      if (!response) return undefined
      // A 200 that does not name the key is not an answer about it.
      const found = Channel.Delivery.parse(safeJSON(response.body))
      if (found.key !== key) throw new Error("The channel answered a lookup about another key")
      return { reference: found.reference }
    },
  }
}

function safeJSON(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
