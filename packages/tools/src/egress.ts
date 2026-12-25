export * as Egress from "./egress"

import { lookup } from "node:dns/promises"
import { isIP } from "node:net"

import { Tool } from "@xone/agent/tool"

export interface Policy {
  /** Author restriction: when set, the host must match. It never approves an internal address. */
  allowHosts?: readonly string[]
  /** Operator-managed approval records for internal destinations. Authors cannot set this. */
  approvedInternalHosts?: readonly string[]
}

export interface Pinned {
  host: string
  /** Every validated A and AAAA address, for a connection adapter to pin. */
  addresses: { address: string; family: 4 | 6 }[]
}

/**
 * Validates a URL and resolves every address it may connect to. An author allowlist only narrows destinations;
 * internal addresses are refused unless an operator approval record matches the host. The caller must connect to
 * the returned addresses instead of resolving the name again, which closes the DNS rebinding gap.
 */
export async function inspect(url: URL, policy: Policy = {}): Promise<Pinned> {
  if (url.protocol !== "http:" && url.protocol !== "https:")
    throw new Tool.Error(`Only http and https URLs work, not '${url.protocol}'.`)
  const host = bare(url.hostname)
  if (!host) throw new Tool.Error("The URL has no host.")
  if (policy.allowHosts?.length && !policy.allowHosts.some((pattern) => matches(pattern, host)))
    throw new Tool.Error(`Host '${host}' is not allowed. Allowed hosts: ${policy.allowHosts.join(", ")}.`)
  const approved = policy.approvedInternalHosts?.some((pattern) => matches(pattern, host)) ?? false
  const localName = host === "localhost" || host.endsWith(".localhost")
  if (localName && !approved) throw refused(host, "it is the local machine")
  const literal = isIP(host)
  const addresses: { address: string; family: 4 | 6 }[] = literal
    ? [{ address: host, family: literal as 4 | 6 }]
    : await resolveAll(host)
  if (!addresses.length) throw new Tool.Error(`Could not resolve host '${host}'.`)
  // Every A and AAAA answer is classified: one internal answer refuses the whole destination.
  const internal = addresses.find((entry) => blocked(entry.address))
  if (internal && !approved) {
    throw refused(
      host,
      localName ? "it is the local machine" : `it resolves to the internal address ${internal.address}`,
    )
  }
  return { host, addresses }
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
  if (mapped) return blockedV4(embeddedV4(groups, 6))
  if (first === 0x64 && groups[1] === 0xff9b) {
    // RFC 8215 local-use NAT64 (64:ff9b:1::/48): internal, and where it embeds IPv4 depends on the site.
    if (groups[2] === 1) return true
    // RFC 6052 well-known NAT64 (64:ff9b::/96): as internal as the IPv4 target in the last 32 bits.
    if (groups.slice(2, 6).every((group) => group === 0)) return blockedV4(embeddedV4(groups, 6))
  }
  // 6to4 (2002::/16) carries its IPv4 endpoint right after the prefix.
  if (first === 0x2002) return blockedV4(embeddedV4(groups, 1))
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

/** The IPv4 address held in the two 16-bit groups starting at `at`. */
function embeddedV4(groups: number[], at: number) {
  return [groups[at]! >> 8, groups[at]! & 255, groups[at + 1]! >> 8, groups[at + 1]! & 255]
}

/** `all: true` returns every IPv4 and IPv6 answer the system resolver knows for the name. */
async function resolveAll(host: string): Promise<{ address: string; family: 4 | 6 }[]> {
  const found = await lookup(host, { all: true }).catch((error: unknown) => {
    throw new Tool.Error(
      `Could not resolve host '${host}': ${error instanceof Error ? error.message : String(error)}. Check the address.`,
    )
  })
  const list = Array.isArray(found) ? found : [found]
  return list.map((entry) => ({ address: entry.address, family: entry.family === 6 ? 6 : 4 }))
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
