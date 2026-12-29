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

const PASSWORD_MIN_LENGTH = 12;
const PASSWORD_MAX_LENGTH = 256;

export type PasswordIssues = Partial<
  Record<
    "token" | "password" | "confirmPassword",
    "missing" | "tooShort" | "tooLong" | "mismatch"
  >
>;

export type ForgotIssues = Partial<Record<"email", "required">>;

function decoded(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

function pathToken(pathname: string, basePath: string): string | null {
  const prefix = `${basePath}/`;
  if (!pathname.startsWith(prefix)) return null;
  const rest = pathname.slice(prefix.length);
  if (!rest || rest.includes("/")) return null;
  return rest;
}

function fragmentToken(hash: string): string | null {
  const raw = hash.startsWith("#") ? hash.slice(1) : hash;
  if (!raw) return null;
  if (raw.includes("=")) {
    const value = new URLSearchParams(raw).get("token")?.trim();
    return value ? value : null;
  }
  const value = decoded(raw)?.trim();
  return value ? value : null;
}

/** Reads a link token from the first place present: path, query, then fragment. */
export function tokenFromLink(
  location: { pathname: string; search: string; hash: string },
  basePath: string,
  explicitPathToken?: string | null,
): string | null {
  const fromPath =
    explicitPathToken?.trim() || pathToken(location.pathname, basePath);
  if (fromPath) return decoded(fromPath);
  const query = new URLSearchParams(location.search).get("token")?.trim();
  if (query) return query;
  return fragmentToken(location.hash);
}

export type LinkLocation = {
  pathname: string;
  search: string;
  hash: string;
};

export type LinkHistory = {
  state: unknown;
  replaceState(data: unknown, unused: string, url?: string | URL | null): void;
};

/**
 * Captures a one-time link token once and strips it from browser history, so
 * repeated effect runs (such as React Strict Mode) keep the original token.
 */
export function captureLinkToken(
  captured: { current: string | null | undefined },
  location: LinkLocation,
  history: LinkHistory,
  basePath: string,
  explicitPathToken?: string | null,
): string | null {
  if (captured.current !== undefined) return captured.current;
  const found = tokenFromLink(location, basePath, explicitPathToken);
  captured.current = found;
  history.replaceState(history.state, "", basePath);
  return found;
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
    // Dot segments can collapse into `//host`, which a browser reads as another site.
    if (parsed.pathname.startsWith("//")) return fallback;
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

export function validateLoginEmail(
  email: string,
): { email: string } | { issues: LoginIssues } {
  const trimmed = email.trim();
  return trimmed ? { email: trimmed } : { issues: { email: "required" } };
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

export function validatePasswordSetup(form: {
  token: string | null;
  password: string;
  confirmPassword: string;
}): { input: Auth.AcceptInviteInput } | { issues: PasswordIssues } {
  const issues: PasswordIssues = {};
  if (!form.token?.trim()) issues.token = "missing";
  if (!form.password) issues.password = "missing";
  else if (form.password.length < PASSWORD_MIN_LENGTH)
    issues.password = "tooShort";
  else if (form.password.length > PASSWORD_MAX_LENGTH)
    issues.password = "tooLong";
  if (!form.confirmPassword) issues.confirmPassword = "missing";
  else if (form.confirmPassword !== form.password)
    issues.confirmPassword = "mismatch";
  if (Object.keys(issues).length > 0) return { issues };
  const parsed = Auth.AcceptInviteInput.safeParse({
    token: form.token?.trim(),
    password: form.password,
  });
  return parsed.success
    ? { input: parsed.data }
    : { issues: { token: "missing" } };
}

export function validateForgotPassword(form: {
  email: string;
}): { input: Auth.ForgotPasswordInput } | { issues: ForgotIssues } {
  const parsed = Auth.ForgotPasswordInput.safeParse({ email: form.email });
  return parsed.success
    ? { input: parsed.data }
    : { issues: { email: "required" } };
}
