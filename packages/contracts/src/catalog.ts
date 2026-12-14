export * as Catalog from "./catalog"

import { z } from "zod"

import { JsonSchema } from "./json-schema"

/** A tool pack and the schema of its options. */
export const Pack = z.object({
  name: z.string(),
  description: z.string(),
  tools: z.array(z.string()),
  options: JsonSchema.Info,
  defaults: z.record(z.string(), z.unknown()),
})
export type Pack = z.infer<typeof Pack>
