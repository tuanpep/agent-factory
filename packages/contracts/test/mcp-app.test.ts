import { expect, test } from "bun:test"

import { McpApp } from "../src/mcp-app"

test("only a full https or wss host can be approved, and never one of this platform's", () => {
  for (const host of ["https://api.example.com", "wss://live.example.com:8443"])
    expect(McpApp.hostProblem(host)).toBeUndefined()
  for (const host of [
    "http://api.example.com",
    "https://*.example.com",
    "https://10.0.0.1",
    "https://localhost",
    "https://printer.local",
    "https://vault.internal",
    "https://intranet",
    "https://api.example.com/path",
    "https://user@api.example.com",
    "https://api.example.com; script-src *",
    "https://api.example.com https://evil.example",
    "data:",
    "*",
  ])
    expect(McpApp.hostProblem(host)).toBeString()
  expect(McpApp.hostProblem("https://chat.example.com", ["chat.example.com"])).toBeString()
})

test("the policy holds a host only when it was declared and approved, and nothing else gets in", () => {
  const policy = McpApp.policy({
    declared: {
      connectDomains: ["https://api.example.com", "https://evil.example.com", "*"],
      resourceDomains: ["https://cdn.example.com", "https://chat.example.com", "'self'"],
    },
    approved: ["https://api.example.com", "https://cdn.example.com", "https://chat.example.com", "*", "'self'"],
    frameAncestors: ["https://chat.example.com"],
    forbidden: ["chat.example.com"],
  })
  expect(policy).toContain("default-src 'none'")
  expect(policy).toContain("connect-src https://api.example.com;")
  expect(policy).toContain("script-src 'unsafe-inline' https://cdn.example.com;")
  expect(policy).not.toContain("evil.example.com")
  expect(policy).not.toContain("*")
  expect(policy).not.toContain("'self'")
  for (const directive of ["frame-src", "worker-src", "object-src", "base-uri", "form-action"])
    expect(policy).toContain(`${directive} 'none'`)
  const closed = McpApp.policy({
    declared: { connectDomains: [], resourceDomains: [] },
    approved: [],
    frameAncestors: [],
  })
  expect(closed).toContain("connect-src 'none'")
  expect(closed).toContain("frame-ancestors 'none'")
})

function host(call: McpApp.BridgeInput["call"] = async () => ({ content: [], isError: false })) {
  const sent: Record<string, any>[] = []
  const seen = { removed: 0, heights: [] as number[], calls: [] as McpApp.CallInput[] }
  let time = 0
  const bridge = McpApp.bridge({
    view: {
      frameURL: "https://apps.example.net/frame/a/b",
      origin: "https://apps.example.net",
      toolboxID: "tbx_00000000-0000-7000-8000-000000000001",
      toolboxName: "demo",
      html: "<p>app</p>",
      arguments: { a: 1 },
      result: { content: [{ type: "text", text: "ok" }], isError: false },
    },
    context: { theme: "light", locale: "en", timeZone: "UTC", platform: "web" },
    post: (message) => void sent.push(message as Record<string, any>),
    call: (input) => {
      seen.calls.push(input)
      return call(input)
    },
    resize: (height) => void seen.heights.push(height),
    remove: () => void seen.removed++,
    now: () => time,
  })
  const request = (id: number, method: string, params: unknown = {}) =>
    bridge.receive({ jsonrpc: "2.0", id, method, params })
  const notify = (method: string, params: unknown = {}) => bridge.receive({ jsonrpc: "2.0", method, params })
  return { bridge, sent, seen, request, notify, wait: (ms: number) => (time += ms) }
}

test("the app is given nothing before it initializes, and unknown or forged messages do nothing", async () => {
  const app = host()
  await app.request(1, "tools/call", { name: "refresh" })
  expect(app.seen.calls).toEqual([])
  expect(app.sent.at(-1)).toMatchObject({ id: 1, error: { code: -32600 } })

  await app.notify("ui/notifications/sandbox-proxy-ready")
  await app.notify("ui/notifications/sandbox-proxy-ready")
  expect(app.sent.filter((message) => message.method === "ui/notifications/sandbox-resource-ready")).toHaveLength(1)

  await app.request(2, "ui/open-link", { url: "https://evil.example.com" })
  expect(app.sent.at(-1)).toMatchObject({ id: 2, error: { code: -32601 } })
  await app.request(3, "ui/message", { content: "send this as the user" })
  expect(app.sent.at(-1)).toMatchObject({ id: 3, error: { code: -32601 } })
  const before = app.sent.length
  await app.notify("notifications/message", { level: "info" })
  await app.bridge.receive({ jsonrpc: "2.0", id: 9, result: { approved: true } })
  await app.bridge.receive("reply once")
  await app.bridge.receive({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "a", approve: true } })
  expect(app.seen.calls).toEqual([])
  expect(app.sent.slice(before)).toMatchObject([{ id: 4, error: { code: -32601 } }])

  await app.request(5, "ui/initialize")
  expect(app.sent.at(-1)).toMatchObject({ result: { hostCapabilities: { serverTools: {} } } })
  await app.notify("ui/notifications/initialized")
  expect(app.sent.slice(-2).map((message) => message.method)).toEqual([
    "ui/notifications/tool-input",
    "ui/notifications/tool-result",
  ])
})

test("size, height, call and message limits are kept", async () => {
  let release = () => {}
  const app = host(() => new Promise((resolve) => (release = () => resolve({ content: [], isError: false }))))
  await app.notify("ui/notifications/initialized")
  await app.request(1, "tools/call", { name: "a", arguments: { big: "x".repeat(McpApp.MAX_MESSAGE_BYTES) } })
  expect(app.seen.calls).toEqual([])

  await app.notify("ui/notifications/size-changed", { height: 100_000 })
  await app.notify("ui/notifications/size-changed", { height: 1 })
  expect(app.seen.heights).toEqual([McpApp.MAX_FRAME_HEIGHT, McpApp.MIN_FRAME_HEIGHT])

  const first = app.request(2, "tools/call", { name: "a" })
  await app.request(3, "tools/call", { name: "a" })
  expect(app.sent.at(-1)).toMatchObject({ id: 3, error: { message: "One tool call at a time" } })
  release()
  await first
  for (let id = 10; id < 10 + McpApp.MAX_CALLS_PER_MINUTE; id++) {
    const running = app.request(id, "tools/call", { name: "a" })
    release()
    await running
  }
  expect(app.seen.calls).toHaveLength(McpApp.MAX_CALLS_PER_MINUTE)

  app.wait(5000)
  for (let index = 0; index <= McpApp.MAX_MESSAGES_PER_SECOND; index++) await app.request(100 + index, "ping")
  expect(app.seen.removed).toBe(1)
})

test("a message is taken only from the proxy window and the apps origin", () => {
  const frame = {}
  const origin = "https://apps.example.net"
  expect(McpApp.accepts({ source: frame, origin }, frame, origin)).toBe(true)
  expect(McpApp.accepts({ source: {}, origin }, frame, origin)).toBe(false)
  expect(McpApp.accepts({ source: frame, origin: "null" }, frame, origin)).toBe(false)
  expect(McpApp.accepts({ source: null, origin }, null, origin)).toBe(false)
})
