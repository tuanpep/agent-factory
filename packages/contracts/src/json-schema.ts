export * as JsonSchema from "./json-schema"

import { z } from "zod"

/** Any JSON Schema object, stored and shown as it is. */
export const Info = z.record(z.string(), z.unknown())
export type Info = z.infer<typeof Info>
