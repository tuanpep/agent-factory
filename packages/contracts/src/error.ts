export * as ErrorBody from "./error"

import { z } from "zod"

/** Every non-2xx JSON response from the server has this body. */
export const Info = z.object({
  error: z.object({
    code: z.enum(["bad_request", "forbidden", "not_found", "upstream", "internal"]),
    message: z.string(),
  }),
})
export type Info = z.infer<typeof Info>
export type Code = Info["error"]["code"]
