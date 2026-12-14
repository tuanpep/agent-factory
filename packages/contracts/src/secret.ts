export * as Secret from "./secret"

import { z } from "zod"

/** What `${secret:NAME}` and `{ secret: NAME }` refer to. Upper snake case. */
export const Name = z
  .string()
  .max(128)
  .regex(/^[A-Z][A-Z0-9_]*$/, "Use upper case letters, digits and _, starting with a letter")
export type Name = z.infer<typeof Name>

/** Where a config body names a secret instead of holding its value. */
export const Ref = z.strictObject({ secret: Name })
export type Ref = z.infer<typeof Ref>

/** A string that may contain `${secret:NAME}` placeholders: header values, MCP env, URL templates. */
export const Template = z.string()
export type Template = z.infer<typeof Template>

/** Matches one `${secret:NAME}`; the first group is the name. Create a new `RegExp` to use it with `g` state. */
export const TEMPLATE = /\$\{secret:([A-Z][A-Z0-9_]*)\}/

/** The secret names a text refers to, in order, without repeats. */
export function names(text: string): string[] {
  return [...new Set([...text.matchAll(new RegExp(TEMPLATE, "g"))].map((match) => match[1]!))]
}

/** What the web app sees about a secret. A value is never sent back. */
export const Info = z.object({
  name: Name,
  updatedAt: z.string(),
  /** The entities that refer to it, by ID and name. */
  usedBy: z.array(z.object({ id: z.string(), name: z.string() })),
})
export type Info = z.infer<typeof Info>

/** `PUT /secrets/:name`: the only place a value travels, and only inward. */
export const SetInput = z.object({ value: z.string().min(1) })
export type SetInput = z.infer<typeof SetInput>
