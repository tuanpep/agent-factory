export * as ReturnPath from "./return-path"

/** Where a person may be sent back to after signing in. The sites and the server check it the same way. */

/** Room for a whole MCP sign-in request: its query string and the path of the page that reads it. */
export const MAX_LENGTH = 10_000

const BASE = "http://site.invalid"

/** A same-site relative path from `value`, or the fallback. Never the sign-in page itself. */
export function safe(value: string | null | undefined, fallback = "/"): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return fallback
  if (value.includes("\\") || /[\u0000-\u001f\u007f]/.test(value)) return fallback
  if (/^\/login([?/#]|$)/.test(value)) return fallback
  if (!URL.canParse(value, BASE)) return fallback
  const parsed = new URL(value, BASE)
  if (parsed.origin !== BASE) return fallback
  // Dot segments can collapse into `//host`, which a browser reads as another site, or into the sign-in page.
  if (parsed.pathname.startsWith("//") || /^\/login(\/|$)/.test(parsed.pathname)) return fallback
  return `${parsed.pathname}${parsed.search}${parsed.hash}`
}
