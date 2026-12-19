import { Auth } from "@xone/contracts/auth";

import { isUnauthorized } from "./errors";
import { toIssues, type Issues } from "./issues";

export { isUnauthorized };

export const DEFAULT_AFTER_LOGIN = "/";

/** Query flag that tells the login page a password change succeeded. */
export const PASSWORD_CHANGED_PARAM = "passwordChanged";
export const PASSWORD_CHANGED_PATH = `/login?${PASSWORD_CHANGED_PARAM}=1`;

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

/**
 * Login, session and password-change checks answer 401 without meaning the user
 * was signed out mid-action (a wrong current password must not trigger a redirect).
 */
export function isAuthEndpoint(url: string): boolean {
  try {
    const pathname = new URL(url, "http://studio.invalid").pathname;
    return (
      pathname === "/api/auth/login" ||
      pathname === "/api/auth/me" ||
      pathname === "/api/auth/password"
    );
  } catch {
    return false;
  }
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

export function validatePasswordChange(form: {
  currentPassword: string;
  newPassword: string;
}): { input: Auth.PasswordInput } | { issues: Issues } {
  const parsed = Auth.PasswordInput.safeParse({
    currentPassword: form.currentPassword,
    newPassword: form.newPassword,
  });
  return parsed.success
    ? { input: parsed.data }
    : { issues: toIssues(parsed.error.issues) };
}
