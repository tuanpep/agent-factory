export * as HttpRequest from "./http-request"

import http from "node:http"
import https from "node:https"

import { Redact } from "@xone/agent/redact"
import { Tool } from "@xone/agent/tool"

import { Egress } from "./egress"

export type FailureKind =
  "http" | "redirect" | "timeout" | "cancelled" | "transport" | "egress" | "limit" | "validation"

/** Typed failure from the shared outbound HTTP transport. */
export class Failure extends Tool.Error {
  /** The connection was refused, so nothing was handed over. */
  refused?: true

  constructor(
    message: string,
    readonly kind: FailureKind,
    readonly status?: number,
  ) {
    super(message)
  }
}

/** One resolved credential bound to exact hosts and a transport scheme, injected only when a hop matches. */
export interface AuthInjection {
  /** Exact bound hosts; an explicit port must match, otherwise the URL must use the default port. */
  hosts: readonly string[]
  scheme: "http" | "https"
  in: "header" | "query"
  name: string
  value: string
}

export interface RequestInput {
  url: URL
  method: string
  headers?: Record<string, string>
  body?: string
  /** Bound auth values injected per hop only when the request URL matches the bound host and scheme. */
  auth?: readonly AuthInjection[]
  /** Egress policy: author allowlist narrows; operator approvals allow internal destinations. */
  policy?: Egress.Policy
  signal?: AbortSignal
  timeoutMs: number
  maxBytes: number
  maxRedirects: number
  /** Retries apply to idempotent GET requests only. */
  retries?: number
  /** Error on a body larger than `maxBytes`, or return the partial body and cancel the rest. */
  overflow?: "error" | "truncate"
  /** Validates a URL before connecting. Callers use it for API origin/base-path checks on every hop. */
  checkHop?: (url: URL, hop: number) => void
}

export interface Response {
  status: number
  statusText: string
  headers: http.IncomingHttpHeaders
  body: string
  /** Present when `overflow: "truncate"` cut the body. */
  truncated?: { shownBytes: number }
  url: URL
}

const RETRYABLE_STATUS = new Set([500, 502, 503, 504])
const RESERVED_AUTH_HEADERS = new Set(["host", "content-length", "connection", "transfer-encoding", "upgrade"])

/**
 * The single outbound HTTP transport: inspects and pins every hop, follows redirects with a limit, enforces a
 * per-attempt timeout and response byte cap, and classifies failures. Only transient network errors/timeouts and
 * eligible 5xx responses are retried, and only for GET.
 */
export async function send(input: RequestInput): Promise<Response> {
  const attempts = input.method === "GET" ? (input.retries ?? 0) + 1 : 1
  let last: Failure | undefined
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (input.signal?.aborted) throw new Failure("Request cancelled.", "cancelled")
    try {
      const response = await runAttempt(input)
      if (response.status >= 200 && response.status < 300) return response
      const failure = new Failure(
        `Request failed with status ${response.status} ${response.statusText}`.trim(),
        "http",
        response.status,
      )
      // After a redirect the status answers another request than the one that may have been acted on.
      if (!refusal(response.status) || response.url !== input.url) failure.unknown = true
      throw failure
    } catch (cause) {
      const failure =
        cause instanceof Failure
          ? cause
          : new Failure(cause instanceof Error ? cause.message : String(cause), "transport")
      const redacted = redactFailure(failure, input.auth)
      last = redacted
      if (attempt >= attempts - 1 || !retryable(redacted)) throw redacted
    }
  }
  throw last ?? redactFailure(new Failure("Request failed.", "transport"), input.auth)
}

/** A status that says the request was turned down. 408 and 409 can answer a request that is also being acted on. */
function refusal(status: number) {
  return status >= 400 && status < 500 && status !== 408 && status !== 409
}

function retryable(failure: Failure) {
  if (failure.kind === "timeout" || failure.kind === "transport") return true
  return failure.kind === "http" && failure.status !== undefined && RETRYABLE_STATUS.has(failure.status)
}

async function runAttempt(input: RequestInput): Promise<Response> {
  if (input.signal?.aborted) throw new Failure("Request cancelled.", "cancelled")
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, input.timeoutMs)
  const onCallerAbort = () => controller.abort()
  input.signal?.addEventListener("abort", onCallerAbort, { once: true })
  const abortFailure = () =>
    timedOut
      ? new Failure(`Request timed out after ${input.timeoutMs} ms.`, "timeout")
      : new Failure("Request cancelled.", "cancelled")
  const progress = { answered: false }
  try {
    return await follow(input, controller.signal, abortFailure, progress)
  } catch (cause) {
    // Once one hop was answered, whatever stops the next leaves open what the first one did.
    if (progress.answered && cause instanceof Failure) cause.unknown = true
    throw cause
  } finally {
    clearTimeout(timer)
    input.signal?.removeEventListener("abort", onCallerAbort)
  }
}

