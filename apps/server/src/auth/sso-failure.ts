export * as SsoFailure from "./sso-failure"

/**
 * Error codes of RFC 6749, OpenID Connect and GitHub's token endpoint. A provider's `error` value arrives from outside,
 * the callback's through the browser, so only one of these is ever repeated.
 */
const OAUTH_ERRORS = new Set([
  "access_denied",
  "account_selection_required",
  "consent_required",
  "interaction_required",
  "invalid_client",
  "invalid_grant",
  "invalid_request",
  "invalid_scope",
  "login_required",
  "server_error",
  "temporarily_unavailable",
  "unauthorized_client",
  "unsupported_grant_type",
  "unsupported_response_type",
  "application_suspended",
  "bad_verification_code",
  "incorrect_client_credentials",
  "redirect_uri_mismatch",
  "unverified_user_email",
])

/** An error class or code as runtimes and libraries write them. */
const WORD = /^[A-Za-z][A-Za-z0-9_]{0,63}$/

type Fields = { name?: unknown; code?: unknown; status?: unknown; error?: unknown; body?: unknown; cause?: unknown }

/** The error, what caused it and the parsed bodies they carry. */
function chain(value: unknown, depth = 0): Fields[] {
  if (typeof value !== "object" || value === null || depth > 3) return []
  const fields = value as Fields
  return [fields, ...chain(fields.cause, depth + 1), ...chain(fields.body, depth + 1)]
}

/**
 * Why a provider call failed, safe to log: error classes, a code, an HTTP status and a known OAuth error. Never a
 * message, description, body or URL.
 */
export function reason(cause: unknown): string {
  const links = chain(cause)
  const word = (value: unknown): value is string => typeof value === "string" && WORD.test(value)
  const names = [...new Set(links.filter((link) => link instanceof Error).map((link) => link.name))].filter(word)
  const code = links.map((link) => link.code).find(word)
  const status = links
    .map((link) => link.status)
    .find((value) => typeof value === "number" && Number.isInteger(value) && value >= 100 && value <= 599)
  const oauth = links.map((link) => link.error).find((value) => word(value) && OAUTH_ERRORS.has(value))
  return [
    names.join("/") || "unknown error",
    code && `code=${code}`,
    status && `status=${status}`,
    oauth && `oauth=${oauth}`,
  ]
    .filter(Boolean)
    .join(" ")
}

/** One line for the operator. The provider ID is admin-configured and restricted to safe characters. */
export function log(stage: "start" | "callback", providerID: string, why: string) {
  console.error(`SSO ${stage} failed for provider ${providerID}: ${why}`)
}
