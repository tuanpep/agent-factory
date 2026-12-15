export * as Http from "./http"

import type { ErrorBody } from "@xone/contracts/error"
import type { z } from "zod"

const STATUS: Record<ErrorBody.Code, number> = {
  bad_request: 400,
  forbidden: 403,
  not_found: 404,
  upstream: 502,
  internal: 500,
}

export function json(body: unknown, status = 200) {
  return Response.json(body, { status })
}

export function error(code: ErrorBody.Code, message: string, status = STATUS[code]) {
  return json({ error: { code, message } } satisfies ErrorBody.Info, status)
}

export function empty() {
  return new Response(null, { status: 204 })
}

/** Validates a JSON body once, at the boundary. Returns the data or a 400 response. */
export async function body<T>(req: Request, schema: z.ZodType<T>): Promise<{ data: T } | { response: Response }> {
  // A page on another site can post `text/plain` without a preflight, so only JSON is accepted.
  if (!req.headers.get("content-type")?.startsWith("application/json"))
    return { response: error("bad_request", "Send the body as application/json") }
  const parsed = schema.safeParse(await req.json().catch(() => undefined))
  if (parsed.success) return { data: parsed.data }
  return { response: error("bad_request", parsed.error.issues.map((issue) => issue.message).join("; ")) }
}
