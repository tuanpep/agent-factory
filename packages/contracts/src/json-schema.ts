export * as JsonSchema from "./json-schema"

import { z } from "zod"

/** Any JSON Schema object. Tool parameters and option schemas are stored and shown as they are. */
export const Info = z.record(z.string(), z.unknown())
export type Info = z.infer<typeof Info>

const Scalar = z.enum(["string", "number", "integer", "boolean", "object", "array"])
const Type = z.union([Scalar, z.tuple([Scalar, z.literal("null")])])

/** The strict-mode subset an agent output may use. */
export interface Strict {
  type: z.infer<typeof Type>
  description?: string
  enum?: (string | number | boolean | null)[]
  properties?: Record<string, Strict>
  required?: string[]
  additionalProperties?: false
  items?: Strict
}

/**
 * The subset OpenAI strict mode accepts: objects with every property required and `additionalProperties: false`,
 * string, number, integer, boolean, `enum`, arrays, nested objects, and `["x", "null"]` for optional values. Unknown
 * keys (`$ref`, `oneOf`, `not`, `format`, ...) are rejected.
 */
export const Strict: z.ZodType<Strict> = z.lazy(() =>
  z
    .strictObject({
      type: Type,
      description: z.string().optional(),
      enum: z
        .array(z.union([z.string(), z.number(), z.boolean(), z.null()]))
        .min(1)
        .optional(),
      properties: z.record(z.string(), Strict).optional(),
      required: z.array(z.string()).optional(),
      additionalProperties: z.literal(false).optional(),
      items: Strict.optional(),
    })
    .superRefine((value, context) => {
      const base = Array.isArray(value.type) ? value.type[0] : value.type
      const issue = (message: string) => context.addIssue({ code: "custom", message })
      if (base === "object") {
        const keys = Object.keys(value.properties ?? {})
        if (!value.properties) issue("An object needs properties")
        if (value.additionalProperties !== false) issue("An object needs additionalProperties: false")
        if (keys.some((key) => !value.required?.includes(key)) || value.required?.some((key) => !keys.includes(key)))
          issue("Every property must be required")
      } else if (value.properties || value.required || value.additionalProperties !== undefined)
        issue("Only an object has properties")
      if (base === "array" ? !value.items : value.items) issue("Only an array has items, and it needs them")
    }),
)

/** The schema of an agent's final answer: a strict object at the top. */
export const StrictObject = Strict.refine((value) => value.type === "object", {
  message: "The top level must be an object",
})
