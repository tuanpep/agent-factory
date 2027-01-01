export * as McpApp from "./mcp-app"

import { z } from "zod"

import { Id } from "./id"

/**
 * Interactive MCP Apps: an interface a connected MCP server offers for a tool result. Everything an app is or says is
 * hostile input. See docs/security/mcp-apps.md: the feature is off by default and needs a security review before it is turned on.
 */

export const EXTENSION = "io.modelcontextprotocol/ui"
export const MIME_TYPE = "text/html;profile=mcp-app"

export const MAX_HTML_BYTES = 1024 * 1024
export const MAX_HOSTS = 20
export const MAX_MESSAGE_BYTES = 64 * 1024
export const MAX_STRUCTURED_BYTES = 64 * 1024
export const MAX_MESSAGES_PER_SECOND = 30
export const MAX_CALLS_PER_MINUTE = 10
export const MIN_FRAME_HEIGHT = 80
export const MAX_FRAME_HEIGHT = 600
export const MAX_LIVE_FRAMES = 3

export const Visibility = z.enum(["model", "app"])
export type Visibility = z.infer<typeof Visibility>

/** What an app resource says it wants to reach. A declaration grants nothing on its own. */
export const Declared = z.object({
  connectDomains: z.array(z.string().max(300)).max(MAX_HOSTS).default([]),
  resourceDomains: z.array(z.string().max(300)).max(MAX_HOSTS).default([]),
})
export type Declared = z.infer<typeof Declared>

/**
 * The MCP Apps facts of one tool as a toolbox version pinned them. `hash` is the SHA-256 of the stored HTML; a tool
 * without an interface of its own has only its visibility.
 */
export const Resource = z.object({
  visibility: z.array(Visibility),
  uri: z.string().startsWith("ui://").max(2000).optional(),
  hash: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
  size: z.number().int().nonnegative().optional(),
  csp: Declared.optional(),
})
export type Resource = z.infer<typeof Resource>

/**
 * One origin an admin lets apps of a toolbox reach: `https://host[:port]` or `wss://host[:port]` and nothing else. No
 * wildcard, IP literal, local name, path or userinfo, and no character that could end a CSP directive.
 */
