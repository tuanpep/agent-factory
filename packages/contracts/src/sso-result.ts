export * as SsoResult from "./sso-result"

import { Auth } from "./auth"

/** How connecting a provider ended. The server writes it into the path it redirects to; the sites read it back. */
export type Info = { linked: true } | { linked: false; error: Auth.SsoError }

const LINKED = "ssoLinked"
const ERROR = "ssoError"
const BASE = "http://result.invalid"

function rewrite(path: string, change: (params: URLSearchParams) => void) {
  const url = new URL(path, BASE)
  url.searchParams.delete(LINKED)
  url.searchParams.delete(ERROR)
  change(url.searchParams)
  return `${url.pathname}${url.search}${url.hash}`
}

/** `path` (a safe same-site path) carrying the result, replacing any result it already had. */
export function append(path: string, result: Info): string {
  return rewrite(path, (params) => (result.linked ? params.set(LINKED, "1") : params.set(ERROR, result.error)))
}

/** The result in a query string, or undefined when there is none or its value is unknown. */
export function read(search: string): Info | undefined {
  const params = new URLSearchParams(search)
  if (params.get(LINKED) === "1") return { linked: true }
  const error = Auth.SsoError.safeParse(params.get(ERROR))
  return error.success ? { linked: false, error: error.data } : undefined
}

/** Whether a query string carries a result parameter, known or not. */
export function present(search: string): boolean {
  const params = new URLSearchParams(search)
  return params.has(LINKED) || params.has(ERROR)
}

/** The path, query and hash of `href` without any result. */
export function strip(href: string): string {
  return rewrite(href, () => {})
}
