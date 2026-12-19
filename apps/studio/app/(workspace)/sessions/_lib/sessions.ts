import type { Auth } from "@xone/contracts/auth";

/** Sessions other than the one that made the current request. */
export function otherSessions(
  sessions: readonly Auth.Session[],
): Auth.Session[] {
  return sessions.filter((session) => !session.current);
}

export function sessionRowKey(session: Auth.Session): string {
  return session.id;
}

/** A readable fallback for a missing or blank user agent. */
export function sessionDevice(
  session: Pick<Auth.Session, "userAgent">,
  fallback: string,
): string {
  const value = session.userAgent?.trim();
  return value ? value : fallback;
}

/** A readable fallback for a missing or blank IP address. */
export function sessionIp(
  session: Pick<Auth.Session, "ip">,
  fallback: string,
): string {
  const value = session.ip?.trim();
  return value ? value : fallback;
}