export function hostProblem(value: string, forbidden: readonly string[] = []): string | undefined {
  if (!/^(https|wss):\/\/[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(:[0-9]{1,5})?$/.test(value))
    return "Use https://host or wss://host with a full host name, and no path or wildcard"
  if (!URL.canParse(value)) return "This is not an address"
  const url = new URL(value)
  if (url.origin !== value) return "Write the origin in its shortest form"
  const name = url.hostname
  if (/(^|\.)[0-9]+$/.test(name)) return "IP addresses are not allowed"
  if (/(^|\.)(localhost|local|internal)$/.test(name)) return "Local host names are not allowed"
  if (forbidden.some((host) => host.toLowerCase() === name)) return "Apps may not reach this platform's own addresses"
  return undefined
}

/** A toolbox's opt-in, set by an admin only. Off by default. */
export const Settings = z.object({
  enabled: z.boolean(),
  hosts: z.array(z.string().max(300)).max(MAX_HOSTS),
})
export type Settings = z.infer<typeof Settings>

export const OFF: Settings = { enabled: false, hosts: [] }

/**
 * The Content-Security-Policy of the sandbox page, which the app's `srcdoc` document inherits. A host is in it only
 * when the resource declared it and an admin approved the same one.
 */
export function policy(input: {
  declared: Declared
  approved: readonly string[]
  /** Origins that may frame the page: Chat's. */
  frameAncestors: readonly string[]
  /** Host names of this platform, refused however they got approved. */
  forbidden?: readonly string[]
}): string {
  const allowed = (wanted: readonly string[]) =>
    wanted.filter((host) => input.approved.includes(host) && !hostProblem(host, input.forbidden))
  const resources = allowed(input.declared.resourceDomains).filter((host) => host.startsWith("https://"))
  const connect = allowed(input.declared.connectDomains)
  const list = (...values: string[]) => values.join(" ") || "'none'"
  return [
    "default-src 'none'",
    `script-src ${list("'unsafe-inline'", ...resources)}`,
    `style-src ${list("'unsafe-inline'", ...resources)}`,
    `img-src ${list("data:", ...resources)}`,
    `font-src ${list(...resources)}`,
    `media-src ${list("data:", ...resources)}`,
    `connect-src ${list(...connect)}`,
    "frame-src 'none'",
    "worker-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    `frame-ancestors ${list(...input.frameAncestors)}`,
    // Not every browser knows it. Where it is unknown, WebRTC is an open way out: see the security notes.
    "webrtc 'block'",
  ].join("; ")
}

/** The sandbox attribute of the frame that runs app code: scripts and nothing else, so its origin is opaque. */
export const APP_SANDBOX = "allow-scripts"
/** The sandbox attribute of the proxy frame, which runs only our code on the apps origin. */
export const PROXY_SANDBOX = "allow-scripts allow-same-origin"

/** The sandbox page: our own script, which relays messages between Chat and the one frame it creates. */
export function sandboxPage(chatOrigin: string) {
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
      frame.setAttribute("sandbox", "${APP_SANDBOX}")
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

/** Whether an app can be framed: what Chat gets for one finished call. */
export const View = z.object({
  /** The page on the apps origin that holds the app's frame. */
  frameURL: z.string(),
  /** The apps origin, which every message from the frame must come from. */
  origin: z.string(),
  toolboxID: Id.Toolbox,
  toolboxName: z.string(),
  html: z.string(),
  arguments: z.record(z.string(), z.unknown()),
  result: z.object({
    content: z.array(z.object({ type: z.literal("text"), text: z.string() })),
    structuredContent: z.unknown().optional(),
    isError: z.boolean(),
  }),
})
export type View = z.infer<typeof View>

/** A tool call an app asks for. The server derives the toolbox, agent and rights from the stored source call. */
export const CallInput = z.strictObject({
  name: z.string().min(1).max(200),
  arguments: z.record(z.string(), z.unknown()).default({}),
})
export type CallInput = z.infer<typeof CallInput>

const requestID = z.union([z.string().max(100), z.number().int()])
const request = <Method extends string, Params extends z.ZodType>(method: Method, params: Params) =>
  z.strictObject({ jsonrpc: z.literal("2.0"), id: requestID, method: z.literal(method), params })
const notification = <Method extends string, Params extends z.ZodType>(method: Method, params: Params) =>
  z.strictObject({ jsonrpc: z.literal("2.0"), method: z.literal(method), params })

/** Everything an app may send. Anything else is refused. */
export const AppMessage = z.union([
  request("ui/initialize", z.looseObject({})),
  request("tools/call", CallInput),
  request("ping", z.strictObject({}).optional()),
  notification("ui/notifications/initialized", z.strictObject({}).optional()),
  notification(
    "ui/notifications/size-changed",
    z.strictObject({ width: z.number().nonnegative().optional(), height: z.number().nonnegative().optional() }),
  ),
])
export type AppMessage = z.infer<typeof AppMessage>

export interface BridgeInput {
  view: View
  /** Theme, locale and the like. Never an identifier of the user, session, run or agent. */
  context: { theme: "light" | "dark"; locale: string; timeZone: string; platform: "web" }
  /** Sends a message to the proxy frame. */
  post: (message: unknown) => void
  /** Runs one tool call through the server, with its permissions and approvals, and resolves to the screened result. */
  call: (input: CallInput) => Promise<View["result"]>
  resize: (height: number) => void
  /** The app broke a limit: Chat removes its frame. */
  remove: () => void
  now?: () => number
}

/**
 * The host side of the message channel between Chat and one app. It is given only messages whose `source` is the proxy
 * window and whose `origin` is the apps origin (see `accepts`).
 */
export function bridge(input: BridgeInput) {
  const now = () => input.now?.() ?? Date.now()
  let removed = false
  let loaded = false
  let initialized = false
  let calling = false
  let messages: number[] = []
  let calls: number[] = []

  const reply = (id: string | number, result: unknown) => input.post({ jsonrpc: "2.0", id, result })
  const refuse = (id: string | number, code: number, message: string) =>
    input.post({ jsonrpc: "2.0", id, error: { code, message } })
  const notify = (method: string, params: unknown) => input.post({ jsonrpc: "2.0", method, params })
  const remove = () => {
    if (removed) return
    removed = true
    input.remove()
  }

  async function call(id: string | number, params: CallInput) {
    const at = now()
    calls = calls.filter((time) => at - time < 60_000)
    if (!initialized) return refuse(id, -32600, "Initialize first")
    if (calling) return refuse(id, -32000, "One tool call at a time")
    if (calls.length >= MAX_CALLS_PER_MINUTE) return refuse(id, -32000, "Too many tool calls")
    calls.push(at)
    calling = true
    await input
      .call(params)
      .then(
        (result) => !removed && reply(id, result),
        () => !removed && refuse(id, -32000, "The call was not run"),
      )
      .finally(() => (calling = false))
  }

  return {
    async receive(data: unknown): Promise<void> {
      if (removed) return
      const at = now()
      messages = messages.filter((time) => at - time < 1000)
      messages.push(at)
      if (messages.length > MAX_MESSAGES_PER_SECOND) return remove()
      if (byteLength(data) > MAX_MESSAGE_BYTES) return
      const method = (data as { method?: unknown } | null)?.method
      // The proxy's own handshake: it is answered with the reviewed HTML, once.
      if (method === "ui/notifications/sandbox-proxy-ready") {
        if (loaded) return
        loaded = true
        return notify("ui/notifications/sandbox-resource-ready", { html: input.view.html })
      }
      const parsed = AppMessage.safeParse(data)
      if (!parsed.success) {
        const id = requestID.safeParse((data as { id?: unknown } | null)?.id)
        // A response or a log line is dropped; an unknown request is told so.
        if (id.success && typeof method === "string") refuse(id.data, -32601, "Method not supported")
        return
      }
      const message = parsed.data
      if (message.method === "ping") return reply(message.id, {})
      if (message.method === "ui/initialize")
        return reply(message.id, {
          protocolVersion: "2026-01-26",
          hostInfo: { name: "yellow-duck-chat", version: "1" },
          hostCapabilities: { serverTools: {} },
          hostContext: { ...input.context, displayMode: "inline" },
        })
      if (message.method === "ui/notifications/initialized") {
        if (initialized) return
        initialized = true
        notify("ui/notifications/tool-input", { arguments: input.view.arguments })
        return notify("ui/notifications/tool-result", input.view.result)
      }
      if (message.method === "ui/notifications/size-changed") {
        const { height } = message.params
        if (height !== undefined)
          input.resize(Math.min(MAX_FRAME_HEIGHT, Math.max(MIN_FRAME_HEIGHT, Math.round(height))))
        return
      }
      return call(message.id, message.params)
    },
  }
}

/** Whether a `message` event came from this app's proxy frame. */
export function accepts(event: { source: unknown; origin: string }, frame: unknown, origin: string): boolean {
  return frame !== null && frame !== undefined && event.source === frame && event.origin === origin
}

function byteLength(value: unknown): number {
  const text = JSON.stringify(value)
  return text === undefined ? 0 : new TextEncoder().encode(text).length
}
