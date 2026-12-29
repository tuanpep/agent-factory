import { Auth } from "@xone/contracts/auth";
import { ErrorBody } from "@xone/contracts/error";

import { isUnauthorized } from "./errors";
import { toIssues, type Issues } from "./issues";

export { isUnauthorized };

export const DEFAULT_AFTER_LOGIN = "/";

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
    // Dot segments can collapse into `//host`, which a browser reads as another site.
    if (parsed.pathname.startsWith("//")) return fallback;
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

const AUTH_ENDPOINTS = new Set([
  "/api/auth/login",
  "/api/auth/me",
  "/api/auth/reauth",
  "/api/auth/mfa/enroll",
  "/api/auth/mfa/confirm",
  "/api/auth/mfa/disable",
  "/api/auth/mfa/verify",
  "/api/auth/passkeys/register/options",
  "/api/auth/passkeys/register",
  "/api/auth/passkeys/signin/options",
  "/api/auth/passkeys/signin",
  "/api/auth/passkeys/mfa/options",
  "/api/auth/passkeys/mfa/verify",
]);

/** Login, re-authentication and MFA checks answer 401 without meaning the user was signed out mid-action. */
export function isAuthEndpoint(url: string): boolean {
  try {
    const pathname = new URL(url, "http://studio.invalid").pathname;
    return AUTH_ENDPOINTS.has(pathname);
  } catch {
    return false;
  }
}

/** The error code of a failed JSON response, read from a clone so the original body stays usable. */
export async function responseErrorCode(
  response: Response,
): Promise<ErrorBody.Code | undefined> {
  const parsed = ErrorBody.Info.safeParse(
    await response
      .clone()
      .json()
      .catch(() => undefined),
  );
  return parsed.success ? parsed.data.error.code : undefined;
}

/** A pending MFA challenge from the query string, or undefined when blank. */
export function mfaChallengeOf(value: string | null | undefined) {
  const challenge = value?.trim();
  return challenge ? challenge : undefined;
}

export function validateMfaVerify(
  challenge: string,
  code: string,
): { input: Auth.MfaVerifyInput } | { issues: Issues } {
  const parsed = Auth.MfaVerifyInput.safeParse({
    challenge,
    code: code.trim(),
  });
  return parsed.success
    ? { input: parsed.data }
    : { issues: toIssues(parsed.error.issues) };
}

export function validateReauth(form: {
  password: string;
  code: string;
}): { input: Auth.ReauthInput } | { issues: Issues } {
  const code = form.code.trim();
  const parsed = Auth.ReauthInput.safeParse({
    password: form.password,
    ...(code ? { code } : {}),
  });
  return parsed.success
    ? { input: parsed.data }
    : { issues: toIssues(parsed.error.issues) };
}

export function validateLoginEmail(
  email: string,
): { email: string } | { issues: Issues } {
  const trimmed = email.trim();
  return trimmed ? { email: trimmed } : { issues: { email: "Required" } };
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
