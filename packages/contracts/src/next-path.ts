export * as NextPath from "./next-path"

const BASE = "http://next.invalid"

/**
 * A same-site path to go to after sign-in, or `fallback`. Absolute and protocol-relative URLs, backslashes, control
 * characters and the login page itself (it would loop) are refused.
 */
export function safe(value: string | null | undefined, fallback = "/"): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || /[\\\u0000-\u001f\u007f]/.test(value))
    return fallback
  try {
    const parsed = new URL(value, BASE)
    // Dot segments can collapse into `//host`, so the parsed path is checked again.
    if (parsed.origin !== BASE || parsed.pathname.startsWith("//")) return fallback
    if (parsed.pathname === "/login" || parsed.pathname.startsWith("/login/")) return fallback
    return `${parsed.pathname}${parsed.search}${parsed.hash}`
  } catch {
    return fallback
  }
}
