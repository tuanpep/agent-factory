export * as HttpFetch from "./http-fetch"

import http from "node:http"
import https from "node:https"

import { Tool } from "@xone/agent/tool"

import { Egress } from "./egress"
import { HttpRequest } from "./http-request"

export type Fetch = (input: URL | Request | string, init?: RequestInit) => Promise<Response>

export interface Options {
  /** Egress policy read on every request, so settings updates apply to live connections. */
  policy?: () => Egress.Policy
}

/**
 * A Fetch implementation for callers that need a standard streaming response: every request is inspected and pinned
 * to the classified addresses, and redirects are returned as they are for the caller to follow through this fetch.
 */
export function create(options: Options = {}): Fetch {
  return (input, init) => request(input, init, options.policy?.() ?? {})
}

async function request(
  input: URL | Request | string,
  init: RequestInit | undefined,
  policy: Egress.Policy,
): Promise<Response> {
  const normalized = new Request(input, init)
  const url = new URL(normalized.url)
  const pinned = await Egress.inspect(url, policy)
  const method = normalized.method.toUpperCase()
  const body = method === "GET" || method === "HEAD" ? undefined : new Uint8Array(await normalized.arrayBuffer())
  // The host always names the inspected URL, and bodies arrive unencoded because nothing here decompresses them.
  const headers = { ...Object.fromEntries(normalized.headers), host: url.host, "accept-encoding": "identity" }
  return sendOnce({ url, method, headers, body, pinned, signal: normalized.signal })
}

function sendOnce(input: {
  url: URL
  method: string
  headers: Record<string, string>
  body?: Uint8Array
  pinned: Egress.Pinned
  signal: AbortSignal
}): Promise<Response> {
  return new Promise((resolve, reject) => {
    if (input.signal.aborted) {
      reject(new Tool.Error("Request cancelled."))
      return
    }
    const client = input.url.protocol === "https:" ? https : http
    let settled = false
    let response: http.IncomingMessage | undefined
    const cleanup = () => input.signal.removeEventListener("abort", onAbort)
    const onAbort = () => {
      const cause = new Tool.Error("Request cancelled.")
      if (!settled) {
        settled = true
        cleanup()
        reject(cause)
      }
      response?.destroy(cause)
      request.destroy(cause)
    }
    const request = client.request(
      input.url,
      {
        method: input.method,
        agent: false,
        headers: input.headers,
        lookup: HttpRequest.pinnedLookup(input.pinned),
      },
      (res) => {
        response = res
        if (settled) {
          res.destroy()
          return
        }
        settled = true
        const status = res.statusCode ?? 0
        const statusText = res.statusMessage ?? ""
        const headers = new Headers()
        for (const [key, value] of Object.entries(res.headers)) {
          if (value === undefined) continue
          if (Array.isArray(value)) for (const item of value) headers.append(key, item)
          else headers.set(key, value)
        }
        if (input.method === "HEAD" || status === 204 || status === 205 || status === 304) {
          cleanup()
          res.resume()
          resolve(new Response(null, { status, statusText, headers }))
          return
        }
        let closed = false
        const finish = (task: () => void) => {
          if (closed) return
          closed = true
          cleanup()
          task()
        }
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            res.on("data", (chunk: Buffer) => {
              if (closed) return
              controller.enqueue(new Uint8Array(chunk))
              // Backpressure: a server cannot make us buffer more than the reader asks for.
              if ((controller.desiredSize ?? 0) <= 0) res.pause()
            })
            res.on("end", () => finish(() => controller.close()))
            res.on("error", (cause) => finish(() => controller.error(cause)))
            res.on("aborted", () => finish(() => controller.error(new Tool.Error("Response was aborted."))))
            res.on("close", () => {
              if (!res.complete) finish(() => controller.error(new Tool.Error("Response was aborted.")))
            })
          },
          pull() {
            res.resume()
          },
          cancel() {
            closed = true
            cleanup()
            res.destroy()
          },
        })
        resolve(new Response(stream, { status, statusText, headers }))
      },
    )
    input.signal.addEventListener("abort", onAbort, { once: true })
    request.on("error", (cause) => {
      if (settled) return
      settled = true
      cleanup()
      reject(new Tool.Error(`Request to ${input.url.hostname} failed: ${cause.message}`))
    })
    if (input.body !== undefined) request.write(input.body)
    request.end()
  })
}
