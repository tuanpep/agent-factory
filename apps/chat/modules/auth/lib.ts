import { Auth } from "@xone/contracts/auth";

export const DEFAULT_AFTER_LOGIN = "/";

export type LoginIssues = Partial<Record<keyof Auth.LoginInput, "required">>;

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

/** Login and session checks answer 401 without meaning the user was signed out mid-action. */
export function isAuthEndpoint(url: string): boolean {
  try {
    const pathname = new URL(url, "http://chat.invalid").pathname;
    return pathname === "/api/auth/login" || pathname === "/api/auth/me";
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
