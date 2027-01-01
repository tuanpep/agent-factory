export * as AppsFrames from "./apps-frames"

import type { Builder } from "@xone/builder/builder"
import { McpApp } from "@xone/contracts/mcp-app"

/**
 * The second origin MCP apps are framed on. It serves one thing: the sandbox page that holds an app's frame, with the
 * Content-Security-Policy that frame inherits. It has no session, reads no cookie and reaches no API. Off unless
 * `XONE_APPS_ORIGIN` is set. A security review is required before it is: see docs/mcp-apps.md.
 */
export interface Config {
  /** Public origin of this listener. */
  origin: string
  port: number
  /** The only origin that may frame the sandbox page and exchange messages with it. */
  chatOrigin: string
  /** Host names of this platform, which no app may reach. */
  forbiddenHosts: string[]
}

export const DEFAULT_PORT = 3004

/**
 * Reads the apps origin from the environment. Undefined when it is unset. Throws when it could share a browser's
 * cookies or storage with Chat or Studio: the apps origin has to be another site.
 */
export function configure(
  env: Record<string, string | undefined>,
  allowedHosts: readonly string[],
): Config | undefined {
  const value = env.XONE_APPS_ORIGIN?.trim()
  if (!value) return undefined
  const origin = originOf(value, "XONE_APPS_ORIGIN")
  const chat = env.XONE_PUBLIC_URL?.trim()
  if (!chat) throw new Error("XONE_APPS_ORIGIN needs XONE_PUBLIC_URL, the address of Chat")
  const chatOrigin = originOf(chat, "XONE_PUBLIC_URL")
  const studio = env.XONE_PUBLIC_ORIGIN?.trim()
  const sites = [chatOrigin, ...(studio ? [originOf(studio, "XONE_PUBLIC_ORIGIN")] : [])]
  const name = new URL(origin).hostname
  const shared = sites.find((site) => sameSite(new URL(site).hostname, name))
  if (shared)
    throw new Error(`XONE_APPS_ORIGIN must be on another site than ${shared}, not a name under it or beside it`)
  const port = Number(env.XONE_APPS_PORT?.trim() || DEFAULT_PORT)
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("XONE_APPS_PORT must be a port number")
  const forbiddenHosts = [...allowedHosts, name, ...sites.map((site) => new URL(site).hostname)]
  return { origin, port, chatOrigin, forbiddenHosts: [...new Set(forbiddenHosts)] }
}

function originOf(value: string, name: string) {
  const url = URL.canParse(value) ? new URL(value) : undefined
  if (url?.protocol !== "https:" && url?.protocol !== "http:") throw new Error(`${name} must be an http(s) address`)
  return url.origin
}

/**
 * Without a public suffix list, two names that end in the same two labels count as one site. That refuses some pairs
 * that are in fact separate, never the other way round. Addresses and single names are compared whole.
 */
function sameSite(first: string, second: string) {
  const site = (name: string) =>
    /^[0-9.]+$|^\[/.test(name) ? name : name.replace(/\.$/, "").split(".").slice(-2).join(".")
  return site(first) === site(second)
}

/** The sandbox page: our own script, which relays messages between Chat and the one frame it creates. */
export function page(chatOrigin: string) {
  const chat = JSON.stringify(chatOrigin).replace(/</g, "\\u003c")
  return `<!doctype html>
<meta charset="utf-8">
<title>App sandbox</title>
<style>html,body{margin:0;height:100%}iframe{display:block;border:0;width:100%;height:100%}</style>
<body>
<script>
"use strict"
const chat = ${chat}
let frame
addEventListener("message", (event) => {
  const method = event.data && event.data.method
  const reserved = typeof method === "string" && method.startsWith("ui/notifications/sandbox-")
  if (event.source === parent && event.origin === chat) {
    if (method === "ui/notifications/sandbox-resource-ready") {
      if (frame || typeof event.data.params?.html !== "string") return
      frame = document.createElement("iframe")
      frame.setAttribute("sandbox", "${McpApp.APP_SANDBOX}")
      frame.setAttribute("referrerpolicy", "no-referrer")
      frame.setAttribute("allow", "")
      frame.srcdoc = event.data.params.html
      document.body.append(frame)
    } else if (frame && !reserved) frame.contentWindow.postMessage(event.data, "*")
  } else if (frame && event.source === frame.contentWindow && event.origin === "null" && !reserved) {
    parent.postMessage(event.data, chat)
  }
})
parent.postMessage({ jsonrpc: "2.0", method: "ui/notifications/sandbox-proxy-ready", params: {} }, chat)
</script>
`
}

const PERMISSIONS = [
  "accelerometer",
  "autoplay",
  "camera",
  "clipboard-read",
  "clipboard-write",
  "display-capture",
  "encrypted-media",
  "fullscreen",
  "geolocation",
  "gyroscope",
  "magnetometer",
  "microphone",
  "midi",
  "payment",
  "publickey-credentials-get",
  "screen-wake-lock",
  "serial",
  "usb",
  "xr-spatial-tracking",
]
  .map((name) => `${name}=()`)
  .join(", ")

/** Nothing of a request goes into an answer: the path only picks a stored app, whose hosts an admin approved. */
export async function handle(
  request: Request,
  toolboxes: Pick<Builder.Info["toolboxes"], "app">,
  config: Config,
): Promise<Response> {
  const headers = {
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "permissions-policy": PERMISSIONS,
    "x-dns-prefetch-control": "off",
  }
  const path = /^\/frame\/([A-Za-z0-9_-]{1,80})\/([0-9a-f]{64})$/.exec(new URL(request.url).pathname)
  const found = request.method === "GET" && path ? await toolboxes.app(path[1]!, path[2]!) : undefined
  if (!found) return new Response("Not found", { status: 404, headers })
  return new Response(page(config.chatOrigin), {
    headers: {
      ...headers,
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": McpApp.policy({
        declared: found.declared,
        approved: found.hosts,
        frameAncestors: [config.chatOrigin],
        forbidden: config.forbiddenHosts,
      }),
    },
  })
}

export function listen(app: Pick<Builder.Info, "toolboxes">, config: Config, hostname: string) {
  return Bun.serve({
    port: config.port,
    hostname,
    fetch: (request) => handle(request, app.toolboxes, config),
    error: () => new Response("Error", { status: 500 }),
  })
}