async function follow(
  input: RequestInput,
  signal: AbortSignal,
  abortFailure: () => Failure,
  progress: { answered: boolean },
): Promise<Response> {
  let method = input.method
  let headers = { ...(input.headers ?? {}) }
  let body = input.body
  let url = input.url
  for (let hop = 0; ; hop++) {
    if (signal.aborted) throw abortFailure()
    let pinned: Egress.Pinned
    try {
      pinned = await Egress.inspect(url, input.policy)
    } catch (cause) {
      throw new Failure(cause instanceof Error ? cause.message : String(cause), "egress")
    }
    try {
      input.checkHop?.(url, hop)
    } catch (cause) {
      throw new Failure(cause instanceof Error ? cause.message : String(cause), hop === 0 ? "validation" : "redirect")
    }
    if (signal.aborted) throw abortFailure()
    const scoped = applyAuth(url, headers, input.auth)
    const response = await requestOnce({
      url: scoped.url,
      method,
      headers: scoped.headers,
      body,
      pinned,
      signal,
      abortFailure,
      maxBytes: input.maxBytes,
      overflow: input.overflow ?? "error",
    }).catch((cause: unknown) => {
      if (cause instanceof Failure && !cause.refused) cause.unknown = true
      throw cause
    })
    progress.answered = true
    const location = redirectLocation(response.status, response.headers)
    if (location === null) return response
    if (hop >= input.maxRedirects)
      throw new Failure(`Too many redirects (more than ${input.maxRedirects}).`, "redirect")
    const next = URL.canParse(location, url) ? new URL(location, url) : undefined
    if (!next) throw new Failure(`The server redirected to an invalid address: '${location}'.`, "redirect")
    if (method === "POST" && (response.status === 301 || response.status === 302))
      throw new Failure("Refusing to downgrade a POST redirect to GET.", "redirect")
    if (response.status === 303) {
      method = "GET"
      body = undefined
      headers = Object.fromEntries(Object.entries(headers).filter(([key]) => key.toLowerCase() !== "content-type"))
    }
    url = next
  }
}

/** Applies only auth injections whose exact host and transport scheme match this hop. */
function applyAuth(
  url: URL,
  headers: Record<string, string>,
  injections: readonly AuthInjection[] = [],
): { url: URL; headers: Record<string, string> } {
  const matched = injections.filter((injection) => isBound(injection, url))
  if (!matched.length) return { url, headers }
  let nextUrl: URL | undefined
  const nextHeaders: Record<string, string> = { ...headers }
  for (const injection of matched) {
    if (/[\r\n]/.test(injection.value)) throw new Failure("Auth value cannot contain a line break.", "validation")
    if (injection.in === "header") {
      if (RESERVED_AUTH_HEADERS.has(injection.name.toLowerCase()))
        throw new Failure(`Auth header '${injection.name}' is controlled by the client.`, "validation")
      nextHeaders[injection.name] = injection.value
      continue
    }
    nextUrl ??= new URL(url.toString())
    nextUrl.searchParams.set(injection.name, injection.value)
  }
  return { url: nextUrl ?? url, headers: nextHeaders }
}

/** True when `url` matches one of the bound exact hosts and the transport scheme. */
export function isBound(binding: { hosts: readonly string[]; scheme: "http" | "https" }, url: URL): boolean {
  return url.protocol === `${binding.scheme}:` && binding.hosts.some((host) => matchesHost(host, url))
}

/** Exact host match; an explicit port in `binding` must match, otherwise the default port is required. */
export function matchesHost(binding: string, url: URL): boolean {
  const expected = parseHost(binding)
  if (expected.host !== normalizedHostname(url.hostname)) return false
  return expected.port === undefined ? url.port === "" : expected.port === effectivePort(url)
}

function parseHost(binding: string) {
  const value = binding.trim().toLowerCase()
  if (value.startsWith("[")) {
    const end = value.indexOf("]")
    if (end !== -1) {
      const rest = value.slice(end + 1)
      return {
        host: normalizedHostname(value.slice(1, end)),
        port: rest.startsWith(":") ? rest.slice(1) : undefined,
      }
    }
  }
  const colon = value.lastIndexOf(":")
  if (colon === -1) return { host: normalizedHostname(value), port: undefined }
  return { host: normalizedHostname(value.slice(0, colon)), port: value.slice(colon + 1) }
}

function normalizedHostname(host: string) {
  return host
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "")
    .toLowerCase()
}

function effectivePort(url: URL) {
  if (url.port) return url.port
  if (url.protocol === "https:") return "443"
  if (url.protocol === "http:") return "80"
  return ""
}

