export * as PublicOrigin from "./public-origin"

import { Hosts } from "@xone/contracts/hosts"

/** The origin of `XONE_PUBLIC_ORIGIN`, or undefined when it is unset or not an HTTP address. */
export function configured(value: string | undefined): string | undefined {
  const address = value?.trim()
  if (!address || !URL.canParse(address)) return undefined
  const url = new URL(address)
  return url.protocol === "https:" || url.protocol === "http:" ? url.origin : undefined
}

/**
 * The origin to put in links a client will open. The configured public origin wins. Without one it is the address the
 * caller used: behind a site's `/api` rewrite or a TLS proxy the request names the server's own address, so the
 * forwarded one is used, and only for a host this deployment already allows.
 */
export function of(request: Request, allowedHosts: readonly string[], publicOrigin?: string): string {
  if (publicOrigin) return publicOrigin
  const url = new URL(request.url)
  const first = (name: string) => request.headers.get(name)?.split(",")[0]?.trim()
  const forwarded = first("x-forwarded-host")
  const host = forwarded && Hosts.allowed(forwarded, allowedHosts) ? forwarded : url.host
  const proto = first("x-forwarded-proto")
  return `${proto === "https" || proto === "http" ? `${proto}:` : url.protocol}//${host}`
}
