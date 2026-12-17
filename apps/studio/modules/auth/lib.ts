import { Auth } from "@xone/contracts/auth";

import { toIssues, type Issues } from "../lib/issues";

export const DEFAULT_AFTER_LOGIN = "/agents";

/** A safe same-site relative path from `next`, or the fallback. */
export function safeNext(
  value: string | null | undefined,
  fallback = DEFAULT_AFTER_LOGIN,
): string {
  if (!value) return fallback;
  if (
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.startsWith("/\\")
  )
    return fallback;
  if (value.includes("\\") || /[\u0000-\u001f\u007f]/.test(value))
    return fallback;
  if (
    value === "/login" ||
    value.startsWith("/login?") ||
    value.startsWith("/login/") ||
    value.startsWith("/login#")
  ) {
    return fallback;
  }
  try {
    const parsed = new URL(value, "http://studio.invalid");
    if (parsed.origin !== "http://studio.invalid") return fallback;
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return fallback;
  }
}

/** The login route, carrying only a safe relative `next` path. */
export function loginPath(next?: string | null): string {
  const target = next ? safeNext(next, "") : "";
  return target ? `/login?next=${encodeURIComponent(target)}` : "/login";
}

/** Login and session checks answer 401 without meaning the user was signed out mid-action. */
export function isAuthEndpoint(url: string): boolean {
  try {
    const pathname = new URL(url, "http://studio.invalid").pathname;
    return pathname === "/api/auth/login" || pathname === "/api/auth/me";
  } catch {
    return false;
  }
}

export function isUnauthorized(cause: unknown): boolean {
  return Boolean(
    cause &&
    typeof cause === "object" &&
    "status" in cause &&
    cause.status === 401,
  );
}

export function validateLogin(form: {
  email: string;
  password: string;
}): { input: Auth.LoginInput } | { issues: Issues } {
  const parsed = Auth.LoginInput.safeParse({
    email: form.email.trim(),
    password: form.password,
  });
  return parsed.success
    ? { input: parsed.data }
    : { issues: toIssues(parsed.error.issues) };
}
