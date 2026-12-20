export * as Http from "./http"

import type { ErrorBody } from "@xone/contracts/error"
import type { z } from "zod"

const STATUS: Record<ErrorBody.Code, number> = {
  bad_request: 400,
  conflict: 409,
  forbidden: 403,
  not_found: 404,
  rate_limited: 429,
  unauthorized: 401,
  reauth_required: 401,
  mfa_enrollment_required: 403,
  upstream: 502,
  internal: 500,
}

export function json(body: unknown, status = 200, headers?: HeadersInit) {
  return Response.json(body, { status, headers })
}

export function error(code: ErrorBody.Code, message: string, status = STATUS[code], headers?: HeadersInit) {
  return json({ error: { code, message } } satisfies ErrorBody.Info, status, headers)
}

/** A typed 400 with field errors, like the 409 conflict envelope without the latest state. */
export function invalid(fields: ErrorBody.Field[], message = summarize(fields)) {
  return json({ error: { code: "bad_request", message, fields } } satisfies ErrorBody.Info, 400)
}

/** A typed 409 with field errors and the latest stored state for the client to reconcile. */
export function conflict(fields: NonNullable<ErrorBody.Info["error"]["fields"]>, current: unknown) {
  return json(
    {
      error: {
        code: "conflict",
        message: summarize(fields),
        fields,
        current,
      },
    } satisfies ErrorBody.Info,
    409,
  )
}

export function empty(headers?: HeadersInit) {
  return new Response(null, { status: 204, headers })
}

/** Validates a route's query string once, at the boundary. Returns the data or a standard 400 response. */
export function query<T>(req: Request, schema: z.ZodType<T>): { data: T } | { response: Response } {
  const raw: Record<string, string> = {}
  for (const [key, value] of new URL(req.url).searchParams) raw[key] = value
  const parsed = schema.safeParse(raw)
  if (parsed.success) return { data: parsed.data }
  return { response: error("bad_request", parsed.error.issues.map((issue) => issue.message).join("; ")) }
}

/** Validates a JSON body once, at the boundary. Returns the data and raw text, or a 400 response. */
export async function body<T>(
  req: Request,
  schema: z.ZodType<T>,
): Promise<{ data: T; raw: string } | { response: Response }> {
  // A page on another site can post `text/plain` without a preflight, so only JSON is accepted.
  if (!req.headers.get("content-type")?.startsWith("application/json"))
    return { response: error("bad_request", "Send the body as application/json") }
  const raw = await req.text().catch(() => undefined)
  if (raw === undefined) return { response: error("bad_request", "Could not read the request body") }
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    value = undefined
  }
  const parsed = schema.safeParse(value)
  if (parsed.success) return { data: parsed.data, raw }
  return { response: invalid(fieldErrors(parsed.error.issues)) }
}

function summarize(fields: readonly ErrorBody.Field[]) {
  return fields.map((field) => `${field.path.join(".")}: ${field.message}`).join("; ")
}

function fieldErrors(issues: readonly { path: PropertyKey[]; message: string }[]): ErrorBody.Field[] {
  return issues.map((issue) => ({
    path: issue.path.map((part) => (typeof part === "number" ? part : String(part))),
    message: issue.message,
  }))
}
