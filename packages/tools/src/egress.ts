export * as Egress from "./egress"

import { lookup } from "node:dns/promises"
import { isIP } from "node:net"

import { Tool } from "@xone/agent/tool"

/**
 * Refuses URLs that resolve to loopback, link-local (cloud metadata), private or otherwise internal addresses.
 * A host the caller lists in `allowHosts` is trusted and skips the address check.
 *
 * Known gap: the name is resolved here and again when the request connects, so DNS rebinding between the two can
 * still reach an internal address. Closing it needs a pinned connection, which `fetch` does not offer.
 */
export async function check(url: URL, allowHosts?: string[]): Promise<void> {
  const host = bare(url.hostname)
  if (allowHosts?.some((pattern) => matches(pattern, host))) return
  if (host === "localhost" || host.endsWith(".localhost")) throw refused(host, "it is the local machine")
  const addresses = isIP(host) ? [host] : await resolve(host)
  const internal = addresses.find(blocked)
  if (internal) throw refused(host, `it resolves to the internal address ${internal}`)
}

/** True when the IP literal is in a loopback, private, link-local, reserved, multicast or unspecified range. */
export function blocked(address: string): boolean {
  const ip = bare(address)
  const v4 = isIP(ip) === 4 ? v4Bytes(ip) : undefined
  if (v4) return blockedV4(v4)
  const groups = isIP(ip) === 6 ? v6Groups(ip) : undefined
  // Not an IP at all: refuse rather than guess.
  if (!groups) return true
  const first = groups[0]!
  const mapped = groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff
  if (mapped) return blockedV4([groups[6]! >> 8, groups[6]! & 255, groups[7]! >> 8, groups[7]! & 255])
  if (groups.every((group) => group === 0)) return true
  if (groups.slice(0, 7).every((group) => group === 0) && groups[7] === 1) return true
  return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80 || (first & 0xff00) === 0xff00
}

/** `*.example.com` matches subdomains only; other patterns match the host exactly. Case-insensitive. */
export function matches(pattern: string, hostname: string): boolean {
  const host = bare(hostname).toLowerCase()
  const rule = bare(pattern).toLowerCase()
  return rule.startsWith("*.") ? host.endsWith(rule.slice(1)) : host === rule
}

function blockedV4([a, b, c]: number[]) {
  return (
    a === 0 ||
    a === 10 ||
    (a === 100 && b! >= 64 && b! <= 127) ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b! >= 16 && b! <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && c === 0) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a! >= 224
  )
}

async function resolve(host: string) {
  const found = await lookup(host, { all: true }).catch((error: unknown) => {
    throw new Tool.Error(
      `Could not resolve host '${host}': ${error instanceof Error ? error.message : String(error)}. Check the address.`,
    )
  })
  return found.map((entry) => entry.address)
}

function refused(host: string, reason: string) {
  return new Tool.Error(
    `Host '${host}' is refused: ${reason}. Internal, private and loopback addresses are not reachable. ` +
      "Use a public address, or ask the operator to add the host to the allowed hosts.",
  )
}

/** Strips IPv6 brackets, a zone id and a trailing dot. */
function bare(host: string) {
  return host
    .replace(/^\[|\]$/g, "")
    .replace(/%.*$/, "")
    .replace(/\.$/, "")
}

function v4Bytes(ip: string) {
  return ip.split(".").map(Number)
}

/** Expands an IPv6 literal (including `::` and a trailing dotted IPv4) into eight 16-bit groups. */
function v6Groups(ip: string): number[] | undefined {
  const tail = ip.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/)
  const text = tail ? `${tail[1]}${hex(v4Bytes(tail[2]!))}` : ip
  const [head = "", rest, extra] = text.split("::")
  if (extra !== undefined) return undefined
  const left = head ? head.split(":") : []
  const right = rest ? rest.split(":") : []
  const fill = rest === undefined ? 0 : 8 - left.length - right.length
  if (fill < 0 || (rest === undefined && left.length !== 8)) return undefined
  const groups = [...left, ...Array<string>(fill).fill("0"), ...right].map((group) => parseInt(group, 16))
  return groups.length === 8 && groups.every((group) => group >= 0 && group <= 0xffff) ? groups : undefined
}

function hex([a, b, c, d]: number[]) {
  return `${((a! << 8) | b!).toString(16)}:${((c! << 8) | d!).toString(16)}`
}
