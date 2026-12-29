export * as Hosts from "./hosts"

/**
 * Which `Host` (and `Origin`) values may reach the API. A page on another site whose DNS name is rebound to 127.0.0.1
 * reaches the server with its own host name, so refusing unknown names closes that route. The list is deployment
 * configuration: apps read `XONE_ALLOWED_HOSTS` and pass it in here.
 */
export const DEFAULT = ["localhost", "127.0.0.1", "[::1]"]

/** A comma-separated list, or the defaults when it is blank. An entry without a port allows any port. */
export function parse(value: string | undefined): string[] {
  const entries = (value ?? "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean)
  return entries.length ? entries : DEFAULT
}

/** A name or bracketed IPv6 address with an optional numeric port, and nothing that would change the host in a URL. */
const HOST = /^(\[[0-9a-f:.]+\]|[^\s/\\?#@:[\]]+)(:\d{1,5})?$/

/**
 * True when `host` (a `Host` header: name and optional port) matches an entry. A missing or malformed host never
 * matches.
 */
export function allowed(host: string | null | undefined, list: readonly string[]): boolean {
  if (!host) return false
  const value = host.trim().toLowerCase()
  return HOST.test(value) && (list.includes(value) || list.includes(split(value).name))
}

/**
 * Why a call to `/api/*` must be refused, or undefined. Unknown host names are refused, and so is a state-changing call
 * whose `Origin` is another site: `Origin` is checked against the same list.
 */
export function refusal(
  request: { method: string; host: string | null; origin: string | null },
  list: readonly string[],
): string | undefined {
  if (!allowed(request.host, list)) return "Host is not allowed"
  if (request.method === "GET" || request.method === "HEAD" || request.origin === null) return undefined
  return allowed(originHost(request.origin), list) ? undefined : "Origin is not allowed"
}

function originHost(origin: string) {
  return URL.canParse(origin) ? new URL(origin).host : undefined
}

function split(host: string) {
  // `[::1]:3000`: the name keeps its brackets.
  const end = host.startsWith("[") ? host.indexOf("]") + 1 : host.lastIndexOf(":")
  const name = end > 0 ? host.slice(0, end) : host
  return { name }
}
