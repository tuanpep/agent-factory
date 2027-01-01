export * as ExternalAgent from "./external-agent"

import { z } from "zod"

import { Id } from "./id"

/**
 * An agent the company runs in another tool, as an admin recorded it. It is a note for an inventory: nothing is
 * fetched from its address, and it grants, runs and governs nothing here.
 */

export const Status = z.enum(["running", "stopped"])
export type Status = z.infer<typeof Status>

/** A web address to open by hand. One carrying a user name or password is refused, so no credential is stored. */
const Url = z
  .url({ protocol: /^https?$/ })
  .max(2000)
  .refine((value) => {
    const url = URL.parse(value)
    return !url?.username && !url?.password
  }, "Leave the user name and password out of the address")

const fields = {
  name: z.string().trim().min(1).max(120),
  /** Where it runs, in the admin's words. */
  tool: z.string().trim().min(1).max(80),
  /** Who answers for it. Free text: that person may have no account here. */
  owner: z.string().trim().max(200),
  purpose: z.string().trim().max(1000),
  url: z.union([z.literal(""), Url]),
  status: Status,
}

/** What is left out is empty, and the agent counts as running. */
export const Input = z.strictObject({
  name: fields.name,
  tool: fields.tool,
  owner: fields.owner.optional(),
  purpose: fields.purpose.optional(),
  url: fields.url.optional(),
  status: fields.status.optional(),
})
export type Input = z.infer<typeof Input>

export const Info = z.object({
  id: Id.ExternalAgent,
  ...fields,
  recordedBy: Id.User.nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type Info = z.infer<typeof Info>

export const List = z.array(Info)

/** A list taken from another tool. An entry with the same tool and name is updated with the fields it gives. */
export const ImportInput = z.strictObject({ items: z.array(Input).min(1).max(500) })
export type ImportInput = z.infer<typeof ImportInput>

export const ImportResult = z.object({
  added: z.number().int().nonnegative(),
  updated: z.number().int().nonnegative(),
  /** Lost to someone saving the same tool and name at the same moment. */
  skipped: z.number().int().nonnegative(),
})
export type ImportResult = z.infer<typeof ImportResult>
