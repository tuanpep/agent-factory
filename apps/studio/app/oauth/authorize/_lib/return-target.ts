const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * The app's return address when the browser may be sent there: `https`, or `http` on this computer, without user
 * information, and on the host the person was shown. Anything else, such as `javascript:`, is refused.
 */
export function returnTarget(redirectTo: string, host?: string) {
  if (!URL.canParse(redirectTo)) return undefined;
  const url = new URL(redirectTo);
  const secure =
    url.protocol === "https:" ||
    (url.protocol === "http:" && LOOPBACK.has(url.hostname));
  if (!secure || url.username || url.password) return undefined;
  if (host !== undefined && url.host !== host) return undefined;
  return { href: redirectTo, host: url.host };
}
