export * as Secret from "./secret"

import { z } from "zod"

/** A per-user secret is referenced by name only; its value is write-only through the API. */
export const Name = z.string().regex(/^[A-Z][A-Z0-9_]*$/, "Use a secret name such as ORDERS_TOKEN")
export type Name = z.infer<typeof Name>

export const Metadata = z.object({
  name: Name,
  updatedAt: z.string(),
  revision: z.number().int().positive().default(1),
  /** When a value was last read for use, to within an hour; absent when never or unknown. */
  lastUsedAt: z.string().optional(),
})
export type Metadata = z.infer<typeof Metadata>

export const PutInput = z.object({
  value: z
    .string()
    .min(8, "Use a secret value of at least 8 characters")
    .max(8192, "Use a secret value of at most 8192 characters")
    .refine((value) => value.trim().length > 0, "Use a secret value that is not only whitespace")
    .refine((value) => !/[\u0000-\u001f\u007f]/.test(value), "Use a secret value without control characters"),
  /** The revision the editor read when replacing an existing secret; omitted when creating one. */
  revision: z.number().int().positive().optional(),
})
export type PutInput = z.infer<typeof PutInput>