/** Replaces raw and URL-encoded occurrences of every secret value with `***`. */
export function redactSecrets(text: string, secrets: readonly string[]): string {
  return Redact.text(text, secrets)
}

function redactFailure(failure: Failure, injections: readonly AuthInjection[] = []) {
  if (!injections.length) return failure
  const message = redactSecrets(
    failure.message,
    injections.map((injection) => injection.value),
  )
  if (message === failure.message) return failure
  const redacted = new Failure(message, failure.kind, failure.status)
  if (failure.unknown) redacted.unknown = true
  return redacted
}

function redirectLocation(status: number, headers: http.IncomingHttpHeaders) {
  if (status !== 301 && status !== 302 && status !== 303 && status !== 307 && status !== 308) return null
  const value = headers.location
  return Array.isArray(value) ? (value[0] ?? null) : (value ?? null)
}

function requestOnce(input: {
  url: URL
  method: string
  headers: Record<string, string>
  body?: string
  pinned: Egress.Pinned
  signal: AbortSignal
  abortFailure: () => Failure
  maxBytes: number
  overflow: "error" | "truncate"
}): Promise<Response> {
  return new Promise((resolve, reject) => {
    if (input.signal.aborted) {
      reject(input.abortFailure())
      return
    }
    const client = input.url.protocol === "https:" ? https : http
    let settled = false
    const cleanup = () => input.signal.removeEventListener("abort", onAbort)
    function onAbort() {
      request.destroy()
      finishError(input.abortFailure())
    }
    const finishError = (cause: unknown) => {
      if (settled) return
      settled = true
      cleanup()
      reject(cause)
    }
    const finishResponse = (response: Response) => {
      if (settled) return
      settled = true
      cleanup()
      resolve(response)
    }
    const request = client.request(
      input.url,
      {
        method: input.method,
        agent: false,
        headers: { host: input.url.host, ...input.headers },
        lookup: pinnedLookup(input.pinned),
      },
      (response) => {
        const status = response.statusCode ?? 0
        const statusText = response.statusMessage ?? ""
        const headers = response.headers
        const chunks: Buffer[] = []
        let total = 0
        response.on("data", (chunk: Buffer) => {
          if (settled) return
          total += chunk.length
          chunks.push(chunk)
          if (total <= input.maxBytes) return
          request.destroy()
          if (input.overflow === "error") {
            finishError(new Failure(`Response exceeded the ${input.maxBytes} byte limit.`, "limit", status))
            return
          }
          const bytes = Buffer.concat(chunks)
          const end = boundary(bytes, input.maxBytes)
          finishResponse({
            status,
            statusText,
            headers,
            body: bytes.subarray(0, end).toString("utf8"),
            truncated: { shownBytes: end },
            url: input.url,
          })
        })
        response.on("error", (cause) => {
          if (input.signal.aborted) finishError(input.abortFailure())
          else finishError(new Failure(`Request to ${input.url.hostname} failed: ${cause.message}`, "transport"))
        })
        response.on("aborted", () => {
          finishError(input.signal.aborted ? input.abortFailure() : new Failure("Request was aborted.", "transport"))
        })
        response.on("end", () => {
          finishResponse({
            status,
            statusText,
            headers,
            body: Buffer.concat(chunks).toString("utf8"),
            url: input.url,
          })
        })
      },
    )
    input.signal.addEventListener("abort", onAbort, { once: true })
    request.on("error", (cause: NodeJS.ErrnoException) => {
      if (input.signal.aborted) return finishError(input.abortFailure())
      const failure = new Failure(`Request to ${input.url.hostname} failed: ${cause.message}`, "transport")
      if (cause.code === "ECONNREFUSED") failure.refused = true
      finishError(failure)
    })
    if (input.body !== undefined) request.write(input.body)
    request.end()
  })
}

/** DNS lookup that connects only to the addresses `Egress.inspect` already classified. */
export function pinnedLookup(pinned: Egress.Pinned): http.RequestOptions["lookup"] {
  const lookup = (
    _hostname: string,
    options: { all?: boolean },
    callback: (error: Error | null, address: unknown, family?: number) => void,
  ) => {
    const list = pinned.addresses.map((entry) => ({ address: entry.address, family: entry.family }))
    if (options?.all) callback(null, list)
    else callback(null, list[0]!.address, list[0]!.family)
  }
  return lookup as http.RequestOptions["lookup"]
}

/** The largest index at or below `at` that starts a UTF-8 character (continuation bytes are 10xxxxxx). */
function boundary(bytes: Buffer, at: number): number {
  return at > 0 && ((bytes[at] ?? 0) & 0xc0) === 0x80 ? boundary(bytes, at - 1) : at
}
