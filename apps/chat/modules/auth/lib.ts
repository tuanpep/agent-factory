import { Auth } from "@xone/contracts/auth";
import { ErrorBody } from "@xone/contracts/error";

export const DEFAULT_AFTER_LOGIN = "/";

export type LoginIssues = Partial<Record<keyof Auth.LoginInput, "required">>;
export type ReauthIssues = Partial<Record<keyof Auth.ReauthInput, "required">>;
export type CodeIssues = { code?: "required" };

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

export function errorMessage(cause: unknown): string {
  return cause instanceof Error
    ? cause.message
    : typeof cause === "object" &&
        cause !== null &&
        typeof (cause as { message?: unknown }).message === "string"
      ? (cause as { message: string }).message
      : String(cause);
}

/** A pending MFA challenge from the query string, or undefined when blank. */
export function mfaChallengeOf(value: string | null | undefined) {
  const challenge = value?.trim();
  return challenge ? challenge : undefined;
}

export function validateMfaCode(
  code: string,
): { input: Auth.MfaCodeInput } | { issues: CodeIssues } {
  const parsed = Auth.MfaCodeInput.safeParse({ code: code.trim() });
  return parsed.success
    ? { input: parsed.data }
    : { issues: { code: "required" } };
}

export function validateMfaVerify(
  challenge: string,
  code: string,
): { input: Auth.MfaVerifyInput } | { issues: CodeIssues } {
  const parsed = Auth.MfaVerifyInput.safeParse({
    challenge,
    code: code.trim(),
  });
  return parsed.success
    ? { input: parsed.data }
    : { issues: { code: "required" } };
}

export function validateReauth(form: {
  password: string;
  code: string;
}): { input: Auth.ReauthInput } | { issues: ReauthIssues } {
  const code = form.code.trim();
  const parsed = Auth.ReauthInput.safeParse({
    password: form.password,
    ...(code ? { code } : {}),
  });
  if (parsed.success) return { input: parsed.data };
  const issues: ReauthIssues = {};
  for (const issue of parsed.error.issues) {
    const field = issue.path[0];
    if (field === "password" || field === "code") issues[field] = "required";
  }
  return { issues };
}

export function recoveryCodesText(codes: string[]) {
  return `${codes.join("\n")}\n`;
}

/** A safe same-site relative path from `next`, or the fallback. */
export function safeNext(
  value: string | null | undefined,
  fallback = DEFAULT_AFTER_LOGIN,
): string {
  if (!value) return fallback;
  if (
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.startsWith("/\\") ||
    value.includes("\\") ||
    /[\u0000-\u001f\u007f]/.test(value)
  )
    return fallback;
  try {
    const parsed = new URL(value, "http://chat.invalid");
    if (parsed.origin !== "http://chat.invalid") return fallback;
    if (parsed.pathname === "/login" || parsed.pathname.startsWith("/login/"))
      return fallback;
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
    const pathname = new URL(url, "http://chat.invalid").pathname;
    return AUTH_ENDPOINTS.has(pathname);
  } catch {
    return false;
  }
}

/** Whether a 401 response should send the browser to the login page. */
export function shouldRedirectToLogin(input: {
  status: number;
  url: string;
  pathname: string;
}): boolean {
  if (input.status !== 401) return false;
  if (isAuthEndpoint(input.url)) return false;
  if (input.pathname === "/login" || input.pathname.startsWith("/login/"))
    return false;
  return true;
}

export function validateLogin(form: {
  email: string;
  password: string;
}): { input: Auth.LoginInput } | { issues: LoginIssues } {
  const parsed = Auth.LoginInput.safeParse({
    email: form.email.trim(),
    password: form.password,
  });
  if (parsed.success) return { input: parsed.data };
  const issues: LoginIssues = {};
  for (const issue of parsed.error.issues) {
    const field = issue.path[0];
    if (field === "email" || field === "password") issues[field] = "required";
  }
  return { issues };
}
