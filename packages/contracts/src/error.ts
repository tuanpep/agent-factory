export * as ErrorBody from "./error"

import { z } from "zod"

/** One field-level problem in a failed request, at a path such as `["expectedDraftVersion"]`. */
export const Field = z.object({
  path: z.array(z.union([z.string(), z.number()])),
  message: z.string(),
})
export type Field = z.infer<typeof Field>

/** Every non-2xx JSON response from the server has this body. Conflict responses also carry field errors and state. */
export const Info = z.object({
  error: z.object({
    code: z.enum([
      "bad_request",
      "conflict",
      "forbidden",
      "not_found",
      "rate_limited",
      "unauthorized",
      "reauth_required",
      "mfa_enrollment_required",
      "upstream",
      "internal",
    ]),
    message: z.string(),
    fields: z.array(Field).optional(),
    /** The latest server state for a conflict, in the route's response shape. */
    current: z.unknown().optional(),
  }),
})
export type Info = z.infer<typeof Info>
export type Code = Info["error"]["code"]
